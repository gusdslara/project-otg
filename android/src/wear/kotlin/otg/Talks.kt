package otg

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.rotary.onRotaryScrollEvent
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.wear.compose.foundation.hierarchicalFocusGroup
import androidx.wear.compose.foundation.requestFocusOnHierarchyActive
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import otg.project.R

/** Todas as conversas dos PCs, em três grupos: o que espera o dono, o que roda e o resto, do mais novo para o mais antigo. */
@Composable
internal fun Talks(state: WearState, model: WearModel, nav: NavHostController, phone: (String) -> Unit) {
    val waiting = state.sessions.filter { it.session.situation.needsYou }.sortedWith(compareBy<Talk> { it.session.situation.rank }.thenByDescending { it.session.updated })
    val running = state.sessions.filter { it.session.running }.sortedByDescending { it.session.updated }
    val recent = state.sessions.filter { !it.session.situation.needsYou && !it.session.running }.sortedByDescending { it.session.updated }
    Screen {
        title("Conversas")
        button("Nova sessão", R.drawable.otg_plus, colors = { primary() }) { nav.newSession(model, state) }
        trouble(state, nav, phone)
        if (state.sessions.isEmpty()) note(if (state.loaded) "Nenhuma conversa ainda." else "Carregando…")
        if (waiting.isNotEmpty()) title("Precisam de você")
        for (talk in waiting) talkRow(talk, state, model, nav)
        if (running.isNotEmpty()) title("Rodando")
        for (talk in running) talkRow(talk, state, model, nav)
        if (recent.isNotEmpty()) title("Recentes")
        for (talk in recent) talkRow(talk, state, model, nav)
    }
}

/** Ícone e cor do estado, depois quem e onde: "Falhou · Antigravity · API de preços · há 3 h". */
private fun Rows.talkRow(talk: Talk, all: WearState, model: WearModel, nav: NavHostController) {
    val session = talk.session
    val situation = session.situation
    val pace = Tally.pace(talk, all.cards)
    // Na linha única da tela pequena o ícone já diz o estado: sobra lugar para quem e onde.
    val state = if (session.running) listOfNotNull(pace.percent?.let { "$it%" }, pace.tasks.ifEmpty { null }).joinToString(" · ").ifEmpty { null } else situation.short.takeIf { !compact }
    val second = listOfNotNull(state, seal(session.tests), short(session.agent), talk.project, talk.machine.name.takeIf { all.machines.size > 1 }, age(session.updated).ifEmpty { null })
    entry(
        session.title, second.joinToString(" · "), "t" + talk.machine.id + session.id, colors = { if (situation.needsYou) toned(situation.tone) else ButtonDefaults.filledTonalButtonColors() },
        lead = { if (session.running) Ring(pace.percent, situation.tone) else Sign(situation) },
    ) { nav.chat(model, talk.machine, session.id) }
}

