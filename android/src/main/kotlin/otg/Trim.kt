package otg

import org.json.JSONArray
import org.json.JSONObject

/**
 * Recorta respostas da máquina para o relógio, sem perder o fio: o que ficou de fora continua alcançável pelo cursor. O que o
 * celular já recortou passa direto.
 */
object Trim {
    const val MESSAGES = 5

    /** Quem pede as mais antigas quer ler para trás: vem um bloco maior, até encher o espaço. */
    const val OLDER = 20
    private const val OLDER_ROOM = 45_000
    const val TEXT = 3500
    private const val SESSIONS = 30

    /** Cabe na ponte com o celular (85 mil bytes), com folga para o resto da resposta. */
    private const val ROOM = 60_000
    private const val IMAGES = 6
    private const val TODOS = 40
    private const val ASIDES = 2
    private const val ANSWER = 1500

    /** Trechos de mudança de um grupo de ferramentas: arquivos, linhas e largura de cada um, e o total em caracteres. */
    private const val FILES = 8
    private const val PATCH_LINES = 16
    private const val PATCH_WIDTH = 160
    private const val PATCHES = 4_000

    /** O que as mensagens, o plano e os trechos de uma página da conversa ocupam juntos; o resto dos 85 mil bytes fica para os pedidos e a fila. */
    private const val PAGE = 70_000
    private const val MARK = "trimmed"

    /** Um caractere a mais que o limite do Risk: cortar não pode transformar um comando longo em aprovável. */
    private const val DETAIL_ROOM = 1201
    private const val SUMMARY_ROOM = 600

    /**
     * Deixa as últimas mensagens da conversa. O cursor `before` passa a apontar para a primeira que ficou: mantê-lo como
     * veio da máquina pulava tudo o que foi cortado. Ferramentas não ocupam o lugar das mensagens: viram um resumo em `tools`
     * na mensagem seguinte, com as imagens que produziram; as que vieram depois da última ficam no `tools` da resposta.
     */
    fun detail(source: JSONObject, older: Boolean = false): JSONObject = once(source) {
        val messages = source.optJSONArray("messages") ?: return source
        val rows = messages.objects()
        val numbered = rows.any { it.has("sequence") }
        val steps = mutableListOf<JSONObject>()
        val readable = mutableListOf<JSONObject>()
        for (row in rows) {
            when {
                !numbered -> readable += row
                row.text("role") == "tool" -> steps += row
                row.text("role") in SPOKEN && (row.text("text").isNotBlank() || Picture.attached(row.optJSONArray("attachments")).isNotEmpty()) -> {
                    readable += message(row, steps)
                    steps.clear()
                }
            }
        }
        var kept = readable.takeLast(if (older) OLDER else MESSAGES)
        while (older && kept.size > 1 && kept.sumOf { it.toString().toByteArray().size } > OLDER_ROOM) kept = kept.drop(1)
        val dropped = readable.size - kept.size
        val todos = JSONArray(source.optJSONArray("todos").objects().take(TODOS).map { json("text" to it.text("text").take(160), "state" to it.text("state")) })
        val last = if (steps.isEmpty()) null else tools(steps)
        if (numbered) slim(kept.mapNotNull { it.optJSONObject("tools") } + listOfNotNull(last), kept.sumOf(::bytes) + bytes(todos) + (last?.let(::bytes) ?: 0) - PAGE)
        JSONObject(source, DETAIL).apply {
            put("before", if (dropped == 0) source.opt("before") ?: JSONObject.NULL else if (numbered) kept.first().getLong("sequence") else source.optLong("before") + dropped)
            put("messages", JSONArray(if (numbered) kept else kept.map { message(it, emptyList()) }))
            if (last != null) put("tools", last)
            if (todos.length() > 0) put("todos", todos)
            put("pending", pending(source.optJSONArray("pending")))
            put("asides", JSONArray(source.optJSONArray("asides").objects().takeLast(ASIDES).map { json("id" to it.text("id"), "question" to it.text("question").take(200), "answer" to it.text("answer").take(ANSWER), "state" to it.text("state"), "reason" to it.text("reason").take(200)) }))
            put("queue", JSONArray(source.optJSONArray("queue").objects().map { json("id" to it.text("id"), "text" to it.text("text").take(200)) }))
        }
    }

    private fun message(row: JSONObject, steps: List<JSONObject>): JSONObject {
        val text = row.text("text")
        return json("role" to row.text("role"), "text" to if (text.length > TEXT) text.take(TEXT) + "…" else text, "at" to row.opt("at")).apply {
            if (row.has("sequence")) put("sequence", row.getLong("sequence"))
            if (text.length > TEXT) put("truncated", true)
            val files = row.optJSONArray("attachments")
            if (files != null && files.length() > 0) {
                put("files", files.length())
                images(files.objects())?.let { put("images", it) }
            }
            if (steps.isNotEmpty()) put("tools", tools(steps))
        }
    }

