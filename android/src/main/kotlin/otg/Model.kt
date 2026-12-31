package otg

import androidx.annotation.StringRes
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import otg.project.R

/**
 * Falha com o status HTTP do servidor (0 quando a rede nem respondeu). `data` é o corpo que veio junto. `unsure`: o pedido
 * pode ter chegado, só faltou a resposta; repetir é seguro apenas com a mesma chave.
 */
class Failure(val status: Int, message: String, val data: JSONObject = JSONObject(), val unsure: Boolean = status == 504) : Exception(message) {
    /** O servidor respondeu, mas a máquina está desligada ou sem rede. */
    val pcOff get() = status == 503 && data.optBoolean("offline")

    /**
     * Falta um administrador aprovar este aparelho. O contrato não tem um campo para isto e outra recusa também é 403, então
     * vale o texto que o servidor e a máquina respondem.
     */
    val unapproved get() = status == 403 && (data.optBoolean("pending") || data.text("error") == "Espere um administrador aprovar este aparelho.")

    /** A senha está certa e falta o código do segundo fator, ou o que foi mandado não serve. */
    val needsCode get() = status == 401 && data.optBoolean("needsCode")

    /** Só a senha não diz quem é: este servidor tem contas. */
    val needsEmail get() = status == 401 && data.text("error") in setOf("Entre com o seu e-mail e a sua senha.", "Atualize o aplicativo para entrar com segundo fator.")
}

fun json(vararg pairs: Pair<String, Any?>) = JSONObject().apply { for ((key, value) in pairs) put(key, value ?: JSONObject.NULL) }

fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }

fun JSONArray?.texts(): List<String> = if (this == null) emptyList() else (0 until length()).map { optString(it) }.filter { it.isNotBlank() }

fun JSONObject.text(key: String): String = if (isNull(key)) "" else optString(key)

fun JSONObject.number(key: String): Int? = if (isNull(key)) null else (opt(key) as? Number)?.toInt()

val ID = Regex("[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}")

data class Option(val id: String, val label: String, val kind: String)

data class Question(
    val question: String,
    val header: String,
    val multiSelect: Boolean,
    val options: List<String>,
    /** Explicação de cada opção que tem uma. */
    val hints: Map<String, String> = emptyMap(),
)

/** Andamento contado pela lista de tarefas da IA ou, nos cards, pelo servidor. `percent` nulo: ainda não se sabe. */
data class Progress(val percent: Int?, val done: Int, val total: Int, val label: String) {
    companion object {
        fun of(row: JSONObject?): Progress? = row?.let { Progress(it.number("percent")?.coerceIn(0, 100), it.optInt("done"), it.optInt("total"), it.text("label")) }
    }
}

/** Último resultado de testes conhecido. */
data class Tests(
    val state: TestState,
    val total: Int?,
    val passed: Int?,
    val failed: Int?,
    val failures: List<String>,
    val summary: String,
    val at: Long,
    /** Rodados pelo motor do Kanban; os outros foram só vistos na conversa. */
    val official: Boolean,
    /** Sobrou da tentativa anterior: não diz nada sobre o que a IA faz agora. */
    val previous: Boolean = false,
) {
    val tone get() = if (previous) Tone.MUTED else state.tone

    /** "128 passaram", "2 de 130 falharam" ou só o estado, quando não há números. */
    val text: String get() = if (previous) tr(R.string.tests_before, result.replaceFirstChar { it.lowercase() }) else result

    private val result: String get() {
        val count = if (state == TestState.PASSED) passed ?: total else failed
        return when {
            state == TestState.RUNNING || count == null || count == 0 -> state.label
            state == TestState.PASSED -> trn(R.plurals.tests_passed, count)
            total != null -> trn(R.plurals.tests_failed_of, count, count, total)
            else -> trn(R.plurals.tests_failed, count)
        }
    }

    companion object {
        fun of(row: JSONObject?): Tests? {
            val state = TestState.of(row?.text("state").orEmpty()) ?: return null
            return Tests(
                state, row!!.number("total"), row.number("passed"), row.number("failed"), row.optJSONArray("failures").texts(), row.text("summary"),
                row.optLong("at"), row.text("source") == "engine", row.optBoolean("previous"),
            )
        }
    }
}

data class CardRef(val id: String, val number: Int, val title: String) {
    companion object {
        fun of(row: JSONObject?): CardRef? = row?.takeIf { ID.matches(it.text("id")) }?.let { CardRef(it.text("id"), it.optInt("number"), it.text("title")) }
    }
}

