package otg

import android.app.Activity
import android.app.RemoteInput
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.wear.compose.foundation.lazy.TransformingLazyColumn
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.foundation.lazy.rememberTransformingLazyColumnState
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonColors
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.Card
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.SurfaceTransformation
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.lazy.TransformationSpec
import androidx.wear.compose.material3.lazy.rememberTransformationSpec
import androidx.wear.compose.material3.lazy.transformedHeight
import androidx.wear.compose.navigation.SwipeDismissableNavHost
import androidx.wear.compose.navigation.composable
import androidx.wear.compose.navigation.rememberSwipeDismissableNavController
import androidx.wear.input.RemoteInputIntentHelper
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import otg.project.R

private val Colors = ColorScheme(
    primary = Color(0xFF80E2B9), onPrimary = Color(0xFF061A14), primaryContainer = Color(0xFF12352A), onPrimaryContainer = Color(0xFFC7EBDA),
    secondary = Color(0xFF9CC4B5), onSecondary = Color(0xFF061A14), secondaryContainer = Color(0xFF1C2828), onSecondaryContainer = Color(0xFFEAF0EE),
    tertiary = Color(0xFFF7BC50), onTertiary = Color(0xFF241800), tertiaryContainer = Color(0xFF332711), onTertiaryContainer = Color(0xFFFBE3B4),
    surfaceContainerLow = Color(0xFF0D1616), surfaceContainer = Color(0xFF17221F), surfaceContainerHigh = Color(0xFF1C2828),
    onSurface = Color(0xFFEAF0EE), onSurfaceVariant = Color(0xFFB4C4C1), outline = Color(0xFF6B7F7D), outlineVariant = Color(0xFF3B4B4B),
    background = Color.Black, onBackground = Color(0xFFEAF0EE),
    error = Color(0xFFFF9A93), onError = Color(0xFF2A0A09), errorContainer = Color(0xFF4A1B18), onErrorContainer = Color(0xFFFFD9D6),
)

/** Itens de uma lista com a curvatura da tela redonda já aplicada. */
private class Rows(val scope: TransformingLazyColumnScope, val spec: TransformationSpec) {
    fun row(key: Any? = null, content: @Composable TransformingLazyColumnItemScope.(Modifier, SurfaceTransformation) -> Unit) =
        scope.item(key) { content(Modifier.fillMaxWidth().transformedHeight(this, spec), SurfaceTransformation(spec)) }

    fun title(text: String) = row { modifier, shape -> ListHeader(modifier, transformation = shape) { Text(text, textAlign = TextAlign.Center) } }

