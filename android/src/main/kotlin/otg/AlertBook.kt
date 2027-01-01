package otg

import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import otg.project.R

/** Um canal por jeito de tocar: o som de cada um é escolha do dono, nos ajustes do Android. */
enum class Channel(val id: String) {
    NEEDS("needs"),
    RESULTS("results"),
    DONE("finished"),
    QUIET("quiet"),
}

/** O que uma notificação mostra e o que dá para fazer nela. */
data class Alert(
    val tag: String,
    val channel: Channel,
    val title: String,
    /** Conversa ou card. */
    val name: String,
    /** O que foi pedido, ou o motivo. */
    val body: String,
    val link: String,
    val pc: String = "",
    val session: String = "",
    val card: String = "",
    val pending: Pending? = null,
    val situation: Situation? = null,
    /** Aceita uma mensagem escrita: resposta à pergunta, à conversa ou ao card. */
    val reply: Boolean = false,
    /** Por que não dá para permitir daqui. */
    val risk: String? = null,
    /** Único por ocorrência: a mesma resposta a dois avisos são dois envios; repetir o envio do mesmo aviso é um só. */
    val key: String = UUID.randomUUID().toString(),
    /** O dono dispensou este aviso; ele continua contando, mas não volta para a bandeja. */
    val hushed: Boolean = false,
) {
    /** Fica na bandeja até alguém responder. Os outros saem quando tocados. */
    val sticky get() = situation == Situation.QUESTION || situation == Situation.PERMISSION

    fun save(): JSONObject = json(
        "tag" to tag, "channel" to channel.id, "title" to title, "name" to name, "body" to body, "link" to link, "pc" to pc, "session" to session,
        "card" to card, "reply" to reply, "risk" to risk, "situation" to situation?.id, "key" to key, "hushed" to hushed,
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
                data.text("tag"), channel, data.text("title"), data.text("name"), data.text("body"), data.text("link"), data.text("pc"), data.text("session"),
                data.text("card"), data.optJSONObject("pending")?.let(Pending::of), Situation.of(data.text("situation")), data.optBoolean("reply"),
                data.text("risk").ifEmpty { null }, data.text("key"), data.optBoolean("hushed"),
            )
        }
    }
}

sealed interface Change {
    /** `quiet`: troca o que já está na bandeja, sem tocar de novo. */
    data class Show(val alert: Alert, val quiet: Boolean = false) : Change

    data class Cancel(val tag: String) : Change
}

/** Uma linha para o bloco e a complicação do relógio. */
data class Brief(
    val situation: Situation, val title: String, val text: String, val percent: Int?, val link: String,
    /** "5 de 8 tarefas", quando a conversa é de um card: o percentual é o dele, e as tarefas da IA ficam por escrito. */
    val tasks: String = "",
) {
    /** Do telefone para o relógio, pela ponte. */
    fun save() = json("situation" to situation.id, "title" to title, "text" to text, "percent" to percent, "link" to link, "tasks" to tasks)

    companion object {
        fun load(row: JSONObject): Brief? = Situation.of(row.text("situation"))?.let { Brief(it, row.text("title"), row.text("text"), row.number("percent"), row.text("link"), row.text("tasks")) }
    }
}

data class Counts(
    val needs: Int,
    val running: Int,
    /** O mais urgente entre o que espera o dono. */
    val urgent: Brief? = null,
    /** O trabalho em andamento que mudou por último. */
    val active: Brief? = null,
) {
    val text get() = when {
        needs == 0 && running == 0 -> tr(R.string.all_quiet)
        else -> trn(R.plurals.waiting, needs) + ", " + trn(R.plurals.running_count, running)
    }

    /** Igual, sem olhar o que muda a toda hora: porcentagem, tarefas e texto do momento. */
    fun alike(other: Counts) = copy(active = active?.still()) == other.copy(active = other.active?.still())

    private fun Brief.still() = copy(text = "", percent = null, tasks = "")
}

/**
 * Memória do que já foi avisado. Recebe o estado inteiro ou eventos avulsos, em qualquer mistura, e devolve só o que muda
 * na bandeja. Avisa na mudança para um estado que interessa ao dono: cada pendência vira uma notificação, que some quando
 * alguém a resolve em outro lugar; a sessão ligada a um card avisa pela pendência ou pelo card, nunca pelos dois.
 */
