package otg

import android.app.Notification
import android.app.NotificationManager
import android.app.job.JobScheduler
import android.provider.Settings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class AlertCenterTest {
    @Before
    fun start() {
        AlertCenter.visible = false
        AlertCenter.page = ""
        AlertCenter.configure(context, enabled = false, live = false)
        AlertCenter.configure(context, enabled = true, live = false)
    }

    private fun event(row: org.json.JSONObject) = AlertCenter.event(context, casa, json("type" to "session", "at" to row.optLong("situationAt"), "session" to row))

    private fun pending(row: org.json.JSONObject) = AlertCenter.event(context, casa, json("type" to "pending", "pending" to row))

    private fun Notification.silent() = groupAlertBehavior == Notification.GROUP_ALERT_SUMMARY

    @Test
    fun `conclusão toca, PC fora do ar não, e o canal antigo sem som sai`() {
        val channels = manager.notificationChannels.associate { it.id to it.importance }
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channels["needs"])
        assertEquals(NotificationManager.IMPORTANCE_DEFAULT, channels["results"])
        assertEquals(NotificationManager.IMPORTANCE_DEFAULT, channels["finished"])
        assertEquals(NotificationManager.IMPORTANCE_LOW, channels["quiet"])
        assertNull(channels["done"])
        // Todo estado que a tabela manda tocar cai em um canal com som, e só eles.
        for (situation in Situation.entries.filter { it.needsYou || it in setOf(Situation.DONE, Situation.DELIVERED, Situation.INTERRUPTED) }) assertTrue(situation.sound)
    }

    @Test
    fun `o aviso usa o ícone e a cor do estado e não mostra nada na tela de bloqueio`() {
        for ((index, id) in listOf("done", "error", "blocked", "interrupted").withIndex()) {
            event(row("s$index", "working", 10))
            event(row("s$index", id, 20))
            val situation = Situation.of(id)!!
            val notice = shown().getValue("s/casa/s$index")
            assertEquals(situation.icon to situation.tone.light, notice.smallIcon.resId to notice.color)
            assertEquals(Notification.VISIBILITY_PRIVATE, notice.visibility)
            assertEquals("Project OTG", notice.publicVersion.title)
            assertTrue("Conversa" !in notice.publicVersion.text)
        }
    }

    private fun summary(): Notification? = manager.activeNotifications.firstOrNull { it.id == 41 }?.notification

    @Test
    fun `o resumo do grupo leva o estado mais grave, não toca e some quando sobra um`() {
        event(row("s1", "working", 10))
        event(row("s1", "done", 20))
        assertNull("um aviso só não precisa de resumo", summary())
        event(row("s2", "working", 10))
        event(row("s2", "error", 20))
        var group = summary()!!
        assertEquals(Situation.ERROR.icon to Situation.ERROR.tone.light, group.smallIcon.resId to group.color)
        assertEquals(listOf("2 avisos", "1 precisa de você", "needs"), listOf(group.title, group.text, group.channelId))
        assertTrue("é o resumo do grupo, não mais um aviso", group.flags and Notification.FLAG_GROUP_SUMMARY != 0)
        assertEquals("só os avisos tocam", Notification.GROUP_ALERT_CHILDREN, group.groupAlertBehavior)
        assertTrue(shown().values.all { it.group == group.group && it.groupAlertBehavior == Notification.GROUP_ALERT_CHILDREN })
        assertTrue("na tela de bloqueio, só o número", "Conversa" !in group.publicVersion.title + group.publicVersion.text)
        pending(question("q1", "s3"))
        group = summary()!!
        assertEquals(Situation.QUESTION.icon.takeIf { Situation.QUESTION.rank < Situation.ERROR.rank } ?: Situation.ERROR.icon, group.smallIcon.resId)
        assertEquals("2 precisam de você", group.text)
        // Voltaram a trabalhar: sobra a pergunta, e o resumo sai junto.
        event(row("s2", "working", 30))
        event(row("s1", "working", 30))
        assertEquals(setOf("p/casa/q1"), shown().keys)
        assertNull(summary())
    }

    @Test
    fun `dispensar, tocar e reiniciar o app mantêm o resumo certo`() {
        for (id in listOf("s1", "s2", "s3")) {
            event(row(id, "working", 10))
            event(row(id, "error", 20))
        }
        assertEquals("3 avisos", summary()!!.title)
        val gone = shown().getValue("s/casa/s1")
        manager.cancel("s/casa/s1", 1)
        ActionReceiver().onReceive(context, shadowOf(gone.deleteIntent).savedIntent)
        assertEquals("2 avisos", summary()!!.title)
        // Tocado, o aviso sai sem contar nada ao app: quem percebe é a próxima conferência.
        manager.cancel("s/casa/s2", 1)
        android.os.SystemClock.sleep(5_000)
        AlertCenter.tick(context)
        assertNull(summary())
        AlertCenter.configure(context, enabled = false, live = false)
        assertEquals(0, manager.activeNotifications.size)
    }

    @Test
    fun `avisos pendentes aparecem quando a permissão é concedida depois`() {
        shadowOf(manager).setNotificationsEnabled(false)
        LiveService.sync(context)
        pending(question("q1", "s1"))
        event(row("s2", "working", 10))
        event(row("s2", "error", 20))
        manager.cancelAll()
        shadowOf(manager).setNotificationsEnabled(true)
        LiveService.sync(context)
        assertEquals(setOf("p/casa/q1", "s/casa/s2"), shown().keys)
        assertTrue(shown().values.all { it.silent() })
    }

    @Test
    fun `atualizar o app e reiniciar o aparelho repõem o que ainda espera`() {
        pending(question("q1", "s1"))
        event(row("s2", "working", 10))
        event(row("s2", "done", 20))
        LiveService.sync(context)
        manager.cancelAll()
        shadowOf(context.packageManager).getInternalMutablePackageInfo(context.packageName).lastUpdateTime += 1000
        LiveService.sync(context)
        assertEquals("a conclusão já passou", setOf("p/casa/q1"), shown().keys)
        manager.cancelAll()
        Settings.Global.putInt(context.contentResolver, Settings.Global.BOOT_COUNT, 7)
        LiveService.sync(context)
        assertEquals(setOf("p/casa/q1"), shown().keys)
    }

    @Test
    fun `abrir o app não ressuscita a falha já tocada, mas repõe a pergunta perdida`() {
        LiveService.sync(context)
        pending(question("q1", "s1"))
        event(row("s2", "working", 10))
        event(row("s2", "error", 20))
        manager.cancelAll()
        LiveService.sync(context)
        assertEquals(setOf("p/casa/q1"), shown().keys)
        val before = shown().getValue("p/casa/q1")
        LiveService.sync(context)
        assertTrue("o que está na bandeja não é publicado de novo", before === shown().getValue("p/casa/q1"))
    }

    @Test
    fun `novo login relê o PC e avisa de novo o que espera`() {
        pending(question("q1", "s1"))
        val old = AlertCenter.cursors(context, "pc:casa abc")
        val other = AlertCenter.cursors(context, "pc:casa-2 abc")
        old.save(Cursor("e1", 9))
        other.save(Cursor("e1", 9))
        AlertCenter.forget(context, "casa")
        assertEquals(emptySet<String>(), shown().keys)
        assertNull("sem cursor o inventário é lido outra vez", old.load())
        assertNotNull(other.load())
        AlertCenter.inventory(context, casa, snapshot(100, listOf(row("s1", "question", 50)), listOf(question("q1", "s1"))))
        assertEquals(setOf("p/casa/q1"), shown().keys)
    }

    @Test
    fun `opções da pergunta viram botões e, quando são muitas, sugestões e botões no relógio`() {
        pending(question("q1", "s1", "Postgres", "SQLite"))
        assertEquals(listOf("Postgres", "SQLite", "Responder"), shown().getValue("p/casa/q1").actions.map { it.title })
        pending(question("q2", "s1", "Postgres", "SQLite", "MySQL"))
        val notice = shown().getValue("p/casa/q2")
        val reply = notice.actions.single()
        assertEquals(listOf("Postgres", "SQLite", "MySQL"), reply.remoteInputs.single().choices.toList())
        assertTrue("• MySQL" in notice.full)
        assertEquals(listOf("Postgres", "SQLite", "MySQL", "Responder"), Notification.WearableExtender(notice).actions.map { it.title })
        val values = Notification.WearableExtender(notice).actions.take(3).map { shadowOf(it.actionIntent).savedIntent.getStringExtra("value") }
        assertEquals(listOf("Postgres", "SQLite", "MySQL"), values)
    }

    @Test
    fun `pergunta fica na bandeja quando tocada e conclusão sai`() {
        pending(question("q1", "s1"))
        event(row("s2", "working", 10))
        event(row("s2", "done", 20))
        assertEquals(0, shown().getValue("p/casa/q1").flags and Notification.FLAG_AUTO_CANCEL)
        assertTrue(shown().getValue("s/casa/s2").flags and Notification.FLAG_AUTO_CANCEL != 0)
    }

    @Test
    fun `com o app aberto só a conclusão fica calada`() {
        AlertCenter.visible = true
        event(row("s1", "working", 10))
        event(row("s1", "done", 20))
        event(row("s2", "working", 10))
        event(row("s2", "error", 20))
        assertEquals(setOf("s/casa/s2"), shown().keys)
    }

    @Test
    fun `pedido da conversa que está na tela não toca por cima dela`() {
        AlertCenter.page = "/sessao/casa/s1"
        AlertCenter.visible = true
        pending(question("q1", "s1"))
        pending(question("q2", "s2"))
        assertEquals("fica na bandeja, sem tocar", true, shown().getValue("p/casa/q1").silent())
        assertEquals("a de outra conversa toca", false, shown().getValue("p/casa/q2").silent())
        AlertCenter.visible = false
        pending(question("q3", "s1"))
        assertEquals("com o app fechado toca", false, shown().getValue("p/casa/q3").silent())
    }

    @Test
    fun `a tela fica sabendo da credencial recusada na hora`() {
        assertEquals(emptySet<String>(), AlertCenter.refusals.value)
        AlertCenter.refused(context, casa)
        assertEquals(setOf("casa"), AlertCenter.refusals.value)
        AlertCenter.back(context, casa)
        assertEquals(emptySet<String>(), AlertCenter.refusals.value)
        assertEquals(emptySet<String>(), shown().keys)
    }

    @Test
    fun `R110 o aviso da sessão vencida sai sozinho quando outra credencial do aparelho assume`() {
        val server = FakeServer()
        server.answer = { call -> if (call.token == "boa") FakeServer.ok() else FakeServer.status(401) }
        val vault = vault()
        vault.save(server.machine("casa", "boa"))
        vault.saveAccount(Vault.Account(server.address, "vencida", listOf("notebook"), false))
        AlertCenter.refused(context, vault.machine("notebook")!!)
        assertEquals(setOf("conta"), AlertCenter.refusals.value)
        assertTrue(AlertCenter.complete(context, Api(vault)).renewed)
        assertEquals(emptySet<String>(), AlertCenter.refusals.value)
        assertEquals(emptySet<String>(), shown().keys)
        server.close()
    }

    @Test
    fun `abrir o app volta a agendar a verificação apagada pela parada forçada`() {
        val scheduler = context.getSystemService(JobScheduler::class.java)
        assertEquals(1, scheduler.allPendingJobs.size)
        scheduler.cancelAll()
        LiveService.sync(context)
        assertEquals(1, scheduler.allPendingJobs.size)
        AlertCenter.configure(context, enabled = false, live = false)
        assertEquals(0, scheduler.allPendingJobs.size)
    }

    @Test
    fun `avisos desligados não mostram nada, mas a contagem segue certa`() {
        AlertCenter.configure(context, enabled = false, live = false)
        pending(question("q1", "s1"))
        assertEquals(emptySet<String>(), shown().keys)
        assertEquals(1, AlertCenter.counts(context).needs)
        AlertCenter.configure(context, enabled = true, live = false)
    }
}
