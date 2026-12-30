package otg

import android.content.Context
import android.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import otg.project.R

data class Ask(val machine: Machine, val pending: Pending, val session: Session?) {
    val situation get() = if (pending.permission) Situation.PERMISSION else Situation.QUESTION
}

/** Uma conversa de uma máquina, com o nome do projeto para mostrar. */
data class Talk(val machine: Machine, override val session: Session, val project: String) : Seat {
    override val pc get() = machine.id
}

/** Um arquivo mudado: linhas a mais e a menos e um trecho curto. `more`: mudou mais do que o trecho mostra. */
data class Edited(val path: String, val added: Int, val removed: Int, val patch: String, val more: Boolean) {
    val name get() = path.substringAfterLast('/')
    val folder get() = path.substringBeforeLast('/', "")
}

/** Os arquivos que a IA mudou antes de uma fala. `files` conta também os que não couberam em `items`. */
data class Changes(val files: Int, val added: Int, val removed: Int, val items: List<Edited>) {
    val text get() = trn(R.plurals.files_changed, files)
    val lines get() = "+$added −$removed"

    companion object {
        fun of(row: JSONObject?): Changes? = row?.let { data ->
            Changes(data.optInt("files"), data.optInt("added"), data.optInt("removed"), data.optJSONArray("items").objects().map { Edited(it.text("path"), it.optInt("added"), it.optInt("removed"), it.text("patch"), it.optBoolean("more")) })
        }
    }
}

/** Uma tarefa do plano da IA. */
data class Todo(val text: String, val state: String) {
    val done get() = state == "completed"
    val doing get() = state == "in_progress"
}

/** Ferramentas usadas antes de uma fala, resumidas em uma linha, com as imagens que produziram e os arquivos que mudaram. */
data class Steps(val count: Int, val failed: Int, val last: String, val images: List<Picture>, val changes: Changes? = null) {
    val text get() = listOf(trn(R.plurals.tools_used, count), if (failed > 0) tr(R.string.steps_failed, failed) else "", last).filter { it.isNotEmpty() }.joinToString(" · ")

    companion object {
        fun of(row: JSONObject?): Steps? = row?.let { Steps(it.optInt("count"), it.optInt("failed"), it.text("last"), Picture.attached(it.optJSONArray("images")), Changes.of(it.optJSONObject("changes"))) }
    }
}

data class Line(val role: String, val text: String, val truncated: Boolean, val sequence: Long, val steps: Steps? = null, val images: List<Picture> = emptyList())

/** Mensagem esperando a IA terminar o que está fazendo. */
data class Queued(val id: String, val text: String)

/** Pergunta à parte: a IA responde sem parar o trabalho, e nada disto entra na conversa. */
data class Aside(val id: String, val question: String, val answer: String, val state: String, val reason: String) {
    val asking get() = state == "asking"

    companion object {
        fun of(row: JSONObject) = Aside(row.text("id"), row.text("question"), row.text("answer"), row.text("state"), row.text("reason"))
    }
}

data class Chat(
    val machine: Machine, val id: String, val title: String = tr(R.string.talk), val session: Session? = null, val lines: List<Line> = emptyList(), val before: Long? = null,
    val running: Boolean = false, val draft: String = "", val pending: List<Pending> = emptyList(), val queue: List<Queued> = emptyList(),
    /** Ferramentas usadas depois da última fala. */
    val steps: Steps? = null,
    /** O plano da IA, com o estado de cada tarefa agora. */
    val todos: List<Todo> = emptyList(),
    val asides: List<Aside> = emptyList(),
    val loaded: Boolean = false, val error: String? = null,
) {
    val external get() = session?.external == true
}

data class CardPage(val card: Card, val events: List<CardEvent> = emptyList(), val evidence: List<Picture> = emptyList(), val error: String? = null)

/** Sessão ou card novo, montado em mais de uma tela. */
data class Draft(val pc: String = "", val project: String = "", val agent: String = "", val repo: String = "", val text: String = "", val model: String = "", val effort: String = "")

