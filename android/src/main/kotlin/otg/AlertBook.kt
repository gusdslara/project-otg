package otg

import org.json.JSONArray
import org.json.JSONObject

enum class Channel(val id: String) { NEEDS("needs"), RESULTS("results"), DONE("done") }

/** O que uma notificação mostra e o que dá para fazer nela. */
data class Alert(
    val tag: String,
    val channel: Channel,
    val title: String,
    val body: String,
    val link: String,
    val pc: String = "",
    val session: String = "",
    val card: String = "",
    val pending: Pending? = null,
    /** Aceita uma mensagem escrita: resposta à pergunta, à conversa ou ao card. */
    val reply: Boolean = false,
    /** Por que não dá para permitir daqui. */
    val risk: String? = null,
) {
    fun save(): JSONObject = json(
        "tag" to tag, "channel" to channel.id, "title" to title, "body" to body, "link" to link, "pc" to pc, "session" to session,
        "card" to card, "reply" to reply, "risk" to risk,
        "pending" to pending?.let { item ->
            // O detalhe pode trazer código e segredos: fica fora do que é gravado.
            json(
                "id" to item.id, "session" to item.session, "kind" to item.kind, "title" to item.title, "summary" to item.summary, "tool" to item.tool,
                "expiry" to item.expiry,
                "options" to JSONArray(item.options.map { json("id" to it.id, "label" to it.label, "kind" to it.kind) }),
                "questions" to JSONArray(
                    item.questions.map { row ->
                        json(
                            "question" to row.question, "header" to row.header, "multiSelect" to row.multiSelect,
                            "options" to JSONArray(row.options.map { json("label" to it) }),
                        )
                    },
                ),
            )
        },
    )

    companion object {
        fun load(data: JSONObject): Alert? = Channel.entries.firstOrNull { it.id == data.text("channel") }?.let { channel ->
            Alert(
                data.text("tag"), channel, data.text("title"), data.text("body"), data.text("link"), data.text("pc"), data.text("session"),
                data.text("card"), data.optJSONObject("pending")?.let(Pending::of), data.optBoolean("reply"), data.text("risk").ifEmpty { null },
            )
        }
    }
}

sealed interface Change {
    data class Show(val alert: Alert) : Change

    data class Cancel(val tag: String) : Change
}

data class Counts(val needs: Int, val running: Int) {
    val text get() = when {
        needs == 0 && running == 0 -> "Tudo parado"
        else -> (if (needs == 1) "1 espera" else "$needs esperam") + ", $running rodando"
    }
}

/**
 * Memória do que já foi avisado. Recebe o estado inteiro ou eventos avulsos, em qualquer mistura, e devolve só o que
 * muda na bandeja: cada pendência vira uma notificação, que some quando alguém a resolve em outro lugar.
 */
class AlertBook(saved: JSONObject = JSONObject()) {
    private class Pc(val pending: MutableMap<String, Alert?> = linkedMapOf(), val active: MutableMap<String, Session> = linkedMapOf(), var seen: Long = 0)

    private data class Mark(val flag: String, val reason: String, val column: String, val deployed: String, val alert: Alert?, val session: String, val host: String)

    private val pcs = linkedMapOf<String, Pc>()
    private val cards = linkedMapOf<String, Mark>()
    private val expired = linkedMapOf<String, Alert>()

    init {
        val machines = saved.optJSONObject("pcs") ?: JSONObject()
        for (id in machines.keys()) {
            val row = machines.getJSONObject(id)
            val pc = Pc(seen = row.optLong("seen"))
            val pending = row.optJSONObject("pending") ?: JSONObject()
            for (key in pending.keys()) pc.pending[key] = pending.optJSONObject(key)?.let(Alert::load)
            for (item in row.optJSONArray("active").objects()) Session.of(item)?.let { pc.active[it.id] = it }
            pcs[id] = pc
        }
        val board = saved.optJSONObject("cards") ?: JSONObject()
        for (id in board.keys()) {
            val row = board.getJSONObject(id)
            cards[id] = Mark(
                row.text("flag"), row.text("reason"), row.text("column"), row.text("deployed"), row.optJSONObject("alert")?.let(Alert::load),
                row.text("session"), row.text("host"),
            )
        }
        for (row in saved.optJSONArray("expired").objects()) Alert.load(row)?.let { expired[it.tag] = it }
    }