/** Imagem de um card ou de uma conversa; o conteúdo vem à parte, por [Pictures]. */
data class Picture(val id: String, val width: Int, val height: Int, val caption: String) {
    companion object {
        fun of(row: JSONObject): Picture? =
            row.text("id").takeIf(ID::matches)?.let { Picture(it, row.optInt("width"), row.optInt("height"), row.text("caption").ifEmpty { row.text("name") }) }

        /** Só as imagens de uma lista de anexos. */
        fun attached(rows: JSONArray?): List<Picture> = rows.objects().filter { it.text("kind") == "image" }.mapNotNull(::of)
    }
}

/** Agente, modelo e esforço escolhidos para um papel no card. */
data class Worker(val agent: String, val model: String, val effort: String) {
    val text get() = listOf(agentName(agent), model, effort).filter { it.isNotEmpty() }.joinToString(" · ")

    companion object {
        fun of(row: JSONObject?): Worker? = row?.takeIf { it.text("agent").isNotEmpty() }?.let { Worker(it.text("agent"), it.text("model"), it.text("effort")) }
    }
}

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
    val body: String get() = summary.ifBlank { questions.firstOrNull()?.question.orEmpty() }.ifBlank { said(title) }

    val allowOnce: Option? get() = options.firstOrNull { it.kind == "once" }
        ?: options.firstOrNull { it.kind.isEmpty() && it.id.equals("allow", true) }
    val deny: Option? get() = options.firstOrNull { it.kind == "deny" } ?: options.firstOrNull { DENY.containsMatchIn(it.id) }

    /** Vale até a conversa acabar, sem gravar nada na máquina. */
    val allowSession: Option? get() = options.firstOrNull { it.kind == "session" }

    /** Grava a regra na máquina: vale também para as próximas conversas. */
    val allowAlways: Option? get() = options.firstOrNull { it.kind == "always" }

    /** Pergunta que cabe em um toque ou uma frase: uma só, de escolha única. */
    val simpleQuestion: Question? get() = questions.singleOrNull()?.takeIf { kind == "question" && !it.multiSelect }

    /** Resposta a uma ou mais perguntas, cada uma com uma ou mais escolhas. Nula enquanto faltar alguma. */
    fun answersBody(chosen: Map<String, List<String>>): JSONObject? {
        val answers = JSONObject()
        for (item in questions) {
            val picked = chosen[item.question].orEmpty().filter { it.isNotBlank() }.ifEmpty { return null }
            answers.put(item.question, if (item.multiSelect) JSONArray(picked) else picked.first())
        }
        return if (kind == "question" && questions.isNotEmpty()) json("pending" to id, "answers" to answers) else null
    }

    fun denyBody(): JSONObject = deny?.let { json("pending" to id, "option" to it.id) } ?: json("pending" to id, "cancelled" to true)

    fun allowBody(): JSONObject? = allowOnce?.let { json("pending" to id, "option" to it.id) }

    fun sessionBody(): JSONObject? = allowSession?.let { json("pending" to id, "option" to it.id) }

    fun alwaysBody(): JSONObject? = allowAlways?.let { json("pending" to id, "option" to it.id) }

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
                    val options = row.optJSONArray("options").objects().filter { it.text("label").isNotEmpty() }
                    Question(
                        row.text("question"), row.text("header"), row.optBoolean("multiSelect"), options.map { it.text("label") },
                        options.filter { it.text("description").isNotEmpty() }.associate { it.text("label") to it.text("description") },
                    )
                },
                data.optLong("expiry"),
            )
        }
    }
}

