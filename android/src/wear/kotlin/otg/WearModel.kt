package otg

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.text.Normalizer

data class Ask(val machine: Machine, val pending: Pending, val session: Session?)

data class Running(val machine: Machine, val session: Session, val project: String)

data class Line(val role: String, val text: String, val truncated: Boolean, val sequence: Long)

data class Chat(
    val machine: Machine, val id: String, val title: String = "Conversa", val lines: List<Line> = emptyList(), val before: Long? = null, val running: Boolean = false,
    val activity: String = "", val draft: String = "", val external: Boolean = false, val pending: List<Pending> = emptyList(), val loaded: Boolean = false, val error: String? = null,
)

data class CardPage(val card: Card, val events: List<String> = emptyList(), val error: String? = null)

data class WearState(
    val machines: List<Machine> = emptyList(),
    val asks: List<Ask> = emptyList(),
    val running: List<Running> = emptyList(),
    val sessions: List<Running> = emptyList(),
    val cards: List<Card> = emptyList(),
    val paused: Boolean? = null,
    val errors: Map<String, String> = emptyMap(),
    val boardError: String? = null,
    val loaded: Boolean = false,
    val chat: Chat? = null,
    val card: CardPage? = null,
    val busy: Boolean = false,
    /** Mensagem ditada na tela inicial, à espera de confirmação na conversa certa. */
    val proposal: String = "",
    /** Resultado da última ação, para a mensagem curta na tela. */
    val notice: String? = null,
)

/** Estado das telas do relógio. Consulta só enquanto o app está aberto; o telefone avisa quando algo muda. */
class WearModel(private val context: Context, private val api: Api, private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)) {
    val state = MutableStateFlow(WearState(machines = api.vault.machines()))

    /** Vibração: true para aceito, false para recusado. */
    var haptic: (Boolean) -> Unit = {}

    suspend fun watch() {
        while (true) {
            refresh()
            val now = wake.value
            val busy = state.value.let { it.asks.isNotEmpty() || it.running.isNotEmpty() || it.chat?.running == true }
            withTimeoutOrNull(if (busy) 4_000L else 12_000L) { wake.first { it != now } }
        }
    }

    suspend fun refresh() {
        val machines = api.vault.machines()
        val results = machines.map { machine ->
            scope.async {
                machine to runCatching { api.get(machine, "/v1/inventory").also { AlertCenter.inventory(context, machine, it) } }
            }
        }.awaitAll()
        val board = runCatching { api.kanban("/board").also { AlertCenter.board(context, it) } }
        state.update { old ->
            val asks = mutableListOf<Ask>()
            val sessions = mutableListOf<Running>()
            val errors = mutableMapOf<String, String>()
            for ((machine, result) in results) {
                val snapshot = result.getOrNull()
                if (snapshot == null) {
                    errors[machine.name] = result.exceptionOrNull()?.message ?: "Sem conexão"
                    continue
                }
                val names = snapshot.optJSONArray("projects").objects().associate { it.text("id") to it.text("name") }
                val rows = snapshot.optJSONArray("sessions").objects().mapNotNull(Session::of)
                sessions += rows.map { Running(machine, it, names[it.project] ?: it.project) }
                asks += snapshot.optJSONArray("pending").objects().mapNotNull(Pending::of).map { ask -> Ask(machine, ask, rows.firstOrNull { it.id == ask.session }) }
            }
            val data = board.getOrNull()
            old.copy(
                machines = machines, asks = asks, sessions = sessions, running = sessions.filter { it.session.running }, errors = errors, loaded = true,
                cards = data?.optJSONArray("cards")?.objects()?.mapNotNull(Card::of)?.filter { !it.archived } ?: old.cards,
                paused = data?.optJSONObject("controls")?.optBoolean("paused") ?: old.paused,
                boardError = board.exceptionOrNull()?.let { it.message ?: "Kanban indisponível" },
            )
        }
        state.value.chat?.let { load(it.machine, it.id) }
    }

    fun openChat(machine: Machine, id: String) {
        val title = state.value.sessions.firstOrNull { it.machine.id == machine.id && it.session.id == id }?.session?.title ?: "Conversa"
        if (state.value.chat?.id != id) state.update { it.copy(chat = Chat(machine, id, title)) }
        scope.launch { load(machine, id) }
    }

    fun propose(text: String) = state.update { it.copy(proposal = text) }

