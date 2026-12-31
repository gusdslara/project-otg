package otg

import android.net.Uri
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

/**
 * Entrar em contas como a do Codex termina com o navegador voltando para um programa do próprio aparelho, em
 * http://127.0.0.1:porta. No telefone não há esse programa: o app escuta no lugar dele, só enquanto a pessoa entra, e
 * entrega à página o endereço inteiro que recebeu. Só vale a volta da entrada que o app abriu: outro caminho ou outro
 * `state` recebe 404 e a espera segue.
 */
class SignInReturn private constructor(private val back: Uri, private val state: String, private val page: String, private val arrived: (String) -> Unit) : AutoCloseable {
    private val server = ServerSocket().apply {
        reuseAddress = true
        soTimeout = WAIT
        bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), back.port))
    }

    @Volatile private var done = false

    init {
        thread(isDaemon = true, name = "volta-da-entrada") {
            // O navegador abre conexões que não usa: cada uma fica por sua conta e não segura as outras.
            server.use { while (!done) accept()?.let { thread(isDaemon = true) { runCatching { it.use(::attend) } } } ?: break }
        }
    }

    private fun accept(): Socket? = try {
        server.accept()
    } catch (_: IOException) {
        null
    }

    private fun attend(socket: Socket) {
        socket.soTimeout = 10_000
        val (method, target) = line(socket).split(' ').let { it[0] to it.getOrElse(1) { "" } }
        val address = "http://${back.encodedAuthority}$target"
        val ours = method == "GET" && target.startsWith("/") && Uri.parse(address).let { it.path == back.path.orEmpty().ifEmpty { "/" } && it.getQueryParameter("state") == state }
        val body = (if (ours) page else "").toByteArray()
        val head = "HTTP/1.1 ${if (ours) "200 OK" else "404 Not Found"}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${body.size}\r\n" +
            "Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\n\r\n"
        socket.getOutputStream().apply { write(head.toByteArray() + body) }.flush()
        socket.shutdownOutput()
        if (!ours || !first()) return
        close()
        arrived(address)
    }

    @Synchronized private fun first() = !done.also { done = true }

    private fun line(socket: Socket): String {
        val input = socket.getInputStream()
        val text = StringBuilder()
        while (text.length < 8192) {
            val byte = input.read()
            if (byte < 0 || byte == '\n'.code) break
            text.append(byte.toChar())
        }
        return text.trim().toString()
    }

    override fun close() {
        done = true
        runCatching { server.close() }
    }

    companion object {
        private const val WAIT = 15 * 60_000

        /** Null quando a página não volta para o próprio aparelho, ou quando um programa daqui já espera por ela nesse endereço. */
        fun open(link: Uri, page: String, arrived: (String) -> Unit): SignInReturn? {
            if (link.scheme != "https" || link.isOpaque) return null
            val back = link.getQueryParameter("redirect_uri")?.let(Uri::parse) ?: return null
            val state = link.getQueryParameter("state").orEmpty()
            if (back.scheme != "http" || back.host !in setOf("127.0.0.1", "localhost") || back.port !in 1024..65535 || back.userInfo != null || state.isEmpty()) return null
            return try {
                SignInReturn(back, state, page, arrived)
            } catch (_: IOException) {
                null
            }
        }

        /** O que aparece no navegador depois de entrar. O botão é para quando o Android não deixa o app voltar sozinho. */
        fun page(done: String, button: String): String {
            fun safe(text: String) = text.replace("&", "&amp;").replace("<", "&lt;")
            return "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>Project OTG</title><style>:root{color-scheme:light dark}" +
                "body{min-height:90vh;margin:0;padding:24px;display:grid;place-content:center;justify-items:center;gap:20px;font:18px system-ui;text-align:center}" +
                "a{padding:14px 22px;border-radius:12px;background:#0f766e;color:#fff;text-decoration:none;font-weight:600}</style><p>${safe(done)}</p><a href=\"otg://back\">${safe(button)}</a>"
        }
    }
}
