package otg

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import otg.project.R
import java.util.Locale

/**
 * Ditado em português pelo reconhecedor do aparelho, igual para mensagem, resposta, card e comentário. O reconhecedor encerra
 * a cada pausa; aqui ele é religado e o texto vai se somando até [stop], até um silêncio longo e confirmado ([Quiet], com aviso
 * antes) ou até uma falha que não passa. Use na thread principal, com a permissão de microfone.
 */
class Dictation(private val context: Context, private val report: (State, String) -> Unit) {
    /** `id` é o nome usado pela ponte com o console. */
    enum class State(val id: String) {
        LISTENING("listening"), PARTIAL("partial"), FINAL("final"), ERROR("error"),

        /** Este aparelho não consegue reconhecer agora e nada foi ouvido: quem pediu pode gravar e transcrever na máquina. */
        UNAVAILABLE("unavailable"),
    }

    /** Por que um [State.FINAL] veio sem ninguém pedir. */
    enum class Ended(val id: String) { SILENCE("silence"), AWAY("away"), FAILED("failed") }

    var ended: Ended? = null
        private set

    /** O motivo de [Ended.FAILED]. */
    var why = ""
        private set

    /** Quantas letras do começo do texto não mudam mais. */
    val settled: Int get() = said.length

    private val quiet = Quiet()
    private var warned = false
    private var failures = 0

    /** Quando a escuta de agora foi pedida, e quem ouve as respostas dela: a de um reconhecedor já trocado ou solto não vale. */
    private var asked = 0L
    private var listener: RecognitionListener? = null
    private var recognizer: SpeechRecognizer? = null
    private var said = ""
    private var heard = ""
    private var stopping = false

    /** O reconhecedor deu algum sinal de vida desde o começo. */
    private var answered = false
    private val main = Handler(Looper.getMainLooper())

    /** O microfone abriu: o que for dito antes disso se perde. */
    var ready: () -> Unit = {}

    fun start() {
        cancel()
        said = ""
        heard = ""
        stopping = false
        answered = false
        ended = null
        why = ""
        warned = false
        failures = 0
        quiet.reset()
        if (!available(context)) return report(State.UNAVAILABLE, tr(R.string.no_recognizer))
        connect()
        listen()
        report(State.LISTENING, "")
    }

    private fun connect() {
        recognizer?.destroy()
        val next = Listener()
        listener = next
        recognizer = SpeechRecognizer.createSpeechRecognizer(context).also { it.setRecognitionListener(next) }
    }

    private fun listen() {
        asked = SystemClock.elapsedRealtime()
        recognizer?.startListening(patient())
        // Sem um reconhecedor escolhido no Android, o pedido não falha: ninguém responde.
        main.postAtTime({ if (answered) retry(SILENT) else finish(State.UNAVAILABLE, SILENT) }, PATIENT, SystemClock.uptimeMillis() + PATIENCE)
    }

    /** O reconhecedor encerrou por conta própria, sem falha: outra escuta na hora, e o texto continua. */
    private fun again() {
        // Quem encerra no mesmo instante em que abre não está ouvindo: sem esta conta, as duas pontas girariam sem parar.
        if (joined(heard) == said && SystemClock.elapsedRealtime() - asked < INSTANT) return retry(SILENT)
        main.removeCallbacksAndMessages(null)
        quiet.listening(false)
        said = joined(heard)
        heard = ""
        if (said.isNotEmpty()) report(State.PARTIAL, said)
        if (!watch()) listen()
    }

    /** O reconhecedor falhou depois de já ter funcionado: abre outro, com espera maior a cada vez, antes de desistir. */
    private fun retry(reason: String) {
        main.removeCallbacksAndMessages(null)
        quiet.listening(false)
        said = joined(heard)
        heard = ""
        if (failures >= TRIES) {
            why = reason
            return if (said.isEmpty()) finish(State.UNAVAILABLE, reason) else end(Ended.FAILED)
        }
        main.postDelayed({
            connect()
            listen()
        }, RETRY shl failures++)
    }

    /** Confere o silêncio: avisa perto do fim, encerra no fim, e marca a próxima conferência. Verdadeiro se encerrou. */
    private fun watch(): Boolean {
        main.removeCallbacksAndMessages(WATCH)
        val left = Quiet.SILENCE - quiet.millis
        if (left <= 0) {
            if (joined(heard).isEmpty()) finish(State.ERROR, tr(R.string.heard_nothing)) else end(Ended.SILENCE)
            return true
        }
        if (left <= Quiet.WARNING && !warned) {
            warned = true
            report(State.LISTENING, tr(R.string.quiet_soon, (Quiet.WARNING / 1000).toInt()))
        }
        main.postAtTime({ watch() }, WATCH, SystemClock.uptimeMillis() + if (warned) left else left - Quiet.WARNING)
        return false
    }

    private fun voice() {
        quiet.voice()
        hushed()
    }

    /** Depois do aviso, alguém falou: a tela volta ao normal. */
    private fun hushed() {
        if (!warned || quiet.millis >= Quiet.SILENCE - Quiet.WARNING) return
        warned = false
        report(State.LISTENING, "")
        watch()
    }

    private fun alive() {
        answered = true
        main.removeCallbacksAndMessages(PATIENT)
    }

    /** Encerra e entrega o que foi dito. */
    fun stop() {
        val open = recognizer ?: return
        stopping = true
        quiet.listening(false)
        open.stopListening()
        // Há reconhecedores que nunca respondem ao pedido de parar.
        main.removeCallbacksAndMessages(null)
        main.postDelayed({ silence() }, FAREWELL)
    }