    fun older() {
        val chat = state.value.chat ?: return
        val before = chat.before ?: return
        act(null) {
            val page = page(chat.machine, chat.id, before)
            state.update { old ->
                val current = old.chat?.takeIf { it.id == chat.id } ?: return@update old
                old.copy(chat = current.copy(lines = (page.lines + current.lines).distinctBy { it.sequence }.sortedBy { it.sequence }, before = page.before))
            }
        }
    }

    private fun load(machine: Machine, id: String) {
        val result = runCatching { page(machine, id, null) }
        state.update { old ->
            val current = old.chat?.takeIf { it.id == id } ?: return@update old
            val page = result.getOrNull() ?: return@update old.copy(chat = current.copy(loaded = true, error = result.exceptionOrNull()?.message ?: "Sem conexão"))
            val known = current.lines.filter { line -> page.lines.firstOrNull()?.let { line.sequence < it.sequence } ?: true }
            // Se chegaram mais mensagens do que cabem em uma leitura, há um buraco no meio: recomeça da ponta.
            val joined = known.isEmpty() || page.before == null || page.lines.isNotEmpty() && current.lines.any { it.sequence >= page.lines.first().sequence }
            old.copy(chat = page.copy(lines = if (joined) known + page.lines else page.lines, before = if (joined && known.isNotEmpty()) current.before else page.before))
        }
    }

    private fun page(machine: Machine, id: String, before: Long?): Chat {
        val data = Trim.detail(api.get(machine, "/v1/sessions/$id?full=1" + if (before == null) "" else "&before=$before"))
        val session = data.optJSONObject("session")?.let(Session::of)
        return Chat(
            machine, id, session?.title ?: "Conversa",
            data.optJSONArray("messages").objects().map { Line(it.text("role"), it.text("text"), it.optBoolean("truncated"), it.optLong("sequence")) },
            if (data.isNull("before")) null else data.optLong("before"), data.optBoolean("running"), session?.activity.orEmpty(), data.text("draft").takeLast(600),
            session?.external == true, data.optJSONArray("pending").objects().mapNotNull(Pending::of), loaded = true,
        )
    }

    fun decide(ask: Ask, body: JSONObject, notice: String) = act(notice) {
        try {
            api.post(ask.machine, "/v1/decision", body)
        } catch (error: Failure) {
            if (error.status != 409) throw error
            drop(ask.pending.id)
            throw Failure(409, "Já foi resolvido em outro lugar.")
        }
        drop(ask.pending.id)
    }

    private fun drop(id: String) = state.update { old ->
        old.copy(asks = old.asks.filter { it.pending.id != id }, chat = old.chat?.let { chat -> chat.copy(pending = chat.pending.filter { it.id != id }) })
    }

    fun message(machine: Machine, session: String, text: String) = act("Enviado") { api.post(machine, "/v1/message", json("session" to session, "text" to text)) }

    fun interrupt(machine: Machine, session: String) = act("Interrompido") { api.post(machine, "/v1/interrupt", json("session" to session)) }

    fun pauseAll(paused: Boolean) = act(if (paused) "Kanban pausado" else "Kanban retomado") {
        api.kanban("/controls", json("paused" to paused).apply { if (paused) put("reason", "Pausado pelo relógio") })
        state.update { it.copy(paused = paused) }
    }

    fun openCard(id: String) {
        val card = state.value.cards.firstOrNull { it.id == id }
        state.update { old -> old.copy(card = card?.let(::CardPage)) }
        scope.launch { loadCard(id) }
    }

    private fun loadCard(id: String) {
        val result = runCatching { Trim.card(api.kanban("/cards/$id")) }
        state.update { old ->
            if (old.card != null && old.card.card.id != id) return@update old
            val data = result.getOrNull() ?: return@update old.copy(card = old.card?.copy(error = result.exceptionOrNull()?.message))
            val card = data.optJSONObject("card")?.let(Card::of) ?: return@update old
            old.copy(card = CardPage(card, data.optJSONArray("events").objects().map { it.text("text") }.filter { it.isNotBlank() }.takeLast(4).reversed()))
        }
    }

    fun cardAction(id: String, action: String, notice: String) = act(notice) {
        api.kanban("/cards/$id/action", json("action" to action))
        loadCard(id)
    }

    fun comment(id: String, text: String) = act("Enviado") {
        api.kanban("/cards/$id/comment", json("text" to text, "toSession" to true))
        loadCard(id)
    }

