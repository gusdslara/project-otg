package otg

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.wear.compose.material3.Dialog
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import otg.project.R
import java.io.File

/** Em que pé está uma fala, da abertura do microfone à revisão do texto. */
internal sealed interface Heard {
    data object Opening : Heard

    /** `limit`: segundos até parar sozinho; zero quando quem decide é o reconhecedor. `level`: altura da voz, de 0 a 1. */
    data class Listening(val text: String = "", val seconds: Int = 0, val limit: Int = 0, val level: Float = 0f) : Heard

    data class Transcribing(val pc: String) : Heard

    data class Done(val text: String) : Heard

    /** O reconhecimento do relógio fechou sem texto: resta gravar aqui e a máquina transcrever. */
    data class Offer(val run: () -> Unit) : Heard

    /** `run`: o que o botão principal faz. `kept`: a gravação continua aqui e basta mandar de novo. */
    data class Failed(val reason: String, val run: () -> Unit, val label: String = tr(R.string.speak), @param:DrawableRes val icon: Int = R.drawable.otg_mic, val kept: Boolean = false) : Heard
}

/**
 * Ouve pelo reconhecedor do relógio. Sem ele, ou se ele não responder ou não tiver português, grava aqui mesmo e pede a
 * transcrição à máquina. Use na thread principal, com a permissão de microfone.
 */
internal class Speech(private val context: Context, private val scope: CoroutineScope, private val model: WearModel, private val show: (Heard) -> Unit) {
    private var dictation: Dictation? = null
    private var recorder: Recorder? = null
    private var work: Job? = null
    private var sent: WearModel.Recording? = null
    private var stopped = false

    fun start() {
        cancel()
        stopped = false
        val pc = model.transcriber()
        if (pc != null && (model.state.value.byPc || !Dictation.available(context))) return record(pc)
        show(Heard.Opening)
        dictation = Dictation(context) { state, text ->
            when (state) {
                Dictation.State.LISTENING -> Unit
                Dictation.State.PARTIAL -> show(Heard.Listening(text))
                Dictation.State.FINAL -> show(Heard.Done(text))
                Dictation.State.ERROR -> show(Heard.Failed(text, ::start))
                Dictation.State.UNAVAILABLE -> when {
                    pc == null -> show(Heard.Failed(text, ::start))
                    // Quem já parou de falar decide se fala de novo: o microfone não abre sozinho.
                    stopped -> show(Heard.Failed(text, { record(pc) }))
                    else -> record(pc)
                }
            }
        }.also {
            it.ready = { listening() }
            it.start()
        }
    }

    private var opened = false

    private fun listening() {
        if (opened) return
        opened = true
        model.haptic(true)
        show(Heard.Listening())
    }

    private fun record(pc: Machine) {
        // Pela ponte com o celular cabe menos em um pedido só.
        val limit = if (pc.viaPhone) 30 else 60
        show(Heard.Opening)
        val open = Recorder(context, limit, if (pc.viaPhone) 68_000 else 400_000) { stop() }
        if (!open.start()) return show(Heard.Failed(tr(R.string.microphone_busy), ::start))
        recorder = open
        model.haptic(true)
        work = scope.launch {
            val since = System.nanoTime()
            while (true) {
                show(Heard.Listening("", ((System.nanoTime() - since) / 1_000_000_000).toInt().coerceAtMost(limit), limit, open.level()))
                delay(150)
            }
        }
    }

    /** Para de ouvir e segue com o que foi dito. */
    fun stop() {
        stopped = true
        dictation?.stop()
        val open = recorder ?: return
        recorder = null
        work?.cancel()
        model.haptic(true)
        val pc = model.transcriber() ?: return show(Heard.Failed(tr(R.string.no_machine_transcribes), ::start))
        val audio = open.stop()
        if (audio == null) return show(Heard.Failed(tr(R.string.heard_nothing), ::start))
        transcribe(WearModel.Recording(pc, audio))
    }

    private fun transcribe(recording: WearModel.Recording) {
        sent = recording
        show(Heard.Transcribing(recording.machine.name))
        work = scope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { model.transcribe(recording) } }
            val text = result.getOrNull()
            when {
                // O áudio continua aqui: repetir não obriga a falar tudo de novo.
                text == null -> show(Heard.Failed(result.exceptionOrNull()?.let { (it as? Failure)?.message } ?: tr(R.string.transcribe_failed), { transcribe(recording) }, tr(R.string.repeat), R.drawable.otg_refresh, kept = true))
                text.isEmpty() -> show(Heard.Failed(tr(R.string.nothing_understood), ::start))
                else -> show(Heard.Done(text))
            }
        }
    }

    /** Solta o microfone e apaga o que foi gravado. */
    fun cancel() {
        opened = false
        work?.cancel()
        dictation?.cancel()
        dictation = null
        recorder?.stop()?.delete()
        recorder = null
        sent?.let(model::discard)
        sent = null
    }
}

/** Grava a fala em um arquivo pequeno (Opus a 16 kbit/s), que cabe em um pedido só. `full`: chegou ao limite. */
private class Recorder(private val context: Context, private val seconds: Int, private val bytes: Long, private val full: () -> Unit) {
    private var media: MediaRecorder? = null
    private var file: File? = null
    private var peak = 0

    fun start(): Boolean = open(MediaRecorder.OutputFormat.OGG, MediaRecorder.AudioEncoder.OPUS, "ogg") || open(MediaRecorder.OutputFormat.MPEG_4, MediaRecorder.AudioEncoder.AAC, "m4a")

