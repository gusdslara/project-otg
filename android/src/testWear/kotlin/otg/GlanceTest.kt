package otg

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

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

    @Test
    fun `o bloco diz o mais urgente, o andamento do que roda e leva à resposta`() {
        val counts = Counts(2, 1, urgent, active)
        assertEquals("2 esperam você", Glance.title(counts, now))
        assertEquals("2 esperam", Glance.title(counts, now, small = true))
        assertEquals(listOf(Glance.Row(Situation.QUESTION.short, Situation.QUESTION.tone, true), Glance.Row("Corrigir o login"), Glance.Row("62% · #5 Fila de mensagens")), Glance.rows(counts, now, now))
        assertEquals("Responder" to Glance.NEEDS, Glance.door(counts))
        assertEquals("Abrir" to Glance.NEEDS, Glance.door(counts, small = true))
    }

    @Test
    fun `sem ninguém esperando, o bloco mostra o trabalho com a porcentagem e oferece falar`() {
        val counts = Counts(0, 2, null, active)
        assertEquals("Nada espera você", Glance.title(counts, now))
        assertEquals(listOf(Glance.Row("62% · #5 Fila de mensagens", Tone.BUSY, true), Glance.Row("Rodando os testes")), Glance.rows(counts, now, now))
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
        assertEquals(62, Glance.percent(Counts(0, 1, null, active)))
        assertEquals(0, Glance.percent(Counts(0, 0, null, active)))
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
    fun `sem o celular, a conexão contínua liga só enquanto há o que avisar`() {
        AlertCenter.configure(context, enabled = true, live = false)
        Peer.store(context, Counts(0, 1, null, active), now)
        Peer.covered(context, false)
        assertTrue(Peer.alone)
        Peer.review(context) { true }
        assertTrue("sozinho, com credencial própria e algo rodando", AlertCenter.live(context))
        Peer.store(context, Counts(0, 0), now)
        Peer.review(context) { true }
        assertFalse("nada roda nem espera: volta à verificação periódica", AlertCenter.live(context))
        Peer.store(context, Counts(1, 0, urgent), now)
        Peer.review(context) { false }
        assertFalse("só pelo celular não há com quem manter conexão", AlertCenter.live(context))
        Peer.review(context) { true }
        assertTrue(AlertCenter.live(context))
        Peer.covered(context, true)
        assertFalse("o celular voltou: ele avisa", AlertCenter.live(context))
        assertFalse(Peer.shouldNotify(context))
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
