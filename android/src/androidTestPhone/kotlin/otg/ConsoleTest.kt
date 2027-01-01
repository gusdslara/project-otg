package otg

import android.content.Intent
import android.content.pm.ActivityInfo
import android.net.Uri
import android.os.Build
import android.view.WindowManager
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/**
 * O app de verdade, com a WebView do aparelho e uma página mínima no lugar do console. Só em emulador: troca o PIN, o
 * reconhecedor de voz e as credenciais guardadas.
 */
@RunWith(AndroidJUnit4::class)
class ConsoleTest {
    private val test = InstrumentationRegistry.getInstrumentation()
    private val context = test.targetContext
    private val vault = Otg.api(context).vault

    @Volatile private var failing = false
    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = when {
                failing -> MockResponse(code = 502)
                request.target.startsWith("/?") -> MockResponse(headers = okhttp3.Headers.headersOf("Content-Type", "text/html"), body = PAGE)
                else -> MockResponse(code = 404, body = "{}")
            }
        }
    }

    @Before
    fun start() {
        assumeTrue("só em emulador", Build.HARDWARE in setOf("ranchu", "goldfish"))
        shell("locksettings clear --old $PIN")
        shell("cmd uimode night no")
        clean()
        AlertCenter.configure(context, enabled = false, live = false)
        server.start()
        vault.save(Machine("casa", "Casa", "http://localhost:" + server.port, token = "token-casa"))
    }

    @After
    fun stop() {
        shell("locksettings clear --old $PIN")
        clean()
        server.close()
    }

    private fun clean() = vault.machines().forEach { vault.forget(it.id) }

    private fun shell(command: String): String =
        android.os.ParcelFileDescriptor.AutoCloseInputStream(test.uiAutomation.executeShellCommand(command)).bufferedReader().use { it.readText() }.trim()

    /** O app aberto como o sistema abre. O ActivityScenario não serve: ele se perde quando a tela troca o próprio Intent, como esta faz. */
    private inner class App(intent: Intent) : AutoCloseable {
        private val activity = test.startActivitySync(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as OtgActivity

        fun <T> read(look: (OtgActivity) -> T): T {
            val result = CompletableFuture<T>()
            test.runOnMainSync { result.complete(look(activity)) }
            return result.get(5, TimeUnit.SECONDS)
        }

        fun page(script: String): String {
            val result = CompletableFuture<String>()
            read { it.console?.view?.evaluateJavascript(script, result::complete) ?: result.complete("") }
            return result.get(5, TimeUnit.SECONDS)
        }

        fun ready() = until("console aberto") { read { it.page } == OtgActivity.Page.READY }

        override fun close() = read { it.finish() }
    }

    private fun open(intent: Intent = Intent(context, OtgActivity::class.java)) = App(intent)

    private fun until(what: String, seconds: Long = 20, ready: () -> Boolean) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds)
        while (!ready()) {
            check(System.nanoTime() < end) { "Tempo esgotado: $what" }
            Thread.sleep(100)
        }
    }

    @Test
    fun a_pagina_ocupa_a_tela_em_pe_deitada_e_com_100dvh_certo() {
        open().use { app ->
            app.ready()
            for (side in listOf(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)) {
                app.read { it.requestedOrientation = side }
                val wide = side == ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
                until("girar") { app.page("innerWidth > innerHeight") == wide.toString() }
                until("100dvh igual à altura da tela") { app.page("document.getElementById('root').offsetHeight === innerHeight && innerHeight > 250") == "true" }
                val (view, window) = app.read { it.console!!.view.height to it.window.decorView.height }
                assertTrue("a página ($view) enche a janela ($window)", view > window * 0.8)
            }
        }
    }

    private fun dictated(service: String, last: String, stopAfter: String? = null): String {
        test.uiAutomation.grantRuntimePermission(context.packageName, "android.permission.RECORD_AUDIO")
        // O serviço de voz de mentira mora no APK de teste: sem o microfone liberado também para ele, o Android responde "sem permissão" no lugar dele.
        test.uiAutomation.grantRuntimePermission(test.context.packageName, "android.permission.RECORD_AUDIO")
        val before = shell("settings get secure voice_recognition_service")
        shell("settings put secure voice_recognition_service ${test.context.packageName}/otg.$service")
        try {
            open().use { app ->
                app.ready()
                app.page("OtgNative.dictate('m-1')")
                stopAfter?.let { heard ->
                    until(heard) { heard in app.page("said.join('|')") }
                    app.page("OtgNative.stopDictation('m-1')")
                }
                until("m-1 $last") { "m-1 $last" in app.page("said.join('|')") }
                return app.page("said.join('|')").trim('"')
            }
        } finally {
            if (before == "null") shell("settings delete secure voice_recognition_service") else shell("settings put secure voice_recognition_service $before")
        }
    }

    @Test
    fun o_ditado_chega_a_pagina_aos_poucos_e_inteiro() = assertEquals(
        "m-1 listening |m-1 partial rode os testes|m-1 partial rode os testes de novo pt-BR|m-1 final rode os testes de novo pt-BR", dictated("FakeSpeech", "final", stopAfter = "de novo"),
    )

    @Test
    fun servico_de_voz_que_nunca_responde_deixa_a_pagina_gravar() = assertEquals(
        "m-1 listening |m-1 unavailable O reconhecimento de voz deste aparelho não respondeu. Confira o serviço de voz nos ajustes do Android.",
        dictated("MuteSpeech", "unavailable"),
    )

    @Test
    fun o_que_outro_app_compartilha_chega_com_arquivo_e_texto() {
        val send = Intent(context, OtgActivity::class.java).setAction(Intent.ACTION_SEND).setType("image/png")
            .putExtra(Intent.EXTRA_STREAM, Uri.parse("content://galeria.de.teste/erro")).putExtra(Intent.EXTRA_TEXT, "Veja este erro")
        open(send).use { app ->
            app.ready()
            until("o compartilhamento") { app.page("shared") != "\"\"" }
            assertEquals("\"erro.png image/png 1234 Veja este erro\"", app.page("shared"))
        }
    }

    @Test
    fun abrir_a_conversa_que_ja_esta_na_tela_nao_a_monta_de_novo() {
        val link = Intent(Intent.ACTION_VIEW, Uri.parse(Links.session("casa", "s1")), context, OtgActivity::class.java)
        open(link).use { app ->
            app.ready()
            until("a conversa") { app.page("location.hash") == "\"#/s/casa/s1\"" }
            app.page("window.opened = []; window.otgOpen = hash => opened.push(hash)")
            app.read { it.console!!.open(Links.hash("otg", "session", listOf("casa", "s1"))!!) }
            app.read { it.console!!.open("#/kanban") }
            until("a outra tela") { app.page("opened.length") == "1" }
            assertEquals("só a tela diferente navega", "\"#/kanban\"", app.page("opened.join()"))
        }
    }

    @Test
    fun o_rascunho_volta_depois_de_o_sistema_encerrar_o_app() {
        val drafts = context.getSharedPreferences("drafts", android.content.Context.MODE_PRIVATE)
        open().use { app ->
            app.ready()
            app.page("sessionStorage.setItem('otg.draft.casa.s1', 'texto \"com\" aspas e \\\\ barra'); document.getElementById('root').dispatchEvent(new Event('input', { bubbles: true }))")
            until("a cópia no app") { drafts.all.values.any { "com" in it.toString() } }
        }
        // Outra tela é outra página, com a sessão vazia: como depois de o processo morrer.
        open().use { app ->
            app.ready()
            assertEquals("\"texto \\\"com\\\" aspas e \\\\ barra\"", app.page("sessionStorage.getItem('otg.draft.casa.s1')"))
            app.page("sessionStorage.removeItem('otg.draft.casa.s1'); document.getElementById('root').dispatchEvent(new Event('input', { bubbles: true }))")
            until("enviado, some da cópia") { drafts.all.values.none { "com" in it.toString() } }
        }
    }

    @Test
    fun o_tema_escolhido_no_console_vale_para_as_barras() {
        assumeTrue(Build.VERSION.SDK_INT >= 31)
        try {
            open().use { app ->
                app.ready()
                fun dark() = app.read { it.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK == android.content.res.Configuration.UI_MODE_NIGHT_YES }
                assertFalse(dark())
                app.page("document.documentElement.dataset.theme = 'dark'")
                until("as barras escuras") { dark() }
                app.page("document.documentElement.dataset.theme = 'light'")
                until("as barras claras") { !dark() }
            }
        } finally {
            context.getSystemService(android.app.UiModeManager::class.java).setApplicationNightMode(android.app.UiModeManager.MODE_NIGHT_AUTO)
        }
    }

    @Test
    fun sem_servidor_a_tela_se_recupera_sozinha_no_mesmo_lugar() {
        failing = true
        open(Intent(Intent.ACTION_VIEW, Uri.parse(Links.card("c-1")), context, OtgActivity::class.java)).use { app ->
            until("aviso de falta de conexão") { app.read { it.page } == OtgActivity.Page.OFFLINE }
            assertEquals("O servidor respondeu com o erro 502.", app.read { it.trouble })
            failing = false
            app.ready()
            assertEquals("\"#/kanban/c-1\"", app.page("location.hash"))
        }
    }

    @Test
    fun com_PIN_o_app_abre_trancado_e_o_PIN_libera() {
        assertTrue(shell("locksettings set-pin $PIN").contains("Pin set"))
        open().use { app ->
            assertTrue(app.read { it.locked })
            assertEquals(null, app.read { it.lockProblem })
            until("o pedido do PIN") { shell("dumpsys window displays").contains(Regex("mCurrentFocus=.*(BiometricPrompt|AuthContainer|Confirm|Credential)")) }
            Thread.sleep(1500)
            shell("input text $PIN")
            shell("input keyevent ENTER")
            until("desbloquear") { !app.read { it.locked } }
            app.ready()
            assertEquals("com o bloqueio ligado a captura de tela continua livre", 0, app.read { it.window.attributes.flags } and WindowManager.LayoutParams.FLAG_SECURE)
            shell("input keyevent HOME")
            until("sair da frente") { app.read { it.lifecycle.currentState } == Lifecycle.State.CREATED }
            context.startActivity(Intent(context, OtgActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            until("voltar") { app.read { it.lifecycle.currentState } == Lifecycle.State.RESUMED }
            assertFalse("voltar em menos de 5 minutos não pede de novo", app.read { it.locked })
        }
    }

    private companion object {
        const val PIN = "1234"

        /** O que o console faz com a ponte, e nada mais. */
        const val PAGE = """<!doctype html><meta name="viewport" content="width=device-width"><style>*{margin:0}#root{height:100dvh}</style><div id="root"></div>
            <script>
              var said = [], shared = ''
              window.otgDictation = e => said.push([e.id, e.state, e.text].join(' '))
              window.otgShare = (files, text) => { shared = files.map(f => [f.name, f.type, f.size].join(' ')) + ' ' + text }
            </script>"""
    }
}
