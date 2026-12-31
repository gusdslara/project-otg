package otg

import android.net.Uri
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
class SignInReturnTest {
    private val port = ServerSocket(0).use { it.localPort }
    private val back = "http://localhost:$port/auth/callback"
    private val arrived = LinkedBlockingQueue<String>()
    private var waiting: SignInReturn? = null

    @After
    fun stop() = waiting?.close() ?: Unit

    private fun link(to: String = back, state: String = "e1") = Uri.parse("https://exemplo.com/oauth?redirect_uri=${Uri.encode(to)}&state=$state")

    private fun listen(link: Uri) = SignInReturn.open(link, SignInReturn.page("Pronto & volte", "Voltar"), arrived::add).also { waiting = it }

    private fun get(path: String, method: String = "GET"): Pair<Int, String> {
        val call = URL("http://127.0.0.1:$port$path").openConnection() as HttpURLConnection
        call.requestMethod = method
        return call.responseCode to (if (call.responseCode == 200) call.inputStream.bufferedReader().readText() else "")
    }

    @Test
    fun `o navegador que volta entrega o endereço inteiro, e a escuta termina`() {
        assertNotNull(listen(link()))
        // Conexões abertas e não usadas, e o que não é a volta desta entrada, não atrapalham.
        Socket("127.0.0.1", port).use {
            for (path in listOf("/favicon.ico", "/auth/callback", "/auth/callback?code=c&state=outro", "/outro?code=c&state=e1")) assertEquals(path, 404, get(path).first)
            assertEquals(404, get("/auth/callback?code=c&state=e1", "POST").first)
            assertNull(arrived.poll())
            val (status, page) = get("/auth/callback?code=c%2F1&state=e1")
            assertEquals(200, status)
            assertTrue(page, "Pronto &amp; volte" in page && "otg://back" in page && "c%2F1" !in page)
        }
        assertEquals("http://localhost:$port/auth/callback?code=c%2F1&state=e1", arrived.poll(5, TimeUnit.SECONDS))
        assertTrue(runCatching { get("/auth/callback?code=c&state=e1") }.exceptionOrNull() is ConnectException)
    }

    @Test
    fun `a volta sem caminho, como a do Google Drive, também serve`() {
        listen(link("http://127.0.0.1:$port/"))
        assertEquals(200, get("/?state=e1&code=c").first)
        assertEquals("http://127.0.0.1:$port/?state=e1&code=c", arrived.poll(5, TimeUnit.SECONDS))
    }

    @Test
    fun `só escuta no próprio aparelho, para uma página segura e onde ninguém escuta`() {
        for (to in listOf("https://exemplo.com/volta", "http://203.0.113.1:$port/x", "http://127.0.0.1/x", "http://127.0.0.1:80/x", "http://127.0.0.1@203.0.113.1:$port/x", "otg://x")) assertNull(to, listen(link(to)))
        assertNull(listen(link(state = "")))
        assertNull(listen(Uri.parse("mailto:a@exemplo.com")))
        ServerSocket(port, 1, java.net.InetAddress.getByName("127.0.0.1")).use { assertNull(listen(link())) }
    }
}
