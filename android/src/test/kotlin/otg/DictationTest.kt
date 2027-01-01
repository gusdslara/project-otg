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

    private fun pass(seconds: Long) = ShadowLooper.idleMainLooper(seconds, TimeUnit.SECONDS)

    /** O microfone abriu. */
    private fun open(): ShadowSpeechRecognizer = recognizer().also { it.triggerOnReadyForSpeech(Bundle()) }

    @Test
    fun `dez minutos com pausas, e o reconhecedor encerrando em cada uma, não param nem perdem nem repetem`() {
        install()
        dictation.start()
        val said = mutableListOf<String>()
        for (turn in 1..10) {
            open().triggerOnPartialResults(heard("frase"))
            recognizer().triggerOnResults(heard("frase $turn"))
            said += "frase $turn"
            assertEquals("partial:" + said.joinToString(" "), log.last())
            // Calada, a pessoa pensa por quase um minuto: o reconhecedor desiste a cada poucos segundos.
            repeat(9) {
                open()
                pass(6)
                recognizer().triggerOnError(if (it % 2 == 0) SpeechRecognizer.ERROR_SPEECH_TIMEOUT else SpeechRecognizer.ERROR_NO_MATCH)
            }
        }
        assertEquals(emptyList<String>(), log.filter { it.startsWith("final") || it.startsWith("error") || it.startsWith("unavailable") })
        open().triggerOnPartialResults(heard("fim"))
        dictation.stop()
        recognizer().triggerOnResults(heard("fim"))
        assertEquals("final:" + said.joinToString(" ") + " fim", log.last())
        assertEquals(null, dictation.ended)
    }

    @Test
    fun `só o silêncio longo encerra, com aviso antes, e qualquer voz cancela`() {
        install()
        dictation.start()
        open().triggerOnPartialResults(heard("começo"))
        pass((Quiet.SILENCE - Quiet.WARNING) / 1000 + 1)
        assertEquals("listening:Não ouço ninguém. Paro em 15 s se ninguém falar.", log.last())
        recognizer().triggerOnPartialResults(heard("começo e meio"))
        assertEquals(listOf("listening:", "partial:começo e meio"), log.takeLast(2))
        pass((Quiet.SILENCE - Quiet.WARNING) / 1000 - 1)
        assertEquals("partial:começo e meio", log.last())
        pass(20)
        assertEquals("final:começo e meio", log.last())
        assertEquals(Dictation.Ended.SILENCE, dictation.ended)
    }

    @Test
    fun `voz baixa que o reconhecedor não entende também é voz`() {
        install()
        dictation.start()
        val ear = open()
        repeat(400) {
            // Pouco acima do barulho da sala, e só de vez em quando.
            ear.triggerOnRmsChanged(if (it % 20 < 3) 4f else -2f)
            pass(1)
        }
        assertEquals(listOf("listening:"), log)
        repeat(Quiet.SILENCE.toInt() / 1000 + 2) {
            ear.triggerOnRmsChanged(-2f)
            pass(1)
        }
        assertEquals("error:Não ouvi nada. Tente de novo.", log.last())
    }

    @Test
    fun `falha passageira abre outro reconhecedor e o texto continua, e a que não passa diz o motivo com o texto guardado`() {
        install()
        dictation.start()
        open().triggerOnPartialResults(heard("antes"))
        recognizer().triggerOnError(SpeechRecognizer.ERROR_NETWORK)
        pass(1)
        open().triggerOnPartialResults(heard("depois"))
        assertEquals("partial:antes depois", log.last())
        repeat(5) {
            recognizer().triggerOnError(SpeechRecognizer.ERROR_NETWORK)
            pass(6)
        }
        assertEquals("final:antes depois", log.last())
        assertEquals(Dictation.Ended.FAILED to "O reconhecimento de voz está sem conexão.", dictation.ended to dictation.why)
        // Uma resposta atrasada não abre o microfone de novo.
        val size = log.size
        recognizer().triggerOnError(SpeechRecognizer.ERROR_NETWORK)
        recognizer().triggerOnResults(heard("fantasma"))
        pass(60)
        assertEquals(size, log.size)
    }

    @Test
    fun `reconhecedor que fecha o microfone e não entrega nada não deixa a escuta muda`() {
        install()
        dictation.start()
        open().triggerOnPartialResults(heard("um"))
        pass(2)
        recognizer().triggerOnEndOfSpeech()
        pass(9)
        open().triggerOnPartialResults(heard("dois"))
        assertEquals("partial:um dois", log.last())
    }

    @Test
    fun `cada falha diz o que fazer`() {
        dictation.start()
        // "unavailable" deixa o console gravar e pedir a transcrição à máquina; "error" encerra.
        assertEquals("unavailable:Este aparelho não tem reconhecimento de voz.", log.single())
        install()
        val reasons = mapOf(
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS to "unavailable:Sem acesso ao microfone. Libere nas permissões do app.",
            SpeechRecognizer.ERROR_NETWORK to "unavailable:O reconhecimento de voz está sem conexão.",
            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE to "unavailable:O seu idioma não está instalado no reconhecimento de voz deste aparelho.",
            SpeechRecognizer.ERROR_AUDIO to "error:O microfone está em uso por outro app.",
        )
        for ((error, reason) in reasons) {
            dictation.start()
            recognizer().triggerOnError(error)
            assertEquals(reason, log.last())
        }
    }

    @Test
    fun `reconhecedor que nunca responde não deixa o microfone ouvindo para sempre`() {
        install()
        dictation.start()
        ShadowLooper.idleMainLooper(9, TimeUnit.SECONDS)
        val silent = "unavailable:O reconhecimento de voz deste aparelho não respondeu. Confira o serviço de voz nos ajustes do Android."
        assertEquals(silent, log.last())
        // Parar antes de ele responder não é o mesmo que ficar calado.
        dictation.start()
        dictation.stop()
        ShadowLooper.idleMainLooper(5, TimeUnit.SECONDS)
        assertEquals(silent, log.last())
        log.clear()
        // Quem já abriu o microfone pode ficar em silêncio pelo tempo que o reconhecedor quiser.
        dictation.start()
        recognizer().triggerOnReadyForSpeech(Bundle())
        ShadowLooper.idleMainLooper(60, TimeUnit.SECONDS)
        assertEquals(listOf("listening:"), log)
        // Parar calado diz que nada foi ouvido.
        dictation.stop()
        recognizer().triggerOnError(SpeechRecognizer.ERROR_NO_MATCH)
        assertEquals("error:Não ouvi nada. Tente de novo.", log.last())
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
