package otg

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * Ditado em português pelo reconhecedor do aparelho, igual para mensagem, resposta, card e comentário. Uma pausa na fala
 * não encerra: o texto vai se somando até [stop] ou até o silêncio. Use na thread principal, com a permissão de microfone.
 */
class Dictation(private val context: Context, private val report: (State, String) -> Unit) {
    /** `id` é o nome usado pela ponte com o console. */
    enum class State(val id: String) {
        LISTENING("listening"), PARTIAL("partial"), FINAL("final"), ERROR("error"),

        /** Este aparelho não consegue reconhecer agora e nada foi ouvido: quem pediu pode gravar e transcrever no PC. */
        UNAVAILABLE("unavailable"),
    }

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
        if (!available(context)) return report(State.UNAVAILABLE, "Este aparelho não tem reconhecimento de voz.")
        recognizer = SpeechRecognizer.createSpeechRecognizer(context).also {
            it.setRecognitionListener(Listener())
        }
        listen()
        report(State.LISTENING, "")
    }

    private fun listen() {
        recognizer?.startListening(intent())
        // Sem um reconhecedor escolhido no Android, o pedido não falha: ninguém responde.
        main.postDelayed({ finish(if (said.isEmpty()) State.UNAVAILABLE else State.FINAL, said.ifEmpty { SILENT }) }, PATIENCE)
    }

    private fun alive() {
        answered = true
        main.removeCallbacksAndMessages(null)
    }

    /** Encerra e entrega o que foi dito. */
    fun stop() {
        val open = recognizer ?: return
        stopping = true
        open.stopListening()
        // Há reconhecedores que nunca respondem ao pedido de parar.
        main.removeCallbacksAndMessages(null)
        main.postDelayed({ silence() }, FAREWELL)
    }

    /** Encerra sem entregar nada. */
    fun cancel() {
        main.removeCallbacksAndMessages(null)
        recognizer?.destroy()
        recognizer = null
    }

    private fun finish(state: State, text: String) {
        cancel()
        report(state, text)
    }

    /** Não vem mais nada: entrega o que foi ouvido, mesmo sem ter virado resultado final. */
    private fun silence() {
        val text = joined(heard)
        when {
            text.isNotEmpty() -> finish(State.FINAL, text)
            answered -> finish(State.ERROR, "Não ouvi nada. Tente de novo.")
            else -> finish(State.UNAVAILABLE, SILENT)
        }
    }

    private fun joined(next: String) = listOf(said, next.trim()).filter { it.isNotEmpty() }.joinToString(" ")

    private inner class Listener : RecognitionListener {
        override fun onPartialResults(results: Bundle) {
            alive()
            heard = best(results).ifEmpty { return }
            report(State.PARTIAL, joined(heard))
        }

        override fun onResults(results: Bundle) {
            alive()
            val next = best(results)
            // Um resultado vazio é silêncio: continuar ouviria para sempre.
            if (next.isEmpty()) return onError(SpeechRecognizer.ERROR_NO_MATCH)
            said = joined(next)
            heard = ""
            if (stopping) return finish(State.FINAL, said)
            report(State.PARTIAL, said)
            listen()
        }

        override fun onError(error: Int) {
            val quiet = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
            if (quiet) answered = true
            if (quiet || joined(heard).isNotEmpty() || stopping && answered) return silence()
            // Com o microfone preso por outro app gravar também não daria certo; nos outros casos dá.
            finish(if (error == SpeechRecognizer.ERROR_AUDIO) State.ERROR else State.UNAVAILABLE, reason(error))
        }

        override fun onReadyForSpeech(params: Bundle?) {
            alive()
            ready()
        }

        override fun onBeginningOfSpeech() = Unit

        override fun onRmsChanged(rms: Float) = Unit

        override fun onBufferReceived(buffer: ByteArray?) = Unit

        override fun onEndOfSpeech() = Unit

        override fun onEvent(type: Int, params: Bundle?) = Unit
    }

    companion object {
        private const val LANGUAGE = "pt-BR"
        private const val SILENT = "O reconhecimento de voz deste aparelho não respondeu. Confira o serviço de voz nos ajustes do Android."

        /** Quanto esperar o reconhecedor abrir o microfone. A primeira vez carrega o modelo de voz. */
        private const val PATIENCE = 8_000L

        /** Quanto esperar pelo último trecho depois de parar. */
        private const val FAREWELL = 4_000L

        fun available(context: Context) = SpeechRecognizer.isRecognitionAvailable(context)

        /** Pedido de reconhecimento; também serve para abrir a tela de voz do sistema com startActivityForResult. */
        fun intent(): Intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, LANGUAGE).putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)

        private fun best(results: Bundle) = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty().trim()

        private fun reason(error: Int) = when (error) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Sem acesso ao microfone. Libere nas permissões do app."
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER, SpeechRecognizer.ERROR_SERVER_DISCONNECTED ->
                "O reconhecimento de voz está sem conexão."
            SpeechRecognizer.ERROR_AUDIO, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "O microfone está em uso por outro app."
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "O português não está instalado no reconhecimento de voz deste aparelho."
            else -> "Não foi possível ouvir. Tente de novo."
        }
    }
}
