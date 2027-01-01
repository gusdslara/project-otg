package otg

import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.random.Random
import otg.project.R

/** Até onde este aparelho já leu uma fonte de eventos. */
data class Cursor(val epoch: String, val seq: Long)

interface CursorStore {
    fun load(): Cursor?
    fun save(cursor: Cursor?)
}

/**
 * `PC_OFF`: o servidor respondeu que a máquina está sem conexão; `OFFLINE`: nem se sabe, a falha pode ser deste aparelho;
 * `WAITING`: falta um administrador aprovar este aparelho.
 */
enum class LinkState { CONNECTING, LIVE, OFFLINE, PC_OFF, WAITING, EXPIRED, UNSUPPORTED }

interface Feed {
    /** Relê o estado inteiro. Lança se não conseguir: a conexão é refeita. */
    suspend fun snapshot()

    suspend fun item(item: JSONObject)

    /** `since`: desde quando a máquina está desligada, quando o servidor sabe. */
    fun state(state: LinkState, since: Long = 0) {}
}

/** Junta linhas de text/event-stream em itens. */
class SseParser {
    private val data = StringBuilder()

    /** Número do último item lido (linha "id:"). */
    var id = 0L
        private set

    /** Devolve o conteúdo do item quando a linha em branco o encerra. */
    fun line(line: String): String? {
        if (line.isEmpty()) return data.toString().takeIf { it.isNotEmpty() }.also { data.clear() }
        if (line.startsWith("id:")) id = line.substring(3).trim().toLongOrNull() ?: id
        if (line.startsWith("data:")) {
            if (data.isNotEmpty()) data.append('\n')
            data.append(line, if (line.startsWith("data: ")) 6 else 5, line.length)
        }
        return null
    }
}

object Backoff {
    /**
     * Espera crescente com sorteio. Uma máquina que volta costuma trazer uma pergunta, então o teto do desligado (503) é curto: a
     * conexão do Kanban já mantém o rádio acordado. Servidor sem eventos (404) não muda sozinho e espera mais.
     */
    fun delay(attempt: Int, status: Int, random: Double = Random.nextDouble()): Long {
        val cap = when (status) {
            503 -> 30_000L
            404 -> 300_000L
            else -> 60_000L
        }
        val base = (1_000L shl attempt.coerceIn(0, 12)).coerceAtMost(cap)
        return (base * (0.5 + random / 2)).toLong()
    }
}

/**
 * Conexão com um fluxo de eventos, com retomada por after/epoch. Um item é entregue uma vez e o cursor só avança
 * depois de ele ser tratado; se a época mudou ou o histórico não alcança, o estado é lido de novo.
 */