class AlertBook(
    saved: JSONObject = JSONObject(),
    private val clock: () -> Long = System::currentTimeMillis,
    /** O nome de uma máquina deste aparelho que ainda não respondeu desde que o app abriu. */
    private val names: (String) -> String? = { null },
) {
    private class Pc(
        var name: String,
        val pending: MutableMap<String, Alert> = linkedMapOf(),
        /** Sessões trabalhando ou à espera do dono: as que entram na conta. */
        val rows: MutableMap<String, Session> = linkedMapOf(),
        /** Avisos das sessões paradas à espera do dono, sem pendência para responder: impedida, com erro ou esperando no terminal. */
        val stuck: MutableMap<String, Alert> = linkedMapOf(),
        /** Último estado final avisado de cada sessão, para o card que nasce dela não repetir. */
        val told: MutableMap<String, Situation> = linkedMapOf(),
        var seen: Long = 0,
        /** Desde quando está fora do ar; 0 quando está ligado. */
        var away: Long = 0,
        /** Recusou a credencial deste aparelho. */
        var denied: Boolean = false,
        var gone: Alert? = null,
        /** Um disco da máquina está quase sem espaço. */
        var space: Alert? = null,
    )

    private class Row(override val pc: String, override val session: Session) : Seat

    /** `due`: quando conferir se o card continua parado depois de uma resposta. */
    private data class Mark(val card: Card, val alert: Alert?, val due: Long = 0)

    private val pcs = linkedMapOf<String, Pc>()
    private val cards = linkedMapOf<String, Mark>()
    private val expired = linkedMapOf<String, Alert>()

    init {
        val machines = saved.optJSONObject("pcs") ?: JSONObject()
        for (id in machines.keys()) {
            val row = machines.getJSONObject(id)
            val pc = Pc(row.text("name").ifEmpty { id }, seen = row.optLong("seen"), away = row.optLong("away"), denied = row.optBoolean("denied"), gone = row.optJSONObject("gone")?.let(Alert::load), space = row.optJSONObject("space")?.let(Alert::load))
            for (item in row.optJSONArray("pending").objects()) Alert.load(item)?.let { alert -> alert.pending?.let { pc.pending[it.id] = alert } }
            for (item in row.optJSONArray("active").objects()) Session.of(item)?.let { pc.rows[it.id] = it }
            for (item in row.optJSONArray("stuck").objects()) Alert.load(item)?.let { pc.stuck[it.session] = it }
            val told = row.optJSONObject("told") ?: JSONObject()
            for (key in told.keys()) Situation.of(told.text(key))?.let { pc.told[key] = it }
            pcs[id] = pc
        }
        for (row in saved.optJSONArray("cards").objects()) {
            val card = row.optJSONObject("card")?.let(Card::of) ?: continue
            cards[card.id] = Mark(card, row.optJSONObject("alert")?.let(Alert::load), row.optLong("due"))
        }
        for (row in saved.optJSONArray("expired").objects()) Alert.load(row)?.let { expired[it.tag] = it }
    }

    fun save(): JSONObject {
        val machines = JSONObject()
        for ((id, pc) in pcs) {
            val rows = pc.rows.values.map {
                json(
                    "id" to it.id, "title" to it.title, "agent" to it.agent, "project" to it.project, "situation" to it.situation.id, "situationText" to it.situationText,
                    "situationAt" to it.situationAt, "external" to it.external, "hook" to it.hook, "card" to it.card,
                    "cardRef" to it.cardRef?.let { card -> json("id" to card.id, "number" to card.number, "title" to card.title) },
                    "updated" to it.updated, "progress" to it.progress?.let(::progress),
                )
            }
            machines.put(
                id,
                json(
                    "name" to pc.name, "seen" to pc.seen, "away" to pc.away, "denied" to pc.denied, "gone" to pc.gone?.save(), "space" to pc.space?.save(), "pending" to JSONArray(pc.pending.values.map { it.save() }),
                    "active" to JSONArray(rows), "stuck" to JSONArray(pc.stuck.values.map { it.save() }),
                    "told" to JSONObject(pc.told.mapValues { it.value.id }),
                ),
            )
        }
        val board = cards.values.map { mark ->
            val card = mark.card
            val brief = json(
                "id" to card.id, "number" to card.number, "title" to card.title, "column" to card.column, "hold" to card.hold, "url" to card.url,
                "project" to json("name" to card.project, "host" to card.host), "session" to json("id" to card.session, "host" to card.sessionHost),
                "situation" to card.situation.id, "situationText" to card.situationText, "situationAt" to card.situationAt,
                "origin" to if (card.ofSession) "session" else "board", "progress" to card.progress?.let(::progress), "now" to card.now,
                "stoppedBy" to card.stoppedBy,
            )
            json("card" to brief, "alert" to mark.alert?.save(), "due" to mark.due)
        }
        return json("pcs" to machines, "cards" to JSONArray(board), "expired" to JSONArray(expired.values.map { it.save() }))
    }

    private fun progress(value: Progress) = json("percent" to value.percent, "done" to value.done, "total" to value.total, "label" to value.label)

    /** Uma máquina desligada ou que recusou este aparelho fica de fora, como na tela: não há como responder o que está nele. */
    val counts: Counts get() {
        val near = pcs.filterValues { it.away == 0L && !it.denied }
        val asks = near.flatMap { (id, pc) ->
            pc.pending.values.map { alert ->
                val session = pc.rows[alert.session]
                Asked(id, alert.session, Brief(alert.situation ?: Situation.QUESTION, session?.title ?: alert.name.ifEmpty { pc.name }, alert.body, null, alert.link), session?.situationAt ?: 0)
            }
        }
        return Tally.counts(asks, near.flatMap { (id, pc) -> pc.rows.values.map { Row(id, it) } }, cards.values.map { it.card }, clock())
    }

    /** Avisos que continuam valendo e que o dono não dispensou. */
    fun standing(): List<Alert> =
        (pcs.values.flatMap { it.pending.values + it.stuck.values + listOfNotNull(it.gone, it.space) } + cards.values.mapNotNull { it.alert } + expired.values).filter { !it.hushed }

    /** Estado inteiro de uma máquina. */
    fun inventory(machine: Machine, snapshot: JSONObject): List<Change> {
        val changes = back(machine).toMutableList()
        val pc = pcs.getOrPut(machine.id) { Pc(machine.name) }.also { it.name = machine.name }
        val sessions = snapshot.optJSONArray("sessions").objects().mapNotNull(Session::of).associateBy { it.id }
        val pending = snapshot.optJSONArray("pending").objects().mapNotNull(Pending::of)
        for (id in pc.pending.keys - pending.map { it.id }.toSet()) changes += settle(pc, machine.id, id)
        val asking = pending.map { it.session }.toSet()
        for (session in sessions.values) changes += update(machine, pc, session, session.id in asking)
        for (id in (pc.rows.keys + pc.stuck.keys) - sessions.keys) changes += drop(pc, machine.id, id)
        pc.told.keys.retainAll(sessions.keys)
        for (item in pending) changes += ask(machine, pc, item, sessions[item.session])
        changes += space(machine, pc, snapshot.optJSONArray("alerts"))
        pc.seen = maxOf(pc.seen, snapshot.optLong("now"), sessions.values.maxOfOrNull { it.situationAt } ?: 0)
        return changes
    }

    /** Um evento de /v1/events. */
    fun event(machine: Machine, item: JSONObject): List<Change> {
        val pc = pcs.getOrPut(machine.id) { Pc(machine.name) }.also { it.name = machine.name }
        return when (item.text("type")) {
            "pending" -> item.optJSONObject("pending")?.let(Pending::of)?.let { ask(machine, pc, it, pc.rows[it.session]) }.orEmpty()
            "pending.done" -> settle(pc, machine.id, item.text("id"))
            "session" -> item.optJSONObject("session")?.let(Session::of)?.let { session ->
                val asking = pc.pending.values.any { it.session == session.id }
                update(machine, pc, session, asking).also { pc.seen = maxOf(pc.seen, session.situationAt, item.optLong("at")) }
            }.orEmpty()
            "session.removed" -> {
                val id = item.text("id")
                pc.told -= id
                drop(pc, machine.id, id) + pc.pending.filterValues { it.session == id }.keys.toList().flatMap { settle(pc, machine.id, it) }
            }
            "machine.alerts" -> space(machine, pc, item.optJSONArray("alerts"))
            else -> emptyList()
        }
    }

    /** Quadro inteiro. Card visto aqui pela primeira vez é ponto de partida, não novidade. */
    fun board(data: JSONObject): List<Change> {
        val rows = data.optJSONArray("cards").objects().mapNotNull(Card::of).filter { !it.archived }
        val gone = cards.keys - rows.map { it.id }.toSet()
        return gone.flatMap(::drop) + rows.flatMap { card(it, it.id !in cards) }
    }

    fun boardEvent(item: JSONObject): List<Change> {
        when (item.text("type")) {
            "card" -> {
                val card = item.optJSONObject("card")?.let(Card::of) ?: return emptyList()
                return if (card.archived) drop(card.id) else card(card, false)
            }
            // Só o andamento: a mudança de estado chega também como "card", que fica gravado e não se perde.
            "card.live" -> cards[item.text("card")]?.let { mark ->
                cards[mark.card.id] = mark.copy(card = mark.card.copy(progress = Progress.of(item.optJSONObject("progress")) ?: mark.card.progress, now = item.text("now")))
            }
        }
        return emptyList()
    }

    /** O servidor recusou a credencial. Avisa uma vez, até o acesso voltar. */
    fun refused(machine: Machine): List<Change> {
        pcs[machine.id]?.denied = true
        val tag = if (machine.account) "x/conta" else "x/" + machine.id
        if (tag in expired) return emptyList()
        val alert = Alert(
            tag, Channel.RESULTS, if (machine.account) tr(R.string.session_expired) else tr(R.string.access_refused, machine.name),
            if (machine.account) machine.name else "", tr(R.string.access_refused_about), Links.LOGIN, pc = machine.id,
        )
        expired[tag] = alert
        return listOf(Change.Show(alert))
    }

    fun refused(id: String) = "x/$id" in expired

    /** Máquinas com a credencial recusada; "conta" é a sessão da senha. */
    val refusals: Set<String> get() = expired.keys.map { it.removePrefix("x/") }.toSet()

    /** O servidor respondeu que a máquina está desligada, desde `since` quando ele sabe. */
    fun away(machine: Machine, since: Long) {
        val pc = pcs[machine.id] ?: return
        // Uma máquina que nunca respondeu a este aparelho não "saiu" do ar.
        if (pc.seen > 0 && pc.away == 0L) pc.away = since.takeIf { it > 0 } ?: clock()
    }

    /** A máquina respondeu com a credencial atual: está ligado e o acesso vale. */
    fun back(machine: Machine): List<Change> {
        val pc = pcs[machine.id]
        val tags = listOfNotNull(pc?.gone?.tag, expired.remove(if (machine.account) "x/conta" else "x/" + machine.id)?.tag)
        pc?.away = 0
        pc?.denied = false
        pc?.gone = null
        return tags.map { Change.Cancel(it) }
    }

    /** Uma máquina saiu deste aparelho. */
    fun forget(id: String): List<Change> {
        val pc = pcs.remove(id)
        val alerts = pc?.let { it.pending.values + it.stuck.values + listOfNotNull(it.gone, it.space) }.orEmpty() + listOfNotNull(expired.remove("x/$id"))
        return alerts.map { Change.Cancel(it.tag) }
    }

    /** O que só o tempo revela: máquina fora do ar por mais de 5 minutos e card que continua parado depois de respondido. */
    fun overdue(): List<Change> {
        val now = clock()
        val changes = mutableListOf<Change>()
        for ((id, pc) in pcs) {
            if (pc.away == 0L || pc.gone != null || now - pc.away < AWAY) continue
            val at = SimpleDateFormat(if (now - pc.away < DAY) "HH:mm" else "dd/MM HH:mm", Locale.ROOT).format(Date(pc.away))
            val alert = Alert("h/$id", Channel.QUIET, pc.name + " · " + Situation.OFFLINE.label, "", tr(R.string.offline_since, at), Links.HOME, id, situation = Situation.OFFLINE)
            pc.gone = alert
            changes += Change.Show(alert)
        }
        for ((id, mark) in cards.entries.toList()) {
            if (mark.due == 0L || mark.due > now) continue
            val alert = if (mark.alert == null && !held(mark.card)) alert(mark.card, false) else null
            cards[id] = mark.copy(alert = alert ?: mark.alert, due = 0)
            if (alert != null) changes += Change.Show(alert)
        }
        return changes
    }

    /** O dono respondeu a este aviso daqui. Se nada mudar, o card volta a avisar. */
    fun answered(alert: Alert) {
        val mark = cards[alert.card] ?: return hush(alert)
        if (mark.alert?.key == alert.key) cards[alert.card] = mark.copy(alert = null, due = clock() + GRACE)
    }

    /** O dono tirou o aviso da bandeja. */
    fun hush(alert: Alert) {
        fun Alert.quiet() = if (key == alert.key) copy(hushed = true) else this
        for (pc in pcs.values) {
            pc.pending.replaceAll { _, item -> item.quiet() }
            pc.stuck.replaceAll { _, item -> item.quiet() }
            pc.gone = pc.gone?.quiet()
            pc.space = pc.space?.quiet()
        }
        cards.replaceAll { _, mark -> mark.copy(alert = mark.alert?.quiet()) }
        expired.replaceAll { _, item -> item.quiet() }
    }

    /**
     * Dos avisos da máquina, só o de pouco espaço toca; os outros ficam na tela. Toca uma vez: enquanto durar, a quantidade
     * muda calada. Sem lista (`null`), a máquina é antiga e não disse nada: não é o mesmo que estar tudo bem.
     */
    private fun space(machine: Machine, pc: Pc, alerts: JSONArray?): List<Change> {
        if (alerts == null) return emptyList()
        val body = alerts.objects().filter { it.text("id").startsWith(LOW_SPACE) }.mapNotNull { it.optJSONObject("what") }.filter { it.text("text").isNotBlank() }
            .joinToString("\n") { what ->
                val params = what.optJSONObject("params") ?: JSONObject()
                said(PARAM.replace(what.text("text")) { found -> params.text(found.groupValues[1]).ifEmpty { found.value } })
            }
        val old = pc.space
        if (body.isEmpty()) {
            pc.space = null
            return listOfNotNull(old?.let { Change.Cancel(it.tag) })
        }
        if (old?.body == body) return emptyList()
        val alert = old?.copy(body = body)
            ?: Alert("d/${machine.id}", Channel.NEEDS, machine.name + " · " + tr(R.string.low_space), "", body, Links.alerts(machine.id), machine.id)
        pc.space = alert
        return if (alert.hushed) emptyList() else listOf(Change.Show(alert, quiet = old != null))
    }

    /** A sessão deste card está esperando uma resposta e já avisa por ele. */
    private fun held(card: Card): Boolean {
        val pc = pcs[card.sessionHost] ?: return false
        return card.session.isNotEmpty() && (pc.pending.values.any { it.session == card.session } || pc.stuck[card.session]?.sticky == true)
    }

    private fun ask(machine: Machine, pc: Pc, item: Pending, session: Session?): List<Change> {
        if (item.id in pc.pending) return emptyList()
        val changes = mutableListOf<Change>()
        val situation = if (item.permission) Situation.PERMISSION else Situation.QUESTION
        val alert = Alert(
            "p/${machine.id}/${item.id}", Channel.NEEDS, machine.name + " · " + situation.label, session?.title.orEmpty(), item.body,
            Links.session(machine.id, item.session), machine.id, item.session, pending = item.copy(detail = ""), situation = situation,
            reply = item.simpleQuestion != null, risk = Risk.reason(item),
        )
        pc.pending[item.id] = alert
        pc.stuck.remove(item.session)?.let { changes += Change.Cancel(it.tag) }
        // O card parado por causa desta mesma pendência não precisa de um segundo aviso.
        for ((id, mark) in cards.entries.toList()) {
            if (mark.alert == null || !held(mark.card) || mark.card.session != item.session) continue
            cards[id] = mark.copy(alert = null)
            changes += Change.Cancel(mark.alert.tag)
        }
        changes += Change.Show(alert)
        return changes
    }

    private fun settle(pc: Pc, machine: String, id: String): List<Change> {
        val alert = pc.pending.remove(id) ?: return emptyList()
        for ((key, mark) in cards.entries.toList()) {
            val card = mark.card
            if (card.session == alert.session && card.sessionHost == machine && card.situation.needsYou && mark.alert == null && !held(card)) {
                cards[key] = mark.copy(due = clock() + GRACE)
            }
        }
        return listOf(Change.Cancel(alert.tag))
    }

    private fun update(machine: Machine, pc: Pc, session: Session, asking: Boolean): List<Change> = named(pc, session) + moved(machine, pc, session, asking)

    /** O pedido pode chegar antes da conversa que o fez: o aviso já na bandeja ganha o nome dela, sem tocar de novo. */
    private fun named(pc: Pc, session: Session): List<Change> = pc.pending.values.filter { it.session == session.id && it.name.isEmpty() && session.title.isNotEmpty() }.map { old ->
        val alert = old.copy(name = session.title)
        pc.pending[alert.pending!!.id] = alert
        alert
    }.filter { !it.hushed }.map { Change.Show(it, quiet = true) }

    private fun moved(machine: Machine, pc: Pc, session: Session, asking: Boolean): List<Change> {
        val before = pc.rows[session.id]?.takeIf { it.active }
        val stuck = pc.stuck[session.id]
        val tag = "s/${machine.id}/${session.id}"
        if (session.running || session.situation.needsYou) pc.rows[session.id] = session else pc.rows -= session.id
        if (session.active) {
            pc.told -= session.id
            // No terminal ninguém registra o pedido: a própria sessão avisa que está esperando.
            if (session.waiting && session.external && !session.hook && !asking) {
                if (stuck?.situation == session.situation) return emptyList()
                val alert = alert(machine, session)
                pc.stuck[session.id] = alert
                return listOf(Change.Show(alert))
            }
            pc.stuck -= session.id
            return if (before == null || stuck != null) listOf(Change.Cancel(tag)) else emptyList()
        }
        // Também é novidade a que começou e terminou sem ter sido vista trabalhando.
        val news = before != null || pc.seen > 0 && session.situationAt > pc.seen || stuck != null && stuck.situation != session.situation
        if (!news) return emptyList()
        pc.stuck -= session.id
        val worth = session.situation.needsYou || session.situation == Situation.DONE || session.situation == Situation.INTERRUPTED && session.stoppedBy != "user"
        if (!worth || session.card.isNotEmpty() || session.cardRef?.let { it.id in cards } == true) return listOf(Change.Cancel(tag))
        val alert = alert(machine, session)
        pc.told[session.id] = session.situation
        if (session.situation.needsYou) pc.stuck[session.id] = alert
        return listOf(Change.Show(alert))
    }

    private fun alert(machine: Machine, session: Session) = Alert(
        "s/${machine.id}/${session.id}", channel(session.situation), machine.name + " · " + session.situation.label, session.title, said(session.situationText),
        Links.session(machine.id, session.id), machine.id, session.id, situation = session.situation, reply = !session.external,
    )

    private fun channel(situation: Situation) = when {
        situation.needsYou -> Channel.NEEDS
        !situation.sound -> Channel.QUIET
        situation == Situation.INTERRUPTED -> Channel.RESULTS
        else -> Channel.DONE
    }

    private fun drop(pc: Pc, machine: String, session: String): List<Change> {
        pc.rows -= session
        pc.stuck -= session
        return listOf(Change.Cancel("s/$machine/$session"))
    }

    private fun drop(id: String): List<Change> {
        cards.remove(id)
        return listOf(Change.Cancel("c/$id"))
    }

    /** `first`: já estava assim quando o quadro foi lido pela primeira vez. */
    private fun alert(card: Card, first: Boolean): Alert? {
        val situation = card.situation
        val byOwner = situation == Situation.INTERRUPTED && card.stoppedBy == "user" || situation == Situation.DELIVERED && card.ofSession
        val worth = situation.needsYou || situation == Situation.DONE || situation == Situation.DELIVERED || situation == Situation.INTERRUPTED
        // Na primeira leitura só interessa o que está à espera de uma resposta, não o histórico.
        if (!worth || byOwner || first && (!situation.needsYou || situation == Situation.ERROR)) return null
        val body = listOf(said(card.situationText), if (situation == Situation.DELIVERED) card.url else "").filter { it.isNotBlank() }.joinToString("\n")
        // A máquina e o estado no título, como nas conversas; o projeto vai com o card, porque o título é cortado no fim.
        val host = card.sessionHost.ifEmpty { card.host }
        val machine = if (host.isEmpty()) "" else pcs[host]?.name ?: names(host) ?: host
        return Alert(
            "c/" + card.id, channel(situation), machine.ifEmpty { tr(R.string.kanban) } + " · " + situation.label, listOf(card.project, card.name).filter { it.isNotEmpty() }.joinToString(" · "), body, Links.of(card), card.sessionHost,
            card = card.id, situation = situation, reply = situation == Situation.QUESTION || card.ofSession,
        )
    }

    private fun card(card: Card, first: Boolean): List<Change> {
        val before = cards[card.id]
        val tag = "c/" + card.id
        if (before != null && before.card.situation == card.situation && before.card.situationAt == card.situationAt) {
            val alert = before.alert?.takeIf { !it.hushed && before.card.situationText != card.situationText }?.let { old -> alert(card, false)?.copy(key = old.key) }
            cards[card.id] = before.copy(card = card, alert = alert ?: before.alert)
            return listOfNotNull(alert?.let { Change.Show(it, quiet = true) })
        }
        val next = alert(card, first)
        if (next == null || held(card)) {
            cards[card.id] = Mark(card, null)
            return if (before == null) emptyList() else listOf(Change.Cancel(tag))
        }
        val pc = pcs[card.sessionHost]
        // O pedido está na conversa e chega pela máquina, com os botões: só avisa pelo card se ele não vier.
        if (pc != null && next.sticky && (card.hold == "pending" || card.ofSession)) {
            cards[card.id] = Mark(card, null, clock() + GRACE)
            return if (before == null) emptyList() else listOf(Change.Cancel(tag))
        }
        cards[card.id] = Mark(card, next.takeIf { card.situation.needsYou })
        // A conversa já tinha avisado antes de ganhar este card: troca o aviso, sem tocar de novo.
        if (pc != null && pc.told[card.session] == card.situation) {
            pc.stuck -= card.session
            pc.told -= card.session
            return listOf(Change.Cancel("s/${card.sessionHost}/${card.session}"), Change.Show(next, quiet = true))
        }
        return listOf(Change.Show(next))
    }

    companion object {
        /** Tempo fora do ar antes de avisar. */
        const val AWAY = 5 * 60_000L

        /** Tempo para uma resposta fazer efeito antes de o card voltar a avisar. */
        const val GRACE = 2 * 60_000L
        /** Começo do id do aviso de pouco espaço: LOW_SPACE, em shared/contract.ts. */
        private const val LOW_SPACE = "space:"
        private val PARAM = Regex("\\{\\{(\\w+)\\}\\}")
        private const val DAY = 24 * 3_600_000L
    }
}

