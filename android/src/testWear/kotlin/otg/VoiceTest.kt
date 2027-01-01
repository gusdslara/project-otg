package otg

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.IntentFilter
import android.media.MediaRecorder
import android.os.Bundle
import android.speech.RecognitionService
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import org.json.JSONArray
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowMediaRecorder
import org.robolectric.shadows.ShadowSpeechRecognizer
import java.io.File
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Falar no relógio: o reconhecedor dele primeiro e, quando ele não resolve, a gravação que a máquina transcreve. */
@RunWith(RobolectricTestRunner::class)
@Config(shadows = [VoiceTest.Microphone::class])
class VoiceTest {
    /** Um microfone de mentira: grava `SOUND` e diz a altura pedida. */
    @Implements(MediaRecorder::class)
    class Microphone : ShadowMediaRecorder() {
        private var target: File? = null

        @Implementation
        fun setOutputFile(file: File) {
            target = file
        }

        @Implementation
        fun getMaxAmplitude() = level

        @Implementation
        public override fun prepare() = Unit

        @Implementation
        public override fun start() {
            target!!.writeBytes(SOUND)
            last = this
        }

        @Implementation
        public override fun stop() = Unit

        fun full(what: Int) = infoListener.onInfo(null, what, 0)

        companion object {
            var level = 0
            var last: Microphone? = null
        }
    }

    private val server = FakeServer()
    private val desk = Desk(server)
    private lateinit var stage: Stage
    private var text = "rode o lint"

    @Before
    fun open() {
        Microphone.level = 9_000
        Peer.setByPc(context, false)
        shadowOf(context as android.app.Application).grantPermissions(Manifest.permission.RECORD_AUDIO)
        desk.transcribes = true
        desk.sessions = listOf(row("s2", "done", 9))
        desk.details["s2"] = json("session" to row("s2", "done", 9), "messages" to list(json("sequence" to 1, "role" to "user", "text" to "oi")), "pending" to JSONArray())
        desk.reply = ::pc
        stage = Stage(192, server = server)
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa abrir") { stage.model.state.value.chat?.loaded == true }
    }

    @After
    fun close() {
        stage.close()
        Peer.setByPc(context, false)
    }

    private fun pc(call: FakeServer.Call) = when {
        call.path.endsWith("/v1/uploads") -> FakeServer.ok(json("id" to "u1", "chunkSize" to 1_048_576, "parts" to 1))
        call.path.endsWith("/v1/transcribe") -> FakeServer.ok(json("text" to text))
        else -> null
    }

    /** O sistema só tem a tela de voz, e ela volta sem texto. */
    private fun give() {
        val asked = shadowOf(stage.activity).nextStartedActivityForResult
        shadowOf(stage.activity).receiveResult(asked.intent, Activity.RESULT_CANCELED, null)
        stage.settle()
    }

    private fun recorded() {
        stage.tap("Falar", exact = true)
        give()
        stage.tap("Gravar", exact = true)
        stage.until("o microfone abrir") { stage.shows("Ouvindo") }
    }

    @Test
    fun `sem texto do relógio, grava aqui, o PC transcreve e nada vai antes de conferir`() {
        recorded()
        assertTrue("o tempo aparece: " + stage.texts(), stage.texts().any { it.startsWith("0:0") })
        assertTrue("e inteiro, acima do botão", stage.place("0:0").bottom <= stage.target("Parar").top)
        stage.tap("Parar")
        stage.until("a transcrição") { stage.shows("“rode o lint”") }
        assertArrayEquals(SOUND, Base64.getDecoder().decode(server.posts("/v1/uploads/u1/part").single().body.getString("data")))
        assertEquals("u1", server.posts("/v1/transcribe").single().body.getString("upload"))
        assertTrue("a mensagem espera a conferência", server.posts("/v1/message").isEmpty())
        stage.tap("Enviar")
        stage.until("a mensagem chegar") { server.posts("/v1/message").isNotEmpty() }
        assertEquals("rode o lint", server.posts("/v1/message").single().body.getString("text"))
        stage.until("a gravação sair da máquina") { server.posts("/v1/uploads/u1/cancel").isNotEmpty() }
        assertTrue("e do relógio", context.cacheDir.listFiles().orEmpty().none { it.name.startsWith("fala.") })
        // Da próxima vez já grava direto: a tela do sistema não ajudou.
        stage.idle()
        stage.tap("Falar", exact = true)
        stage.until("o microfone abrir direto") { stage.shows("Ouvindo") }
    }

