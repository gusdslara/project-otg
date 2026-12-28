package otg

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

/** O bloco, a complicação e os avisos imediatos: o que dizem e quando ligam. */
@RunWith(RobolectricTestRunner::class)
class GlanceTest {
    private val urgent = Brief(Situation.QUESTION, "Corrigir o login", "Qual banco usar?", null, Links.session("casa", "s1"))
    private val active = Brief(Situation.WORKING, "#5 Fila de mensagens", "Rodando os testes", 62, Links.card("c5"))
    private val now = 1_700_000_000_000

    @Before
    fun clean() {
        AlertCenter.visible = false
        Peer.setImmediate(context, true)
    }

    @After
    fun alone() {
        AlertCenter.configure(context, enabled = false, live = false)
        Peer.covered(context, false)
    }

    @Test
    fun `o bloco diz o mais urgente, o andamento do que roda e leva à resposta`() {
        val counts = Counts(2, 1, urgent, active)
        assertEquals("2 esperam você", Glance.title(counts, now))
        assertEquals("2 esperam", Glance.title(counts, now, small = true))
        assertEquals(listOf(Glance.Row(Situation.QUESTION.short, Situation.QUESTION.tone, true, Situation.QUESTION), Glance.Row("Corrigir o login"), Glance.Row("62% · #5 Fila de mensagens")), Glance.rows(counts, now, now))
        assertEquals("Responder" to Glance.NEEDS, Glance.door(counts))
        assertEquals("Abrir" to Glance.NEEDS, Glance.door(counts, small = true))
        assertEquals("não há o que responder em um card para publicar", "Abrir" to Glance.NEEDS, Glance.door(Counts(1, 0, urgent.copy(situation = Situation.PUBLISH))))
    }

    @Test
    fun `o relógio recebe o ícone de cada estado na versão que o bloco pede`() {
        Peer.store(context, Counts(2, 1, urgent, active), now)
        val tile = org.robolectric.Robolectric.buildService(OtgTile::class.java).create().get()
        fun ask(name: String, request: Any) = OtgTile::class.java.getDeclaredMethod(name, request.javaClass).apply { isAccessible = true }.invoke(tile, request).let { (it as com.google.common.util.concurrent.ListenableFuture<*>).get() }
        val device = androidx.wear.protolayout.DeviceParametersBuilders.DeviceParameters.Builder().setScreenWidthDp(227).setScreenHeightDp(227).setScreenDensity(2f).build()
        val shown = ask("onTileRequest", androidx.wear.tiles.RequestBuilders.TileRequest.Builder().setDeviceConfiguration(device).build()) as androidx.wear.tiles.TileBuilders.Tile
        val icons = ask("onTileResourcesRequest", androidx.wear.tiles.RequestBuilders.ResourcesRequest.Builder().setVersion(shown.resourcesVersion).build()) as androidx.wear.protolayout.ResourceBuilders.Resources
        assertEquals(shown.resourcesVersion, icons.version)
        assertEquals(Situation.entries.associate { it.id to it.icon }, icons.idToImageMapping.mapValues { it.value.androidResourceByResId?.resourceId })
        assertTrue("o ícone está no desenho", String(shown.tileTimeline!!.timelineEntries.single().layout!!.toByteArray(), Charsets.ISO_8859_1).contains(Situation.QUESTION.id))
    }

    @Test
    fun `sem ninguém esperando, o bloco mostra o trabalho com a porcentagem e oferece falar`() {
        val counts = Counts(0, 2, null, active)
        assertEquals("Nada espera você", Glance.title(counts, now))
        assertEquals(listOf(Glance.Row("62% · #5 Fila de mensagens", Tone.BUSY, true, Situation.WORKING), Glance.Row("Rodando os testes")), Glance.rows(counts, now, now))
        assertEquals("Falar" to Glance.SPEAK, Glance.door(counts))
        assertEquals("Tudo parado", Glance.title(Counts(0, 0), now))
        assertEquals(listOf(Glance.Row("3 rodando")), Glance.rows(Counts(0, 3), now, now))
    }