    fun note(text: String, color: @Composable () -> Color = { MaterialTheme.colorScheme.onSurfaceVariant }) = row { modifier, _ ->
        Text(text, modifier.padding(horizontal = 8.dp, vertical = 4.dp), color(), textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
    }

    fun button(
        label: String, @DrawableRes icon: Int? = null, second: String? = null, enabled: Boolean = true, key: Any? = null,
        colors: @Composable () -> ButtonColors = { ButtonDefaults.filledTonalButtonColors() }, click: () -> Unit,
    ) = row(key) { modifier, shape ->
        Button(
            click, modifier, enabled = enabled, colors = colors(), transformation = shape,
            icon = icon?.let { { Icon(painterResource(it), null, Modifier.size(ButtonDefaults.IconSize)) } },
            secondaryLabel = second?.let { { Text(it, maxLines = 2, overflow = TextOverflow.Ellipsis) } },
        ) { Text(label, maxLines = 3, overflow = TextOverflow.Ellipsis) }
    }
}

@Composable
private fun Screen(content: Rows.() -> Unit) {
    val state = rememberTransformingLazyColumnState()
    val spec = rememberTransformationSpec()
    // A coroa rola a lista: o ScreenScaffold dá o foco a ela e mostra o indicador lateral.
    ScreenScaffold(state) { padding ->
        TransformingLazyColumn(contentPadding = padding, state = state, verticalArrangement = Arrangement.spacedBy(4.dp)) { Rows(this, spec).content() }
    }
}

@Composable
fun WearApp(model: WearModel, link: MutableStateFlow<String?>, phone: (String) -> Unit) = MaterialTheme(Colors) {
    val state by model.state.collectAsState()
    val nav = rememberSwipeDismissableNavController()
    val target by link.collectAsState()
    LaunchedEffect(target, state.loaded) {
        val address = target ?: return@LaunchedEffect
        val path = address.removePrefix("otg://").split("/")
        when (path[0]) {
            "needs" -> nav.navigate("needs")
            "login" -> nav.navigate("connect")
            "card" -> path.getOrNull(1)?.let { nav.card(model, it) }
            "session" -> {
                val machine = state.machines.firstOrNull { it.id == path.getOrNull(1) }
                if (machine != null && path.size == 3) nav.chat(model, machine, path[2])
            }
        }
        link.value = null
    }
    AppScaffold {
        SwipeDismissableNavHost(nav, "home") {
            composable("home") { Home(state, model, nav) }
            composable("needs") { Needs(state, model, nav, phone) }
            composable("working") { Working(state, model, nav) }
            composable("cards") { Cards(state, model, nav) }
            composable("card") { CardScreen(state, model, nav, phone) }
            composable("chat") { ChatScreen(state, model, nav, phone) }
            composable("connect") { Connect(state, model, nav) }
        }
        Notice(state.notice, model::seen)
    }
}

private fun NavHostController.chat(model: WearModel, machine: Machine, id: String) {
    model.propose("")
    model.openChat(machine, id)
    navigate("chat") { launchSingleTop = true }
}

private fun NavHostController.card(model: WearModel, id: String) {
    model.openCard(id)
    navigate("card") { launchSingleTop = true }
}

@Composable
private fun Notice(text: String?, seen: () -> Unit) {
    if (text == null) return
    LaunchedEffect(text) {
        delay(2600)
        seen()
    }
    Box(Modifier.fillMaxWidth().padding(horizontal = 26.dp).padding(top = 30.dp), Alignment.TopCenter) {
        Text(
            text, Modifier.clip(RoundedCornerShape(18.dp)).background(MaterialTheme.colorScheme.primaryContainer).padding(horizontal = 14.dp, vertical = 8.dp)
                .semantics { liveRegion = LiveRegionMode.Polite },
            MaterialTheme.colorScheme.onPrimaryContainer, textAlign = TextAlign.Center, maxLines = 4, style = MaterialTheme.typography.bodyMedium,
        )
    }
}

/** Abre a entrada do sistema (ditado, teclado ou respostas prontas). */
@Composable
private fun rememberDictation(label: String, done: (String) -> Unit): () -> Unit {
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            RemoteInput.getResultsFromIntent(result.data)?.getCharSequence("text")?.toString()?.trim()?.takeIf { it.isNotEmpty() }?.let(done)
        }
    }
    return {
        val intent = RemoteInputIntentHelper.createActionRemoteInputIntent()
        RemoteInputIntentHelper.putRemoteInputsExtra(intent, listOf(RemoteInput.Builder("text").setLabel(label).build()))
        runCatching { launcher.launch(intent) }
    }
}

@Composable
private fun primary() = ButtonDefaults.buttonColors()

@Composable
private fun attention() = ButtonDefaults.buttonColors(
    containerColor = MaterialTheme.colorScheme.tertiaryContainer, contentColor = MaterialTheme.colorScheme.onTertiaryContainer,
    secondaryContentColor = MaterialTheme.colorScheme.onTertiaryContainer, iconColor = MaterialTheme.colorScheme.tertiary,
)

@Composable
private fun danger() = ButtonDefaults.buttonColors(
    containerColor = MaterialTheme.colorScheme.errorContainer, contentColor = MaterialTheme.colorScheme.onErrorContainer, iconColor = MaterialTheme.colorScheme.error,
)

