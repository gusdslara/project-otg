package otg

import org.json.JSONArray
import org.json.JSONObject

/** Recorta respostas do PC para o relógio, sem perder o fio: o que ficou de fora continua alcançável pelo cursor. */
object Trim {
    const val MESSAGES = 5
    const val TEXT = 3500
    private const val SESSIONS = 30

    /**
     * Deixa as últimas mensagens da conversa. O cursor `before` passa a apontar para a primeira que ficou: mantê-lo como
     * veio do PC pulava tudo o que foi cortado.
     */
    fun detail(source: JSONObject): JSONObject {
        val messages = source.optJSONArray("messages") ?: return source
        val result = JSONObject(source, source.keys().asSequence().filter { it in DETAIL }.toList().toTypedArray())
        val rows = messages.objects()
        val numbered = rows.any { it.has("sequence") }
        // Ferramentas não aparecem no relógio e não podem ocupar o lugar das mensagens.
        val readable = if (numbered) rows.filter { it.text("role") in SPOKEN && it.text("text").isNotBlank() } else rows
        val kept = readable.takeLast(MESSAGES)
        val dropped = readable.size - kept.size
        if (dropped > 0) {
            result.put("before", if (numbered) kept.first().getLong("sequence") else source.optLong("before") + dropped)
        } else {
            result.put("before", source.opt("before") ?: JSONObject.NULL)
        }
        result.put(
            "messages",
            JSONArray(
                kept.map { row ->
                    val text = row.text("text")
                    json("role" to row.text("role"), "text" to if (text.length > TEXT) text.take(TEXT) + "…" else text, "at" to row.opt("at")).apply {
                        if (row.has("sequence")) put("sequence", row.getLong("sequence"))
                        if (text.length > TEXT) put("truncated", true)
                        row.optJSONArray("attachments")?.length()?.takeIf { it > 0 }?.let { put("files", it) }
                    }
                },
            ),
        )
        result.put("pending", pending(source.optJSONArray("pending")))
        return result
    }

    fun inventory(source: JSONObject): JSONObject {
        val rows = source.optJSONArray("sessions").objects()
        val waiting = source.optJSONArray("pending").objects().map { it.text("session") }.toSet()
        val (active, idle) = rows.partition { it.text("id") in waiting || Session.of(it)?.active == true }
        val sessions = (active + idle.sortedByDescending { it.optLong("updated") }.take(SESSIONS)).take(80)
        return json(
            "machine" to source.opt("machine"), "now" to source.opt("now"),
            "projects" to JSONArray(source.optJSONArray("projects").objects().map { json("id" to it.text("id"), "name" to it.text("name")) }),
            "sessions" to JSONArray(sessions.map { row -> JSONObject(row, SESSION).put("title", row.text("title").take(160)) }),
            "pending" to pending(source.optJSONArray("pending")),
        )
    }

    fun board(source: JSONObject): JSONObject {
        val rows = source.optJSONArray("cards").objects()
        val open = rows.filter { it.text("column") != "delivered" || it.text("flag").isNotEmpty() }
        val delivered = rows.filter { it !in open }.sortedByDescending { it.optLong("updatedAt") }.take(5)
        return json(
            "controls" to source.opt("controls"),
            "cards" to JSONArray((open + delivered).take(120).map { row -> JSONObject(row, CARD).put("excerpt", row.text("excerpt").take(200)) }),
        )
    }

    fun card(source: JSONObject): JSONObject = json(
        "card" to source.optJSONObject("card")?.let { row -> JSONObject(row, CARD).put("excerpt", row.text("excerpt").ifEmpty { row.text("spec") }.take(600)) },
        "events" to JSONArray(
            source.optJSONArray("events").objects().sortedBy { it.optLong("seq") }.takeLast(12).map {
                json("author" to it.text("author"), "kind" to it.text("kind"), "text" to it.text("text").take(600), "at" to it.opt("at"), "important" to it.optBoolean("important"))
            },
        ),
    )

    private fun pending(source: JSONArray?) = JSONArray(
        source.objects().map { row ->
            // Um caractere a mais que o limite do Risk: cortar não pode transformar um comando longo em aprovável.
            JSONObject(row, PENDING).put("detail", row.text("detail").take(1201)).put("summary", row.text("summary").take(600))
        },
    )

    private val SPOKEN = setOf("user", "assistant")
    private val DETAIL = setOf("session", "running", "draft", "now", "activity", "mode")
    private val SESSION = arrayOf("id", "project", "agent", "title", "status", "state", "external", "hook", "live", "updated", "finished", "activity", "card")
    private val PENDING = arrayOf("id", "session", "kind", "title", "tool", "options", "questions", "schema", "expiry")
    private val CARD = arrayOf(
        "id", "number", "version", "title", "column", "stage", "flag", "flagReason", "hold", "project", "session", "url", "pr", "deployment", "updatedAt",
    )
}