    @Test
    fun `número velho avisa que é velho, sem empurrar nada para trás do botão`() {
        val counts = Counts(2, 1, urgent, active)
        assertEquals("Project OTG", Glance.title(counts, 0))
        val rows = Glance.rows(counts, now - 3 * 3_600_000, now)
        assertEquals(3, rows.size)
        assertTrue(rows.last().text.startsWith("Visto às "))
        assertEquals("Sem notícias desde ontem", Glance.stale(now - 30 * 3_600_000L, now))
        assertNull(Glance.stale(now - 60_000, now))
    }

    @Test
    fun `a complicação diz quantos esperam ou o andamento do que roda`() {
        assertEquals("2" to "esperam", Glance.short(Counts(2, 1, urgent, active)))
        assertEquals("1" to "espera", Glance.short(Counts(1, 0, urgent)))
        assertEquals("62%" to "rodando", Glance.short(Counts(0, 1, null, active)))
        assertEquals("3" to "rodando", Glance.short(Counts(0, 3)))
        assertEquals("0" to "esperam", Glance.short(Counts(0, 0)))
        assertEquals(Situation.QUESTION.short + ": Corrigir o login", Glance.long(Counts(2, 1, urgent, active)))
        assertEquals("62% · #5 Fila de mensagens", Glance.long(Counts(0, 1, null, active)))
        assertEquals("o ícone acompanha o número", listOf(Situation.QUESTION, Situation.WORKING, null), listOf(Counts(2, 1, urgent, active), Counts(0, 1, null, active), Counts(0, 0)).map(Glance::sign))
        assertEquals(62, Glance.percent(Counts(0, 1, null, active)))
        assertEquals(0, Glance.percent(Counts(0, 0, null, active)))
    }

    @Test
    fun `no trabalho de um card, o bloco e a complicação dão o percentual do card e as tarefas por escrito`() {
        val counts = Counts(0, 1, null, active.copy(percent = 40, tasks = "5 de 8 tarefas"))
        assertEquals(listOf(Glance.Row("40% · #5 Fila de mensagens", Tone.BUSY, true, Situation.WORKING), Glance.Row("5 de 8 tarefas · Rodando os testes")), Glance.rows(counts, now, now))
        assertEquals("5 de 8 tarefas", Glance.above(counts))
        assertEquals("quem espera vem antes", "2 esperam, 1 rodando", Glance.above(counts.copy(needs = 2, urgent = urgent)))
        assertEquals("o número de uma tarefa a mais não é aviso novo", true, counts.alike(counts.copy(active = counts.active!!.copy(tasks = "6 de 8 tarefas"))))
    }

    @Test
    fun `o que o app grava é o que o bloco lê, e com o app aberto os avisos não trocam a contagem dele`() {
        Peer.store(context, Counts(2, 1, urgent, active), now)
        assertEquals(Counts(2, 1, urgent, active) to now, Peer.glance(context))
        AlertCenter.visible = true
        Peer.publish(context, Counts(0, 0))
        assertEquals(2, Peer.glance(context).first.needs)
        AlertCenter.visible = false
        Peer.publish(context, Counts(1, 0, urgent))
        assertEquals(Counts(1, 0, urgent), Peer.glance(context).first)
    }

    @Test
    fun `sem o celular, a conexão contínua fica ligada mesmo com tudo parado`() {
        AlertCenter.configure(context, enabled = true, live = false)
        // Quem contaria que um trabalho começou na máquina é a própria conexão: desligada por não haver nada, ela não ligaria mais.
        Peer.store(context, Counts(0, 0), now)
        Peer.covered(context, false)
        assertTrue(Peer.alone)
        Peer.review(context) { false }
        assertFalse("só pelo celular não há com quem manter conexão", AlertCenter.live(context))
        Peer.review(context) { true }
        assertTrue("sozinho e com credencial própria", AlertCenter.live(context))
        Peer.covered(context, true)
        assertFalse("o celular voltou: ele avisa", AlertCenter.live(context))
        assertFalse(Peer.shouldNotify(context))
    }

    @Test
    fun `se o sistema não deixou a conexão subir, a próxima conferência tenta de novo`() {
        AlertCenter.configure(context, enabled = true, live = false)
        Peer.covered(context, false)
        Peer.review(context) { true }
        val app = shadowOf(context as android.app.Application)
        while (app.nextStartedService != null) Unit
        assertFalse("o serviço não está de pé", LiveService.running)
        Peer.review(context) { true }
        assertEquals(LiveService::class.java.name, app.nextStartedService?.component?.className)
    }

