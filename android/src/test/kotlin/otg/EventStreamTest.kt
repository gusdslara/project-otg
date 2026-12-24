package otg

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.CopyOnWriteArrayList

@RunWith(RobolectricTestRunner::class)
class EventStreamTest {
    private val server = FakeServer()

    private val cursors = object : CursorStore {
        @Volatile var saved: Cursor? = null

        override fun load() = saved

        override fun save(cursor: Cursor?) {
            saved = cursor
        }
    }

    private inner class Recorder : Feed {
        val log = CopyOnWriteArrayList<String>()

        @Volatile var broken = false

        override suspend fun snapshot() {
            log += "leitura"
            if (broken) throw Failure(500, "falhou")
        }

        override suspend fun item(item: JSONObject) {
            log += item.text("type") + ":" + item.text("id")
        }

        override fun state(state: LinkState, since: Long) {
            if (state != LinkState.CONNECTING) log += state.name + if (since > 0) "@$since" else ""
        }
    }

    private val feed = Recorder()
    private val pauses = CopyOnWriteArrayList<Long>()

    private fun hello(epoch: String, seq: Long) = json("type" to "hello", "epoch" to epoch, "seq" to seq)

    private fun event(seq: Long, id: String) = json("type" to "session", "seq" to seq, "id" to id)

    @After
    fun stop() = server.close()

    /** Roda o fluxo até `test` valer. Depois de `tries` pausas ele fica esperando, como em uma pausa longa. */
    private fun follow(tries: Int = 0, test: () -> Boolean) = runBlocking {
        val stream = EventStream(Api.shared, { server.address + "/events" }, "chave", cursors, feed, {
            pauses += it
            if (pauses.size > tries) awaitCancellation()
        })
        val job = CoroutineScope(Dispatchers.Default).launch { stream.run() }
        try {
            wait({ "fluxo: " + feed.log }) { test() || job.isCompleted }
        } finally {
            job.cancelAndJoin()
        }
    }

    @Test
    fun `primeira conexão lê o estado e guarda onde parou`() {
        server.answer = { server.stream(hello("e1", 7), event(8, "a")) }
        follow { "session:a" in feed.log }
        assertEquals(listOf("leitura", "LIVE", "session:a"), feed.log.toList())
        assertEquals(Cursor("e1", 8), cursors.saved)
        assertEquals("/events" to "chave", server.calls.single().let { it.path to it.token })
    }

    @Test
    fun `a retomada pede o que falta e não repete nem relê`() {
        cursors.saved = Cursor("e1", 8)
        server.answer = { server.stream(hello("e1", 9), event(8, "velho"), event(9, "novo")) }
        follow { "session:novo" in feed.log }
        assertEquals("/events?after=8&epoch=e1", server.calls.single().path)
        assertEquals(listOf("LIVE", "session:novo"), feed.log.toList())
        assertEquals(Cursor("e1", 9), cursors.saved)
    }

    @Test
    fun `cair volta sozinho de onde parou`() {
        server.answer = { call ->
            if (server.calls.size == 1) server.stream(hello("e1", 1), event(2, "a"), close = true) else server.stream(hello("e1", 3), event(3, "b"))
        }
        follow(tries = 1) { "session:b" in feed.log }
        assertEquals("/events?after=2&epoch=e1", server.calls[1].path)
        assertTrue("a primeira espera é curta: ${pauses[0]}", pauses[0] <= 1_000)
        assertEquals(1, feed.log.count { it == "leitura" })
    }

    @Test
    fun `histórico perdido relê tudo e, se a leitura falha, a próxima conexão relê`() {
        cursors.saved = Cursor("velha", 50)
        feed.broken = true
        server.answer = { server.stream(hello("nova", 3), json("type" to "reset")) }
        follow { pauses.isNotEmpty() }
        assertEquals(null, cursors.saved)
        feed.broken = false
        follow(tries = 5) { cursors.saved != null }
        assertEquals(Cursor("nova", 3), cursors.saved)
    }

    @Test
    fun `credencial recusada encerra`() {
        server.answer = { FakeServer.status(401) }
        follow(tries = 9) { false }
        assertEquals(listOf("EXPIRED"), feed.log.toList())
        assertEquals(1, server.calls.size)
    }

    @Test
    fun `PC desligado é diferente de falta de rede`() {
        server.answer = { FakeServer.status(503, "PC offline.", "offline" to true, "since" to 1234) }
        follow { pauses.isNotEmpty() }
        assertEquals(listOf("PC_OFF@1234"), feed.log.toList())
        feed.log.clear()
        pauses.clear()
        server.answer = { FakeServer.status(502) }
        follow { pauses.isNotEmpty() }
        assertEquals(listOf("OFFLINE"), feed.log.toList())
    }

    @Test
    fun `servidor sem eventos ainda mantém o estado em dia`() {
        server.answer = { FakeServer.ok() }
        follow { pauses.isNotEmpty() }
        assertEquals(listOf("UNSUPPORTED", "leitura"), feed.log.toList())
    }

    @Test
    fun `andamento do card chega sem número e não move o cursor`() {
        cursors.saved = Cursor("e1", 8)
        server.answer = { server.stream(hello("e1", 8), json("type" to "card.live", "id" to "c1", "percent" to 40), event(9, "a")) }
        follow { "session:a" in feed.log }
        assertEquals(listOf("LIVE", "card.live:c1", "session:a"), feed.log.toList())
        cursors.saved = Cursor("e1", 8)
        feed.log.clear()
        server.answer = { server.stream(hello("e1", 8), json("type" to "card.live", "id" to "c1")) }
        follow { "card.live:c1" in feed.log }
        assertEquals(Cursor("e1", 8), cursors.saved)
    }

    @Test
    fun `texto ao vivo é pulado, mas conta como lido`() {
        cursors.saved = Cursor("e1", 8)
        server.answer = { server.stream(hello("e1", 9), json("session" to "s", "type" to "draft", "seq" to 9), close = true) }
        follow { pauses.isNotEmpty() }
        assertEquals(listOf("LIVE", "OFFLINE"), feed.log.toList())
        assertEquals(Cursor("e1", 9), cursors.saved)
    }

    @Test
    fun `espera cresce até o teto de cada caso`() {
        assertEquals(1_000, Backoff.delay(0, 0, 1.0))
        assertEquals("PC que volta é visto em até 30 s", 30_000, Backoff.delay(12, 503, 1.0))
        assertEquals(60_000, Backoff.delay(12, 0, 1.0))
        assertEquals(300_000, Backoff.delay(12, 404, 1.0))
        assertEquals(500, Backoff.delay(0, 0, 0.0))
    }

    @Test
    fun `item em várias linhas é juntado`() {
        val parser = SseParser()
        assertEquals(listOf(null, null, null, null, "{\n}"), listOf("id: 4", ": ping", "data: {", "data:}", "").map(parser::line))
        assertEquals(4, parser.id)
    }
}