    @Test
    fun `silêncio não vai para o PC, que inventaria uma frase`() {
        Microphone.level = 40
        recorded()
        stage.tap("Parar")
        stage.see("Não ouvi nada. Tente de novo.")
        assertTrue(server.posts("/v1/uploads").isEmpty())
    }

    @Test
    fun `se a transcrição falhar, Repetir usa a mesma gravação`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/transcribe") && server.posts("/v1/transcribe").size == 1) FakeServer.status(502, "O Gemini não respondeu.") else pc(call) }
        recorded()
        stage.tap("Parar")
        stage.until("o motivo") { stage.shows("O Gemini não respondeu.") }
        stage.tap("Repetir")
        stage.until("a transcrição") { stage.shows("“rode o lint”") }
        assertEquals(1, server.posts("/v1/uploads").size)
    }

    @Test
    fun `no limite de um pedido a gravação continua em outro pedaço, e o texto sai inteiro e em ordem`() {
        var asked = 0
        desk.reply = { call -> if (call.path.endsWith("/v1/transcribe")) FakeServer.ok(json("text" to "parte ${++asked}")) else pc(call) }
        recorded()
        assertEquals(60_000, Microphone.last!!.maxDuration)
        repeat(3) {
            val before = Microphone.last!!
            before.full(MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED)
            assertTrue("outro gravador abriu", Microphone.last !== before)
            stage.until("o texto aparecer com a pessoa ainda falando") { stage.texts().any { text -> "parte ${it + 1}" in text } }
            assertTrue(stage.shows("Ouvindo"))
        }
        stage.tap("Parar")
        stage.until("a transcrição") { stage.shows("“parte 1 parte 2 parte 3 parte 4”") }
    }

    @Test
    fun `gravando, só o silêncio longo encerra, com aviso antes, e a voz cancela o aviso`() {
        recorded()
        // Fala de verdade sobe e desce; a sala fica no chão.
        repeat(20) {
            Microphone.level = if (it % 2 == 0) 9_000 else 300
            ShadowLooper.idleMainLooper(500, TimeUnit.MILLISECONDS)
        }
        Microphone.level = 300
        ShadowLooper.idleMainLooper(60, TimeUnit.SECONDS)
        stage.see("Ouvindo")
        assertFalse(stage.shows("Não ouço ninguém"))
        ShadowLooper.idleMainLooper(18, TimeUnit.SECONDS)
        stage.see("Não ouço ninguém")
        assertTrue("o aviso cabe inteiro acima do botão", stage.place("Não ouço ninguém").bottom <= stage.target("Parar").top)
        Microphone.level = 1_500
        ShadowLooper.idleMainLooper(1, TimeUnit.SECONDS)
        Microphone.level = 300
        ShadowLooper.idleMainLooper(60, TimeUnit.SECONDS)
        stage.see("Ouvindo")
        assertFalse(stage.shows("Não ouço ninguém"))
        ShadowLooper.idleMainLooper(40, TimeUnit.SECONDS)
        stage.until("a transcrição") { stage.shows("“rode o lint") }
    }

    @Test
    fun `pela ponte com o celular a gravação é menor, para caber em um pedido`() {
        stage.model.state.value = stage.model.state.value.let { now ->
            val phone = now.machines.single().copy(viaPhone = true)
            now.copy(machines = listOf(phone), chat = now.chat!!.copy(machine = phone))
        }
        stage.settle()
        recorded()
        assertEquals(30_000 to 68_000L, Microphone.last!!.let { it.maxDuration to it.maxFileSize })
    }

    @Test
    fun `desistir no meio solta o microfone e não manda nada`() {
        recorded()
        stage.back()
        stage.until("a tela fechar") { !stage.shows("Ouvindo") }
        assertTrue(server.posts("/v1/uploads").isEmpty() && server.posts("/v1/message").isEmpty())
        assertTrue(context.cacheDir.listFiles().orEmpty().none { it.name.startsWith("fala.") })
    }

    @Test
    fun `o reconhecedor do relógio vem primeiro, e o que não responde dá lugar à gravação`() {
        val service = ComponentName(context, "voz")
        shadowOf(context.packageManager).addServiceIfNotPresent(service)
        shadowOf(context.packageManager).addIntentFilterForService(service, IntentFilter(RecognitionService.SERVICE_INTERFACE))
        stage.tap("Falar", exact = true)
        val ear = shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
        ear.triggerOnReadyForSpeech(Bundle())
        stage.see("Ouvindo")
        ear.triggerOnResults(Bundle().apply { putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, arrayListOf("faça o commit")) })
        stage.see("faça o commit")
        // A pausa não encerra: só o toque.
        ear.triggerOnError(SpeechRecognizer.ERROR_NO_MATCH)
        stage.see("Ouvindo")
        stage.tap("Parar")
        shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer()).triggerOnError(SpeechRecognizer.ERROR_NO_MATCH)
        stage.see("“faça o commit”")
        assertTrue(server.posts("/v1/uploads").isEmpty())
        // De novo, e agora ele não tem português.
        stage.tap("Falar de novo")
        shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer()).triggerOnError(SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
        stage.until("gravar aqui") { stage.texts().any { it.startsWith("0:0") } }
    }

    @Test
    fun `reconhecedor que falha depois de o app sair da frente não abre o microfone sozinho`() {
        val service = ComponentName(context, "voz")
        shadowOf(context.packageManager).addServiceIfNotPresent(service)
        shadowOf(context.packageManager).addIntentFilterForService(service, IntentFilter(RecognitionService.SERVICE_INTERFACE))
        Microphone.last = null
        stage.tap("Falar", exact = true)
        stage.leave()
        shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer()).triggerOnError(SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
        stage.comeBack()
        assertEquals(null, Microphone.last)
        stage.see("O seu idioma não está instalado")
        // Quem toca de novo já vai para a gravação que a máquina transcreve.
        stage.tap("Falar", exact = true)
        stage.until("gravar aqui") { stage.texts().any { it.startsWith("0:0") } }
    }

    @Test
    fun `falar de novo depois da tela de voz do sistema volta a ela, sem abrir o microfone por conta própria`() {
        shadowOf(context as android.app.Application).denyPermissions(Manifest.permission.RECORD_AUDIO)
        Microphone.last = null
        stage.tap("Falar", exact = true)
        stage.say("rode o lint")
        stage.see("“rode o lint”")
        stage.tap("Falar de novo")
        assertEquals(RecognizerIntent.ACTION_RECOGNIZE_SPEECH, shadowOf(stage.activity).nextStartedActivityForResult?.intent?.action)
        assertTrue("o microfone ficou fechado: a permissão não foi pedida nem dada", Microphone.last == null && !stage.shows("Ouvindo"))
        assertTrue("o texto anterior continua à espera", stage.shows("“rode o lint”"))
    }

    @Test
    fun `desistir com o envio no meio tira do PC a gravação que ainda chegou`() {
        val asked = CountDownLatch(1)
        val gone = CountDownLatch(1)
        desk.reply = { call ->
            // A máquina já abriu o anexo, mas o relógio ainda não sabe o nome dele.
            if (call.path.endsWith("/v1/uploads")) {
                asked.countDown()
                gone.await(8, TimeUnit.SECONDS)
            }
            pc(call)
        }
        try {
            recorded()
            stage.tap("Parar")
            assertTrue(asked.await(8, TimeUnit.SECONDS))
            stage.back()
            stage.until("a tela fechar") { !stage.shows("Transcrevendo") }
        } finally {
            gone.countDown()
        }
        stage.until("a gravação sair da máquina") { server.posts("/v1/uploads/u1/cancel").isNotEmpty() }
        assertTrue(server.posts("/v1/message").isEmpty())
    }

    @Test
    fun `sem PC que transcreva, a tela não promete gravar`() {
        desk.transcribes = false
        stage.refresh()
        stage.tap("Falar", exact = true)
        give()
        assertFalse(stage.texts().toString(), stage.shows("Gravar"))
    }

    private companion object {
        val SOUND = ByteArray(2_000) { (it % 97).toByte() }
    }
}
