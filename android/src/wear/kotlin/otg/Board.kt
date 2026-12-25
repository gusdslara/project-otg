package otg

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import otg.project.R
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Onde nenhuma IA trabalhou ainda: não há custo a mostrar. */
private val UNSTARTED = setOf("ideas", "todo")

private val COLUMNS = listOf("coding", "ready", "review", "todo", "ideas", "delivered")

/** O quadro em seções, de cima para baixo: o que espera o dono primeiro, depois cada coluna. */
@Composable
internal fun Board(state: WearState, model: WearModel, nav: NavHostController, phone: (String) -> Unit) {
    var confirm by remember { mutableStateOf<Confirm?>(null) }
    val waiting = state.cards.filter { it.situation.needsYou }.sortedWith(compareBy<Card> { it.situation.rank }.thenBy { it.number })
    Screen {
        title("Kanban")
        state.boardError?.let { note(it) { MaterialTheme.colorScheme.error } }
        val own = state.machines.any { !it.viaPhone }
        if (state.boardError != null && state.refused.isNotEmpty()) {
            enter("Entrar de novo", state.refused.joinToString { it.name }, own, nav, phone)
        } else if (state.limited) {
            enter("Ver todos os PCs", "Pede entrar com a senha", own, nav, phone)
        }
        if (state.paused == true) {
            note("Tudo pausado: nenhuma IA pega card.") { Tone.WARN.color() }
            button("Retomar tudo", R.drawable.otg_play, enabled = !state.busy, colors = { primary() }) { model.pauseAll(false) }
        }
        button("Novo card", R.drawable.otg_plus, colors = { primary() }) { nav.newCard(model, state) }
        if (state.cards.isEmpty() && state.boardError == null) note(if (state.loaded) "Nenhum card no quadro." else "Carregando…")
        if (waiting.isNotEmpty()) title("Precisa de você")
        for (card in waiting) cardRow(card, "w", model, nav)
        for (column in COLUMNS) {
            val cards = state.cards.filter { it.column == column && !it.situation.needsYou }.sortedBy { it.number }
            if (cards.isNotEmpty()) title(Card.column(column))
            for (card in cards) cardRow(card, "c", model, nav)
        }
        // No fim da lista e com confirmação: um toque sem querer parava as IAs de todos os projetos.
        if (state.paused == false) {
            button("Pausar tudo", R.drawable.otg_pause, "Para as IAs de todos os projetos", !state.busy, colors = { danger() }) {
                confirm = Confirm("Pausar tudo?", "Nenhuma IA pega card até você retomar.") { model.pauseAll(true) }
            }
        }
    }
    Confirmation(confirm) { confirm = null }
}

/** "#5 Fila de mensagens" com o ícone do estado, ou o anel de andamento em quem trabalha, e embaixo a porcentagem, os testes e o projeto. */
private fun Rows.cardRow(card: Card, prefix: String, model: WearModel, nav: NavHostController) {
    val situation = card.situation
    val percent = card.progress?.percent
    // Só quem trabalha troca o ícone pelo anel: com ele em uma pausada ou interrompida, sobrava só a cor para dizer o estado.
    val moving = situation == Situation.WORKING
    // Na linha única da tela pequena o ícone já diz o estado: sobra lugar para o projeto.
    val second = if (situation.needsYou) said(situation, card.headline, compact) else listOfNotNull(situation.short.takeIf { !moving && !compact }, percent?.takeIf { moving || it in 1..99 }?.let { "$it%" }, seal(card.tests), card.project).joinToString(" · ")
    entry(
        card.name, second, prefix + card.id, colors = { if (situation.needsYou) toned(situation.tone) else ButtonDefaults.filledTonalButtonColors() },
        lead = { if (moving) Ring(percent, situation.tone) else Sign(situation) },
    ) { nav.card(model, card.id) }
}

private fun icon(action: CardAction) = when (action) {
    CardAction.START, CardAction.RESUME, CardAction.REOPEN -> R.drawable.otg_play
    CardAction.APPROVE, CardAction.CONCLUDE -> R.drawable.otg_check
    CardAction.RETRY -> R.drawable.otg_refresh
    CardAction.REVIEW -> R.drawable.otg_git_pull_request_arrow
    CardAction.PUBLISH -> R.drawable.otg_rocket
    CardAction.PAUSE -> R.drawable.otg_pause
    CardAction.TAKE_OVER -> R.drawable.otg_user
    CardAction.PLAN -> R.drawable.otg_arrow_down
    CardAction.CANCEL -> R.drawable.otg_x
    CardAction.ARCHIVE -> R.drawable.otg_archive
}