/** Linha do inventário. O estado que vale é `situation`; `activity` é o detalhe que muda a toda hora. */
data class Session(
    val id: String,
    val title: String,
    val agent: String,
    val project: String,
    val situation: Situation,
    val situationText: String,
    /** Quando entrou neste estado, no relógio da máquina. */
    val situationAt: Long,
    val external: Boolean,
    /** Sessão do terminal cujos pedidos chegam por aqui, com botões. */
    val hook: Boolean,
    /** Card do motor do Kanban que esta sessão executa. */
    val card: String,
    /** Card ligado, do motor ou criado sozinho para a sessão. */
    val cardRef: CardRef?,
    val updated: Long,
    val activity: String,
    val progress: Progress?,
    val tests: Tests?,
    /** Quem interrompeu: "user", "restart" ou "agent". */
    val stoppedBy: String,
) {
    val running get() = situation == Situation.WORKING
    val waiting get() = situation == Situation.QUESTION || situation == Situation.PERMISSION
    val active get() = running || waiting

    /** Uma linha que diz o que está acontecendo, nunca vazia. */
    val headline get() = said(situationText.ifBlank { activity }).ifBlank { situation.label }

    companion object {
        fun of(row: JSONObject): Session? {
            val id = row.text("id")
            if (!ID.matches(id)) return null
            val own = Situation.of(row.text("situation")) ?: legacy(row)
            // "Concluída" só depois da conferência da máquina: com algo em aberto, a conversa diz o mesmo que o card dela.
            val check = row.optJSONObject("check")?.takeIf { own == Situation.DONE && !row.optBoolean("dismissed") }
            val situation = when (check?.text("state")) {
                "checking" -> Situation.WORKING
                "pending", "unsure" -> Situation.BLOCKED
                else -> own
            }
            val open = check?.takeIf { situation == Situation.BLOCKED }?.optJSONArray("items").texts().joinToString(" ")
            return Session(
                id, row.text("title").ifBlank { tr(R.string.talk) }, row.text("agent"), row.text("project"),
                situation, open.ifBlank { row.text("situationText") }, row.optLong("situationAt").takeIf { it > 0 } ?: row.optLong("finished"),
                row.optBoolean("external"), row.optBoolean("hook"), row.text("card"), CardRef.of(row.optJSONObject("cardRef")), row.optLong("updated"),
                row.optJSONObject("activity")?.let(::phase).orEmpty(), Progress.of(row.optJSONObject("progress")), Tests.of(row.optJSONObject("tests")), row.text("stoppedBy"),
            )
        }

        /** Máquina com uma versão anterior ao estado único. */
        private fun legacy(row: JSONObject): Situation {
            val status = row.text("status")
            return when (row.text("state")) {
                "running" -> Situation.WORKING
                "waiting_input" -> Situation.QUESTION
                "error" -> Situation.ERROR
                "interrupted" -> Situation.INTERRUPTED
                "completed" -> Situation.DONE
                "" -> when {
                    status == "aguardando" -> Situation.QUESTION
                    status == "em execução" || row.text("live") == "busy" -> Situation.WORKING
                    status == "erro" -> Situation.ERROR
                    status == "interrompida" -> Situation.INTERRUPTED
                    status == "pronta" -> Situation.DONE
                    else -> Situation.IDLE
                }
                else -> Situation.IDLE
            }
        }

        private fun phase(activity: JSONObject): String = when (activity.text("phase")) {
            "starting" -> tr(R.string.phase_starting)
            "thinking" -> tr(R.string.phase_thinking)
            "writing" -> tr(R.string.phase_writing)
            "tool" -> activity.text("label").ifBlank { tr(R.string.phase_tool) }
            else -> activity.text("label")
        }
    }
}