/** Imagem aberta em tela cheia. Sem máquina: print de um card. */
data class Shot(val machine: Machine?, val picture: Picture)

data class WearState(
    val machines: List<Machine> = emptyList(),
    val asks: List<Ask> = emptyList(),
    val sessions: List<Talk> = emptyList(),
    val cards: List<Card> = emptyList(),
    val repos: List<Repo> = emptyList(),
    /** O que cada máquina oferece, com o motivo do que está desligado. */
    val pcs: Map<String, Abilities> = emptyMap(),
    val paused: Boolean? = null,
    val errors: Map<String, String> = emptyMap(),
    val boardError: String? = null,
    /** O quadro só traz os cards da máquina pareada com código: o de todos pede a senha. */
    val limited: Boolean = false,
    /** Máquinas que não aceitam mais a credencial: é preciso entrar de novo. */
    val refused: List<Machine> = emptyList(),
    /** Card que o servidor não concluiu porque a IA ainda espera uma resposta: a tela pergunta se é para concluir assim mesmo. */
    val concluding: String = "",
    val loaded: Boolean = false,
    /** O que está aqui foi lido com o app aberto agora. Falso ao voltar: enquanto ele esteve fechado, muita coisa pode ter mudado. */
    val fresh: Boolean = false,
    val chat: Chat? = null,
    val card: CardPage? = null,
    /** O card pedido, que pode ainda não ter chegado, e por que não chegou. */
    val cardId: String = "",
    val cardError: String? = null,
    /** Pedido aberto na tela de resposta. */
    val asking: String = "",
    val draft: Draft = Draft(),
    /** O que o formulário de entrada pede além da senha. */
    val form: Enrollment.Asks = Enrollment.Asks(),
    val shot: Shot? = null,
    /** Mudanças de arquivo abertas em uma tela própria. */
    val changes: Changes? = null,
    /** Máquina aberta nos ajustes. */
    val pc: String = "",
    val busy: Boolean = false,
    /** Mensagem ditada na tela inicial, à espera de confirmação na conversa certa. */
    val proposal: String = "",
    /** Resultado da última ação, para a mensagem curta na tela. */
    val notice: String? = null,
    /** O celular não está por perto: os avisos dependem só do relógio. */
    val alone: Boolean = false,
    val immediate: Boolean = true,
    /** A fala é gravada aqui e escrita pela máquina, mesmo havendo reconhecimento de voz no relógio. */
    val byPc: Boolean = false,
    /** A conexão que avisa na hora está de pé. */
    val live: Boolean = false,
    /** O relógio tem o que avisar, mas o Android não deixa: a permissão não foi dada ou foi tirada. */
    val blocked: Boolean = false,
) {
    fun ask(id: String = asking): Ask? = asks.firstOrNull { it.pending.id == id }
        ?: chat?.let { open -> open.pending.firstOrNull { it.id == id }?.let { Ask(open.machine, it, open.session) } }

    fun talk(pc: String, session: String): Talk? = sessions.firstOrNull { it.machine.id == pc && it.session.id == session }
}

/** Estado das telas do relógio. Consulta só enquanto o app está aberto; fora dele, valem os avisos. */
class WearModel(private val context: Context, private val api: Api, private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)) {
    val state = MutableStateFlow(WearState(machines = api.vault.machines(), immediate = Peer.immediate(context), byPc = Peer.byPc(context), blocked = AlertCenter.blocked(context)))
    val pictures = Pictures(api)

    /** Vibração: true para aceito, false para recusado. */
    var haptic: (Boolean) -> Unit = {}

    /** Leva a outra tela pelo endereço interno, depois de uma ação que cria ou encerra algo. */
    var open: (String) -> Unit = {}

    /** Pede a permissão de notificar. `true`: o dono tocou para isso, então vale abrir os ajustes se o pedido não aparecer mais. */
    var permit: (Boolean) -> Unit = {}