/** O nome que cabe no botão principal; a confirmação e a lista usam o nome inteiro. */
private fun brief(action: CardAction) = when (action) {
    CardAction.REVIEW -> "Review"
    CardAction.RETRY -> "Repetir"
    CardAction.PLAN -> "A fazer"
    else -> action.label
}

/** O que a confirmação explica antes de cada ação que não tem volta fácil. */
private fun warning(action: CardAction) = when (action) {
    CardAction.APPROVE -> "A IA segue com o que o aviso descreve."
    CardAction.REVIEW -> "Autoriza a review e o merge na branch de destino."
    CardAction.PUBLISH -> "Publica o que já foi mesclado."
    CardAction.TAKE_OVER -> "A IA para; sessão, branch e pasta ficam com você."
    CardAction.CANCEL -> "A execução para e o card volta para Ideias."
    CardAction.ARCHIVE -> "O card sai do quadro."
    else -> ""
}

@Composable
internal fun CardScreen(state: WearState, model: WearModel, nav: NavHostController, phone: (String) -> Unit) {
    val page = state.card?.takeIf { it.card.id == state.cardId }
    var confirm by remember { mutableStateOf<Confirm?>(null) }
    val comment = rememberInput(model, "Comentário") { text -> page?.let { model.comment(it.card.id, text) } }
    if (page == null) {
        if (state.cardId.isEmpty()) LaunchedEffect(Unit) { nav.popBackStack() }
        return Screen {
            title("Card")
            if (state.cardError == null) loading() else {
                note(state.cardError) { MaterialTheme.colorScheme.error }
                button("Tentar de novo", R.drawable.otg_refresh, colors = { primary() }) { model.openCard(state.cardId) }
            }
        }
    }
    val card = page.card
    val situation = card.situation
    val enabled = !state.busy
    val machine = state.machines.firstOrNull { it.id == card.sessionHost }
    val ask = state.asks.firstOrNull { it.machine.id == card.sessionHost && it.pending.session == card.session && card.session.isNotEmpty() }
    val anyway = Confirm("Concluir mesmo assim?", "A IA ainda espera a sua resposta. Concluir não responde o pedido.") { model.cardAction(card, CardAction.CONCLUDE, force = true) }
    val run: (CardAction) -> Unit = { action ->
        if (action == CardAction.CONCLUDE && (ask != null || card.waiting)) {
            confirm = anyway
        } else if (action.confirm) {
            confirm = Confirm(action.label + "?", warning(action)) { model.cardAction(card, action) }
        } else {
            model.cardAction(card, action)
        }
    }
    val actions = card.actions
    // A ação certa para o momento fica presa à borda: responder quando a IA pergunta, senão o próximo passo do card.
    val first = actions.firstOrNull()?.takeIf { ask == null && situation != Situation.QUESTION }
    val edge: (@Composable () -> Unit)? = when {
        ask != null -> ({ Edge("Responder", ask.situation.icon, enabled) { nav.ask(model, ask.pending.id) } })
        situation == Situation.QUESTION -> ({ Edge("Responder", R.drawable.otg_mic, enabled, click = comment.speak) })
        first != null -> ({ Edge(brief(first), icon(first), enabled, if (first == CardAction.CANCEL || first == CardAction.ARCHIVE) danger() else primary()) { run(first) } })
        else -> null
    }
    Screen(edge) {
        plain("head") { modifier -> CardHead(card, tight, modifier) }
        page.error?.let { note(it, "error") { MaterialTheme.colorScheme.error } }
        card.tests?.let { tests -> plain("tests") { modifier -> TestsLine(tests, modifier) } }
        button(if (situation == Situation.QUESTION) "Responder por voz" else "Comentar por voz", R.drawable.otg_mic, "A IA do card recebe", enabled, click = comment.speak)
        button("Teclado", R.drawable.otg_keyboard, enabled = enabled, click = comment.type)
        if (card.session.isNotEmpty() && machine != null) button("Ver conversa", R.drawable.otg_message) { nav.chat(model, machine, card.session) }
        for (action in actions.filter { it != first }) {
            button(action.label, icon(action), enabled = enabled, key = "a" + action.name, colors = { if (action == CardAction.CANCEL || action == CardAction.ARCHIVE) danger() else ButtonDefaults.filledTonalButtonColors() }) { run(action) }
        }
        if (card.criteria.isNotEmpty()) {
            title("Critérios · ${card.criteria.count { it.done }} de ${card.criteria.size}")
            for ((index, item) in card.criteria.withIndex()) plain("k$index") { modifier -> Check(item, modifier) }
        }
        if (card.coder != null || card.reviewer != null) {
            title("Agentes")
            card.coder?.let { note("Programa: " + it.text, "coder") }
            card.reviewer?.takeIf { !card.ofSession }?.let { note("Revisa: " + it.text, "reviewer") }
        }
        if (card.column !in UNSTARTED) note("Custo: " + card.price, "cost")
        if (page.evidence.isNotEmpty()) {
            title("Prints")
            plain("prints") { modifier ->
                Thumbs(page.evidence, modifier, { model.pictures.evidence(it.id) }) {
                    model.show(Shot(null, it))
                    nav.to("shot")
                }
            }
        }
        if (card.url.isNotBlank()) {
            button(card.url.removePrefix("https://").removePrefix("http://").trimEnd('/'), R.drawable.otg_globe, if (card.column != "delivered") "Endereço do projeto" else if (card.healthy) "No ar · abrir no celular" else "Publicado · abrir no celular", key = "url") {
                phone(card.url)
            }
        }
        if (card.prUrl.isNotBlank()) button("PR #${card.prNumber}", R.drawable.otg_git_pull_request_arrow, if (card.merged) "Mesclado · abrir no celular" else "Abrir no celular", key = "pr") { phone(card.prUrl) }
        if (page.events.isNotEmpty()) title("Atividades")
        for ((index, event) in page.events.withIndex()) plain("e$index") { modifier -> Happened(event, modifier) }
        button("Abrir no celular", R.drawable.otg_phone, key = "phone") { phone(Links.card(card.id)) }
    }
    Confirmation(confirm ?: anyway.takeIf { state.concluding == card.id }) {
        confirm = null
        model.concluded()
    }
}

