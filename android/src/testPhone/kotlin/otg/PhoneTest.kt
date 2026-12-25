package otg

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.AdaptiveIconDrawable
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.CancellationSignal
import android.os.Looper
import android.text.SpannableString
import android.view.View
import android.view.ViewGroup
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.test.core.app.ActivityScenario
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowChoreographer
import org.robolectric.shadows.ShadowLooper
import org.xmlpull.v1.XmlPullParser
import java.time.Duration
import java.util.concurrent.Executor

@RunWith(RobolectricTestRunner::class)
class PhoneTest {
    private val server = FakeServer()

    @Before
    fun start() {
        Otg.sealer = TestSealer
        AlertCenter.configure(context, enabled = false, live = false)
        // Cada teste é um processo novo: o anterior pode ter deixado o app recém-desbloqueado.
        OtgActivity::class.java.getDeclaredField("lastSeen").apply { isAccessible = true }.setLong(null, 0)
    }

    @After
    fun stop() = server.close()

    private fun secure(on: Boolean) = shadowOf(context.getSystemService(KeyguardManager::class.java)).setIsDeviceSecure(on)

    private fun open(intent: Intent = Intent(context, OtgActivity::class.java), look: (OtgActivity) -> Unit) = ActivityScenario.launch<OtgActivity>(intent).use { it.onActivity(look) }