    /** Uma máquina acabou de entrar: o formulário pode fechar. */
    val entered = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    var server: String
        get() = api.vault.server
        set(value) {
            api.vault.server = value
        }

    suspend fun watch() = try {
        while (true) {
            refresh()
            val now = wake.value
            val current = state.value
            val busy = current.asks.isNotEmpty() || current.sessions.any { it.session.running } || current.chat?.running == true || current.chat?.asides.orEmpty().any { it.asking }
            withTimeoutOrNull(if (busy) 4_000L else 12_000L) { wake.first { it != now } }
        }
    } finally {
        state.update { it.copy(fresh = false) }
    }

    suspend fun refresh() {
        // A sessão da senha vence; a credencial que a substitui, não. Aqui também, para quem usa o relógio sem os avisos na hora.
        if (state.value.refused.any { it.account && !it.lasting }) {
            withContext(Dispatchers.IO) { runCatching { AlertCenter.complete(context, api) } }
            LiveService.sync(context)
        }
        val machines = api.vault.machines()
        // Um login que caiu no meio já deixou a máquina aqui, e ninguém escolheu ficar sem avisos.
        if (machines.any { !it.viaPhone } && !AlertCenter.decided(context)) turnOn(false)
        val results = machines.map { machine ->
            scope.async {
                machine to runCatching { api.get(machine, "/v1/inventory").also { AlertCenter.inventory(context, machine, it) } }
                    .onFailure { if (it is Failure) AlertCenter.failed(context, machine, it) }
            }
        }.awaitAll()
        val board = runCatching { api.kanban("/board").also { AlertCenter.board(context, it) } }
        val next = state.updateAndGet { old ->
            val asks = mutableListOf<Ask>()
            val sessions = mutableListOf<Talk>()
            val errors = mutableMapOf<String, String>()
            val pcs = mutableMapOf<String, Abilities>()
            for ((machine, result) in results) {
                val snapshot = result.getOrNull()
                if (snapshot == null) {
                    val error = result.exceptionOrNull()
                    errors[machine.name] = error?.message ?: tr(R.string.offline)
                    // Uma queda de rede não muda o que a máquina pediu: tirar daqui fecharia a resposta pela metade.
                    if (error !is Failure || error.status != 401 && !error.pcOff) {
                        asks += old.asks.filter { it.machine.id == machine.id }
                        sessions += old.sessions.filter { it.machine.id == machine.id }
                        old.pcs[machine.id]?.let { pcs[machine.id] = it }
                    }
                    continue
                }
                val about = Abilities.of(snapshot)
                pcs[machine.id] = about
                val names = about.projects.associate { it.id to it.name }
                val rows = snapshot.optJSONArray("sessions").objects().mapNotNull(Session::of)
                sessions += rows.map { Talk(machine, it, names[it.project] ?: it.project) }
                asks += snapshot.optJSONArray("pending").objects().mapNotNull(Pending::of).map { ask -> Ask(machine, ask, rows.firstOrNull { it.id == ask.session }) }
            }
            val data = board.getOrNull()
            val refused = results.filter { (_, result) -> (result.exceptionOrNull() as? Failure)?.status == 401 }.map { it.first }
            old.copy(
                machines = machines, asks = asks, sessions = sessions, errors = errors, pcs = pcs, loaded = true, fresh = true, alone = Peer.alone, immediate = Peer.immediate(context),
                cards = data?.optJSONArray("cards")?.objects()?.mapNotNull(Card::of)?.filter { !it.archived } ?: old.cards,
                repos = data?.optJSONArray("projects")?.objects()?.mapNotNull(Repo::of) ?: old.repos,
                paused = data?.optJSONObject("controls")?.optBoolean("paused") ?: old.paused,
                boardError = board.exceptionOrNull()?.let { it.message ?: tr(R.string.board_unavailable) }, limited = data?.optBoolean("limited") ?: old.limited, refused = refused,
            )
        }
        // O bloco e a complicação mostram o mesmo que a tela inicial. Sem resposta de nenhuma máquina, fica o último número conhecido.
        if (next.errors.size < machines.size) Peer.store(context, Overview.counts(next), System.currentTimeMillis())
        // Com o app na frente o sistema sempre deixa ligar a conexão: é a hora de ligar a que falta.
        Peer.review(context)
        state.update { it.copy(alone = Peer.alone, live = LiveService.streaming, blocked = AlertCenter.blocked(context)) }
        next.chat?.let { load(it.machine, it.id) }
        if (next.cardId.isNotEmpty()) loadCard(next.cardId)
    }