    fun save(): JSONObject {
        val machines = JSONObject()
        for ((id, pc) in pcs) {
            val pending = JSONObject()
            for ((key, alert) in pc.pending) pending.put(key, alert?.save() ?: JSONObject.NULL)
            val active = pc.active.values.map {
                json(
                    "id" to it.id, "title" to it.title, "agent" to it.agent, "project" to it.project, "state" to it.state, "external" to it.external,
                    "live" to it.live, "card" to it.card, "updated" to it.updated,
                )
            }
            machines.put(id, json("seen" to pc.seen, "pending" to pending, "active" to JSONArray(active)))
        }
        val board = JSONObject()
        for ((id, mark) in cards) {
            board.put(
                id,
                json(
                    "flag" to mark.flag, "reason" to mark.reason, "column" to mark.column, "deployed" to mark.deployed, "alert" to mark.alert?.save(),
                    "session" to mark.session, "host" to mark.host,
                ),
            )
        }
        return json("pcs" to machines, "cards" to board, "expired" to JSONArray(expired.values.map { it.save() }))
    }

    val counts get() = Counts(
        pcs.values.sumOf { it.pending.size } + cards.values.count { it.flag == "needs_you" && it.alert != null },
        pcs.values.sumOf { pc -> pc.active.values.count { it.running } },
    )

    fun find(tag: String): Alert? = standing().firstOrNull { it.tag == tag }

    /** Avisos que continuam valendo. Depois de reiniciar o aparelho a bandeja está vazia e eles voltam. */
    fun standing(): List<Alert> = pcs.values.flatMap { it.pending.values.filterNotNull() } + cards.values.mapNotNull { it.alert } + expired.values

    /** Estado inteiro de um PC. */
    fun inventory(machine: Machine, snapshot: JSONObject): List<Change> {
        val changes = access(machine)
        val first = machine.id !in pcs
        val pc = pcs.getOrPut(machine.id) { Pc() }
        val sessions = snapshot.optJSONArray("sessions").objects().mapNotNull(Session::of).associateBy { it.id }
        val pending = snapshot.optJSONArray("pending").objects().mapNotNull(Pending::of)
        for (id in pc.pending.keys - pending.map { it.id }.toSet()) changes += settle(pc, machine.id, id)
        val seen = pc.seen
        for (session in sessions.values) changes += update(machine, pc, session, if (first || seen == 0L) Long.MAX_VALUE else seen)
        for (id in pc.active.keys - sessions.keys) pc.active -= id
        for (item in pending) changes += ask(machine, pc, item, sessions[item.session])
        pc.seen = maxOf(pc.seen, snapshot.optLong("now"), sessions.values.maxOfOrNull { it.finished } ?: 0)
        return changes
    }

    /** Um evento de /v1/events. */
    fun event(machine: Machine, item: JSONObject): List<Change> {
        val pc = pcs.getOrPut(machine.id) { Pc() }
        return when (item.text("type")) {
            "pending" -> item.optJSONObject("pending")?.let(Pending::of)?.let { ask(machine, pc, it, pc.active[it.session]) }.orEmpty()
            "pending.done" -> settle(pc, machine.id, item.text("id"))
            "session" -> item.optJSONObject("session")?.let(Session::of)?.let { session ->
                update(machine, pc, session, Long.MAX_VALUE).also { pc.seen = maxOf(pc.seen, session.finished, item.optLong("at")) }
            }.orEmpty()
            "session.removed" -> {
                val id = item.text("id")
                pc.active -= id
                pc.pending.filterValues { it?.session == id }.keys.toList().flatMap { settle(pc, machine.id, it) }
            }
            else -> emptyList()
        }
    }