@Composable
private fun Home(state: WearState, model: WearModel, nav: NavHostController) {
    val speak = rememberDictation("Diga um comando") { text ->
        model.command(text) { to ->
            when (to) {
                is Destination.Needs -> nav.navigate("needs")
                is Destination.Conversation -> {
                    nav.chat(model, to.machine, to.session)
                    model.propose(to.draft)
                }
                is Destination.Unknown -> Unit
            }
        }
    }
    if (state.machines.isEmpty()) return Connect(state, model, nav)
    val flagged = state.cards.count { it.flag == "needs_you" }
    val needs = state.asks.size
    Screen {
        title("Project OTG")
        if (!state.loaded) row { modifier, _ -> Box(modifier.heightIn(min = 40.dp), Alignment.Center) { CircularProgressIndicator(Modifier.size(28.dp)) } }
        for ((name, error) in state.errors) note("$name: $error") { MaterialTheme.colorScheme.error }
        if (state.loaded) {
            button(
                if (needs == 0) "Nada espera por você" else if (needs == 1) "1 espera por você" else "$needs esperam por você", R.drawable.otg_bell,
                state.asks.firstOrNull()?.pending?.title, colors = { if (needs > 0) attention() else ButtonDefaults.filledTonalButtonColors() },
            ) { nav.navigate("needs") }
            button("Trabalhando agora", R.drawable.otg_loader, if (state.running.isEmpty()) "Nenhum agente" else "${state.running.size} em andamento") { nav.navigate("working") }
            button(
                "Cards", R.drawable.otg_kanban,
                if (state.paused == true) "Tudo pausado" else if (flagged > 0) "$flagged precisam de você" else "${state.cards.count { it.working }} em andamento",
            ) { nav.navigate("cards") }
            button("Ditar comando", R.drawable.otg_mic, enabled = !state.busy) { speak() }
        }
        button("Conexão", R.drawable.otg_settings, state.machines.joinToString { it.name }) { nav.navigate("connect") }
    }
}

@Composable
private fun Needs(state: WearState, model: WearModel, nav: NavHostController, phone: (String) -> Unit) {
    var asked by remember { mutableStateOf<Ask?>(null) }
    val answer = rememberDictation("Sua resposta") { text -> asked?.let { ask -> ask.pending.answerBody(text)?.let { model.decide(ask, it, "Resposta enviada") } } }
    val cards = state.cards.filter { it.flag == "needs_you" }
    Screen {
        title("Precisa de você")
        if (state.asks.isEmpty() && cards.isEmpty()) note(if (state.loaded) "Nada esperando agora." else "Carregando…")
        for (ask in state.asks) {
            ask(ask, !state.busy, model, phone, { nav.chat(model, ask.machine, ask.pending.session) }) {
                asked = ask
                answer()
            }
        }
        for (card in cards) {
            button("#${card.number} ${card.title}", R.drawable.otg_kanban, card.flagReason.ifBlank { "Precisa de você" }, key = "card" + card.id, colors = { attention() }) { nav.card(model, card.id) }
        }
    }
}

