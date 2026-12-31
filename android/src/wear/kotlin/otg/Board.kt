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
    val waiting = state.cards.filter { it.stopped }.sortedWith(compareBy<Card> { it.situation.rank }.thenBy { it.number })
    Screen {
        title(tr(R.string.kanban))
        state.boardError?.let { note(it) { MaterialTheme.colorScheme.error } }
        val own = state.machines.any { !it.viaPhone }
        if (state.boardError != null && state.refused.isNotEmpty()) {
            enter(tr(R.string.sign_in_again), state.refused.joinToString { it.name }, own, nav, phone)
        } else if (state.limited) {
            enter(tr(R.string.see_all_machines), tr(R.string.needs_password), own, nav, phone)
        }
        if (state.paused == true) {
            note(tr(R.string.paused_about)) { Tone.WARN.color() }
            button(tr(R.string.resume_all), R.drawable.otg_play, enabled = !state.busy, colors = { primary() }) { model.pauseAll(false) }
        }
        button(tr(R.string.new_card), R.drawable.otg_plus, colors = { primary() }) { nav.newCard(model, state) }
        if (state.cards.isEmpty() && state.boardError == null) note(if (state.loaded) tr(R.string.no_cards) else tr(R.string.loading))
        if (waiting.isNotEmpty()) title(tr(R.string.channel_needs))
        for (card in waiting) cardRow(card, "w", model, nav)
        for (column in COLUMNS) {
            val cards = state.cards.filter { it.column == column && !it.stopped }.sortedBy { it.number }
            if (cards.isNotEmpty()) title(Card.column(column))
            for (card in cards) cardRow(card, "c", model, nav)
        }
        // No fim da lista e com confirmação: um toque sem querer parava as IAs de todos os projetos.
        if (state.paused == false) {
            button(tr(R.string.pause_all), R.drawable.otg_pause, tr(R.string.pause_all_about), !state.busy, colors = { danger() }) {
                confirm = Confirm(tr(R.string.pause_all_ask), tr(R.string.pause_all_warning)) { model.pauseAll(true) }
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
    CardAction.REVIEW -> tr(R.string.review)
    CardAction.RETRY -> tr(R.string.repeat)
    CardAction.PLAN -> tr(R.string.column_todo)
    else -> action.label
}

/** O que a confirmação explica antes de cada ação que não tem volta fácil. */
private fun warning(action: CardAction) = when (action) {
    CardAction.APPROVE -> tr(R.string.about_approve)
    CardAction.REVIEW -> tr(R.string.about_review)
    CardAction.PUBLISH -> tr(R.string.about_publish)
    CardAction.TAKE_OVER -> tr(R.string.about_take)
    CardAction.CANCEL -> tr(R.string.about_cancel)
    CardAction.ARCHIVE -> tr(R.string.about_archive)
    else -> ""
}

@Composable
internal fun CardScreen(state: WearState, model: WearModel, nav: NavHostController, phone: (String) -> Unit) {
    val page = state.card?.takeIf { it.card.id == state.cardId }
    var confirm by remember { mutableStateOf<Confirm?>(null) }
    val comment = rememberInput(model, tr(R.string.comment)) { text -> page?.let { model.comment(it.card.id, text) } }
    if (page == null) {
        if (state.cardId.isEmpty()) LaunchedEffect(Unit) { nav.popBackStack() }
        return Screen {
            title(tr(R.string.card))
            if (state.cardError == null) loading() else {
                note(state.cardError) { MaterialTheme.colorScheme.error }
                button(tr(R.string.try_again), R.drawable.otg_refresh, colors = { primary() }) { model.openCard(state.cardId) }
            }
        }
    }
    val card = page.card
    val situation = card.situation
    val enabled = !state.busy
    val machine = state.machines.firstOrNull { it.id == card.sessionHost }
    val ask = state.asks.firstOrNull { it.machine.id == card.sessionHost && it.pending.session == card.session && card.session.isNotEmpty() }
    val anyway = Confirm(tr(R.string.finish_ask), tr(R.string.finish_warning)) { model.cardAction(card, CardAction.CONCLUDE, force = true) }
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
    val talk: (() -> Unit)? = machine?.takeIf { card.session.isNotEmpty() }?.let { { nav.chat(model, it, card.session) } }
    // O que deu errado ou parou no meio se resolve na conversa; concluir e repetir continuam na lista.
    val stuck = talk != null && (situation == Situation.ERROR || situation == Situation.BLOCKED || situation == Situation.INTERRUPTED)
    // A ação certa para o momento fica presa à borda: responder quando a IA pergunta, senão o próximo passo do card.
    val first = actions.firstOrNull()?.takeIf { ask == null && situation != Situation.QUESTION && !stuck }
    val edge: (@Composable () -> Unit)? = when {
        ask != null -> ({ Edge(tr(R.string.answer), ask.situation.icon, enabled) { nav.ask(model, ask.pending.id) } })
        situation == Situation.QUESTION -> ({ Edge(tr(R.string.answer), R.drawable.otg_mic, enabled, click = comment.speak) })
        stuck -> ({ Edge(tr(R.string.talk), R.drawable.otg_message, enabled, click = talk!!) })
        first != null -> ({ Edge(brief(first), icon(first), enabled, if (first == CardAction.CANCEL || first == CardAction.ARCHIVE) danger() else primary()) { run(first) } })
        else -> null
    }
    Screen(edge) {
        plain("head") { modifier -> CardHead(card, tight, modifier) }
        page.error?.let { note(it, "error") { MaterialTheme.colorScheme.error } }
        card.tests?.let { tests -> plain("tests") { modifier -> TestsLine(tests, modifier) } }
        button(if (situation == Situation.QUESTION) tr(R.string.answer_by_voice) else tr(R.string.comment_by_voice), R.drawable.otg_mic, tr(R.string.card_ai_gets), enabled, click = comment.speak)
        button(tr(R.string.keyboard), R.drawable.otg_keyboard, enabled = enabled, click = comment.type)
        if (talk != null && !stuck) button(tr(R.string.see_talk), R.drawable.otg_message, click = talk)
        for (action in actions.filter { it != first }) {
            button(action.label, icon(action), enabled = enabled, key = "a" + action.name, colors = { if (action == CardAction.CANCEL || action == CardAction.ARCHIVE) danger() else ButtonDefaults.filledTonalButtonColors() }) { run(action) }
        }
        if (card.criteria.isNotEmpty()) {
            title(tr(R.string.criteria, card.criteria.count { it.done }, card.criteria.size))
            for ((index, item) in card.criteria.withIndex()) plain("k$index") { modifier -> Check(item, modifier) }
        }
        if (card.coder != null || card.reviewer != null) {
            title(tr(R.string.agents))
            card.coder?.let { note(tr(R.string.written_by, it.text), "coder") }
            card.reviewer?.takeIf { !card.ofSession }?.let { note(tr(R.string.reviewed_by, it.text), "reviewer") }
        }
        if (card.column !in UNSTARTED) note(tr(R.string.cost, card.price), "cost")
        if (page.evidence.isNotEmpty()) {
            title(tr(R.string.screenshots))
            plain("prints") { modifier ->
                Thumbs(page.evidence, modifier, { model.pictures.evidence(it.id) }) {
                    model.show(Shot(null, it))
                    nav.to("shot")
                }
            }
        }
        if (card.url.isNotBlank()) {
            button(card.url.removePrefix("https://").removePrefix("http://").trimEnd('/'), R.drawable.otg_globe, if (card.column != "delivered") tr(R.string.project_address) else if (card.healthy) tr(R.string.live_on_phone) else tr(R.string.published_on_phone), key = "url") {
                phone(card.url)
            }
        }
        if (card.prUrl.isNotBlank()) button("PR #${card.prNumber}", R.drawable.otg_git_pull_request_arrow, if (card.merged) tr(R.string.merged_on_phone) else tr(R.string.open_on_phone), key = "pr") { phone(card.prUrl) }
        if (page.events.isNotEmpty()) title(tr(R.string.activity))
        for ((index, event) in page.events.withIndex()) plain("e$index") { modifier -> Happened(event, modifier) }
        button(tr(R.string.open_on_phone), R.drawable.otg_phone, key = "phone") { phone(Links.card(card.id)) }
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
            Box(Modifier.size(side).semantics(true) { stateDescription = tr(R.string.percent_done, percent) }, Alignment.Center) {
                Ring(percent, situation.tone, Modifier.size(side), if (compact) 4.dp else 5.dp)
                Text("$percent%", style = if (compact) MaterialTheme.typography.labelSmall else MaterialTheme.typography.titleMedium)
            }
        }
        // Na menor tela com a letra grande o estado vem antes: o nome de duas linhas o empurrava para trás do botão.
        if (tight) Tag(situation.icon, situation.label, situation.tone.color())
        Text(card.name, textAlign = TextAlign.Center, maxLines = if (small) 2 else 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
        if (!tight) Tag(situation.icon, situation.label, situation.tone.color())
        if (card.headline != situation.label) Text(card.headline, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
        val about = listOfNotNull(card.project.ifEmpty { null }, if (card.ofSession) tr(R.string.talk_card) else Card.column(card.column), card.progress?.takeIf { it.total > 0 }?.let { trn(R.plurals.tasks_of, it.total, it.done, it.total) })
        Text(about.joinToString(" · "), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium)
    }
}

/** Resultado dos testes: quantos, de quem (motor ou conversa) e, quando falham, quais. */
@Composable
private fun TestsLine(tests: Tests, modifier: Modifier) = Column(modifier.padding(horizontal = 10.dp), Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) {
    Tag(tests.state.icon, tests.text, tests.tone.color())
    if (!tests.official) Text(tr(R.string.tests_unofficial), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelSmall)
    for (name in tests.failures.take(4)) Text("• $name", Modifier.fillMaxWidth(), MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
    if (tests.state == TestState.FAILED && tests.failures.isEmpty() && tests.summary.isNotBlank()) Text(said(tests.summary), textAlign = TextAlign.Center, maxLines = 4, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun Check(item: Criterion, modifier: Modifier) = Row(modifier.padding(horizontal = 8.dp, vertical = 2.dp).semantics(true) { stateDescription = if (item.done) tr(R.string.check_done) else tr(R.string.todo_missing) }) {
    Icon(
        painterResource(if (item.done) R.drawable.otg_circle_check else R.drawable.otg_circle_dashed), null, Modifier.padding(top = 2.dp).size(16.dp),
        if (item.done) Tone.OK.color() else MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Text(item.text, Modifier.padding(start = 6.dp), style = MaterialTheme.typography.bodyMedium)
}

private fun author(id: String) = when (id) {
    "user" -> tr(R.string.you)
    "coder" -> "IA"
    "reviewer" -> tr(R.string.reviewer)
    else -> tr(R.string.system)
}

private fun kind(id: String) = when (id) {
    "comment" -> tr(R.string.comment)
    "plan" -> tr(R.string.plan)
    "decision" -> tr(R.string.decision)
    "blocker" -> tr(R.string.block)
    "tests" -> tr(R.string.tests)
    "review" -> tr(R.string.review)
    "merge" -> tr(R.string.merge)
    "publish" -> tr(R.string.publication)
    "pr" -> "PR"
    "evidence" -> tr(R.string.screenshot)
    else -> ""
}

/** Uma atividade do card: quem, o quê e quando, e depois o texto. Bloqueio e decisão ganham destaque. */
@Composable
private fun Happened(event: CardEvent, modifier: Modifier) = Column(modifier.padding(horizontal = 8.dp, vertical = 2.dp)) {
    val time = SimpleDateFormat(if (System.currentTimeMillis() - event.at < 20 * 3_600_000L) "HH:mm" else "dd/MM HH:mm", Locale.ROOT).format(Date(event.at))
    val tone = if (event.kind == "blocker") Tone.BLOCKED.color() else if (event.important) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
    Text(listOf(author(event.author), kind(event.kind), time).filter { it.isNotEmpty() }.joinToString(" · "), color = tone, style = MaterialTheme.typography.labelMedium)
    // O que a pessoa escreveu aparece como ela escreveu.
    Text(if (event.author == "user") event.text else said(event.text), fontWeight = if (event.important) FontWeight.Medium else null, style = MaterialTheme.typography.bodyMedium)
}

/** Card novo: repositório (o mexido por último já vem escolhido) e o que foi dito. Nasce em Ideias; a tela do card leva adiante. */
@Composable
internal fun NewCard(state: WearState, model: WearModel, nav: NavHostController) {
    val draft = state.draft
    val repo = Overview.repos(state).firstOrNull { it.id == draft.repo } ?: state.repos.firstOrNull { it.id == draft.repo }
    val input = rememberInput(model, tr(R.string.what_to_do), review = false) { text -> model.compose(state.draft.copy(text = text)) }
    val ready = repo != null && draft.text.isNotBlank()
    Screen(top = draft.text, edge = {
        if (ready) Edge(tr(R.string.create), R.drawable.otg_check, !state.busy) { model.createCard(draft) } else Edge(tr(R.string.speak), R.drawable.otg_mic, repo != null && !state.busy, click = input.speak)
    }) {
        title(tr(R.string.new_card))
        if (draft.text.isNotBlank()) note("“" + draft.text + "”", "said") { MaterialTheme.colorScheme.onSurface }
        state.boardError?.let { note(it) { MaterialTheme.colorScheme.error } }
        button(repo?.name ?: tr(R.string.pick_project), R.drawable.otg_folder, if (repo == null) tr(R.string.no_board_project) else tr(R.string.project_swap), state.repos.isNotEmpty()) { nav.to("pickRepo") }
        if (draft.text.isNotBlank()) {
            button(tr(R.string.speak_again), R.drawable.otg_mic, click = input.speak)
        }
        button(tr(R.string.keyboard), R.drawable.otg_keyboard, click = input.type)
    }
}

@Composable
internal fun PickRepo(state: WearState, model: WearModel, nav: NavHostController) = Screen {
    title(tr(R.string.project))
    for (repo in Overview.repos(state)) {
        button(repo.name, if (repo.id == state.draft.repo) R.drawable.otg_check else R.drawable.otg_folder, listOfNotNull(repo.host.ifEmpty { null }, tr(R.string.ai_off).takeIf { !repo.enabled }).joinToString(" · "), key = repo.id) {
            model.compose(state.draft.copy(repo = repo.id))
            nav.popBackStack()
        }
    }
}
