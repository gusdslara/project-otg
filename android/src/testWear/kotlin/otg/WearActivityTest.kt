package otg

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Looper
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowChoreographer
import java.time.Duration

/** O pedido de notificar no primeiro login: um link no meio dele não pode deixar o relógio sem avisos. */
@RunWith(RobolectricTestRunner::class)
class WearActivityTest {
    private val screen by lazy { Robolectric.buildActivity(OtgActivity::class.java) }
    private val activity get() = screen.get()

    @Before
    fun start() {
        // Sem um intervalo entre os quadros, o giro de carregamento prende a thread principal.
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        revive()
        Otg.sealer = TestSealer
        shadowOf(manager).setNotificationsEnabled(false)
        AlertCenter.configure(context, enabled = true, live = false)
        screen.setup()
    }

    @After
    fun stop() {
        screen.pause().stop().destroy()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500))
        shadowOf(manager).setNotificationsEnabled(true)
        AlertCenter.configure(context, enabled = false, live = false)
    }

    private fun model() = OtgActivity::class.java.getDeclaredMethod("getModel").apply { isAccessible = true }.invoke(activity) as WearModel

    private val asked get() = shadowOf(activity).lastRequestedPermission

    /** A resposta pelo caminho do Android, que só então aceita outro pedido. Sem nenhuma, ele cancelou o pedido. */
    private fun answer(vararg grants: Int) = asked.let { request ->
        val data = if (grants.isEmpty()) null else Intent().putExtra("android.content.pm.extra.REQUEST_PERMISSIONS_NAMES", request.requestedPermissions).putExtra("android.content.pm.extra.REQUEST_PERMISSIONS_RESULTS", grants)
        val method = Activity::class.java.declaredMethods.single { it.name == "dispatchRequestPermissionsResult" }.apply { isAccessible = true }
        method.invoke(activity, *listOf(request.requestCode, data, 0).take(method.parameterCount).toTypedArray())
    }

    @Test
    fun `link que chega durante o pedido faz o relógio pedir de novo`() {
        assertEquals(Manifest.permission.POST_NOTIFICATIONS, asked.requestedPermissions.single())
        screen.newIntent(Intent(Intent.ACTION_VIEW, Uri.parse("otg://kanban")))
        val first = asked
        // O Android cancela o pedido devolvendo listas vazias.
        answer()
        assertTrue("os avisos continuam ligados", AlertCenter.enabled(context))
        screen.pause().resume()
        assertTrue("pediu outra vez", asked !== first)
        answer(PackageManager.PERMISSION_DENIED)
        val second = asked
        screen.pause().resume()
        assertTrue("respondido, não insiste", asked === second)
    }

    private fun until(what: String, test: () -> Boolean) = wait(what) {
        androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
        test()
    }

    @Test
    fun `tocar no aviso abre direto a conversa ou o card dele`() = FakeServer().use { server ->
        Desk(server)
        vault().save(server.machine())
        // A primeira leitura pode ter visto o relógio ainda sem máquina.
        until("a primeira leitura") { model().state.value.fresh }
        WearModel.nudge()
        until("a máquina ser lido") { model().state.value.machines.isNotEmpty() }
        fun touch(link: String) {
            val alert = Alert("s/casa/s1", Channel.DONE, "Casa · Concluída", "Corrigir o login", "", link)
            screen.newIntent(shadowOf(AlertCenter.build(context, alert).contentIntent).savedIntent)
        }
        touch(Links.session("casa", "s1"))
        until("a conversa abrir") { model().state.value.chat?.id == "s1" }
        touch(Links.card("c1"))
        until("o card abrir") { model().state.value.cardId == "c1" }
    }

    @Test
    fun `o pedido interrompido volta também com o app reaberto`() {
        answer()
        assertFalse(context.getSharedPreferences("glance", 0).getBoolean("askedNotice", false))
        screen.pause().resume()
        // Outro pedido por cima do que está na tela não conta como interrupção.
        activity.runOnUiThread { model().permit(false) }
        answer(PackageManager.PERMISSION_DENIED)
        assertTrue(context.getSharedPreferences("glance", 0).getBoolean("askedNotice", false))
        val again = Robolectric.buildActivity(OtgActivity::class.java).setup()
        assertNull(shadowOf(again.get()).lastRequestedPermission)
        again.pause().stop().destroy()
    }
}
