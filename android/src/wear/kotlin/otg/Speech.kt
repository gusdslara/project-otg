package otg

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
import android.os.SystemClock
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
import kotlin.math.log10

/** Em que pé está uma fala, da abertura do microfone à revisão do texto. */
internal sealed interface Heard {
    data object Opening : Heard

    /** `seconds`: há quanto tempo grava; nulo com o reconhecedor do relógio. `level`: altura da voz, de 0 a 1. `note`: o aviso de que vai parar. */
    data class Listening(val text: String = "", val seconds: Int? = null, val level: Float = 0f, val note: String = "") : Heard

    data class Transcribing(val pc: String) : Heard

    /** `note`: o que impediu de continuar ouvindo. */
    data class Done(val text: String, val note: String = "") : Heard

    /** O reconhecimento do relógio fechou sem texto: resta gravar aqui e a máquina transcrever. */
    data class Offer(val run: () -> Unit) : Heard

    /** `run`: o que o botão principal faz. `kept`: a gravação continua aqui e basta mandar de novo. */
    data class Failed(val reason: String, val run: () -> Unit, val label: String = tr(R.string.speak), @param:DrawableRes val icon: Int = R.drawable.otg_mic, val kept: Boolean = false) : Heard
}

/**
 * Ouve pelo reconhecedor do relógio. Sem ele, ou se ele não responder ou não tiver português, grava aqui mesmo e pede a
 * transcrição à máquina, em pedaços que cabem em um pedido e sem limite para a fala. Só para quando a pessoa manda ou depois de um
 * silêncio longo ([Quiet]), com aviso antes. Use na thread principal, com a permissão de microfone.
 */
internal class Speech(private val context: Context, private val scope: CoroutineScope, private val model: WearModel, private val show: (Heard) -> Unit) {
    private var dictation: Dictation? = null
    private var recorder: Recorder? = null
    private var work: Job? = null
    private var sending: Job? = null

    /** Os pedaços gravados, na ordem da fala, e o texto de cada um que já foi transcrito. */
    private val pieces = mutableListOf<Piece>()

    /** O que o reconhecedor do relógio ouviu antes de falhar. */
    private var before = ""
    private var stopped = false

    private class Piece(val recording: WearModel.Recording, var text: String? = null)