    /** Quadro inteiro. */
    fun board(data: JSONObject): List<Change> {
        val rows = data.optJSONArray("cards").objects().mapNotNull(Card::of)
        val gone = cards.keys - rows.map { it.id }.toSet()
        return gone.flatMap(::drop) + rows.flatMap { card(it, it.id !in cards) }
    }

    fun boardEvent(item: JSONObject): List<Change> {
        if (item.text("type") != "card") return emptyList()
        val card = item.optJSONObject("card")?.let(Card::of) ?: return emptyList()
        // Um card que nasce por evento é novidade de verdade; só o primeiro quadro lido é ponto de partida.
        return if (card.archived) drop(card.id) else card(card, false)
    }

    /** O servidor recusou a credencial. Avisa uma vez, até o acesso voltar. */
    fun refused(machine: Machine): List<Change> {
        val tag = if (machine.account) "x/conta" else "x/" + machine.id
        if (tag in expired) return emptyList()
        val alert = Alert(
            tag, Channel.RESULTS, if (machine.account) "Sua sessão no OTG expirou" else "Acesso a ${machine.name} recusado",
            "Os avisos pararam. Toque para entrar de novo.", Links.LOGIN, pc = machine.id,
        )
        expired[tag] = alert
        return listOf(Change.Show(alert))
    }

    fun refused(id: String) = "x/$id" in expired

    /** Um PC saiu deste aparelho. */
    fun forget(id: String): List<Change> {
        val tags = pcs.remove(id)?.pending?.values?.filterNotNull()?.map { it.tag }.orEmpty() + listOfNotNull(expired.remove("x/$id")?.tag)
        return tags.map { Change.Cancel(it) }
    }

    private fun access(machine: Machine): MutableList<Change> =
        listOfNotNull(expired.remove(if (machine.account) "x/conta" else "x/" + machine.id)).map { Change.Cancel(it.tag) }.toMutableList()

    private fun ask(machine: Machine, pc: Pc, item: Pending, session: Session?): List<Change> {
        if (item.id in pc.pending) return emptyList()
        val changes = mutableListOf<Change>()
        val where = session?.title?.let { "$it\n" }.orEmpty()
        val alert = Alert(
            "p/${machine.id}/${item.id}", Channel.NEEDS, machine.name + " · " + item.title.ifBlank { if (item.permission) "Pedido de permissão" else "Pergunta" },
            where + item.body, Links.session(machine.id, item.session), machine.id, item.session, pending = item.copy(detail = ""),
            reply = item.simpleQuestion != null, risk = Risk.reason(item),
        )
        pc.pending[item.id] = alert
        // O card parado por causa desta mesma pendência não precisa de um segundo aviso.
        for ((id, mark) in cards) {
            if (mark.alert != null && mark.flag == "needs_you" && mark.session == item.session && mark.host == machine.id) {
                cards[id] = mark.copy(alert = null)
                changes += Change.Cancel(mark.alert.tag)
            }
        }
        changes += Change.Show(alert)
        return changes
    }

    private fun settle(pc: Pc, machine: String, id: String): List<Change> {
        if (id !in pc.pending) return emptyList()
        pc.pending.remove(id)
        return listOf(Change.Cancel("p/$machine/$id"))
    }

    /** `since`: sessões que terminaram depois disso, mesmo sem terem sido vistas rodando, também são novidade. */
    private fun update(machine: Machine, pc: Pc, session: Session, since: Long): List<Change> {
        val before = pc.active[session.id]
        val tag = "s/${machine.id}/${session.id}"
        if (session.active) {
            pc.active[session.id] = session
            return if (before == null) listOf(Change.Cancel(tag)) else emptyList()
        }
        pc.active -= session.id
        val news = before != null || session.finished > since
        // As sessões do Kanban são contadas pelo card.
        if (!news || session.card.isNotEmpty()) return emptyList()
        val (channel, label) = when {
            session.state == "error" -> Channel.RESULTS to "Falhou"
            session.state == "completed" -> Channel.DONE to "Terminou"
            session.state == "interrupted" -> Channel.DONE to "Interrompida"
            session.external && before?.running == true -> Channel.DONE to "Terminou no terminal"
            else -> return emptyList()
        }
        val alert = Alert(
            tag, channel, machine.name + " · " + label, session.title, Links.session(machine.id, session.id), machine.id, session.id,
            reply = !session.external,
        )
        return listOf(Change.Show(alert))
    }