/** Anel com a porcentagem no centro, o nome do card, o estado com ícone e cor, e o que a IA faz agora. */
@Composable
private fun CardHead(card: Card, tight: Boolean, modifier: Modifier) {
    val compact = LocalCompact.current
    val percent = card.progress?.percent
    // Na tela pequena o anel menor deixa o nome e o estado aparecerem junto com ele, acima do botão. Abaixo do anel a tela já é larga.
    val side = if (compact) 46.dp else 64.dp
    val small = compact && percent != null
    val situation = card.situation
    Column(modifier.padding(horizontal = if (percent != null) 8.dp else HEAD), Arrangement.spacedBy(if (small) 1.dp else 3.dp), Alignment.CenterHorizontally) {
        if (percent != null) {
            Box(Modifier.size(side).semantics(true) { stateDescription = "$percent% concluído" }, Alignment.Center) {
                Ring(percent, situation.tone, Modifier.size(side), if (compact) 4.dp else 5.dp)
                Text("$percent%", style = if (compact) MaterialTheme.typography.labelSmall else MaterialTheme.typography.titleMedium)
            }
        }
        // Na menor tela com a letra grande o estado vem antes: o nome de duas linhas o empurrava para trás do botão.
        if (tight) Tag(situation.icon, situation.label, situation.tone.color())
        Text(card.name, textAlign = TextAlign.Center, maxLines = if (small) 2 else 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
        if (!tight) Tag(situation.icon, situation.label, situation.tone.color())
        if (card.headline != situation.label) Text(card.headline, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
        val about = listOfNotNull(card.project.ifEmpty { null }, if (card.ofSession) "Card da conversa" else Card.column(card.column), card.progress?.takeIf { it.total > 0 }?.let { "${it.done} de ${it.total} tarefas" })
        Text(about.joinToString(" · "), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium)
    }
}

/** Resultado dos testes: quantos, de quem (motor ou conversa) e, quando falham, quais. */
@Composable
private fun TestsLine(tests: Tests, modifier: Modifier) = Column(modifier.padding(horizontal = 10.dp), Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) {
    Tag(tests.state.icon, tests.text, tests.tone.color())
    if (!tests.official) Text("Vistos na conversa; o motor ainda não rodou.", color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelSmall)
    for (name in tests.failures.take(4)) Text("• $name", Modifier.fillMaxWidth(), MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
    if (tests.state == TestState.FAILED && tests.failures.isEmpty() && tests.summary.isNotBlank()) Text(tests.summary, textAlign = TextAlign.Center, maxLines = 4, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun Check(item: Criterion, modifier: Modifier) = Row(modifier.padding(horizontal = 8.dp, vertical = 2.dp).semantics(true) { stateDescription = if (item.done) "Feito" else "Falta" }) {
    Icon(
        painterResource(if (item.done) R.drawable.otg_circle_check else R.drawable.otg_circle_dashed), null, Modifier.padding(top = 2.dp).size(16.dp),
        if (item.done) Tone.OK.color() else MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Text(item.text, Modifier.padding(start = 6.dp), style = MaterialTheme.typography.bodyMedium)
}

private fun author(id: String) = when (id) {
    "user" -> "Você"
    "coder" -> "IA"
    "reviewer" -> "Revisor"
    else -> "Sistema"
}

private fun kind(id: String) = when (id) {
    "comment" -> "Comentário"
    "plan" -> "Plano"
    "decision" -> "Decisão"
    "blocker" -> "Bloqueio"
    "tests" -> "Testes"
    "review" -> "Review"
    "merge" -> "Merge"
    "publish" -> "Publicação"
    "pr" -> "PR"
    "evidence" -> "Print"
    else -> ""
}

/** Uma atividade do card: quem, o quê e quando, e depois o texto. Bloqueio e decisão ganham destaque. */
@Composable
private fun Happened(event: CardEvent, modifier: Modifier) = Column(modifier.padding(horizontal = 8.dp, vertical = 2.dp)) {
    val time = SimpleDateFormat(if (System.currentTimeMillis() - event.at < 20 * 3_600_000L) "HH:mm" else "dd/MM HH:mm", Locale.ROOT).format(Date(event.at))
    val tone = if (event.kind == "blocker") Tone.BLOCKED.color() else if (event.important) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
    Text(listOf(author(event.author), kind(event.kind), time).filter { it.isNotEmpty() }.joinToString(" · "), color = tone, style = MaterialTheme.typography.labelMedium)
    Text(event.text, fontWeight = if (event.important) FontWeight.Medium else null, style = MaterialTheme.typography.bodyMedium)
}

/** Card novo: repositório (o mexido por último já vem escolhido) e o que foi dito. Nasce em Ideias; a tela do card leva adiante. */
@Composable
internal fun NewCard(state: WearState, model: WearModel, nav: NavHostController) {
    val draft = state.draft
    val repo = state.repos.firstOrNull { it.id == draft.repo }
    val input = rememberInput(model, "O que deve ser feito?", review = false) { text -> model.compose(state.draft.copy(text = text)) }
    val ready = repo != null && draft.text.isNotBlank()
    Screen(top = draft.text, edge = {
        if (ready) Edge("Criar", R.drawable.otg_check, !state.busy) { model.createCard(draft) } else Edge("Falar", R.drawable.otg_mic, repo != null && !state.busy, click = input.speak)
    }) {
        title("Novo card")
        if (draft.text.isNotBlank()) note("“" + draft.text + "”", "said") { MaterialTheme.colorScheme.onSurface }
        state.boardError?.let { note(it) { MaterialTheme.colorScheme.error } }
        button(repo?.name ?: "Escolher projeto", R.drawable.otg_folder, if (repo == null) "Nenhum projeto no quadro" else "Projeto · tocar troca", state.repos.isNotEmpty()) { nav.to("pickRepo") }
        if (draft.text.isNotBlank()) {
            button("Falar de novo", R.drawable.otg_mic, click = input.speak)
        }
        button("Teclado", R.drawable.otg_keyboard, click = input.type)
    }
}

@Composable
internal fun PickRepo(state: WearState, model: WearModel, nav: NavHostController) = Screen {
    title("Projeto")
    for (repo in Overview.repos(state)) {
        button(repo.name, if (repo.id == state.draft.repo) R.drawable.otg_check else R.drawable.otg_folder, listOfNotNull(repo.host.ifEmpty { null }, "IA desligada".takeIf { !repo.enabled }).joinToString(" · "), key = repo.id) {
            model.compose(state.draft.copy(repo = repo.id))
            nav.popBackStack()
        }
    }
}