    fun start() {
        cancel()
        stopped = false
        val pc = model.transcriber()
        if (pc != null && (model.state.value.byPc || !Dictation.available(context))) return record(pc)
        show(Heard.Opening)
        dictation = Dictation(context) { state, text ->
            when (state) {
                // Com texto é o aviso de que vai parar; vazio depois dele, alguém falou.
                Dictation.State.LISTENING -> if (opened) show(Heard.Listening(before, note = text))
                Dictation.State.PARTIAL -> {
                    before = text
                    show(Heard.Listening(text))
                }
                Dictation.State.FINAL -> {
                    val failed = dictation?.ended == Dictation.Ended.FAILED
                    before = text
                    if (failed && pc != null && !stopped) record(pc) else show(Heard.Done(text, if (failed) dictation?.why.orEmpty() else ""))
                }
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
        recorder = open(pc, limit) ?: return show(Heard.Failed(tr(R.string.microphone_busy), ::start))
        model.haptic(true)
        val quiet = Quiet().apply { listening(true) }
        work = scope.launch(Dispatchers.Main) {
            val since = SystemClock.elapsedRealtime()
            while (true) {
                val now = recorder ?: break
                val level = now.level()
                quiet.sound(now.loudness)
                if (quiet.millis >= Quiet.SILENCE) return@launch stop()
                // Parte numa respiração sempre que dá, para não cortar uma palavra; o limite do arquivo parte de qualquer jeito.
                if (now.seconds >= limit * 2 / 3 && quiet.millis >= BREATH) rotate(pc, limit)
                val note = if (quiet.millis >= Quiet.SILENCE - Quiet.WARNING) tr(R.string.quiet_soon, (Quiet.WARNING / 1000).toInt()) else ""
                show(Heard.Listening(sofar(), ((SystemClock.elapsedRealtime() - since) / 1000).toInt(), level, note))
                delay(150)
            }
        }
    }

    private fun open(pc: Machine, limit: Int): Recorder? = Recorder(context, pieces.size, limit, if (pc.viaPhone) 68_000 else 400_000) { rotate(pc, limit) }.takeIf { it.start() }

    /** Fecha um pedaço, que já vai para a máquina, e segue gravando o próximo. */
    private fun rotate(pc: Machine, limit: Int) {
        val full = recorder ?: return
        recorder = null
        full.stop()?.let { pieces += Piece(WearModel.Recording(pc, it)) }
        recorder = open(pc, limit)
        // O relógio não deixou abrir de novo: segue com o que já foi dito.
        if (recorder == null) return finish(tr(R.string.microphone_busy))
        if (sending?.isActive != true) sending = scope.launch { send() }
    }

    private fun sofar() = (listOf(before) + pieces.takeWhile { it.text != null }.map { it.text!! }).filter { it.isNotEmpty() }.joinToString(" ")

    /** Transcreve o que falta, um pedaço por vez, e devolve o motivo se algum falhar: ele continua guardado. */
    private suspend fun send(): String? {
        var at = 0
        while (at < pieces.size) {
            val piece = pieces[at++]
            if (piece.text != null) continue
            val result = withContext(Dispatchers.IO) { runCatching { model.transcribe(piece.recording) } }
            piece.text = result.getOrNull() ?: return (result.exceptionOrNull() as? Failure)?.message ?: tr(R.string.transcribe_failed)
        }
        return null
    }

    /** Para de ouvir e segue com o que foi dito. */
    fun stop() {
        stopped = true
        dictation?.stop()
        finish("")
    }

    private fun finish(note: String) {
        val open = recorder
        if (open == null && note.isEmpty()) return
        recorder = null
        work?.cancel()
        model.haptic(true)
        val pc = model.transcriber()
        val audio = open?.stop()
        if (audio != null && pc != null) pieces += Piece(WearModel.Recording(pc, audio))
        when {
            pieces.isNotEmpty() -> transcribe(note)
            before.isNotEmpty() -> show(Heard.Done(before, note))
            audio != null -> show(Heard.Failed(tr(R.string.no_machine_transcribes), ::start)).also { audio.delete() }
            else -> show(Heard.Failed(note.ifEmpty { tr(R.string.heard_nothing) }, ::start))
        }
    }

    private fun transcribe(note: String = "") {
        show(Heard.Transcribing(pieces.last().recording.machine.name))
        val running = sending
        work = scope.launch {
            running?.join()
            val failed = send()
            val text = sofar()
            when {
                // O áudio continua aqui: repetir não obriga a falar tudo de novo.
                failed != null -> show(Heard.Failed(failed, { transcribe(note) }, tr(R.string.repeat), R.drawable.otg_refresh, kept = true))
                text.isEmpty() -> show(Heard.Failed(tr(R.string.nothing_understood), ::start))
                else -> show(Heard.Done(text, note))
            }
        }
    }

    /** Solta o microfone e apaga o que foi gravado. */
    fun cancel() {
        opened = false
        work?.cancel()
        sending?.cancel()
        sending = null
        dictation?.cancel()
        dictation = null
        recorder?.stop()?.delete()
        recorder = null
        pieces.forEach { model.discard(it.recording) }
        pieces.clear()
        before = ""
    }

    private companion object {
        /** Quanto silêncio já é uma respiração entre duas frases, em milissegundos. */
        const val BREATH = 600L
    }
}

/** Grava um pedaço da fala em um arquivo pequeno (Opus a 16 kbit/s), que cabe em um pedido só. `full`: chegou ao limite. */
private class Recorder(private val context: Context, private val number: Int, private val limit: Int, private val bytes: Long, private val full: () -> Unit) {
    private var media: MediaRecorder? = null
    private var file: File? = null
    private var peak = 0
    private val since = SystemClock.elapsedRealtime()
    val seconds: Int get() = ((SystemClock.elapsedRealtime() - since) / 1000).toInt()

    /** O volume da última consulta, em dB, para comparar com o barulho da sala. */
    var loudness = 0f
        private set

    fun start(): Boolean = open(MediaRecorder.OutputFormat.OGG, MediaRecorder.AudioEncoder.OPUS, "ogg") || open(MediaRecorder.OutputFormat.MPEG_4, MediaRecorder.AudioEncoder.AAC, "m4a")

    @Suppress("DEPRECATION")
    private fun open(format: Int, encoder: Int, extension: String): Boolean {
        val target = File(context.cacheDir, "fala.$number.$extension")
        val next = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
        val ok = runCatching {
            next.setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
            next.setOutputFormat(format)
            next.setAudioEncoder(encoder)
            next.setAudioSamplingRate(16_000)
            next.setAudioChannels(1)
            next.setAudioEncodingBitRate(16_000)
            next.setMaxDuration(limit * 1000)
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
        loudness = 20 * log10(now.coerceAtLeast(1).toFloat())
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
                        // O aviso toma o lugar do estado: embaixo dele ficaria fora da tela, e ninguém o veria a tempo.
                        if (now.note.isNotEmpty()) Text(now.note, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, Tone.WARN.color(), textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium)
                        else Text(tr(R.string.listening), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, Tone.BUSY.color(), style = MaterialTheme.typography.titleMedium)
                        if (now.note.isEmpty() && now.seconds != null) Text(clock(now.seconds), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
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
                if (now.note.isNotEmpty()) note(now.note, "reason") { MaterialTheme.colorScheme.error }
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

/** O microfone com um halo que cresce com a voz, para o dono ver que está sendo ouvido. */
@Composable
private fun Microphone(now: Heard.Listening) = Box(Modifier.size(if (LocalCompact.current) 46.dp else 56.dp), Alignment.Center) {
    val tone = Tone.BUSY.color()
    Box(Modifier.size(28.dp + (if (LocalCompact.current) 10.dp else 20.dp) * now.level).clip(CircleShape).background(tone.copy(alpha = 0.3f)))
    Ring(null, Tone.BUSY, Modifier.fillMaxSize())
    Icon(painterResource(R.drawable.otg_mic), null, Modifier.size(24.dp), tone)
}