    @Test
    fun `abrir o app não derruba a conexão enquanto ainda procura o celular`() {
        AlertCenter.configure(context, enabled = true, live = false)
        Peer.covered(context, false)
        Peer.review(context) { true }
        assertTrue(AlertCenter.live(context))
        // Processo novo: ainda não perguntou quem está por perto.
        org.robolectric.util.ReflectionHelpers.setStaticField(Peer::class.java, "covered", null)
        Peer.review(context) { true }
        assertTrue("sem saber, fica como estava", AlertCenter.live(context))
        file().edit().putBoolean("immediate", false).commit()
        Peer.review(context) { true }
        assertFalse("mas o dono manda desligar a qualquer hora", AlertCenter.live(context))
        file().edit().putBoolean("immediate", true).commit()
        Peer.review(context) { true }
        assertFalse(AlertCenter.live(context))
        Peer.covered(context, true)
        assertFalse(AlertCenter.live(context))
    }

    private fun file() = context.getSharedPreferences("glance", android.content.Context.MODE_PRIVATE)

    @Test
    fun `com o app fechado o sistema recusa a conexão, e um alarme a liga em seguida`() {
        AlertCenter.configure(context, enabled = true, live = true)
        org.robolectric.shadows.ShadowAlarmManager.setCanScheduleExactAlarms(true)
        val app = shadowOf(context as android.app.Application)
        val alarms = shadowOf(context.getSystemService(android.app.AlarmManager::class.java))
        while (app.nextStartedService != null) Unit
        LiveService.insist(context)
        assertNull("o sistema aceitou: não precisa de alarme", alarms.peekNextScheduledAlarm())
        while (app.nextStartedService != null) Unit
        val closed = object : android.content.ContextWrapper(context) {
            override fun startForegroundService(service: android.content.Intent) = throw IllegalStateException("em segundo plano")
        }
        LiveService.insist(closed)
        assertNull(app.nextStartedService)
        val sent = shadowOf(alarms.nextScheduledAlarm!!.operation).savedIntent
        assertEquals(StartReceiver::class.java.name, sent.component?.className)
        StartReceiver().onReceive(context, sent)
        assertEquals(LiveService::class.java.name, app.nextStartedService?.component?.className)
        // Recusado também no alarme, espera a próxima conferência em vez de insistir sem fim.
        StartReceiver().onReceive(closed, sent)
        assertNull(alarms.peekNextScheduledAlarm())
    }

    @Test
    fun `conferir os aparelhos e receber avisos ao mesmo tempo nunca trava`() {
        Otg.sealer = TestSealer
        vault().save(casa)
        AlertCenter.configure(context, enabled = true, live = false)
        val pool = java.util.concurrent.Executors.newFixedThreadPool(8) { Thread(it).apply { isDaemon = true } }
        val works = listOf<(Int) -> Unit>(
            { Peer.covered(context, it % 2 == 0) }, { Peer.setImmediate(context, it % 3 != 0) }, { AlertCenter.tick(context) },
            { AlertCenter.event(context, casa, json("type" to "session", "at" to it, "session" to row("s$it", if (it % 2 == 0) "working" else "error", it.toLong()))) },
            { Peer.review(context) }, { AlertCenter.counts(context) }, { AlertCenter.configure(context, enabled = true, live = it % 2 == 0) }, { Peer.publish(context, Counts(it, 0)) },
        )
        val done = works.map { work -> pool.submit { repeat(150) { work(it) } } }
        try {
            for (item in done) item.get(40, java.util.concurrent.TimeUnit.SECONDS)
        } finally {
            pool.shutdownNow()
        }
    }

    private fun complication(type: androidx.wear.watchface.complications.data.ComplicationType): androidx.wear.watchface.complications.data.ComplicationData {
        val source = org.robolectric.Robolectric.buildService(OtgComplication::class.java).create().get()
        var given: androidx.wear.watchface.complications.data.ComplicationData? = null
        source.onComplicationRequest(
            androidx.wear.watchface.complications.datasource.ComplicationRequest(1, type, false),
            object : androidx.wear.watchface.complications.datasource.ComplicationDataSourceService.ComplicationRequestListener {
                override fun onComplicationData(complicationData: androidx.wear.watchface.complications.data.ComplicationData?) {
                    given = complicationData
                }
            },
        )
        return given!!
    }