class EventStream(
    private val http: OkHttpClient,
    private val url: () -> String,
    private val token: String,
    private val cursors: CursorStore,
    private val feed: Feed,
    /** Dorme até a próxima tentativa; pode acordar antes quando a rede volta. */
    private val pause: suspend (Long) -> Unit,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    /** Roda até ser cancelado ou até a credencial ser recusada. */
    suspend fun run() {
        var attempt = 0
        while (true) {
            currentCoroutineContext().ensureActive()
            val started = clock()
            feed.state(LinkState.CONNECTING)
            val failure = try {
                connect()
                null
            } catch (error: CancellationException) {
                throw error
            } catch (error: Failure) {
                error
            } catch (_: IOException) {
                null
            } catch (_: JSONException) {
                // Um estado que não dá para ler agora: tenta de novo, sem derrubar o app.
                null
            }
            // Fechar a conexão para encerrar também chega como erro de rede: quem foi encerrado não dá mais notícia.
            currentCoroutineContext().ensureActive()
            val status = failure?.status ?: 0
            if (status == 401) {
                feed.state(LinkState.EXPIRED)
                return
            }
            // Uma conexão que durou recomeça a contagem; cair logo depois de abrir continua contando.
            if (clock() - started > 30_000) attempt = 0
            if (status == 404) {
                // Servidor sem eventos: ao menos mantém o estado em dia a cada tentativa.
                feed.state(LinkState.UNSUPPORTED)
                try {
                    feed.snapshot()
                } catch (error: CancellationException) {
                    throw error
                } catch (_: Exception) {
                }
            } else if (failure?.pcOff == true) {
                feed.state(LinkState.PC_OFF, failure.data.optLong("since"))
            } else if (failure?.unapproved == true) {
                feed.state(LinkState.WAITING)
            } else {
                feed.state(LinkState.OFFLINE)
            }
            pause(Backoff.delay(attempt++, status))
        }
    }

    private suspend fun connect() = withContext(Dispatchers.IO) {
        val known = cursors.load()
        val address = url().let { base -> if (known == null) base else base + (if ('?' in base) "&" else "?") + "after=${known.seq}&epoch=${known.epoch}" }
        val request = Request.Builder().url(address).header("Accept", "text/event-stream").header("Authorization", "Bearer $token").build()
        val call = http.newBuilder().readTimeout(Api.SILENCE, TimeUnit.SECONDS).build().newCall(request)
        // Uma leitura bloqueada só acorda quando a conexão é fechada.
        val guard = launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                awaitCancellation()
            } finally {
                call.cancel()
            }
        }
        var position = known
        try {
            call.execute().use { response ->
                if (!response.isSuccessful) {
                    throw Failure(response.code, tr(R.string.events_unavailable), runCatching { JSONObject(response.peekBody(4096).string()) }.getOrDefault(JSONObject()))
                }
                if (response.body.contentType()?.subtype != "event-stream") throw Failure(404, tr(R.string.events_missing))
                val source = response.body.source()
                val parser = SseParser()
                var greeted: Cursor? = null
                while (true) {
                    val line = runInterruptible { source.readUtf8Line() } ?: break
                    val data = parser.line(line) ?: continue
                    if (noise(data)) {
                        position = position?.let { if (parser.id > it.seq) it.copy(seq = parser.id) else it }
                        continue
                    }
                    val item = runCatching { JSONObject(data) }.getOrNull() ?: continue
                    when (item.text("type")) {
                        "hello" -> {
                            greeted = Cursor(item.text("epoch"), item.optLong("seq"))
                            // Sem ponto de partida: o estado lido agora já inclui tudo até aqui.
                            if (position == null) position = refresh(greeted)
                            feed.state(LinkState.LIVE)
                        }
                        "reset" -> greeted?.let {
                            // Só vale depois de reler tudo: cair no meio recomeça do zero.
                            position = null
                            cursors.save(null)
                            position = refresh(it)
                        }
                        else -> {
                            val at = position ?: continue
                            // Andamento ao vivo não tem número: não fica gravado no servidor e não move o cursor.
                            if (!item.has("seq")) {
                                tell(item)
                                continue
                            }
                            val seq = item.optLong("seq")
                            if (seq <= at.seq) continue
                            tell(item)
                            position = at.copy(seq = seq).also(cursors::save)
                        }
                    }
                }
            }
        } finally {
            guard.cancel()
            position?.let(cursors::save)
        }
    }

    /** Um evento que este app não sabe ler, de um servidor mais novo, é pulado: pedi-lo de novo pararia aqui para sempre. */
    private suspend fun tell(item: JSONObject) = try {
        feed.item(item)
    } catch (error: JSONException) {
        // Só o tipo: a mensagem do erro repete o que veio no evento, que pode ser um trecho de conversa.
        Log.w("otg", "Evento ignorado: " + item.text("type").take(40) + " (" + error.javaClass.simpleName + ")")
        Unit
    }

    private suspend fun refresh(from: Cursor): Cursor {
        feed.snapshot()
        cursors.save(from)
        return from
    }

    /** O texto ao vivo passa por aqui várias vezes por segundo e não interessa: descarta sem interpretar. */
    private fun noise(data: String): Boolean {
        val tail = data.takeLast(90)
        return NOISE.any { it in tail }
    }

    private companion object {
        val NOISE = listOf("draft", "activity", "usage", "terminal", "upload", "message", "message.update", "queue").map { "\"type\":\"$it\"" }
    }
}