fun agentName(id: String) = when (id) {
    "claude" -> "Claude Code"
    "codex" -> "Codex"
    "antigravity" -> "Antigravity"
    else -> id.ifEmpty { tr(R.string.agent) }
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
    val archived: Boolean,
    val situation: Situation,
    val situationText: String,
    val situationAt: Long,
    val progress: Progress?,
    /** O que a IA faz agora, em poucas palavras. */
    val now: String,
    val tests: Tests?,
    /** Nasceu de uma sessão aberta direto; o motor nunca o executa. */
    val ofSession: Boolean,
    val criteria: List<Criterion>,
    val coder: Worker?,
    val reviewer: Worker?,
    val merged: Boolean,
    /** Quem interrompeu: `user` é o dono, que não precisa ser avisado do que ele mesmo fez. */
    val stoppedBy: String,
    /** Quanto já custou, em dólares; nulo quando a IA não informa. */
    val cost: Double?,
) {
    /** Parou e só segue com o dono: sai de "Em andamento" e entra em "Espera você", como no site. */
    val stopped get() = situation.needsYou || column == "coding" && (situation == Situation.INTERRUPTED || situation == Situation.PAUSED)

    /** A IA espera uma resposta do dono. */
    val waiting get() = situation == Situation.QUESTION || situation == Situation.PERMISSION
    val price get() = cost?.let { String.format(Locale.getDefault(), "US$ %.2f", it) } ?: tr(R.string.not_reported)
    val name get() = "#$number $title"
    val working get() = stage in WORKING && flag.isEmpty()
    val headline get() = said(now.ifBlank { situationText }).ifBlank { situation.label }

    /** O que dá para fazer agora, do mais útil para o menos. O servidor confere de novo e explica quando recusa. */
    val actions: List<CardAction> get() = when {
        archived -> emptyList()
        ofSession -> when {
            column == "delivered" -> listOf(CardAction.REOPEN, CardAction.ARCHIVE)
            situation == Situation.WORKING -> emptyList()
            else -> listOf(CardAction.CONCLUDE, CardAction.ARCHIVE)
        }
        column == "ideas" -> listOf(CardAction.PLAN, CardAction.ARCHIVE)
        column == "delivered" -> listOf(CardAction.ARCHIVE)
        column == "todo" -> listOf(if (stage == "queued") CardAction.PAUSE else CardAction.START, CardAction.CANCEL)
        else -> {
            val first = when (flag) {
                "needs_you" -> when (hold) {
                    // A resposta vai por escrito ou pelo pedido aberto na conversa.
                    "question", "pending" -> emptyList()
                    "spec_changed" -> listOf(CardAction.APPROVE, CardAction.RETRY)
                    else -> listOf(CardAction.APPROVE)
                }
                "failed" -> listOf(CardAction.RETRY)
                "paused" -> listOf(CardAction.RESUME)
                else -> when {
                    column == "ready" -> listOf(CardAction.REVIEW)
                    stage == "waiting_publish" -> listOf(CardAction.PUBLISH)
                    else -> listOf(CardAction.PAUSE)
                }
            }
            first + if (merged) emptyList() else listOfNotNull(CardAction.TAKE_OVER.takeIf { session.isNotEmpty() && hold != "taken_over" }, CardAction.CANCEL)
        }
    }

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
                deployment.optBoolean("healthy"), row.has("archivedAt") && !row.isNull("archivedAt"),
                Situation.of(row.text("situation")) ?: Situation.IDLE, row.text("situationText"), row.optLong("situationAt"),
                Progress.of(row.optJSONObject("progress")), row.text("now"), Tests.of(row.optJSONObject("tests")), row.text("origin") == "session",
                row.optJSONArray("acceptance").objects().map { Criterion(it.text("text"), it.optBoolean("done")) },
                Worker.of(row.optJSONObject("coder")), Worker.of(row.optJSONObject("reviewer")), pr.text("state") == "merged", row.text("stoppedBy"),
                if (row.isNull("costUsd")) null else (row.opt("costUsd") as? Number)?.toDouble(),
            )
        }

        fun column(id: String) = when (id) {
            "ideas" -> tr(R.string.column_ideas)
            "todo" -> tr(R.string.column_todo)
            "coding" -> tr(R.string.stage_coding)
            "ready" -> tr(R.string.column_ready)
            "review" -> tr(R.string.review)
            "delivered" -> tr(R.string.column_delivered)
            else -> id
        }

        fun stage(id: String) = when (id) {
            "idle" -> tr(R.string.stage_stopped)
            "queued" -> tr(R.string.stage_queued)
            "preparing" -> tr(R.string.stage_preparing)
            "coding" -> tr(R.string.stage_coding)
            "testing" -> tr(R.string.stage_testing)
            "opening_pr" -> tr(R.string.stage_pr)
            "waiting_review" -> tr(R.string.stage_wait_review)
            "reviewing" -> tr(R.string.stage_reviewing)
            "merging" -> tr(R.string.stage_merging)
            "waiting_publish" -> tr(R.string.stage_wait_publish)
            "publishing" -> tr(R.string.stage_publishing)
            "checking" -> tr(R.string.stage_checking)
            "done" -> tr(R.string.finished)
            else -> id
        }
    }
}

data class Criterion(val text: String, val done: Boolean)

/** Repositório do quadro, para escolher onde nasce um card novo. `repo`: dono/nome no GitHub; o quadro guarda um destes por máquina. */
data class Repo(val id: String, val name: String, val host: String, val enabled: Boolean, val repo: String = "") {
    companion object {
        fun of(row: JSONObject): Repo? =
            row.text("id").takeIf(ID::matches)?.let { Repo(it, row.text("name").ifEmpty { it }, row.text("host"), row.optBoolean("enabled", true), row.text("repo")) }
    }
}

/** Ação de um botão no card. `confirm`: autoriza merge, publica ou descarta trabalho, então a tela pergunta antes. */
enum class CardAction(private val action: String, @param:StringRes private val text: Int, val confirm: Boolean = false) {
    START("start", R.string.action_start),
    APPROVE("resume", R.string.action_approve, true),
    RESUME("resume", R.string.action_resume),
    RETRY("retry", R.string.try_again),
    REVIEW("review", R.string.action_to_review, true),
    PUBLISH("publish", R.string.action_publish, true),
    PAUSE("pause", R.string.action_pause),
    TAKE_OVER("take_over", R.string.action_take, true),
    PLAN("todo", R.string.action_to_todo),
    CONCLUDE("conclude", R.string.action_finish),
    REOPEN("reopen", R.string.action_reopen),
    CANCEL("cancel", R.string.cancel, true),
    ARCHIVE("archive", R.string.action_archive, true),
    ;