    private fun androidx.wear.watchface.complications.data.ComplicationText?.said() = this!!.getTextAt(context.resources, java.time.Instant.ofEpochMilli(now)).toString()

    @Test
    fun `o mostrador recebe na complicação quantos esperam, e o toque leva ao que espera`() {
        Peer.store(context, Counts(2, 1, urgent, active), now)
        val short = complication(androidx.wear.watchface.complications.data.ComplicationType.SHORT_TEXT) as androidx.wear.watchface.complications.data.ShortTextComplicationData
        assertEquals("2" to "esperam", short.text.said() to short.title.said())
        assertEquals(Situation.QUESTION.icon, short.monochromaticImage!!.image.resId)
        assertEquals(Glance.NEEDS, shadowOf(short.tapAction).savedIntent.getStringExtra("link"))
        val long = complication(androidx.wear.watchface.complications.data.ComplicationType.LONG_TEXT) as androidx.wear.watchface.complications.data.LongTextComplicationData
        assertEquals("Pergunta: Corrigir o login", long.text.said())
        Peer.store(context, Counts(0, 1, null, active), now)
        val ring = complication(androidx.wear.watchface.complications.data.ComplicationType.RANGED_VALUE) as androidx.wear.watchface.complications.data.RangedValueComplicationData
        assertEquals("62%" to 62f, ring.text.said() to ring.value)
    }

    private val ends = listOf("done", "error", "blocked", "interrupted")

    /** A máquina antes e depois de cada conversa parar por um motivo diferente. */
    private val before = snapshot(10, ends.map { row(it, "working", 10) } + row("s9", "working", 10))
    private val after = snapshot(30, ends.map { row(it, it, 20) } + row("s9", "question", 20), listOf(question("q1", "s9", "Sim", "Não")))

    @Test
    fun `longe do celular, o relógio avisa uma vez quando a IA conclui, pergunta, fica impedida, é interrompida ou falha`() {
        Otg.sealer = TestSealer
        AlertCenter.configure(context, enabled = true, live = false)
        Peer.covered(context, false)
        AlertCenter.inventory(context, casa, before)
        assertEquals("trabalhando não avisa", emptySet<String>(), shown().keys)
        AlertCenter.inventory(context, casa, after)
        assertEquals(ends.map { "s/casa/$it" }.toSet() + "p/casa/q1", shown().keys)
        for (id in ends) assertEquals("Casa · " + Situation.of(id)!!.label, shown().getValue("s/casa/$id").title)
        // O dono viu e tirou tudo; a leitura seguinte conta o mesmo e não pode avisar outra vez.
        manager.cancelAll()
        AlertCenter.inventory(context, casa, after)
        assertEquals(emptySet<String>(), shown().keys)
    }

    @Test
    fun `com o celular por perto, o relógio não repete o aviso que ele já mostra`() {
        AlertCenter.configure(context, enabled = true, live = false)
        Peer.covered(context, true)
        AlertCenter.inventory(context, casa, before)
        AlertCenter.inventory(context, casa, after)
        assertEquals(emptySet<String>(), shown().keys)
    }

    @Test
    fun `desligar pelo aviso fixo ou pelos ajustes mantém a conexão desligada`() {
        AlertCenter.configure(context, enabled = true, live = false)
        Peer.store(context, Counts(1, 0, urgent), now)
        Peer.covered(context, false)
        Peer.review(context) { true }
        assertTrue(AlertCenter.live(context))
        // O botão "Desligar" do aviso fixo desliga por fora.
        AlertCenter.configure(context, enabled = true, live = false)
        Peer.review(context) { true }
        assertFalse(AlertCenter.live(context))
        assertFalse(Peer.immediate(context))
        Peer.setImmediate(context, true)
        Peer.review(context) { true }
        assertTrue(AlertCenter.live(context))
        Peer.setImmediate(context, false)
        Peer.review(context) { true }
        assertFalse(AlertCenter.live(context))
    }
}