    private fun drop(id: String): List<Change> {
        cards.remove(id)
        return listOf(Change.Cancel("c/$id"), Change.Cancel("cp/$id"))
    }

    private fun card(card: Card, first: Boolean): List<Change> {
        val before = cards[card.id]
        val changes = mutableListOf<Change>()
        val tag = "c/" + card.id
        val name = "#${card.number} ${card.title}"
        val where = card.project.ifEmpty { "Kanban" }
        fun alert(tag: String, channel: Channel, label: String, body: String) =
            Alert(tag, channel, "$where · $label", body, Links.card(card.id), card = card.id, reply = channel == Channel.NEEDS && card.hold == "question")

        val waiting = card.session.isNotEmpty() && pcs[card.sessionHost]?.pending?.values?.any { it?.session == card.session } == true
        var standing = before?.alert
        val changed = before == null || before.flag != card.flag || before.reason != card.flagReason
        if (changed) {
            val next = when {
                card.flag == "needs_you" && !waiting ->
                    alert(tag, Channel.NEEDS, "Precisa de você", listOf(name, card.flagReason).filter { it.isNotBlank() }.joinToString("\n"))
                card.flag == "failed" && !first -> alert(tag, Channel.RESULTS, "Falhou", listOf(name, card.flagReason).filter { it.isNotBlank() }.joinToString("\n"))
                else -> null
            }
            if (next != null) changes += Change.Show(next) else if (standing != null) changes += Change.Cancel(tag)
            standing = next
        }
        if (!first) {
            val published = card.healthy && card.deployed.isNotEmpty() && before?.deployed != card.deployed
            if (published) {
                changes += Change.Show(alert("cp/" + card.id, Channel.RESULTS, "Publicado", listOf(name, card.url).filter { it.isNotBlank() }.joinToString("\n")))
            } else if (before != null && before.column != card.column) {
                when (card.column) {
                    "ready" -> changes += Change.Show(alert("cp/" + card.id, Channel.DONE, "PR pronto para review", name))
                    "delivered" -> changes += Change.Show(alert("cp/" + card.id, Channel.DONE, "Entregue", name))
                    "todo", "coding" -> changes += Change.Cancel("cp/" + card.id)
                }
            }
        }
        cards[card.id] = Mark(
            card.flag, card.flagReason, card.column, if (card.healthy) card.deployed else before?.deployed.orEmpty(), standing, card.session, card.sessionHost,
        )
        return changes
    }
}

/** Endereços internos usados por notificações, relógio e atalhos. */
object Links {
    const val LOGIN = "otg://login"
    const val HOME = "otg://home"

    fun session(pc: String, id: String) = "otg://session/$pc/$id"

    fun card(id: String) = "otg://card/$id"

    /** Rota do console para um endereço interno; null quando não é uma rota dele. */
    fun hash(scheme: String?, host: String?, path: List<String>): String? {
        if (path.any { !ID.matches(it) }) return null
        return when {
            // "otg-session://open/<pc>/<sessão>" vem de notificações criadas pela versão 0.1.
            (scheme == "otg" && host == "session" || scheme == "otg-session") && path.size == 2 -> "#/s/${path[1]}?pc=${path[0]}"
            scheme == "otg" && host == "card" && path.size == 1 -> "#/kanban/${path[0]}"
            scheme == "otg" && host == "kanban" -> "#/kanban"
            scheme == "otg" && host == "home" -> "#/"
            else -> null
        }
    }
}