/** Um pedido e as respostas possíveis daqui. "Permitir sempre" não existe no relógio, de propósito. */
private fun Rows.ask(ask: Ask, enabled: Boolean, model: WearModel, phone: (String) -> Unit, open: (() -> Unit)?, answer: () -> Unit) {
    val pending = ask.pending
    val risk = Risk.reason(pending)
    row("ask" + pending.id) { modifier, shape ->
        Card({ open?.invoke() }, modifier, transformation = shape) {
            Text(ask.session?.title ?: ask.machine.name, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
            Text(pending.title.ifBlank { "Pergunta" }, color = MaterialTheme.colorScheme.tertiary, style = MaterialTheme.typography.titleSmall)
            if (pending.body != pending.title) Text(pending.body, Modifier.padding(top = 4.dp), maxLines = 8, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
        }
    }
    val link = Links.session(ask.machine.id, pending.session)
    if (pending.permission) {
        if (risk == null) {
            button("Permitir desta vez", R.drawable.otg_check, enabled = enabled, colors = { primary() }) { model.decide(ask, pending.allowBody()!!, "Permitido") }
        } else {
            note(risk.replace("abra", "abra no celular").replace("Abra", "Abra no celular")) { MaterialTheme.colorScheme.tertiary }
            button("Ler no celular", R.drawable.otg_phone, colors = { primary() }) { phone(link) }
        }
        button("Negar", R.drawable.otg_x, enabled = enabled, colors = { danger() }) { model.decide(ask, pending.denyBody(), "Negado") }
        return
    }
    val question = pending.simpleQuestion
    if (question == null) {
        button("Responder no celular", R.drawable.otg_phone, colors = { primary() }) { phone(link) }
        return
    }
    for (option in question.options) button(option, enabled = enabled) { model.decide(ask, pending.answerBody(option)!!, "Resposta enviada") }
    button("Ditar resposta", R.drawable.otg_mic, enabled = enabled, colors = { if (question.options.isEmpty()) primary() else ButtonDefaults.outlinedButtonColors() }) { answer() }
}

@Composable
private fun Working(state: WearState, model: WearModel, nav: NavHostController) = Screen {
    title("Trabalhando agora")
    if (state.running.isEmpty()) note(if (state.loaded) "Nenhum agente trabalhando." else "Carregando…")
    for (row in state.running) {
        button(row.session.title, R.drawable.otg_loader, row.session.activity.ifBlank { row.project + " · " + agentName(row.session.agent) }, key = row.machine.id + row.session.id) {
            nav.chat(model, row.machine, row.session.id)
        }
    }
    val recent = state.sessions.filter { !it.session.active }.sortedByDescending { it.session.updated }.take(6)
    if (recent.isNotEmpty()) title("Recentes")
    for (row in recent) button(row.session.title, null, row.project, key = "r" + row.machine.id + row.session.id) { nav.chat(model, row.machine, row.session.id) }
}

@Composable
private fun Cards(state: WearState, model: WearModel, nav: NavHostController) = Screen {
    title("Cards")
    state.boardError?.let { note(it) { MaterialTheme.colorScheme.error } }
    if (state.paused != null) {
        if (state.paused) {
            note("O Kanban está pausado.") { MaterialTheme.colorScheme.tertiary }
            button("Retomar tudo", R.drawable.otg_play, enabled = !state.busy, colors = { primary() }) { model.pauseAll(false) }
        } else {
            button("Pausar tudo", R.drawable.otg_pause, enabled = !state.busy, colors = { danger() }) { model.pauseAll(true) }
        }
    }
    val order = listOf("coding", "review", "ready", "todo", "delivered")
    val rows = state.cards.filter { it.flag.isNotEmpty() || it.column in order }
        .sortedWith(compareBy({ if (it.flag == "needs_you") 0 else if (it.flag == "failed") 1 else 2 }, { order.indexOf(it.column) }, { it.number })).take(20)
    if (rows.isEmpty() && state.boardError == null) note(if (state.loaded) "Nenhum card em andamento." else "Carregando…")
    for (card in rows) {
        button(card.title, null, status(card), key = card.id, colors = { if (card.flag == "needs_you") attention() else ButtonDefaults.filledTonalButtonColors() }) { nav.card(model, card.id) }
    }
}

private fun status(card: Card) = when (card.flag) {
    "needs_you" -> "Precisa de você"
    "failed" -> "Falhou"
    "paused" -> "Pausado"
    else -> if (card.working || card.stage == "queued") Card.stage(card.stage) else Card.column(card.column)
}

@Composable
private fun CardScreen(state: WearState, model: WearModel, nav: NavHostController, phone: (String) -> Unit) {
    val page = state.card
    val comment = rememberDictation("Comentário") { text -> page?.let { model.comment(it.card.id, text) } }
    Screen {
        if (page == null) {
            note("Carregando…")
            return@Screen
        }
        val card = page.card
        title("#${card.number} ${card.title}")
        note(card.project + " · " + Card.column(card.column) + "\n" + status(card))
        if (card.flagReason.isNotBlank()) note(card.flagReason) { MaterialTheme.colorScheme.tertiary }
        page.error?.let { note(it) { MaterialTheme.colorScheme.error } }
        val machine = state.machines.firstOrNull { it.id == card.sessionHost }
        if (card.session.isNotEmpty() && machine != null) button("Ver conversa", R.drawable.otg_message) { nav.chat(model, machine, card.session) }
        button(if (card.hold == "question") "Ditar resposta" else "Ditar comentário", R.drawable.otg_mic, enabled = !state.busy, colors = { if (card.hold == "question") primary() else ButtonDefaults.filledTonalButtonColors() }) { comment() }
        if (card.working) button("Pausar", R.drawable.otg_pause, enabled = !state.busy) { model.cardAction(card.id, "pause", "Card pausado") }
        if (card.flag == "paused") button("Retomar", R.drawable.otg_play, enabled = !state.busy) { model.cardAction(card.id, "resume", "Card retomado") }
        if (card.flag == "failed") button("Tentar de novo", R.drawable.otg_refresh, enabled = !state.busy) { model.cardAction(card.id, "retry", "Tentando de novo") }
        button("Abrir no celular", R.drawable.otg_phone) { phone(Links.card(card.id)) }
        if (page.events.isNotEmpty()) title("Novidades")
        for (event in page.events) note(event)
    }
}

@Composable
private fun ChatScreen(state: WearState, model: WearModel, nav: NavHostController, phone: (String) -> Unit) {
    val chat = state.chat
    var asked by remember { mutableStateOf<Ask?>(null) }
    val answer = rememberDictation("Sua resposta") { text -> asked?.let { ask -> ask.pending.answerBody(text)?.let { model.decide(ask, it, "Resposta enviada") } } }
    val write = rememberDictation("Mensagem") { text -> chat?.let { model.message(it.machine, it.id, text) } }
    Screen {
        if (chat == null || !chat.loaded) {
            title(chat?.title ?: "Conversa")
            row { modifier, _ -> Box(modifier.heightIn(min = 48.dp), Alignment.Center) { CircularProgressIndicator(Modifier.size(28.dp)) } }
            return@Screen
        }
        title(chat.title)
        chat.error?.let { note(it) { MaterialTheme.colorScheme.error } }
        if (chat.before != null) button("Mais antigas", R.drawable.otg_history, enabled = !state.busy) { model.older() }
        if (chat.lines.isEmpty() && chat.error == null) note("Ainda sem mensagens.")
        for (line in chat.lines) row("line" + line.sequence) { modifier, _ -> Bubble(line, modifier) }
        if (chat.running) note(chat.activity.ifBlank { "Trabalhando…" }) { MaterialTheme.colorScheme.primary }
        if (chat.draft.isNotBlank()) note("…" + chat.draft.takeLast(240))
        if (chat.lines.any { it.truncated }) note("Há mensagem longa: leia o resto no celular.")
        for (pending in chat.pending) {
            val ask = Ask(chat.machine, pending, null)
            ask(ask, !state.busy, model, phone, null) {
                asked = ask
                answer()
            }
        }
        if (state.proposal.isNotEmpty() && !chat.external) {
            note("Enviar nesta conversa?\n“" + state.proposal + "”") { MaterialTheme.colorScheme.tertiary }
            button("Enviar", R.drawable.otg_check, enabled = !state.busy, colors = { primary() }) {
                model.message(chat.machine, chat.id, state.proposal)
                model.propose("")
            }
            button("Descartar", R.drawable.otg_x) { model.propose("") }
        }
        if (!chat.external) button("Ditar mensagem", R.drawable.otg_mic, enabled = !state.busy, colors = { if (chat.pending.isEmpty()) primary() else ButtonDefaults.filledTonalButtonColors() }) { write() }
        if (chat.running && !chat.external) button("Interromper", R.drawable.otg_stop, enabled = !state.busy, colors = { danger() }) { model.interrupt(chat.machine, chat.id) }
        button("Abrir no celular", R.drawable.otg_phone) { phone(Links.session(chat.machine.id, chat.id)) }
    }
}

@Composable
private fun Bubble(line: Line, modifier: Modifier) {
    val mine = line.role == "user"
    Box(modifier, if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Text(
            line.text, Modifier.padding(start = if (mine) 14.dp else 0.dp, end = if (mine) 0.dp else 6.dp).clip(RoundedCornerShape(16.dp))
                .background(if (mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainer).padding(horizontal = 12.dp, vertical = 8.dp)
                .semantics { contentDescription = (if (mine) "Você: " else "Agente: ") + line.text },
            MaterialTheme.colorScheme.onSurface, maxLines = 24, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
private fun Connect(state: WearState, model: WearModel, nav: NavHostController) {
    var mode by rememberSaveable { mutableStateOf("") }
    var server by rememberSaveable { mutableStateOf(Vault.DEFAULT_SERVER) }
    var pc by rememberSaveable { mutableStateOf("") }
    var secret by remember { mutableStateOf("") }
    LaunchedEffect(state.machines.size) { mode = "" }
    Screen {
        title(if (state.machines.isEmpty()) "Project OTG" else "Conexão")
        if (mode.isEmpty()) {
            for (machine in state.machines) {
                button(machine.name, R.drawable.otg_monitor, if (machine.viaPhone) "Pelo celular · tocar remove" else "Direto · tocar remove", enabled = !state.busy) { model.remove(machine) }
            }
            if (state.machines.isEmpty()) note("Controle os agentes dos seus PCs pelo celular pareado ou direto por Wi-Fi e LTE.")
            button("Usar o celular", R.drawable.otg_phone, enabled = !state.busy, colors = { primary() }) { model.usePhone() }
            button("Entrar com a senha", R.drawable.otg_log_in, "Funciona sem o celular") { mode = "login" }
            button("Parear com código", R.drawable.otg_plus) { mode = "pair" }
        } else {
            row { modifier, _ -> Field("Servidor", server, modifier, KeyboardType.Uri) { server = it } }
            if (mode == "pair") row { modifier, _ -> Field("ID do PC", pc, modifier) { pc = it } }
            row { modifier, _ -> Field(if (mode == "pair") "Código" else "Senha do console", secret, modifier, if (mode == "pair") KeyboardType.Text else KeyboardType.Password) { secret = it } }
            button(if (mode == "pair") "Parear" else "Entrar", R.drawable.otg_check, enabled = secret.isNotBlank() && !state.busy, colors = { primary() }) {
                val typed = secret
                secret = ""
                if (mode == "pair") model.pair(server, pc.trim(), typed.trim()) else model.login(server, typed)
            }
            button("Voltar", R.drawable.otg_back) { mode = "" }
        }
        if (state.busy) row { modifier, _ -> Box(modifier, Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp)) } }
    }
}

@Composable
private fun Field(label: String, value: String, modifier: Modifier, type: KeyboardType = KeyboardType.Text, change: (String) -> Unit) = Column(modifier) {
    Text(label, Modifier.padding(start = 12.dp, bottom = 2.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
    BasicTextField(
        value, change, Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(24.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .padding(horizontal = 16.dp, vertical = 14.dp).semantics { contentDescription = label },
        singleLine = true, cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
        textStyle = MaterialTheme.typography.bodyMedium.copy(MaterialTheme.colorScheme.onSurface),
        visualTransformation = if (type == KeyboardType.Password) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = type),
    )
}