    /** O que estava aberto, para continuar de onde parou se o sistema encerrar o app enquanto o dono fala ou olha outra coisa. */
    fun save(): String = with(state.value) {
        json(
            "chat" to chat?.let { json("pc" to it.machine.id, "id" to it.id) }, "card" to cardId, "asking" to asking, "proposal" to proposal, "pc" to pc,
            "draft" to json("pc" to draft.pc, "project" to draft.project, "agent" to draft.agent, "repo" to draft.repo, "text" to draft.text, "model" to draft.model, "effort" to draft.effort),
            "shot" to shot?.let { json("pc" to it.machine?.id, "id" to it.picture.id, "width" to it.picture.width, "height" to it.picture.height, "caption" to it.picture.caption) },
        ).toString()
    }

    fun restore(saved: String) {
        val data = JSONObject(saved)
        val draft = data.optJSONObject("draft") ?: JSONObject()
        val shot = data.optJSONObject("shot")
        val picture = shot?.let(Picture::of)
        val home = shot?.text("pc").orEmpty()
        state.update { old ->
            old.copy(
                asking = data.text("asking"), proposal = data.text("proposal"), pc = data.text("pc"),
                draft = Draft(draft.text("pc"), draft.text("project"), draft.text("agent"), draft.text("repo"), draft.text("text"), draft.text("model"), draft.text("effort")),
                shot = picture?.let { Shot(old.machines.firstOrNull { it.id == home }, it) }?.takeIf { home.isEmpty() || it.machine != null },
            )
        }
        data.optJSONObject("chat")?.let { chat -> api.vault.machine(chat.text("pc"))?.let { openChat(it, chat.text("id")) } }
        data.text("card").takeIf { it.isNotEmpty() }?.let(::openCard)
    }

    fun openChat(machine: Machine, id: String) {
        val known = state.value.talk(machine.id, id)?.session
        if (state.value.chat?.id != id) state.update { it.copy(chat = Chat(machine, id, known?.title ?: tr(R.string.talk), known)) }
        scope.launch { load(machine, id) }
    }

    fun propose(text: String) = state.update { it.copy(proposal = text) }

    fun answer(id: String) = state.update { it.copy(asking = id) }

    fun compose(draft: Draft) = state.update { it.copy(draft = draft) }

    fun show(shot: Shot?) = state.update { it.copy(shot = shot) }

    fun show(changes: Changes) = state.update { it.copy(changes = changes) }

    fun about(pc: String) = state.update { it.copy(pc = pc) }