    @Suppress("DEPRECATION")
    private fun open(format: Int, encoder: Int, extension: String): Boolean {
        val target = File(context.cacheDir, "fala.$extension")
        val next = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
        val ok = runCatching {
            next.setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
            next.setOutputFormat(format)
            next.setAudioEncoder(encoder)
            next.setAudioSamplingRate(16_000)
            next.setAudioChannels(1)
            next.setAudioEncodingBitRate(16_000)
            next.setMaxDuration(seconds * 1000)
            next.setMaxFileSize(bytes)
            next.setOutputFile(target)
            next.setOnInfoListener { _, what, _ -> if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED || what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_REACHED) full() }
            next.prepare()
            next.start()
        }.isSuccess
        if (ok) {
            media = next
            file = target
        } else {
            next.release()
            target.delete()
        }
        return ok
    }

    /** Altura da voz desde a última consulta, de 0 a 1. */
    fun level(): Float {
        val now = media?.let { runCatching { it.maxAmplitude }.getOrDefault(0) } ?: 0
        peak = maxOf(peak, now)
        return (now / 12_000f).coerceIn(0f, 1f)
    }

    /** O arquivo gravado, ou nulo quando só houve silêncio: transcrever o vazio inventa frases. */
    fun stop(): File? {
        level()
        val ok = media?.let { open -> runCatching { open.stop() }.also { open.release() }.isSuccess } == true
        media = null
        return file?.takeIf { (ok && peak > SILENCE).also { heard -> if (!heard) file?.delete() } }
    }

    private companion object {
        const val SILENCE = 250
    }
}

/** A tela de uma fala: ouvindo, transcrevendo e, no fim, o texto para conferir antes de enviar. */
@Composable
internal fun SpeechScreen(heard: Heard?, speech: Speech, send: (String) -> Unit, again: () -> Unit, type: () -> Unit, close: () -> Unit) = Dialog(heard != null, close) {
    val now = heard ?: return@Dialog
    val view = LocalView.current
    // A tela que apaga no meio da fala soltaria o microfone.
    DisposableEffect(view) {
        view.keepScreenOn = true
        onDispose { view.keepScreenOn = false }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { speech.stop() }
    val edge: (@Composable () -> Unit)? = when (now) {
        is Heard.Listening -> ({ Edge(tr(R.string.stop), R.drawable.otg_stop, click = speech::stop) })
        is Heard.Done -> ({ Edge(tr(R.string.send), R.drawable.otg_send) { send(now.text) } })
        is Heard.Offer -> ({ Edge(tr(R.string.record), R.drawable.otg_mic, click = now.run) })
        is Heard.Failed -> ({ Edge(now.label, now.icon, click = now.run) })
        else -> null
    }
    Screen(edge) {
        when (now) {
            is Heard.Opening -> {
                title(tr(R.string.opening_microphone))
                loading()
            }
            is Heard.Listening -> {
                plain("mic") { modifier -> Box(modifier, Alignment.Center) { Microphone(now) } }
                plain("state") { modifier ->
                    Column(modifier.padding(horizontal = 10.dp), Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) {
                        Text(tr(R.string.listening), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, Tone.BUSY.color(), style = MaterialTheme.typography.titleMedium)
                        if (now.limit > 0) Text(tr(R.string.out_of, clock(now.seconds), clock(now.limit)), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
                    }
                }
                if (now.text.isNotEmpty()) note(now.text, "text") { MaterialTheme.colorScheme.onSurface }
            }
            is Heard.Transcribing -> {
                title(tr(R.string.transcribing))
                loading()
                note(tr(R.string.on_machine, now.pc))
            }
            is Heard.Done -> {
                title(tr(R.string.check_text))
                note("“" + now.text + "”", "text") { MaterialTheme.colorScheme.onSurface }
                button(tr(R.string.speak_again), R.drawable.otg_mic, click = again)
                button(tr(R.string.keyboard), R.drawable.otg_keyboard, click = type)
            }
            is Heard.Offer -> {
                title(tr(R.string.record_here))
                note(tr(R.string.record_here_about))
                button(tr(R.string.keyboard), R.drawable.otg_keyboard, click = type)
            }
            is Heard.Failed -> {
                title(tr(R.string.went_wrong))
                note(now.reason, "reason") { MaterialTheme.colorScheme.error }
                if (now.kept) button(tr(R.string.speak_again), R.drawable.otg_mic, click = again)
                button(tr(R.string.keyboard), R.drawable.otg_keyboard, click = type)
            }
        }
    }
}

private fun clock(seconds: Int) = "%d:%02d".format(seconds / 60, seconds % 60)

/** O microfone com um halo que cresce com a voz, para o dono ver que está sendo ouvido, e o anel do tempo em volta. */
@Composable
private fun Microphone(now: Heard.Listening) = Box(Modifier.size(if (LocalCompact.current) 46.dp else 56.dp), Alignment.Center) {
    val tone = Tone.BUSY.color()
    Box(Modifier.size(28.dp + (if (LocalCompact.current) 10.dp else 20.dp) * now.level).clip(CircleShape).background(tone.copy(alpha = 0.3f)))
    Ring(if (now.limit > 0) now.seconds * 100 / now.limit else null, Tone.BUSY, Modifier.fillMaxSize())
    Icon(painterResource(R.drawable.otg_mic), null, Modifier.size(24.dp), tone)
}