    @Test
    fun `o manifesto declara o que o desbloqueio e o ditado exigem`() {
        val declared = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS).requestedPermissions!!.toSet()
        assertTrue(declared.containsAll(setOf("android.permission.USE_BIOMETRIC", "android.permission.RECORD_AUDIO", "android.permission.POST_NOTIFICATIONS")))
    }

    /** O Android recusando o pedido, como fazia quando faltava a permissão no manifesto. */
    @Implements(BiometricPrompt::class)
    class RefusingPrompt {
        @Implementation
        @Suppress("unused", "UNUSED_PARAMETER")
        fun authenticate(cancel: CancellationSignal, executor: Executor, callback: BiometricPrompt.AuthenticationCallback): Unit =
            throw SecurityException("Must have USE_BIOMETRIC permission")
    }

    @Test
    @Config(shadows = [RefusingPrompt::class])
    fun `desbloqueio que o sistema recusa mostra o motivo em vez de derrubar o app`() {
        secure(true)
        open { app ->
            app.unlock()
            assertEquals("O Android não abriu o desbloqueio. Tente de novo.", app.lockProblem)
            assertTrue("continua trancado", app.locked)
        }
    }

    @Test
    fun `sem PIN no aparelho o app não fica trancado para sempre`() {
        secure(true)
        ActivityScenario.launch(OtgActivity::class.java).use { scenario ->
            scenario.onActivity { assertTrue(it.locked) }
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED)
            secure(false)
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
            scenario.onActivity { assertFalse(it.locked) }
        }
    }

    @Test
    fun `WebView antiga ou ausente não abre o console`() {
        assertEquals(113, Console.version("Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Version/4.0 Chrome/113.0.5672.136 Mobile Safari/537.36"))
        assertEquals(0, Console.version("Dalvik/2.1.0"))
        vault().save(server.machine())
        open { app ->
            assertEquals(OtgActivity.Screen.CONSOLE, app.screen)
            assertNull(app.console)
        }
    }

    @Test
    fun `a recusa vista pelos avisos aparece na tela aberta`() {
        val machine = server.machine()
        vault().save(machine)
        open { app ->
            assertTrue(app.refused.isEmpty())
            AlertCenter.refused(context, machine)
            ShadowLooper.idleMainLooper()
            assertEquals(listOf("casa"), app.refused.toList())
            AlertCenter.back(context, machine)
            ShadowLooper.idleMainLooper()
            assertTrue(app.refused.isEmpty())
        }
    }

    /** O app como veio da loja: ninguém escolheu nada sobre avisos. */
    private fun fresh() = context.getSharedPreferences("sessionAlerts", 0).edit().clear().commit()

    private fun link(address: String) = Intent(context, OtgActivity::class.java).setAction(Intent.ACTION_VIEW).setData(Uri.parse(address))

    @Test
    fun `quem entra vê a escolha dos avisos, já ligados, e um link no meio não a pula`() {
        fresh()
        vault().save(server.machine())
        ActivityScenario.launch<OtgActivity>(link("otg://session/casa/s1")).use { scenario ->
            scenario.onActivity { app ->
                assertEquals("um login que caiu antes da escolha volta a ela", OtgActivity.Screen.ALERTS, app.screen)
                assertTrue(AlertCenter.enabled(context) && AlertCenter.live(context))
            }
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED)
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
            scenario.onActivity { assertEquals(OtgActivity.Screen.ALERTS, it.screen) }
        }
        // Fechado sem escolher: continua ligado e a pergunta volta.
        assertTrue(AlertCenter.enabled(context))
        open { app ->
            assertEquals(OtgActivity.Screen.ALERTS, app.screen)
            app.alerts(enabled = false, live = false)
            app.openConsole()
            assertEquals(OtgActivity.Screen.CONSOLE, app.screen)
        }
        assertFalse("desligado só porque o dono escolheu", AlertCenter.enabled(context))
        open { assertEquals(OtgActivity.Screen.CONSOLE, it.screen) }
    }

    @Test
    fun `o pedido de notificar interrompido por um link volta`() {
        shadowOf(manager).setNotificationsEnabled(false)
        try {
            ActivityScenario.launch(OtgActivity::class.java).use { scenario ->
                scenario.onActivity { app ->
                    app.alerts(enabled = true, live = true)
                    val first = shadowOf(app).lastRequestedPermission
                    // Sem dados: é como o Android cancela um pedido.
                    val method = Activity::class.java.declaredMethods.single { it.name == "dispatchRequestPermissionsResult" }.apply { isAccessible = true }
                    method.invoke(app, *listOf(first.requestCode, null, 0).take(method.parameterCount).toTypedArray())
                }
                scenario.moveToState(androidx.lifecycle.Lifecycle.State.STARTED)
                scenario.onActivity { asked = shadowOf(it).lastRequestedPermission }
                scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
                scenario.onActivity { assertTrue("pediu outra vez", shadowOf(it).lastRequestedPermission !== asked) }
            }
        } finally {
            shadowOf(manager).setNotificationsEnabled(true)
        }
    }

    private var asked: Any? = null

    @Test
    fun `a tela de avisos pede a permissão do Android sem esperar o Continuar, uma vez só`() {
        fresh()
        vault().save(server.machine())
        ActivityScenario.launch(OtgActivity::class.java).use { scenario ->
            scenario.onActivity { app ->
                assertEquals(OtgActivity.Screen.ALERTS, app.screen)
                nodes(app)
                val first = shadowOf(app).lastRequestedPermission
                // A tela diz "Já estão ligados": sem a permissão, o Android 13 ou mais novo não mostraria aviso nenhum a quem saísse dela.
                assertTrue("pediu ao abrir a tela", first?.requestedPermissions?.contains("android.permission.POST_NOTIFICATIONS") == true)
                asked = first
            }
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED)
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
            scenario.onActivity { app ->
                nodes(app)
                assertTrue("voltar ao app não pergunta de novo", shadowOf(app).lastRequestedPermission === asked)
            }
        }
    }

    @Test
    fun `sessão expirada leva ao login com o motivo`() {
        vault().saveAccount(Vault.Account(server.address, "vencida", listOf("casa"), false))
        server.answer = { FakeServer.status(401, "Sessão expirada. Entre de novo.") }
        ActivityScenario.launch(OtgActivity::class.java).use { scenario ->
            scenario.onActivity { app ->
                assertEquals(OtgActivity.Screen.CONSOLE, app.screen)
                app.expired("casa")
            }
            wait("o login abrir") {
                ShadowLooper.idleMainLooper()
                var shown = false
                scenario.onActivity { shown = it.screen == OtgActivity.Screen.LOGIN }
                shown
            }
            scenario.onActivity { assertEquals("Sessão expirada. Entre de novo." to server.address, it.error to it.server) }
        }
        val login = context.packageManager.resolveActivity(Intent(Intent.ACTION_VIEW, Uri.parse("otg://login")).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(context.packageName), 0)
        assertEquals("o relógio também chega lá", OtgActivity::class.java.name, login?.activityInfo?.name)
    }

    @Test
    fun `pareado com código, o quadro diz de que PC são os cards até o dono dispensar`() {
        vault().save(server.machine().copy(limited = true))
        open { app ->
            assertEquals("Casa", app.narrow)
            app.dismissNarrow()
            assertNull(app.narrow)
        }
        open { assertNull(it.narrow) }
        context.getSharedPreferences("app", 0).edit().clear().commit()
        vault().save(server.machine())
        open { assertNull("a da senha vê todos", it.narrow) }
    }

    private fun roots(view: View): List<ViewRootForTest> =
        if (view is ViewRootForTest) listOf(view) else (view as? ViewGroup)?.let { group -> (0 until group.childCount).flatMap { roots(group.getChildAt(it)) } }.orEmpty()

    private fun nodes(app: OtgActivity): List<SemanticsNode> {
        repeat(6) {
            Snapshot.sendApplyNotifications()
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
        }
        return roots(app.window.decorView).flatMap { it.semanticsOwner.getAllSemanticsNodes(mergingEnabled = false) }
    }

    private fun words(node: SemanticsNode) = node.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } + listOfNotNull(node.config.getOrNull(SemanticsProperties.EditableText)?.text)

    private fun texts(app: OtgActivity) = nodes(app).flatMap(::words)

    private fun tap(app: OtgActivity, text: String) = generateSequence(nodes(app).first { text in words(it) }) { it.parent }
        .firstNotNullOf { it.config.getOrNull(SemanticsActions.OnClick) }.action!!.invoke()

    private fun write(app: OtgActivity, label: String, text: String) {
        val all = nodes(app)
        val field = generateSequence(all.first { label in words(it) }) { it.parent }.firstOrNull { it.config.getOrNull(SemanticsActions.SetText) != null }
            ?: all.first { it.config.getOrNull(SemanticsActions.SetText) != null }
        field.config[SemanticsActions.SetText].action!!.invoke(AnnotatedString(text))
        nodes(app)
    }

    @Test
    fun `o servidor digitado sobrevive à senha errada e ao app reaberto`() {
        vault().server = "https://velho.test"
        server.answer = { FakeServer.status(401, "Senha incorreta.") }
        open { app ->
            // Sem um intervalo entre os quadros, o giro de espera prende a thread principal.
            ShadowChoreographer.setPaused(true)
            ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
            assertTrue(texts(app).toString(), texts(app).any { "velho.test" in it })
            tap(app, "Trocar")
            write(app, "Servidor", server.address)
            assertEquals("guardado antes de entrar", server.address, vault().server)
            write(app, "Senha do console", "errada")
            val secret = nodes(app).filter { node -> node.config.getOrNull(SemanticsActions.SetText) != null && "errada" in words(node) }
            assertTrue("o campo é de senha: o leitor de tela não a diz", secret.isNotEmpty() && secret.all { SemanticsProperties.Password in it.config })
            tap(app, "Entrar")
            wait("a recusa") {
                nodes(app)
                app.error == "Senha incorreta."
            }
            assertEquals("errada", server.posts("/v1/login").single().body.getString("password"))
        }
        ShadowChoreographer.setPaused(false)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1))
        open { app -> assertTrue(texts(app).toString(), texts(app).any { server.address in it }) }
    }

    @Test
    fun `o que o relógio recebe volta igual e a pergunta sobre ele é feita uma vez`() {
        val brief = Brief(Situation.QUESTION, "Conversa", "Qual banco usar?", null, Links.session("casa", "s-1"))
        assertEquals(brief, Brief.load(org.json.JSONObject(brief.save().toString())))
        assertEquals(40, Brief.load(brief.copy(percent = 40).save())!!.percent)
        assertTrue(Peer.undecided(context))
        Peer.share(context, false)
        assertFalse(Peer.undecided(context) || Peer.sharing(context))
    }

    @Test
    fun `cada atalho leva a uma tela do console ou do app`() {
        val shortcuts = context.resources.getXml(otg.project.R.xml.shortcuts)
        val android = "http://schemas.android.com/apk/res/android"
        val links = mutableListOf<Uri>()
        while (shortcuts.next() != XmlPullParser.END_DOCUMENT) {
            if (shortcuts.eventType != XmlPullParser.START_TAG) continue
            if (shortcuts.name == "intent") links += Uri.parse(shortcuts.getAttributeValue(android, "data"))
            // Um desenho solto some: o launcher põe o traço branco sobre fundo branco.
            if (shortcuts.name == "shortcut") assertTrue(context.getDrawable(shortcuts.getAttributeResourceValue(android, "icon", 0)) is AdaptiveIconDrawable)
        }
        assertEquals(listOf("#/nova", "#/sessoes", "#/kanban", null), links.map { Links.hash(it.scheme, it.host, it.pathSegments) })
        assertEquals("otg://settings", links.last().toString())
    }

    @Test
    fun `imagem, áudio, vídeo e PDF compartilhados por outro app chegam inteiros, um ou vários`() {
        val files = listOf("tela.png", "recado.mp3", "erro.mp4", "nota.pdf").map { Uri.parse("content://galeria.exemplo/$it") }
        for (file in files) {
            assertEquals(listOf(file), Shared.of(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, file)).files)
        }
        val several = Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(files)).putExtra(Intent.EXTRA_TEXT, "Veja")
        assertEquals(Shared(files, "Veja"), Shared.of(several))
    }

    @Test
    fun `texto com formatação compartilhado por outro app não se perde`() {
        val shared = Shared.of(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_SUBJECT, "Erro").putExtra(Intent.EXTRA_TEXT, SpannableString("ao abrir")))
        assertEquals("Erro\nao abrir", shared.text)
        assertNull(Shared.of(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, "  ")).text)
        assertEquals("https://a.b", Shared.of(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_SUBJECT, "https://a.b").putExtra(Intent.EXTRA_TEXT, "https://a.b")).text)
    }
}