    fun say(text: String) = state.update { it.copy(notice = text) }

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
            val page = result.getOrNull() ?: return@update old.copy(chat = current.copy(loaded = true, error = result.exceptionOrNull()?.message ?: tr(R.string.offline)))
            val known = current.lines.filter { line -> page.lines.firstOrNull()?.let { line.sequence < it.sequence } ?: true }
            // Se chegaram mais mensagens do que cabem em uma leitura, há um buraco no meio: recomeça da ponta.
            val joined = known.isEmpty() || page.before == null || page.lines.isNotEmpty() && current.lines.any { it.sequence >= page.lines.first().sequence }
            old.copy(chat = page.copy(lines = if (joined) known + page.lines else page.lines, before = if (joined && known.isNotEmpty()) current.before else page.before))
        }
    }

    private fun page(machine: Machine, id: String, before: Long?): Chat {
        val data = Trim.detail(api.get(machine, "/v1/sessions/$id?full=1" + if (before == null) "" else "&before=$before"), older = before != null)
        val session = data.optJSONObject("session")?.let(Session::of)
        return Chat(
            machine, id, session?.title ?: tr(R.string.talk), session,
            data.optJSONArray("messages").objects().map {
                Line(it.text("role"), it.text("text"), it.optBoolean("truncated"), it.optLong("sequence"), Steps.of(it.optJSONObject("tools")), Picture.attached(it.optJSONArray("images")))
            },
            if (data.isNull("before")) null else data.optLong("before"), data.optBoolean("running"), data.text("draft").takeLast(600),
            data.optJSONArray("pending").objects().mapNotNull(Pending::of), data.optJSONArray("queue").objects().map { Queued(it.text("id"), it.text("text")) },
            Steps.of(data.optJSONObject("tools")), data.optJSONArray("todos").objects().map { Todo(it.text("text"), it.text("state")) },
            data.optJSONArray("asides").objects().map(Aside::of), loaded = true,
        )
    }

    fun decide(ask: Ask, body: JSONObject, notice: String) = act(notice) {
        try {
            api.post(ask.machine, "/v1/decision", body)
        } catch (error: Failure) {
            if (error.status != 409) throw error
            drop(ask.pending.id)
            throw Failure(409, tr(R.string.already_solved))
        }
        drop(ask.pending.id)
    }

    private fun drop(id: String) = state.update { old ->
        old.copy(asks = old.asks.filter { it.pending.id != id }, chat = old.chat?.let { chat -> chat.copy(pending = chat.pending.filter { it.id != id }) })
    }

    /** Com a IA ocupada a mensagem entra na fila, e o dono fica sabendo. */
    fun message(machine: Machine, session: String, text: String) = act(tr(R.string.sent)) {
        val result = api.post(machine, "/v1/message", json("session" to session, "text" to text))
        if (result.has("aside")) say(tr(R.string.asked_aside)) else if (result.optBoolean("queued")) say(tr(R.string.queued_reads_later))
        load(machine, session)
    }

    fun unqueue(machine: Machine, session: String, id: String) = act(tr(R.string.unqueued)) {
        api.post(machine, "/v1/queue", json("session" to session, "action" to "remove", "id" to id))
        load(machine, session)
    }

    fun interrupt(machine: Machine, session: String) = act(tr(R.string.interrupted)) { api.post(machine, "/v1/interrupt", json("session" to session)) }

    fun start(draft: Draft) = act(tr(R.string.session_started)) {
        val machine = api.vault.machine(draft.pc) ?: throw Failure(404, tr(R.string.need_project))
        val body = json("project" to draft.project, "agent" to draft.agent, "text" to draft.text)
        // Sem escolha, nada vai: quem decide é o padrão do agente na máquina.
        if (draft.model.isNotEmpty()) body.put("model", draft.model)
        if (draft.effort.isNotEmpty()) body.put("effort", draft.effort)
        val session = api.post(machine, "/v1/start", body).optJSONObject("session")?.text("id")
        compose(Draft())
        refresh()
        if (session != null && ID.matches(session)) open(Links.session(machine.id, session))
    }

    /** O que foi dito vira o título; se for longo, o título é o começo e a descrição leva tudo. */
    fun createCard(draft: Draft) = act(tr(R.string.card_created)) {
        val text = draft.text.trim()
        val long = text.length > TITLE
        val body = json("title" to if (long) text.take(TITLE - 1).trimEnd() + "…" else text, "spec" to if (long) text else "", "acceptance" to JSONArray(), "project" to draft.repo, "priority" to "normal", "column" to "ideas")
        val card = api.kanban("/cards", body).optJSONObject("card")?.text("id")
        compose(Draft())
        refresh()
        if (card != null && ID.matches(card)) open(Links.card(card))
    }

    fun pauseAll(paused: Boolean) = act(if (paused) tr(R.string.board_paused) else tr(R.string.board_resumed)) {
        api.kanban("/controls", json("paused" to paused).apply { if (paused) put("reason", tr(R.string.paused_by_watch)) })
        state.update { it.copy(paused = paused) }
    }

    fun openCard(id: String) {
        val card = state.value.cards.firstOrNull { it.id == id }
        state.update { old -> old.copy(cardId = id, cardError = null, card = old.card?.takeIf { it.card.id == id } ?: card?.let(::CardPage)) }
        scope.launch { loadCard(id) }
    }

    private fun loadCard(id: String) {
        val result = runCatching { Trim.card(api.kanban("/cards/$id")) }
        state.update { old ->
            if (old.cardId != id) return@update old
            val data = result.getOrNull()
            val card = data?.optJSONObject("card")?.let(Card::of)
            if (data == null || card == null) {
                val error = result.exceptionOrNull()?.message ?: tr(R.string.card_failed)
                return@update old.copy(card = old.card?.copy(error = error), cardError = error)
            }
            old.copy(cardError = null, card = CardPage(card, data.optJSONArray("events").objects().map(CardEvent::of).filter { it.text.isNotBlank() }.reversed(), data.optJSONArray("evidence").objects().mapNotNull(Picture::of)))
        }
    }

    fun cardAction(card: Card, action: CardAction, force: Boolean = false) = act(done(action)) {
        val (path, body) = action.request(card, force)
        try {
            api.kanban(path, body)
        } catch (error: Failure) {
            if (action == CardAction.CONCLUDE && !force && error.status == 409) {
                // A pergunta pode ter chegado depois de a tela ser lida: só ela dá para passar por cima.
                loadCard(card.id)
                if (state.value.card?.card?.let { it.id == card.id && it.waiting } == true) state.update { it.copy(concluding = card.id) }
            }
            throw error
        }
        if (action == CardAction.ARCHIVE) {
            state.update { old -> old.copy(card = null, cards = old.cards.filter { it.id != card.id }) }
            open(BACK)
        } else {
            loadCard(card.id)
        }
    }

    fun concluded() = state.update { it.copy(concluding = "") }

    /** O servidor diz quando a IA vai ler: agora, na próxima rodada ou reabrindo o card. */
    fun comment(id: String, text: String) = act(tr(R.string.sent_to_ai)) {
        when (api.kanban("/cards/$id/comment", json("text" to text, "toSession" to true)).text("delivered")) {
            "next_round" -> say(tr(R.string.reads_next_round))
            "reopened" -> say(tr(R.string.reopened_by_message))
        }
        loadCard(id)
    }

    /** Frase dita no botão Falar. A máquina interpreta e a tela certa abre já preenchida; nada é enviado sem o dono confirmar lá. */
    fun command(text: String, go: (Destination) -> Unit) {
        val current = state.value
        val machine = Command.reader(current) ?: return say(tr(R.string.no_machine))
        act(null) {
            val destination = Command.resolve(api.post(machine, "/v1/command", json("text" to text, "names" to Command.names(current))), state.value)
            if (destination is Destination.Unknown) say(destination.reason) else scope.launch(Dispatchers.Main) { go(destination) }
        }
    }

    /** A máquina que transcreve a fala gravada: o da conversa aberta, se ele puder, ou qualquer outro que possa. */
    fun transcriber(): Machine? = state.value.let { now ->
        val able = now.machines.filter { it.name !in now.errors && now.pcs[it.id]?.transcription?.ready == true }
        able.firstOrNull { it.id == now.chat?.machine?.id } ?: able.firstOrNull()
    }

    /** Uma fala gravada e, depois do primeiro envio, o anexo dela na máquina. */
    class Recording(val machine: Machine, val audio: File) {
        @Volatile var upload = ""

        /** O anexo chegou inteiro à máquina. */
        @Volatile var ready = false

        /** O dono desistiu: o que ainda chegar à máquina sai de lá. */
        @Volatile var dropped = false
    }

    /** Manda a gravação e devolve o que foi dito. Bloqueia; repetir com a mesma gravação aproveita o que já chegou. */
    fun transcribe(recording: Recording): String = try {
        val machine = recording.machine
        if (!recording.ready) {
            val bytes = recording.audio.readBytes()
            if (recording.upload.isEmpty()) {
                val id = api.post(machine, "/v1/uploads", json("name" to recording.audio.name, "size" to bytes.size, "mime" to if (recording.audio.extension == "ogg") "audio/ogg" else "audio/mp4")).text("id")
                if (!ID.matches(id)) throw Failure(502, tr(R.string.recording_refused))
                recording.upload = id
            }
            // Repetir uma parte é seguro: o envio que parou no meio continua no mesmo anexo.
            api.post(machine, "/v1/uploads/${recording.upload}/part", json("index" to 0, "data" to Base64.encodeToString(bytes, Base64.NO_WRAP)))
            api.post(machine, "/v1/uploads/${recording.upload}/complete", json())
            recording.ready = true
        }
        api.post(machine, "/v1/transcribe", json("upload" to recording.upload)).text("text").trim()
    } finally {
        // A desistência chegou com o envio no meio: a fala que entrou na máquina depois dela ficaria lá por semanas.
        if (recording.dropped) forget(recording)
    }

    /** Só o texto interessa: a gravação sai daqui e da máquina. */
    fun discard(recording: Recording) {
        recording.dropped = true
        recording.audio.delete()
        forget(recording)
    }

    private fun forget(recording: Recording) {
        val id = recording.upload.ifEmpty { return }
        scope.launch { runCatching { api.post(recording.machine, "/v1/uploads/$id/cancel", json()) } }
    }

    fun speechByPc(on: Boolean) {
        Peer.setByPc(context, on)
        state.update { it.copy(byPc = on) }
    }

    /** Confere o que o servidor pede. O campo do código, que só aparece depois da senha certa, continua. */
    suspend fun look(address: String) {
        val asks = withContext(Dispatchers.IO) { Enrollment(api, Peer.deviceName).asks(address) }
        state.update { it.copy(form = asks.keeping(it.form)) }
    }

    /** O servidor ou o e-mail do formulário mudou: o código pedido para outros não vale. */
    fun typed(address: String, email: String) = state.update { it.copy(form = it.form.of(address, email)) }

    /** O formulário saiu da tela e a senha com ele: o servidor pede o código de novo se for o caso. */
    fun forgetCode() = state.update { it.copy(form = it.form.forget()) }

    /** Outra pessoa entrou: as conversas, os cards e os avisos da anterior saem da tela antes de chegarem os dela. */
    private fun swapped(ids: Set<String>) {
        AlertCenter.swapped(context, ids)
        state.update { WearState(machines = api.vault.machines(), form = it.form, busy = it.busy, alone = it.alone, immediate = it.immediate, byPc = it.byPc, live = it.live, blocked = it.blocked) }
    }

    fun login(address: String, password: String, email: String = "", code: String = "") = act(tr(R.string.all_set)) {
        val result = try {
            Enrollment(api, Peer.deviceName) { _, ids -> swapped(ids) }.login(address, password, false, email = email, code = code)
        } catch (error: Failure) {
            state.update { it.copy(form = it.form.after(error, address, email)) }
            throw error
        }
        state.update { it.copy(form = Enrollment.Asks()) }
        if (result.waiting.isNotEmpty()) say(tr(R.string.offline_now, result.waiting.joinToString()))
        entered()
    }

    private suspend fun entered() {
        turnOn(AlertCenter.live(context))
        refresh()
        entered.emit(Unit)
    }

    private fun turnOn(live: Boolean) {
        AlertCenter.configure(context, enabled = true, live = live)
        permit(false)
    }

    fun pair(server: String, pc: String, code: String) = act(tr(R.string.paired)) {
        val link = android.net.Uri.Builder().scheme("otg").authority("pair").appendQueryParameter("remote", server).appendQueryParameter("id", pc)
            .appendQueryParameter("code", code).build()
        val paired = api.pair(link, Peer.deviceName)
        if (paired.kept) say(tr(R.string.already_here, paired.machine.name)) else if (paired.machine.pending) say(tr(R.string.waiting_approval_about))
        entered()
    }

    /** Usa as máquinas do telefone pareado. Uma máquina com credencial própria do relógio continua direto. */
    fun usePhone() = act(tr(R.string.connected_by_phone)) {
        val answer = Peer.bridge(context)!!.call(json("operation" to "machines"))
        val found = answer.optJSONArray("machines").objects()
        api.vault.suggest(answer.text("server"))
        if (found.isEmpty()) throw Failure(404, tr(R.string.sign_in_on_phone))
        val direct = api.vault.machines().filter { !it.viaPhone }.map { it.id }
        for (row in found) if (ID.matches(row.text("id")) && row.text("id") !in direct) api.vault.save(Machine(row.text("id"), row.text("name"), viaPhone = true))
        refresh()
    }

    fun remove(machine: Machine) = act(tr(R.string.removed)) {
        Enrollment(api, Peer.deviceName).remove(machine)
        AlertCenter.forget(context, machine.id)
        refresh()
        open(BACK)
    }

    /** Avisos na hora quando o relógio está sem o celular. */
    fun immediate(on: Boolean) {
        Peer.setImmediate(context, on)
        state.update { it.copy(immediate = on) }
        if (on) permit(false)
    }

    /** A permissão de notificar pode ter mudado. */
    fun permitted() {
        val blocked = AlertCenter.blocked(context)
        // O que já espera resposta foi mostrado para ninguém: agora aparece.
        if (!blocked) scope.launch { AlertCenter.restore(context) }
        state.update { it.copy(blocked = blocked) }
    }

    fun seen() = state.update { it.copy(notice = null) }

    private fun act(notice: String?, work: suspend () -> Unit) {
        if (state.value.busy) return
        state.update { it.copy(busy = true, notice = null) }
        scope.launch {
            val error = runCatching { work() }.exceptionOrNull()
            state.update { it.copy(busy = false, notice = error?.let { problem -> (problem as? Failure)?.message ?: tr(R.string.act_failed) } ?: it.notice ?: notice) }
            if (notice != null || error != null) haptic(error == null)
            // O estado novo chega em um instante: relê já em vez de esperar o próximo ciclo.
            delay(400)
            nudge()
        }
    }

    companion object {
        /** Volta uma tela: o que estava aberto deixou de existir. */
        const val BACK = "otg://back"
        private const val TITLE = 120
        private val wake = MutableStateFlow(0)

        fun nudge() = wake.update { it + 1 }

        private fun done(action: CardAction) = when (action) {
            CardAction.START -> tr(R.string.did_start)
            CardAction.APPROVE -> tr(R.string.did_approve)
            CardAction.RESUME -> tr(R.string.did_resume)
            CardAction.RETRY -> tr(R.string.retrying)
            CardAction.REVIEW -> tr(R.string.did_review)
            CardAction.PUBLISH -> tr(R.string.did_publish)
            CardAction.PAUSE -> tr(R.string.did_pause)
            CardAction.TAKE_OVER -> tr(R.string.did_take)
            CardAction.PLAN -> tr(R.string.did_todo)
            CardAction.CONCLUDE -> tr(R.string.finished)
            CardAction.REOPEN -> tr(R.string.did_reopen)
            CardAction.CANCEL -> tr(R.string.did_cancel)
            CardAction.ARCHIVE -> tr(R.string.did_archive)
        }
    }
}
