package otg

import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.AdaptiveIconDrawable
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.CancellationSignal
import android.text.SpannableString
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
import org.robolectric.shadows.ShadowLooper
import org.xmlpull.v1.XmlPullParser
import java.util.concurrent.Executor

@RunWith(RobolectricTestRunner::class)
class PhoneTest {
    private val server = FakeServer()

    @Before
    fun start() {
        Otg.sealer = TestSealer
        AlertCenter.configure(context, enabled = false, live = false)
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
    fun `texto com formatação compartilhado por outro app não se perde`() {
        val shared = Shared.of(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_SUBJECT, "Erro").putExtra(Intent.EXTRA_TEXT, SpannableString("ao abrir")))
        assertEquals("Erro\nao abrir", shared.text)
        assertNull(Shared.of(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, "  ")).text)
        assertEquals("https://a.b", Shared.of(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_SUBJECT, "https://a.b").putExtra(Intent.EXTRA_TEXT, "https://a.b")).text)
    }
}
