package otg

import android.content.ComponentName
import android.content.IntentFilter
import android.os.Bundle
import android.speech.RecognitionService
import android.speech.SpeechRecognizer
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowSpeechRecognizer
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
class VoiceTest {
    private val log = mutableListOf<String>()
    private var allow: ((Boolean) -> Unit)? = null
    private var last: Voice.More? = null
    private val voice = Voice(context, { allow = it }) { id, state, text, more ->
        log += "$id ${state.id} $text".trim()
        last = more
    }

    @Before
    fun install() {
        val service = ComponentName(context, "voz")
        shadowOf(context.packageManager).addServiceIfNotPresent(service)
        shadowOf(context.packageManager).addIntentFilterForService(service, IntentFilter(RecognitionService.SERVICE_INTERFACE))
    }

    private fun recognizer(): ShadowSpeechRecognizer {
        ShadowLooper.idleMainLooper()
        return shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
    }

    private fun heard(text: String) = Bundle().apply { putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, arrayListOf(text)) }

    @Test
    fun `parcial e final chegam com o id de quem pediu`() {
        voice.start("m-1")
        assertEquals("nada antes da permissão", emptyList<String>(), log)
        allow!!(true)
        recognizer().triggerOnPartialResults(heard("rode os"))
        voice.stop("m-1")
        recognizer().triggerOnResults(heard("rode os testes"))
        assertEquals(listOf("m-1 listening", "m-1 partial rode os", "m-1 final rode os testes"), log)
        ShadowLooper.idleMainLooper(10, TimeUnit.SECONDS)
        assertEquals("a espera do fim não responde de novo", 3, log.size)
    }

    @Test
    fun `sem microfone o motivo chega à página`() {
        voice.start("m-1")
        allow!!(false)
        assertEquals(listOf("m-1 error Sem acesso ao microfone. Libere nas permissões do app."), log)
    }

    @Test
    fun `desistir durante o pedido de permissão não abre o microfone`() {
        voice.start("m-1")
        voice.stop("m-1")
        allow!!(true)
        assertEquals(listOf("m-1 final"), log)
    }

    @Test
    fun `sair do app ou pedir outro ditado entrega o que já foi ouvido`() {
        voice.start("m-1")
        allow!!(true)
        recognizer().triggerOnPartialResults(heard("crie um card"))
        voice.start("m-2")
        assertEquals("m-1 final crie um card", log.last())
        assertEquals("a página pode retomar na volta", Dictation.Ended.AWAY, last?.ended)
        allow!!(true)
        voice.stop("m-1")
        voice.close()
        assertEquals("m-2 final", log.last())
    }

    @Test
    fun `reconhecedor que não serve avisa a página e solta o microfone`() {
        voice.start("m-1")
        allow!!(true)
        recognizer().triggerOnError(SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED)
        assertEquals("m-1 unavailable O seu idioma não está instalado no reconhecimento de voz deste aparelho.", log.last())
        voice.close()
        assertEquals("nada mais é dito a quem já recebeu a resposta", 2, log.size)
    }

    @Test
    fun `reconhecedor que não responde ao parar não prende o botão`() {
        voice.start("m-1")
        allow!!(true)
        recognizer().triggerOnPartialResults(heard("sim"))
        voice.stop("m-1")
        ShadowLooper.idleMainLooper(5, TimeUnit.SECONDS)
        assertEquals("m-1 final sim", log.last())
    }
}
