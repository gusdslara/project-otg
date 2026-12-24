package otg

import android.graphics.Bitmap
import android.util.Base64
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PicturesTest {
    private val server = FakeServer()
    private val machine = server.machine()
    private val pictures = Pictures(Api(vault().also { it.save(machine) }))

    @After
    fun stop() = server.close()

    private fun png(width: Int, height: Int): String {
        val out = ByteArrayOutputStream()
        Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, out)
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    @Test
    fun `miniatura vem com a credencial e só é baixada uma vez`() {
        server.answer = { FakeServer.ok(json("data" to png(320, 200), "mime" to "image/png")) }
        val first = pictures.attachment(machine, "anexo-1")
        assertEquals(320 to 200, first.width to first.height)
        assertSame(first, pictures.attachment(machine, "anexo-1"))
        assertEquals("/pc/casa/v1/uploads/anexo-1/content?size=thumb" to "token-casa", server.calls.single().let { it.path to it.token })
    }

    @Test
    fun `a imagem da conversa abre inteira, juntando as partes que o PC manda`() {
        val bytes = Base64.decode(png(1200, 900), Base64.DEFAULT)
        val half = bytes.size / 2
        server.answer = { call ->
            val part = call.path.substringAfter("part=").toInt()
            val piece = if (part == 0) bytes.copyOfRange(0, half) else bytes.copyOfRange(half, bytes.size)
            FakeServer.ok(json("data" to Base64.encodeToString(piece, Base64.NO_WRAP), "part" to part, "parts" to 2))
        }
        assertEquals(1200, pictures.attachment(machine, "foto-1", full = true).width)
        assertEquals(listOf("part=0", "part=1"), server.calls.map { it.path.substringAfter("?") })
        server.answer = { FakeServer.ok(json("data" to "AAAA", "part" to 0, "parts" to 90)) }
        assertEquals("Imagem grande demais. Abra no celular.", assertThrows(Failure::class.java) { pictures.attachment(machine, "foto-2", full = true) }.message)
    }

    @Test
    fun `print do card tem miniatura e tamanho cheio reduzido ao que a tela mostra`() {
        server.answer = { FakeServer.ok(json("data" to if ("full" in it.path) png(3400, 100) else png(320, 10))) }
        assertEquals(320, pictures.evidence("print-1").width)
        assertTrue(pictures.evidence("print-1", full = true).width in 800..1600)
        assertEquals(listOf("/v1/kanban/evidence/print-1?size=thumb", "/v1/kanban/evidence/print-1?size=full"), server.calls.map { it.path })
    }

    @Test
    fun `erro não fica guardado e imagem estragada é dita`() {
        server.answer = { FakeServer.status(503) }
        assertThrows(Failure::class.java) { pictures.evidence("print-2") }
        server.answer = { FakeServer.ok(json("data" to "não é imagem")) }
        assertEquals("Não foi possível abrir a imagem.", assertThrows(Failure::class.java) { pictures.evidence("print-2") }.message)
        server.answer = { FakeServer.ok(json("data" to png(10, 10))) }
        assertEquals(10, pictures.evidence("print-2").width)
        val before = server.calls.size
        assertThrows(Failure::class.java) { pictures.evidence("../cards") }
        assertEquals(before, server.calls.size)
    }
}