    val label: String get() = tr(text)

    /** Caminho e corpo do pedido ao Kanban. `force`: o dono confirmou depois de saber que a IA ainda espera uma resposta. */
    fun request(card: Card, force: Boolean = false): Pair<String, JSONObject> = when (this) {
        REVIEW, PLAN -> "/cards/${card.id}/move" to json("column" to action, "version" to card.version)
        else -> "/cards/${card.id}/action" to json("action" to action).apply { if (force) put("force", true) }
    }
}

/** Uma novidade na linha do tempo do card. */
data class CardEvent(val author: String, val kind: String, val text: String, val url: String, val at: Long, val important: Boolean, val images: List<Picture>) {
    companion object {
        fun of(row: JSONObject) = CardEvent(
            row.text("author"), row.text("kind"), row.text("text"), row.text("url"), row.optLong("at"), row.optBoolean("important"),
            row.optJSONArray("images").objects().mapNotNull(Picture::of),
        )
    }
}

/** Uma opção que pode estar desligada, com o motivo para mostrar no lugar dela. */
data class Ability(val ready: Boolean, val reason: String) {
    companion object {
        /** Máquina antiga não informa: a opção fica ligada e o servidor responde se não der. */
        fun of(row: JSONObject?) = Ability(row?.optBoolean("ready", true) ?: true, said(row?.text("reason").orEmpty()))
    }
}

/** Um modelo ou um esforço que o agente aceita. */
data class Choice(val id: String, val name: String)

/** Os mesmos nomes do console. */
fun effortName(id: String) = when (id) {
    "xhigh" -> "XHigh"
    else -> id.replaceFirstChar(Char::uppercase)
}

/** Agente instalado na máquina e o que ele sabe fazer. */
data class Agent(
    val id: String,
    val name: String,
    val ability: Ability,
    val modes: List<String>,
    val questions: Boolean,
    val plan: Boolean,
    val coder: Boolean,
    val reviewer: Boolean,
    /** Por que não pode cuidar de cards. */
    val cardsReason: String,
    /** Modelos que aceita, sem o "default": sem escolha, vale o padrão do agente. */
    val models: List<Choice>,
    val efforts: List<Choice>,
) {
    companion object {
        fun of(row: JSONObject): Agent {
            val about = row.optJSONObject("capabilities")
            val cards = about?.optJSONObject("cards")
            val installed = row.optBoolean("available", true)
            return Agent(
                row.text("id"), row.text("name").ifEmpty { agentName(row.text("id")) },
                if (installed) Ability.of(about) else Ability(false, said(about?.text("reason").orEmpty()).ifEmpty { tr(R.string.agent_missing) }),
                about?.optJSONArray("modes").texts(), about?.optBoolean("questions") == true, about?.optBoolean("plan") == true,
                cards?.optBoolean("coder") == true, cards?.optBoolean("reviewer") == true, said(cards?.text("reason").orEmpty()),
                row.optJSONArray("models").objects().map { Choice(it.text("id"), it.text("label").ifEmpty { it.text("id") }) }.filter { it.id.isNotEmpty() && it.id != "default" },
                row.optJSONArray("efforts").texts().map { Choice(it, effortName(it)) },
            )
        }
    }
}

/** `repo`: dono/nome no GitHub, quando a pasta é de um só repositório. `root`: guarda outros projetos, não é um. */
data class ProjectFolder(val id: String, val name: String, val ability: Ability, val repo: String = "", val root: Boolean = false)

/** O que uma máquina oferece: agentes, pastas e serviços, cada um ligado ou desligado com o motivo. */
data class Abilities(val agents: List<Agent>, val projects: List<ProjectFolder>, val command: Ability, val transcription: Ability, val terminal: Ability, val images: Ability) {
    companion object {
        fun of(inventory: JSONObject): Abilities {
            val pc = inventory.optJSONObject("capabilities")
            return Abilities(
                inventory.optJSONArray("agents").objects().map(Agent::of),
                inventory.optJSONArray("projects").objects().map {
                    val repos = it.optJSONArray("repos")
                    val root = it.optBoolean("root")
                    ProjectFolder(
                        it.text("id"), it.text("name").ifEmpty { it.text("id") }, Ability(it.optBoolean("available", true), said(it.text("reason"))),
                        repos?.takeIf { all -> all.length() == 1 && !root }?.optString(0).orEmpty(), root,
                    )
                },
                Ability.of(pc?.optJSONObject("command")), Ability.of(pc?.optJSONObject("transcription")), Ability.of(pc?.optJSONObject("terminal")),
                Ability.of(pc?.optJSONObject("images")),
            )
        }
    }
}