/** Endereços internos usados por notificações, relógio e atalhos. */
object Links {
    const val LOGIN = "otg://login"
    const val HOME = "otg://home"

    fun session(pc: String, id: String) = "otg://session/$pc/$id"

    fun card(id: String) = "otg://card/$id"

    /** A lista de avisos de uma máquina. */
    fun alerts(pc: String) = "otg://alerts/$pc"

    /** O card criado para uma conversa, e o que falhou nela, abrem a conversa; os outros abrem no quadro. */
    fun of(card: Card) = if ((card.ofSession || card.situation == Situation.ERROR) && ID.matches(card.sessionHost) && ID.matches(card.session)) session(card.sessionHost, card.session) else card(card.id)

    /**
     * Rota do console para um endereço interno; null quando não é uma rota dele. É a rota final, sem passar por um desvio:
     * abrir a conversa que já está na tela não pode montá-la de novo, porque o que estava anexado se perderia.
     */
    fun hash(scheme: String?, host: String?, path: List<String>): String? {
        if (path.any { !ID.matches(it) }) return null
        return when {
            // "otg-session://open/<pc>/<sessão>" vem de notificações criadas pela versão 0.1.
            (scheme == "otg" && host == "session" || scheme == "otg-session") && path.size == 2 -> "#/s/${path[0]}/${path[1]}"
            scheme == "otg" && host == "card" && path.size == 1 -> "#/kanban/${path[0]}"
            scheme == "otg" && host == "alerts" && path.size == 1 -> "#/?lado=avisos:${path[0]}"
            scheme == "otg" && host == "kanban" -> "#/kanban"
            scheme == "otg" && host == "home" -> "#/"
            scheme == "otg" && host == "new" -> "#/nova"
            scheme == "otg" && host == "sessions" -> "#/sessoes"
            else -> null
        }
    }
}