@Composable
internal fun ChatScreen(state: WearState, model: WearModel, nav: NavHostController, phone: (String) -> Unit) {
    val chat = state.chat
    var confirm by remember { mutableStateOf<Confirm?>(null) }
    val write = rememberInput(model, "Mensagem") { text -> chat?.let { model.message(it.machine, it.id, text) } }
    // O PC da conversa saiu do relógio enquanto o app estava fechado.
    if (chat == null) return LaunchedEffect(Unit) { nav.popBackStack() }
    if (!chat.loaded) {
        return Screen {
            title(chat.title)
            loading()
        }
    }
    val session = chat.session
    val pace = session?.let { Tally.pace(Talk(chat.machine, it, ""), state.cards) } ?: Pace(null)
    val enabled = !state.busy
    val card = session?.cardRef
    val stopped = session?.situation == Situation.INTERRUPTED || session?.situation == Situation.ERROR
    val edge: (@Composable () -> Unit)? = if (chat.external) null else ({ Edge("Falar", R.drawable.otg_mic, enabled, click = write.speak) })
    val load: (Picture) -> Bitmap = { model.pictures.attachment(chat.machine, it.id) }
    val changed: (Changes) -> Unit = {
        model.show(it)
        nav.to("changes")
    }
    // A conversa abre na última mensagem; o que vem antes dela na lista é o cabeçalho, o erro e "Mais antigas".
    val first = 1 + (if (chat.error != null) 1 else 0) + (if (chat.before != null) 1 else 0)
    Screen(edge, Follow(chat.machine.id + chat.id, first, chat.lines.map { it.sequence }, chat.lines.lastOrNull()?.role == "user")) {
        plain("head") { modifier -> ChatHead(chat, pace, modifier) }
        chat.error?.let { note(it, "error") { MaterialTheme.colorScheme.error } }
        if (chat.before != null) button("Mais antigas", R.drawable.otg_history, enabled = enabled, key = "older") { model.older() }
        for (line in chat.lines) plain("line" + line.sequence) { modifier -> Said(line, modifier, load, changed) { model.show(Shot(chat.machine, it)); nav.to("shot") } }
        if (chat.lines.isEmpty() && chat.error == null) note("Ainda sem mensagens.")
        chat.steps?.let { steps -> plain("steps") { modifier -> Used(steps, modifier, load, changed) { model.show(Shot(chat.machine, it)); nav.to("shot") } } }
        if (chat.draft.isNotBlank()) note("…" + chat.draft.takeLast(240), "draft")
        if (session?.running == true && (pace.percent != null || pace.tasks.isNotEmpty() || session.tests != null)) plain("pace") { modifier -> PaceLine(session, pace, modifier.padding(horizontal = 10.dp, vertical = 2.dp)) }
        if (chat.todos.isNotEmpty()) button("Plano", R.drawable.otg_list_checks, "${chat.todos.count { it.done }} de ${chat.todos.size}" + (chat.todos.firstOrNull { it.doing }?.let { " · " + it.text } ?: " tarefas"), key = "plan") { nav.to("plan") }
        if (chat.lines.any { it.truncated }) button("Mensagem longa", R.drawable.otg_phone, "O resto está no celular", key = "long") { phone(Links.session(chat.machine.id, chat.id)) }
        for (pending in chat.pending) {
            val situation = if (pending.permission) Situation.PERMISSION else Situation.QUESTION
            entry("Responder", said(situation, pending.body), "p" + pending.id, colors = { toned(situation.tone) }, lead = { Sign(situation) }) { nav.ask(model, pending.id) }
        }
        for (item in chat.queue) {
            button(item.text, R.drawable.otg_clock, "Na fila · tocar tira", enabled, "queue" + item.id) {
                confirm = Confirm("Tirar da fila?", item.text.take(80)) { model.unqueue(chat.machine, chat.id, item.id) }
            }
        }
        if (state.proposal.isNotEmpty() && !chat.external) {
            note("Enviar nesta conversa?\n“" + state.proposal + "”", "proposal") { Tone.WARN.color() }
            button("Enviar", R.drawable.otg_send, enabled = enabled, colors = { primary() }) {
                model.message(chat.machine, chat.id, state.proposal)
                model.propose("")
            }
            button("Descartar", R.drawable.otg_x) { model.propose("") }
        }
        if (!chat.external) button("Teclado", R.drawable.otg_keyboard, enabled = enabled, click = write.type)
        if (chat.running && !chat.external) {
            button("Interromper", R.drawable.otg_stop, enabled = enabled, colors = { danger() }) { model.interrupt(chat.machine, chat.id) }
        } else if (stopped && !chat.external) {
            button("Continuar", R.drawable.otg_play, "De onde parou", enabled) { model.message(chat.machine, chat.id, CONTINUE) }
        }
        if (card != null) button("Abrir card", R.drawable.otg_kanban, "#${card.number} ${card.title}") { nav.card(model, card.id) }
        button("Abrir no celular", R.drawable.otg_phone) { phone(Links.session(chat.machine.id, chat.id)) }
    }
    Confirmation(confirm) { confirm = null }
}

