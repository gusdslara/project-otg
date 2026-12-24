package otg

import org.json.JSONArray
import org.json.JSONObject

/** Falha com o status HTTP do servidor (0 quando a rede nem respondeu). */
class Failure(val status: Int, message: String) : Exception(message)

fun json(vararg pairs: Pair<String, Any?>) = JSONObject().apply { for ((key, value) in pairs) put(key, value ?: JSONObject.NULL) }

fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }

fun JSONObject.text(key: String): String = if (isNull(key)) "" else optString(key)

val ID = Regex("[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}")

data class Option(val id: String, val label: String, val kind: String)

data class Question(val question: String, val header: String, val multiSelect: Boolean, val options: List<String>)

/** Pedido de permissão, pergunta ou formulário que um agente está esperando. */
data class Pending(
    val id: String,
    val session: String,
    val kind: String,
    val title: String,
    val summary: String,
    val detail: String,
    val tool: String,
    val options: List<Option>,
    val questions: List<Question>,
    val expiry: Long,
) {
    val permission get() = kind == "permission"

    /** Texto que explica o que está sendo pedido. */
    val body: String get() = summary.ifBlank { questions.firstOrNull()?.question.orEmpty() }.ifBlank { title }

    val allowOnce: Option? get() = options.firstOrNull { it.kind == "once" }
        ?: options.firstOrNull { it.kind.isEmpty() && it.id.equals("allow", true) }
    val deny: Option? get() = options.firstOrNull { it.kind == "deny" } ?: options.firstOrNull { DENY.containsMatchIn(it.id) }

    /** Pergunta que cabe em um toque ou uma frase: uma só, de escolha única. */
    val simpleQuestion: Question? get() = questions.singleOrNull()?.takeIf { kind == "question" && !it.multiSelect }

    fun denyBody(): JSONObject = deny?.let { json("pending" to id, "option" to it.id) } ?: json("pending" to id, "cancelled" to true)

    fun allowBody(): JSONObject? = allowOnce?.let { json("pending" to id, "option" to it.id) }

    fun answerBody(text: String): JSONObject? = simpleQuestion?.let {
        json("pending" to id, "answers" to JSONObject().put(it.question, text))
    }

    companion object {
        private val DENY = Regex("deny|decline|reject|negar", RegexOption.IGNORE_CASE)

        fun of(data: JSONObject): Pending? {
            val id = data.text("id")
            val session = data.text("session")
            if (!ID.matches(id) || !ID.matches(session)) return null
            return Pending(
                id, session, data.text("kind"), data.text("title"), data.text("summary"), data.text("detail"), data.text("tool"),
                data.optJSONArray("options").objects().map { Option(it.text("id"), it.text("label"), it.text("kind")) },
                data.optJSONArray("questions").objects().map { row ->
                    Question(
                        row.text("question"), row.text("header"), row.optBoolean("multiSelect"),
                        row.optJSONArray("options").objects().map { it.text("label") }.filter { it.isNotEmpty() },
                    )
                },
                data.optLong("expiry"),
            )
        }
    }
}

/** Linha do inventário. */
data class Session(
    val id: String,
    val title: String,
    val agent: String,
    val project: String,
    val state: String,
    val external: Boolean,
    val live: String,
    val card: String,
    val updated: Long,
    val finished: Long,
    val activity: String,
) {
    val running get() = state == "running"
    val waiting get() = state == "waiting_input"
    val active get() = running || waiting

    companion object {
        fun of(row: JSONObject): Session? {
            val id = row.text("id")
            if (!ID.matches(id)) return null
            val status = row.text("status")
            val live = row.text("live")
            val state = row.text("state").ifEmpty {
                when {
                    status == "aguardando" -> "waiting_input"
                    status == "em execução" || live == "busy" -> "running"
                    status == "erro" -> "error"
                    status == "interrompida" -> "interrupted"
                    status == "pronta" -> "completed"
                    else -> "idle"
                }
            }
            val activity = row.optJSONObject("activity")
            return Session(
                id, row.text("title").ifBlank { "Conversa" }, row.text("agent"), row.text("project"), state, row.optBoolean("external"), live,
                row.text("card"), row.optLong("updated"), row.optLong("finished"), activity?.let { phase(it) }.orEmpty(),
            )
        }

        private fun phase(activity: JSONObject): String = when (activity.text("phase")) {
            "starting" -> "Iniciando"
            "thinking" -> "Pensando"
            "writing" -> "Escrevendo"
            "tool" -> activity.text("label").ifBlank { "Usando uma ferramenta" }
            else -> activity.text("label")
        }
    }
}

fun agentName(id: String) = when (id) {
    "claude" -> "Claude Code"
    "codex" -> "Codex"
    "antigravity" -> "Antigravity"
    else -> id.ifEmpty { "Agente" }
}

/** Resumo de um card do Kanban. */
data class Card(
    val id: String,
    val number: Int,
    val version: Int,
    val title: String,
    val excerpt: String,
    val column: String,
    val stage: String,
    val flag: String,
    val flagReason: String,
    val hold: String,
    val project: String,
    val host: String,
    val session: String,
    val sessionHost: String,
    val url: String,
    val prUrl: String,
    val prNumber: Int,
    val healthy: Boolean,
    val deployed: String,
    val archived: Boolean,
) {
    val working get() = stage in WORKING && flag.isEmpty()

    companion object {
        private val WORKING = setOf("preparing", "coding", "testing", "opening_pr", "reviewing", "merging", "publishing", "checking")

        fun of(row: JSONObject): Card? {
            val id = row.text("id")
            if (!ID.matches(id)) return null
            val session = row.optJSONObject("session") ?: JSONObject()
            val project = row.optJSONObject("project") ?: JSONObject()
            val deployment = row.optJSONObject("deployment") ?: JSONObject()
            val pr = row.optJSONObject("pr") ?: JSONObject()
            return Card(
                id, row.optInt("number"), row.optInt("version"), row.text("title"), row.text("excerpt").ifBlank { row.text("spec") }, row.text("column"),
                row.text("stage"), row.text("flag"), row.text("flagReason"), row.text("hold"), project.text("name"), project.text("host"),
                session.text("id"), session.text("host"), row.text("url"), pr.text("url"), pr.optInt("number"),
                deployment.optBoolean("healthy"), deployment.text("sha"), row.has("archivedAt") && !row.isNull("archivedAt"),
            )
        }

        fun column(id: String) = when (id) {
            "ideas" -> "Ideias"
            "todo" -> "A fazer"
            "coding" -> "Programando"
            "ready" -> "Pronto"
            "review" -> "Review"
            "delivered" -> "Entregue"
            else -> id
        }

        fun stage(id: String) = when (id) {
            "idle" -> "Parado"
            "queued" -> "Na fila"
            "preparing" -> "Preparando"
            "coding" -> "Programando"
            "testing" -> "Testando"
            "opening_pr" -> "Abrindo PR"
            "waiting_review" -> "Aguardando review"
            "reviewing" -> "Revisando"
            "merging" -> "Fazendo merge"
            "waiting_publish" -> "Aguardando publicação"
            "publishing" -> "Publicando"
            "checking" -> "Conferindo o site"
            "done" -> "Concluído"
            else -> id
        }
    }
}
