package otg

import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import android.speech.RecognitionService
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowSpeechRecognizer
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
class DictationTest {
    private val log = mutableListOf<String>()
    private val dictation = Dictation(context) { state, text -> log += state.id + ":" + text }

    private fun install() {
        val service = ComponentName(context, "voz")
        shadowOf(context.packageManager).addServiceIfNotPresent(service)
        shadowOf(context.packageManager).addIntentFilterForService(service, IntentFilter(RecognitionService.SERVICE_INTERFACE))
    }

    private fun recognizer(): ShadowSpeechRecognizer {
        ShadowLooper.idleMainLooper()
        return shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
    }

    private fun heard(text: String?) = Bundle().apply { putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, ArrayList(listOfNotNull(text))) }

    @Test
    fun `a pausa na fala não encerra e o texto se soma`() {
        install()
        dictation.start()
        recognizer().triggerOnPartialResults(heard("crie um"))
        recognizer().triggerOnResults(heard("crie um card"))
        recognizer().triggerOnPartialResults(heard("de login"))
        dictation.stop()
        recognizer().triggerOnResults(heard("de login"))
        assertEquals(listOf("listening:", "partial:crie um", "partial:crie um card", "partial:crie um card de login", "final:crie um card de login"), log)
    }

    @Test
    fun `o silêncio entrega o que já foi dito`() {
        install()
        dictation.start()
        recognizer().triggerOnResults(heard("continue"))
        recognizer().triggerOnResults(heard(null))
        assertEquals("final:continue", log.last())
        log.clear()
        dictation.start()
        recognizer().triggerOnPartialResults(heard("sim"))
        recognizer().triggerOnError(SpeechRecognizer.ERROR_NETWORK)
        assertEquals("final:sim", log.last())
    }

    @Test
    fun `cada falha diz o que fazer`() {
        dictation.start()
        assertEquals("error:Este aparelho não tem reconhecimento de voz.", log.single())
        install()
        val reasons = mapOf(
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS to "Sem acesso ao microfone. Libere nas permissões do app.",
            SpeechRecognizer.ERROR_NETWORK to "O reconhecimento de voz está sem conexão.",
            SpeechRecognizer.ERROR_NO_MATCH to "Não ouvi nada. Tente de novo.",
        )
        for ((error, reason) in reasons) {
            dictation.start()
            recognizer().triggerOnError(error)
            assertEquals("error:$reason", log.last())
        }
    }

    @Test
    fun `reconhecedor que nunca responde não deixa o microfone ouvindo para sempre`() {
        install()
        dictation.start()
        ShadowLooper.idleMainLooper(9, TimeUnit.SECONDS)
        assertEquals("error:O reconhecimento de voz deste aparelho não respondeu. Confira o serviço de voz nos ajustes do Android.", log.last())
        log.clear()
        // Quem já abriu o microfone pode ficar em silêncio pelo tempo que o reconhecedor quiser.
        dictation.start()
        recognizer().triggerOnReadyForSpeech(Bundle())
        ShadowLooper.idleMainLooper(60, TimeUnit.SECONDS)
        assertEquals(listOf("listening:"), log)
    }

    @Test
    fun `só a falha do reconhecedor manda transcrever por outro caminho`() {
        dictation.start()
        assertEquals("sem serviço", true, dictation.unfit)
        install()
        dictation.start()
        ShadowLooper.idleMainLooper(9, TimeUnit.SECONDS)
        assertEquals("não respondeu", true, dictation.unfit)
        val reasons = mapOf(
            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE to true, SpeechRecognizer.ERROR_NETWORK to true, SpeechRecognizer.ERROR_NO_MATCH to false, SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS to false,
        )
        for ((error, unfit) in reasons) {
            dictation.start()
            recognizer().triggerOnError(error)
            assertEquals("erro $error", unfit, dictation.unfit)
        }
    }

    @Test
    fun `avisa quando o microfone abriu`() {
        install()
        var opened = 0
        dictation.ready = { opened++ }
        dictation.start()
        assertEquals(0, opened)
        recognizer().triggerOnReadyForSpeech(Bundle())
        assertEquals(1, opened)
    }

    @Test
    fun `o pedido é em português e com resultado parcial`() {
        val intent: Intent = Dictation.intent()
        assertEquals("pt-BR", intent.getStringExtra(RecognizerIntent.EXTRA_LANGUAGE))
        assertEquals(true, intent.getBooleanExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false))
    }
}