    private fun tools(steps: List<JSONObject>): JSONObject {
        val last = steps.last().optJSONObject("tool")
        return json(
            "count" to steps.size, "failed" to steps.count { it.optJSONObject("tool")?.text("state") == "error" },
            "last" to last?.let { it.text("title").ifEmpty { it.text("name") } }.orEmpty().ifEmpty { steps.last().text("text") }.take(120),
            "images" to images(steps.flatMap { it.optJSONArray("attachments").objects() }), "changes" to changes(steps),
        )
    }

    /** Os arquivos que as ferramentas mudaram, cada um com a soma das linhas e um trecho do que mudou por último. Nulo quando nenhum mudou. */
    private fun changes(steps: List<JSONObject>): JSONObject? {
        val edits = steps.mapNotNull { it.optJSONObject("tool") }.filter { it.text("state") != "error" && !it.optBoolean("unfinished") }.flatMap { it.optJSONArray("diff").objects() }
        if (edits.isEmpty()) return null
        val files = edits.groupBy { it.text("path") }.toList().asReversed()
        var room = PATCHES
        val items = files.take(FILES).map { (path, parts) ->
            val (patch, whole) = snippet(parts.last().text("patch"))
            val fits = patch.length <= room
            if (fits) room -= patch.length
            json(
                "path" to path.takeLast(200), "added" to parts.sumOf { it.optInt("added") }, "removed" to parts.sumOf { it.optInt("removed") },
                "patch" to if (fits) patch else "", "more" to (!whole || !fits || parts.size > 1),
            )
        }
        return json("files" to files.size, "added" to edits.sumOf { it.optInt("added") }, "removed" to edits.sumOf { it.optInt("removed") }, "items" to JSONArray(items))
    }

    private fun bytes(value: Any) = value.toString().toByteArray().size

    /**
     * Tira os trechos de mudança mais antigos enquanto a resposta passar do espaço em `over` bytes. Com mensagens longas em
     * letras que ocupam mais de um byte, os trechos somados passavam do que a ponte leva e a conversa inteira deixava de abrir.
     */
    private fun slim(groups: List<JSONObject>, over: Int) {
        var left = over
        for (item in groups.flatMap { it.optJSONObject("changes")?.optJSONArray("items").objects() }) {
            if (left <= 0) return
            val patch = item.text("patch").ifEmpty { continue }
            left -= bytes(JSONObject.quote(patch))
            item.put("patch", "").put("more", true)
        }
    }

    /** As linhas que mudaram, com uma de contexto em volta. O segundo valor diz se coube tudo. */
    private fun snippet(patch: String): Pair<String, Boolean> {
        val start = patch.lines().indexOfFirst { it.startsWith("@@") }.coerceAtLeast(0)
        val lines = patch.trimEnd().lines().drop(start)
        fun changed(at: Int) = lines.getOrNull(at)?.let { it.startsWith("+") || it.startsWith("-") } == true
        val near = lines.filterIndexed { at, line -> line.startsWith("@@") || changed(at) || changed(at - 1) || changed(at + 1) }
        val cut = near.take(PATCH_LINES).map { if (it.length > PATCH_WIDTH) it.take(PATCH_WIDTH) + "…" else it }
        return cut.joinToString("\n") to (cut.size == near.size)
    }

    /** As imagens mais novas, no formato de anexo que [Picture.attached] lê. */
    private fun images(files: List<JSONObject>): JSONArray? = files.filter { it.text("kind") == "image" }.takeLast(IMAGES).ifEmpty { null }
        ?.let { list -> JSONArray(list.map { JSONObject(it, IMAGE).put("name", it.text("name").take(80)) }) }

    fun inventory(source: JSONObject): JSONObject = once(source) {
        val rows = source.optJSONArray("sessions").objects()
        val waiting = source.optJSONArray("pending").objects().map { it.text("session") }.toSet()
        val (first, rest) = rows.partition { row -> row.text("id") in waiting || Session.of(row)?.let { it.active || it.situation == Situation.BLOCKED } == true }
        val sessions = (first + rest.sortedByDescending { it.optLong("updated") }.take(SESSIONS)).take(80)
        json(
            "machine" to source.opt("machine"), "now" to source.opt("now"), "capabilities" to source.opt("capabilities"),
            "agents" to JSONArray(source.optJSONArray("agents").objects().map { JSONObject(it, AGENT) }),
            "projects" to JSONArray(source.optJSONArray("projects").objects().map { JSONObject(it, PROJECT) }),
            "sessions" to fit(sessions.map { row -> JSONObject(row, SESSION).put("title", row.text("title").take(160)).put("tests", tests(row, 80)) }),
            "pending" to pending(source.optJSONArray("pending")),
        )
    }