/** O que o agente recebe quando o dono manda seguir uma conversa interrompida ou que falhou. */
private const val CONTINUE = "Continue de onde parou."

/** Topo da conversa: estado com ícone e cor, o que está acontecendo, andamento e testes. */
@Composable
private fun ChatHead(chat: Chat, pace: Pace, modifier: Modifier) = Column(modifier.padding(horizontal = 12.dp), Arrangement.spacedBy(3.dp), Alignment.CenterHorizontally) {
    Text(chat.title, Modifier.padding(horizontal = HEAD - 12.dp), textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
    val session = chat.session ?: return@Column
    val situation = session.situation
    Tag(situation.icon, situation.label + " · " + short(session.agent), situation.tone.color())
    if (session.headline != situation.label) {
        Text(session.headline, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
    }
    // Parada, o andamento e os testes ficam aqui; rodando, vão para junto da última mensagem, onde a conversa abre.
    if (!session.running) PaceLine(session, pace, Modifier)
}

/** Andamento em anel com a porcentagem escrita, e o resultado dos testes. Na conversa de um card, o número é o do card. */
@Composable
internal fun PaceLine(session: Session, pace: Pace, modifier: Modifier) = Column(modifier, Arrangement.spacedBy(3.dp), Alignment.CenterHorizontally) {
    val progress = session.progress
    val tasks = if (pace.ofCard) pace.tasks else progress?.takeIf { it.percent != null }?.let { "${it.done} de ${it.total}" }.orEmpty()
    if (pace.percent != null || tasks.isNotEmpty()) {
        Row(if (pace.percent == null) Modifier else Modifier.semantics(true) { stateDescription = "${pace.percent}%" }, Arrangement.Center, Alignment.CenterVertically) {
            if (pace.percent != null) Ring(pace.percent, session.situation.tone, Modifier.size(18.dp), 2.5.dp)
            Text(
                listOf(pace.percent?.let { if (pace.ofCard) "$it% do card" else "$it%" }.orEmpty(), tasks, progress?.label.orEmpty()).filter { it.isNotBlank() }.joinToString(" · "), Modifier.padding(start = 6.dp),
                maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium,
            )
        }
    }
    session.tests?.let { Tag(it.state.icon, it.text, it.tone.color()) }
}

/** Uma fala, com as ferramentas usadas antes dela em uma linha e as imagens em miniatura. */
@Composable
private fun Said(line: Line, modifier: Modifier, load: (Picture) -> Bitmap, changed: (Changes) -> Unit, open: (Picture) -> Unit) {
    val mine = line.role == "user"
    val code = SpanStyle(fontFamily = FontFamily.Monospace, color = MaterialTheme.colorScheme.secondary)
    val text = remember(line.text) { Markdown.render(line.text, code) }
    Column(modifier, Arrangement.spacedBy(4.dp), if (mine) Alignment.End else Alignment.Start) {
        line.steps?.let { Used(it, Modifier.fillMaxWidth(), load, changed, open) }
        if (line.images.isNotEmpty()) Thumbs(line.images, Modifier.fillMaxWidth(), load, open)
        if (text.isNotEmpty()) {
            Text(
                text, Modifier.padding(start = if (mine) 14.dp else 0.dp, end = if (mine) 0.dp else 6.dp).clip(RoundedCornerShape(16.dp))
                    .background(if (mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainer).padding(horizontal = 12.dp, vertical = 8.dp)
                    .semantics { contentDescription = (if (mine) "Você: " else "Agente: ") + text.text },
                MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}

@Composable
private fun Used(steps: Steps, modifier: Modifier, load: (Picture) -> Bitmap, changed: (Changes) -> Unit, open: (Picture) -> Unit) = Column(modifier, Arrangement.spacedBy(4.dp)) {
    Row(Modifier.padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(painterResource(R.drawable.otg_tool), null, Modifier.size(14.dp), if (steps.failed > 0) Tone.DANGER.color() else MaterialTheme.colorScheme.onSurfaceVariant)
        Text(steps.text, Modifier.padding(start = 5.dp), MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
    }
    steps.changes?.let { changes ->
        Button(
            { changed(changes) }, Modifier.fillMaxWidth(), colors = ButtonDefaults.filledTonalButtonColors(), icon = { Icon(painterResource(R.drawable.otg_file_diff), null, Modifier.size(ButtonDefaults.IconSize)) },
            secondaryLabel = { Text(changes.lines + " · " + changes.items.joinToString { it.name }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        ) { Text(changes.text, maxLines = 2, overflow = TextOverflow.Ellipsis) }
    }
    if (steps.images.isNotEmpty()) Thumbs(steps.images, Modifier.fillMaxWidth(), load, open)
}

/** Imagem em tela cheia. A coroa aproxima, arrastar move e dois toques voltam ao tamanho da tela. */
@Composable
internal fun ShotScreen(state: WearState, model: WearModel, nav: NavHostController) {
    val shot = state.shot ?: return LaunchedEffect(Unit) { nav.popBackStack() }
    val picture = shot.picture
    // A miniatura aparece na hora; a imagem inteira troca de lugar com ela quando chega. Ampliar a miniatura não deixava ler nada.
    val image by produceState<Result<Bitmap>?>(null, picture.id) {
        value = withContext(Dispatchers.IO) { runCatching { if (shot.machine == null) model.pictures.evidence(picture.id) else model.pictures.attachment(shot.machine, picture.id) } }
        withContext(Dispatchers.IO) { runCatching { if (shot.machine == null) model.pictures.evidence(picture.id, full = true) else model.pictures.attachment(shot.machine, picture.id, full = true) } }
            .onSuccess { value = Result.success(it) }
    }
    var zoom by remember { mutableFloatStateOf(1f) }
    var move by remember { mutableStateOf(Offset.Zero) }
    val bitmap = image?.getOrNull()
    Box(
        Modifier.fillMaxSize().background(Color.Black)
            .onRotaryScrollEvent {
                zoom = (zoom + it.verticalScrollPixels / 240f).coerceIn(1f, 6f)
                if (zoom == 1f) move = Offset.Zero
                true
            }
            // A coroa segue a tela que está na frente: pedir o foco à mão perdia para a navegação.
            .hierarchicalFocusGroup(active = true).requestFocusOnHierarchyActive().focusable()
            .pointerInput(Unit) {
                detectTapGestures(onDoubleTap = {
                    zoom = if (zoom > 1f) 1f else 2.5f
                    move = Offset.Zero
                })
            }
            // Parada no tamanho da tela, a imagem não captura o arrasto: deslizar para a direita continua voltando.
            .then(if (zoom > 1f) Modifier.pointerInput(Unit) { detectDragGestures { change, drag -> change.consume(); move += drag } } else Modifier)
            .semantics {
                contentDescription = "Imagem ampliada: " + picture.caption.ifEmpty { "sem legenda" }
                stateDescription = "Zoom de ${(zoom * 100).toInt()}%"
            },
        Alignment.Center,
    ) {
        when {
            bitmap != null -> Image(
                bitmap.asImageBitmap(), null,
                Modifier.fillMaxSize().graphicsLayer {
                    scaleX = zoom
                    scaleY = zoom
                    translationX = move.x
                    translationY = move.y
                },
                contentScale = ContentScale.Fit,
            )
            image == null -> CircularProgressIndicator(Modifier.size(28.dp))
            else -> Text(image?.exceptionOrNull()?.message ?: "Não foi possível abrir a imagem.", Modifier.padding(24.dp), textAlign = TextAlign.Center)
        }
        if (zoom == 1f && picture.caption.isNotEmpty() && bitmap != null) {
            Text(
                picture.caption, Modifier.align(Alignment.BottomCenter).padding(bottom = 18.dp, start = 30.dp, end = 30.dp).clip(RoundedCornerShape(10.dp)).background(Color(0xB3000000)).padding(horizontal = 8.dp, vertical = 3.dp),
                textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelSmall,
            )
        }
    }
}