    /** O app saiu da frente: solta o microfone e entrega o que foi ouvido. Quem pediu decide se retoma depois. */
    fun leave() {
        if (recognizer != null) end(Ended.AWAY)
    }

    /** Encerra sem entregar nada. */
    fun cancel() {
        quiet.listening(false)
        main.removeCallbacksAndMessages(null)
        recognizer?.destroy()
        recognizer = null
        listener = null
    }

    private fun finish(state: State, text: String) {
        cancel()
        report(state, text)
    }

    private fun end(reason: Ended) {
        ended = reason
        finish(State.FINAL, joined(heard))
    }

    /** A pessoa parou e não vem mais nada: entrega o que foi ouvido, mesmo sem ter virado resultado final. */
    private fun silence() {
        val text = joined(heard)
        when {
            text.isNotEmpty() -> finish(State.FINAL, text)
            answered -> finish(State.ERROR, tr(R.string.heard_nothing))
            else -> finish(State.UNAVAILABLE, SILENT)
        }
    }

    private fun joined(next: String) = listOf(said, next.trim()).filter { it.isNotEmpty() }.joinToString(" ")

    private inner class Listener : RecognitionListener {
        private val late get() = listener !== this

        override fun onPartialResults(results: Bundle) {
            if (late) return
            alive()
            heard = best(results).ifEmpty { return }
            failures = 0
            voice()
            report(State.PARTIAL, joined(heard))
        }

        override fun onResults(results: Bundle) {
            if (late) return
            alive()
            // Um resultado vazio é silêncio, e não apaga o que o parcial já tinha mostrado.
            best(results).ifEmpty { null }?.let {
                heard = it
                failures = 0
                voice()
            }
            if (stopping) return silence()
            again()
        }

        override fun onError(error: Int) {
            if (late) return
            val silent = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
            if (silent) answered = true
            if (stopping && (answered || joined(heard).isNotEmpty())) return silence()
            // O silêncio do reconhecedor vem em poucos segundos: quem decide se a pessoa acabou é o Quiet.
            if (silent) return again()
            if (error in LASTING || !answered || error !in PASSING && joined(heard).isEmpty()) {
                if (joined(heard).isEmpty()) {
                    // Com o microfone preso por outro app gravar também não daria certo; nos outros casos dá.
                    return finish(if (error == SpeechRecognizer.ERROR_AUDIO) State.ERROR else State.UNAVAILABLE, reason(error))
                }
                why = reason(error)
                return end(Ended.FAILED)
            }
            retry(reason(error))
        }

        override fun onReadyForSpeech(params: Bundle?) {
            if (late) return
            alive()
            quiet.listening(true)
            watch()
            ready()
        }

        override fun onBeginningOfSpeech() = Unit

        override fun onRmsChanged(rms: Float) {
            if (late) return
            quiet.sound(rms)
            hushed()
        }

        override fun onBufferReceived(buffer: ByteArray?) = Unit

        override fun onEndOfSpeech() {
            if (late) return
            // O microfone fechou: o resultado vem logo, e um reconhecedor que não o entregue não pode deixar a escuta muda.
            quiet.listening(false)
            if (!stopping) main.postAtTime({ again() }, PATIENT, SystemClock.uptimeMillis() + PATIENCE)
        }

        override fun onEvent(type: Int, params: Bundle?) = Unit
    }

    companion object {
        /** A pessoa fala o idioma do aparelho. */
        private val LANGUAGE: String get() = Locale.getDefault().toLanguageTag()
        private val SILENT: String get() = tr(R.string.recognizer_silent)

        /** Quanto esperar o reconhecedor abrir o microfone. A primeira vez carrega o modelo de voz. */
        private const val PATIENCE = 8_000L

        /** Quanto esperar pelo último trecho depois de parar. */
        private const val FAREWELL = 4_000L

        /** Falhas seguidas até desistir, e a primeira espera; cada uma dobra a anterior. */
        private const val TRIES = 4
        private const val RETRY = 300L
        private val PATIENT = Any()
        private val WATCH = Any()

        /** Tentar de novo não muda estas. */
        private val LASTING = setOf(
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS, SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE,
        )

        /** O reconhecedor tropeçou ao ser religado. As outras, sem nada ouvido ainda, são de um serviço que não serve: melhor gravar logo. */
        private val PASSING = setOf(
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_CLIENT, SpeechRecognizer.ERROR_SERVER_DISCONNECTED, SpeechRecognizer.ERROR_TOO_MANY_REQUESTS,
        )

        /** Uma escuta que acaba antes disto sem ouvir nada nem chegou a ouvir. */
        private const val INSTANT = 400L

        fun available(context: Context) = SpeechRecognizer.isRecognitionAvailable(context)

        /** Pedido de reconhecimento; também serve para abrir a tela de voz do sistema com startActivityForResult. */
        fun intent(): Intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, LANGUAGE).putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)

        /** O mesmo pedido, sem pressa de encerrar na pausa. É uma sugestão que nem todo reconhecedor segue. */
        private fun patient() = intent().putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, PAUSE)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, PAUSE)

        private const val PAUSE = 5_000

        private fun best(results: Bundle) = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty().trim()

        private fun reason(error: Int) = when (error) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> tr(R.string.no_microphone)
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER, SpeechRecognizer.ERROR_SERVER_DISCONNECTED ->
                tr(R.string.recognizer_offline)
            SpeechRecognizer.ERROR_AUDIO, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> tr(R.string.microphone_busy)
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> tr(R.string.language_missing)
            else -> tr(R.string.hearing_failed)
        }
    }
}