    /** Frase ditada na tela inicial. Devolve para onde ir; nada é enviado sem passar pela tela da conversa. */
    fun command(text: String, go: (Destination) -> Unit) {
        val current = state.value
        val machine = current.machines.firstOrNull { it.name !in current.errors } ?: return state.update { it.copy(notice = "Nenhum PC conectado.") }
        act(null) {
            val destination = Command.resolve(api.post(machine, "/v1/command", json("text" to text)), state.value)
            if (destination is Destination.Unknown) state.update { it.copy(notice = destination.reason) } else scope.launch(Dispatchers.Main) { go(destination) }
        }
    }

    fun login(address: String, password: String) = act("Pronto") {
        val result = Enrollment(api, Peer.deviceName).login(address, password, false)
        if (result.waiting.isNotEmpty()) state.update { it.copy(notice = "Desligado agora: " + result.waiting.joinToString()) }
        AlertCenter.configure(context, enabled = true, live = false)
        refresh()
    }

    fun pair(server: String, pc: String, code: String) = act("Pareado") {
        val link = android.net.Uri.Builder().scheme("otg").authority("pair").appendQueryParameter("remote", server).appendQueryParameter("id", pc)
            .appendQueryParameter("code", code).build()
        api.pair(link, Peer.deviceName)
        AlertCenter.configure(context, enabled = true, live = false)
        refresh()
    }

    /** Usa os PCs do telefone pareado. Um PC com credencial própria do relógio continua direto. */
    fun usePhone() = act("Conectado pelo celular") {
        val found = Peer.bridge(context)!!.call(json("operation" to "machines")).optJSONArray("machines").objects()
        if (found.isEmpty()) throw Failure(404, "Entre primeiro no Project OTG do celular.")
        val direct = api.vault.machines().filter { !it.viaPhone }.map { it.id }
        for (row in found) if (ID.matches(row.text("id")) && row.text("id") !in direct) api.vault.save(Machine(row.text("id"), row.text("name"), viaPhone = true))
        refresh()
    }

    fun remove(machine: Machine) = act("Removido") {
        if (!machine.viaPhone && !machine.account) runCatching { api.post(machine, "/v1/revoke", json()) }
        api.vault.forget(machine.id)
        AlertCenter.forget(context, machine.id)
        refresh()
    }

    fun seen() = state.update { it.copy(notice = null) }

    private fun act(notice: String?, work: suspend () -> Unit) {
        if (state.value.busy) return
        state.update { it.copy(busy = true, notice = null) }
        scope.launch {
            val error = runCatching { work() }.exceptionOrNull()
            state.update { it.copy(busy = false, notice = error?.let { problem -> (problem as? Failure)?.message ?: "Não foi possível concluir." } ?: it.notice ?: notice) }
            if (notice != null || error != null) haptic(error == null)
            // O estado novo chega em um instante: relê já em vez de esperar o próximo ciclo.
            delay(400)
            nudge()
        }
    }

    companion object {
        private val wake = MutableStateFlow(0)

        fun nudge() = wake.update { it + 1 }
    }
}

sealed interface Destination {
    data object Needs : Destination

    data class Conversation(val machine: Machine, val session: String, val draft: String = "") : Destination

    data class Unknown(val reason: String) : Destination
}

/** Traduz o que o interpretador do PC entendeu para uma tela do relógio. */
object Command {
    fun resolve(result: JSONObject, state: WearState): Destination {
        val action = result.text("action")
        if (action == "list_pending" || action == "decision") return Destination.Needs
        if (action !in setOf("open_session", "message", "interrupt", "resume")) {
            return Destination.Unknown(if (action == "unknown") "Não entendi. Tente de novo ou use os botões." else "Faça isso pelo celular.")
        }
        val found = state.sessions.filter { row ->
            matches(row.machine.name + " " + row.machine.id, result.text("machine")) && matches(row.project + " " + row.session.project, result.text("project")) &&
                matches(row.session.agent, result.text("agent")) && matches(row.session.title, result.text("session"))
        }.sortedWith(compareByDescending<Running> { it.session.active }.thenByDescending { it.session.updated })
        val target = found.firstOrNull() ?: return Destination.Unknown("Nenhuma conversa encontrada.")
        return Destination.Conversation(target.machine, target.session.id, if (action == "message") result.text("text") else "")
    }

    private fun matches(value: String, wanted: String) = wanted.isBlank() || normal(wanted) in normal(value)

    private fun normal(value: String) = Normalizer.normalize(value.lowercase().trim(), Normalizer.Form.NFD).replace(Regex("\\p{M}"), "")
}