    fun board(source: JSONObject): JSONObject = once(source) {
        val rows = source.optJSONArray("cards").objects()
        val open = rows.filter { it.text("column") != "delivered" || it.text("flag").isNotEmpty() }
        val delivered = rows.filter { it !in open }.sortedByDescending { it.optLong("updatedAt") }.take(5)
        // Se nem tudo couber, fica o que é mais urgente.
        val cards = (open + delivered).sortedBy { (Situation.of(it.text("situation")) ?: Situation.IDLE).rank }
        json(
            "controls" to source.opt("controls"), "limited" to source.opt("limited"),
            "projects" to JSONArray(source.optJSONArray("projects").objects().map { JSONObject(it, REPO) }),
            "cards" to fit(cards.map { row -> JSONObject(row, CARD).put("excerpt", row.text("excerpt").take(200)).put("tests", tests(row, 80)) }),
        )
    }

    fun card(source: JSONObject): JSONObject = once(source) {
        val events = source.optJSONArray("events").objects().sortedBy { it.optLong("seq") }
        json(
            "card" to source.optJSONObject("card")?.let { row ->
                JSONObject(row, CARD).put("excerpt", row.text("excerpt").ifEmpty { row.text("spec") }.take(600)).put("tests", tests(row, 600))
                    .put("acceptance", row.opt("acceptance")).put("branch", row.opt("branch"))
            },
            "events" to JSONArray(events.takeLast(12).map { row -> JSONObject(row, EVENT).put("text", row.text("text").take(600)) }),
            // Os prints ficam à parte: os últimos podem ser mais antigos do que as novidades mostradas.
            "evidence" to JSONArray(events.flatMap { it.optJSONArray("images").objects() }.takeLast(IMAGES)),
        )
    }

    private fun tests(row: JSONObject, summary: Int): Any = row.optJSONObject("tests")
        ?.let { JSONObject(it, TESTS).put("summary", it.text("summary").take(summary)) } ?: JSONObject.NULL

    private inline fun once(source: JSONObject, cut: () -> JSONObject): JSONObject = if (source.optBoolean(MARK)) source else cut().put(MARK, true)

    /** Do começo da lista até encher o espaço. */
    private fun fit(rows: List<JSONObject>): JSONArray {
        var left = ROOM
        return JSONArray(
            rows.takeWhile {
                left -= it.toString().toByteArray().size
                left >= 0
            },
        )
    }

    private fun pending(source: JSONArray?) = JSONArray(
        source.objects().map { row ->
            JSONObject(row, PENDING).put("detail", row.text("detail").take(DETAIL_ROOM)).put("summary", row.text("summary").take(SUMMARY_ROOM))
        },
    )

    /** O pedido chegou inteiro: dá para ler tudo antes de decidir, sem abrir em outro aparelho. */
    fun whole(pending: Pending) = pending.detail.length < DETAIL_ROOM && pending.summary.length < SUMMARY_ROOM

    private val SPOKEN = setOf("user", "assistant")
    private val DETAIL = arrayOf("session", "running", "draft", "now", "activity", "mode")
    private val SESSION = arrayOf(
        "id", "project", "agent", "title", "status", "state", "external", "hook", "live", "updated", "finished", "activity", "card",
        "situation", "situationText", "situationAt", "stoppedBy", "progress", "cardRef", "check", "dismissed",
    )
    private val PENDING = arrayOf("id", "session", "kind", "title", "tool", "options", "questions", "schema", "expiry")
    private val CARD = arrayOf(
        "id", "number", "version", "title", "column", "stage", "flag", "flagReason", "hold", "project", "session", "url", "pr", "deployment", "updatedAt",
        "situation", "situationText", "situationAt", "stoppedBy", "progress", "now", "origin", "priority", "coder", "reviewer", "environment", "costUsd",
    )
    private val EVENT = arrayOf("author", "kind", "text", "url", "at", "important", "images")
    private val TESTS = arrayOf("state", "total", "passed", "failed", "failures", "at", "source", "previous")
    private val IMAGE = arrayOf("id", "name", "kind", "width", "height")
    private val AGENT = arrayOf("id", "name", "available", "capabilities")
    private val PROJECT = arrayOf("id", "name", "available", "reason", "repos", "root")
    private val REPO = arrayOf("id", "name", "host", "enabled", "repo")
}
