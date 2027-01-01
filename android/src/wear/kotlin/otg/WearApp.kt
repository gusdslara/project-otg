package otg

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.CheckboxButton
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.RadioButton
import androidx.wear.compose.material3.Text
import androidx.wear.compose.navigation.SwipeDismissableNavHost
import androidx.wear.compose.navigation.composable
import androidx.wear.compose.navigation.rememberSwipeDismissableNavController
import kotlinx.coroutines.flow.MutableStateFlow
import otg.project.R

@Composable
fun WearApp(model: WearModel, link: MutableStateFlow<String?>, phone: (String) -> Unit) = MaterialTheme(Colors) {
    val state by model.state.collectAsState()
    val nav = rememberSwipeDismissableNavController()
    val target by link.collectAsState()
    var speak by remember { mutableStateOf(false) }
    LaunchedEffect(target, state.fresh) {
        val address = target ?: return@LaunchedEffect
        val path = address.removePrefix("otg://").split("/")
        fun go(route: String) = nav.navigate(route) {
            popUpTo("home")
            launchSingleTop = true
        }
        when (path[0]) {
            "back" -> nav.popBackStack()
            // O relógio não tem a lista de avisos da máquina: a notificação já diz tudo.
            "home", "alerts" -> nav.popBackStack("home", false)
            "speak" -> {
                nav.popBackStack("home", false)
                speak = true
            }
            "needs" -> {
                // Só depois de ler as máquinas dá para saber o que espera: um pedido só abre direto na resposta.
                if (!state.fresh && state.machines.isNotEmpty()) return@LaunchedEffect
                when (val only = Overview.needs(state).singleOrNull()) {
                    is Need.Asked -> {
                        model.answer(only.ask.pending.id)
                        go("ask")
                    }
                    is Need.Stuck -> {
                        model.propose("")
                        model.openChat(only.talk.machine, only.talk.session.id)
                        go("chat")
                    }
                    is Need.Held -> {
                        model.openCard(only.card.id)
                        go("card")
                    }
                    null -> go("needs")
                }
            }
            "login" -> go(if (state.machines.any { !it.viaPhone }) "login" else "connect")
            "card" -> path.getOrNull(1)?.let {
                model.openCard(it)
                go("card")
            }
            "session" -> state.machines.firstOrNull { it.id == path.getOrNull(1) }?.takeIf { path.size == 3 }?.let {
                model.propose("")
                model.openChat(it, path[2])
                go("chat")
            }
        }
        link.value = null
    }
    val setup = LocalConfiguration.current
    CompositionLocalProvider(LocalCompact provides (setup.screenWidthDp < 210 || setup.fontScale > 1.15f)) {
        AppScaffold {
            SwipeDismissableNavHost(nav, "home") {
                composable("home") { Home(state, model, nav, phone, speak) { speak = false } }
                composable("needs") { Needs(state, model, nav) }
                composable("ask") { AskScreen(state, model, nav, phone) }
                composable("talks") { Talks(state, model, nav, phone) }
                composable("chat") { ChatScreen(state, model, nav, phone) }
                composable("plan") { PlanScreen(state, nav) }
                composable("changes") { ChangesScreen(state, nav, phone) }
                composable("shot") { ShotScreen(state, model, nav) }
                composable("board") { Board(state, model, nav, phone) }
                composable("card") { CardScreen(state, model, nav, phone) }
                composable("newSession") { NewSession(state, model, nav) }
                composable("newCard") { NewCard(state, model, nav) }
                composable("pickFolder") { PickFolder(state, model, nav) }
                composable("pickAgent") { PickAgent(state, model, nav) }
                composable("pickModel") { PickModel(state, model, nav) }
                composable("pickEffort") { PickEffort(state, model, nav) }
                composable("pickRepo") { PickRepo(state, model, nav) }
                composable("connect") { Connect(state, model, nav) }
                composable("login") { Connect(state, model, nav, "login") }
                composable("pc") { PcScreen(state, model) }
            }
            Notice(state.notice, model::seen)
        }
    }
}

internal fun NavHostController.to(route: String) = navigate(route) { launchSingleTop = true }

internal fun NavHostController.chat(model: WearModel, machine: Machine, id: String) {
    model.propose("")
    model.openChat(machine, id)
    to("chat")
}

internal fun NavHostController.card(model: WearModel, id: String) {
    model.openCard(id)
    to("card")
}

internal fun NavHostController.ask(model: WearModel, id: String) {
    model.answer(id)
    to("ask")
}

internal fun NavHostController.newSession(model: WearModel, state: WearState, draft: Draft = Draft()) {
    model.compose(Overview.session(state, draft))
    to("newSession")
}

internal fun NavHostController.newCard(model: WearModel, state: WearState, draft: Draft = Draft()) {
    model.compose(Overview.card(state, draft))
    to("newCard")
}

/** Margem do topo de uma tela: ali a curva deixa a linha mais curta do que no meio. */
internal val HEAD = 24.dp

/** O estado em poucas palavras, sem repetir o que o texto já diz. */
internal fun said(situation: Situation, text: String, compact: Boolean = false) = when {
    text.isBlank() || text == situation.label -> situation.label
    // Na linha única da tela pequena o ícone já diz o estado: o lugar fica para o que foi pedido.
    compact -> text
    text.startsWith(situation.short) -> text
    else -> situation.short + ": " + text
}

internal fun Rows.needRow(need: Need, model: WearModel, nav: NavHostController) {
    val situation = need.situation
    // Tela pequena com letra grande: uma linha para quem e outra para o quê. Com duas de título, a segunda sumia atrás do botão principal.
    val lines = if (tight) 1 else 2
    when (need) {
        is Need.Asked -> entry(need.ask.session?.title ?: need.ask.machine.name, said(situation, need.ask.pending.body, compact), "ask" + need.ask.pending.id, colors = { toned(situation.tone) }, lead = { Sign(situation) }, lines = lines) {
            nav.ask(model, need.ask.pending.id)
        }
        is Need.Stuck -> entry(need.talk.session.title, said(situation, need.talk.session.headline, compact), "stuck" + need.talk.machine.id + need.talk.session.id, colors = { toned(situation.tone) }, lead = { Sign(situation) }, lines = lines) {
            nav.chat(model, need.talk.machine, need.talk.session.id)
        }
        is Need.Held -> entry(need.card.name, said(situation, need.card.headline, compact), "held" + need.card.id, colors = { toned(situation.tone) }, lead = { Sign(situation) }, lines = lines) {
            nav.card(model, need.card.id)
        }
    }
}

/** Trabalho em andamento, com o anel no lugar do ícone e a porcentagem também escrita. */
internal fun Rows.workRow(work: Work, model: WearModel, nav: NavHostController) {
    val card = work.card
    val talk = work.talk
    val second = listOfNotNull(work.percent?.let { "$it%" }, work.tasks.ifEmpty { null }, work.text.takeIf { it.isNotBlank() }, seal(work.tests)).joinToString(" · ")
    entry(work.title, second, "work" + (card?.id ?: talk?.let { it.machine.id + it.session.id }), lead = { Ring(work.percent, Tone.BUSY) }) {
        // O card criado para uma conversa não tem o que mostrar além dela.
        if (talk != null && card?.ofSession != false) nav.chat(model, talk.machine, talk.session.id) else if (card != null) nav.card(model, card.id)
    }
}

@Composable
private fun Home(state: WearState, model: WearModel, nav: NavHostController, phone: (String) -> Unit, speakNow: Boolean, spoken: () -> Unit) {
    if (state.machines.isEmpty()) return Connect(state, model, nav)
    val needs = remember(state.asks, state.sessions, state.cards) { Overview.needs(state) }
    val works = remember(state.sessions, state.cards) { Overview.works(state) }
    val off = Overview.voiceOff(state)
    val voice = rememberInput(model, tr(R.string.say_what)) { text ->
        model.command(text) { to ->
            when (to) {
                is Destination.Needs -> nav.to("needs")
                is Destination.Talks -> nav.to("talks")
                is Destination.Conversation -> {
                    nav.chat(model, to.machine, to.session)
                    model.propose(to.draft)
                }
                is Destination.NewSession -> nav.newSession(model, state, to.draft)
                is Destination.NewCard -> nav.newCard(model, state, to.draft)
                is Destination.OfCard -> nav.card(model, to.id)
                is Destination.Unknown -> Unit
            }
        }
    }
    // Desligado, o botão continua lá e diz o motivo em vez de sumir.
    val talk = { if (off == null) voice.speak() else model.say(off) }
    val write = { if (off == null) voice.type() else model.say(off) }
    LaunchedEffect(speakNow, state.loaded) {
        if (!speakNow || !state.loaded) return@LaunchedEffect
        spoken()
        talk()
    }
    val running = state.sessions.count { it.session.running }
    val moving = state.cards.count { it.situation == Situation.WORKING }
    // Uma lista para a espera e outra para o que chegou: na mesma, os itens novos entravam por cima e ela abria já rolada.
    key(state.loaded) { Screen(edge = { Edge(if (state.busy) tr(R.string.wait) else tr(R.string.speak), R.drawable.otg_mic, !state.busy, if (off == null) primary() else ButtonDefaults.filledTonalButtonColors(), click = talk) }) {
        title(
            when {
                // Sem resposta de uma máquina não dá para afirmar que nada espera.
                !state.loaded || needs.isEmpty() && state.errors.isNotEmpty() -> "Project OTG"
                needs.isEmpty() -> tr(R.string.nothing_waits)
                else -> trn(R.plurals.wait_for_you, needs.size)
            },
        )
        if (!state.loaded) loading()
        // Sem nenhuma máquina, o motivo é a notícia. Com os outros respondendo, o que eles pedem vem antes.
        val none = state.loaded && state.errors.size == state.machines.size
        if (none) trouble(state, nav, phone)
        if (state.loaded) {
            for (need in needs.take(2)) needRow(need, model, nav)
            if (needs.size > 2) button(tr(R.string.more_count, needs.size - 2), R.drawable.otg_bell, tr(R.string.see_all_waiting), colors = { toned(Tone.WARN) }) { nav.to("needs") }
            for (work in works.take(3)) workRow(work, model, nav)
            if (!none) trouble(state, nav, phone)
            button(tr(R.string.keyboard), R.drawable.otg_keyboard, tr(R.string.write_what), !state.busy, click = write)
            button(tr(R.string.new_card), R.drawable.otg_plus) { nav.newCard(model, state) }
            button(tr(R.string.new_session), R.drawable.otg_plus) { nav.newSession(model, state) }
            button(tr(R.string.talks), R.drawable.otg_message, if (running > 0) trn(R.plurals.running_count, running) else trn(R.plurals.talks_count, state.sessions.size)) { nav.to("talks") }
            button(
                tr(R.string.kanban), R.drawable.otg_kanban,
                state.boardError ?: if (state.paused == true) tr(R.string.all_paused) else if (moving > 0) trn(R.plurals.cards_moving, moving) else trn(R.plurals.cards_count, state.cards.size),
            ) { nav.to("board") }
        }
        if (state.blocked) {
            button(tr(R.string.settings), R.drawable.otg_bell, tr(R.string.alerts_blocked), colors = { toned(Tone.WARN) }) { nav.to("connect") }
        } else {
            button(tr(R.string.settings), R.drawable.otg_settings, state.machines.joinToString { it.name }) { nav.to("connect") }
        }
    } }
}

/** As máquinas que não respondem, em um item só: cada um com o seu motivo enchia a tela pequena antes do que importa. */
internal fun Rows.trouble(state: WearState, nav: NavHostController, phone: (String) -> Unit) {
    if (state.refused.isNotEmpty()) {
        enter(tr(R.string.sign_in_again), state.refused.joinToString { it.name } + ": " + state.errors[state.refused.first().name].orEmpty(), state.refused.any { !it.viaPhone }, nav, phone)
    }
    val errors = state.errors - state.refused.map { it.name }.toSet()
    if (errors.isEmpty()) return
    val reason = errors.values.distinct().singleOrNull()
    note(if (errors.size > 1 && reason == null) tr(R.string.no_answer, errors.keys.joinToString()) else errors.keys.joinToString() + ": " + reason, "trouble") { MaterialTheme.colorScheme.error }
}

/** Leva à entrada com a senha: aqui, com credencial própria, ou no celular, quando é a dele que o relógio usa. */
internal fun Rows.enter(label: String, second: String, own: Boolean, nav: NavHostController, phone: (String) -> Unit) =
    button(label, if (own) R.drawable.otg_log_in else R.drawable.otg_phone, second, key = "enter", colors = { toned(Tone.WARN) }) { if (own) nav.to("login") else phone(Links.LOGIN) }

@Composable
private fun Needs(state: WearState, model: WearModel, nav: NavHostController) {
    val needs = Overview.needs(state)
    Screen {
        title(tr(R.string.waiting_you))
        if (needs.isEmpty()) note(if (state.loaded) tr(R.string.nothing_now) else tr(R.string.loading))
        for (need in needs) needRow(need, model, nav)
    }
}

/** Um pedido da IA por tela, com todas as respostas. "Permitir sempre" grava uma regra na máquina, então pergunta antes. */
@Composable
private fun AskScreen(state: WearState, model: WearModel, nav: NavHostController, phone: (String) -> Unit) {
    val ask = state.ask()
    if (ask == null) {
        // Logo depois de o app voltar os pedidos ainda estão chegando: só com eles aqui dá para dizer que este já foi respondido.
        if (!state.loaded) return Screen { loading() }
        LaunchedEffect(Unit) { nav.popBackStack() }
        return
    }
    val pending = ask.pending
    val situation = ask.situation
    val simple = pending.simpleQuestion
    var confirm by remember { mutableStateOf<Confirm?>(null) }
    // Guardado: enquanto o dono fala, o app está atrás da tela de voz e o sistema pode encerrá-lo.
    var chosen by rememberSaveable(pending.id) { mutableStateOf(mapOf<String, List<String>>()) }
    var asked by rememberSaveable { mutableStateOf("") }
    val voice = rememberInput(model, tr(R.string.your_answer)) { text ->
        if (simple != null) {
            pending.answerBody(text)?.let { model.decide(ask, it, tr(R.string.answer_sent)) }
        } else {
            // Com várias escolhas, o que foi dito entra junto com o que já estava marcado.
            val many = pending.questions.any { it.question == asked && it.multiSelect }
            chosen = chosen + (asked to if (many) (chosen[asked].orEmpty() + text).distinct() else listOf(text))
        }
    }
    val risk = Risk.cause(pending)
    // Com o texto inteiro na tela dá para decidir daqui, mesmo sendo de risco; cortado, só no celular.
    val readable = pending.allowOnce != null && pending.summary.isNotBlank() && Trim.whole(pending)
    val link = Links.session(ask.machine.id, pending.session)
    val enabled = !state.busy
    val answers = pending.answersBody(chosen)
    val edge: (@Composable () -> Unit)? = when {
        pending.permission && risk == null -> ({ Edge(tr(R.string.allow), R.drawable.otg_check, enabled, about = pending.id) { model.decide(ask, pending.allowBody()!!, tr(R.string.allowed)) } })
        pending.permission && readable -> ({
            Edge(tr(R.string.allow), R.drawable.otg_check, enabled, about = pending.id) {
                confirm = Confirm(tr(R.string.allow_anyway), tr(R.string.allow_warning)) { model.decide(ask, pending.allowBody()!!, tr(R.string.allowed)) }
            }
        })
        simple != null -> ({ Edge(tr(R.string.speak), R.drawable.otg_mic, enabled, click = voice.speak) })
        pending.questions.isNotEmpty() && pending.kind == "question" -> ({ Edge(tr(R.string.send), R.drawable.otg_send, enabled && answers != null) { answers?.let { model.decide(ask, it, tr(R.string.answer_sent)) } } })
        else -> null
    }
    Screen(edge) {
        // Estado, depois o que foi pedido, depois de quem: na tela pequena o comando precisa aparecer antes de "Permitir".
        plain("state") { modifier -> Tag(situation.icon, situation.label, situation.tone.color(), modifier.padding(horizontal = 10.dp)) }
        val about: Rows.() -> Unit = {
            plain("about") { modifier ->
                Column(modifier.padding(horizontal = 10.dp), Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) {
                    Text(ask.session?.title ?: ask.machine.name, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
                    val project = ask.session?.let { state.talk(ask.machine.id, it.id)?.project }
                    Text(
                        listOfNotNull(ask.session?.let { short(it.agent) }, project).joinToString(" · ").ifEmpty { ask.machine.name }, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium,
                    )
                }
            }
        }
        if (!pending.permission) about()
        if (pending.permission) {
            plain("what") { modifier ->
                Text(
                    pending.detail.ifBlank { pending.body }, modifier.clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(horizontal = 12.dp, vertical = 8.dp),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            about()
            if (risk != null) note(tr(if (readable) risk.here else risk.phone), "risk") { Tone.WARN.color() }
            if (risk != null && !readable) button(tr(R.string.read_on_phone), R.drawable.otg_phone, colors = { primary() }) { phone(link) }
            if (risk == null && pending.allowSession != null) {
                button(tr(R.string.in_this_talk), R.drawable.otg_check, tr(R.string.in_this_talk_about), enabled) { model.decide(ask, pending.sessionBody()!!, tr(R.string.allowed_in_talk)) }
            }
            val always = pending.allowAlways
            if (risk == null && always != null) {
                val label = said(always.label).ifBlank { tr(R.string.allow_always) }
                button(tr(R.string.allow_always), R.drawable.otg_shield, tr(R.string.allow_always_about), enabled) {
                    confirm = Confirm("$label?", tr(R.string.allow_always_ask, pending.summary.take(120))) { model.decide(ask, pending.alwaysBody()!!, tr(R.string.allowed_always)) }
                }
            }
            button(tr(R.string.deny), R.drawable.otg_x, enabled = enabled, colors = { danger() }) { model.decide(ask, pending.denyBody(), tr(R.string.denied)) }
        } else if (pending.kind == "question" && pending.questions.isNotEmpty()) {
            for (question in pending.questions) {
                val picked = chosen[question.question].orEmpty()
                plain("q" + question.question) { modifier ->
                    Column(modifier.padding(horizontal = 10.dp, vertical = 2.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        if (question.header.isNotBlank()) Text(question.header, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
                        Text(question.question, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                for (option in question.options) {
                    val hint = question.hints[option]
                    val key = "o" + question.question + option
                    when {
                        simple != null -> entry(option, hint, key, enabled, lead = null) { model.decide(ask, pending.answerBody(option)!!, tr(R.string.answer_sent)) }
                        question.multiSelect -> row(key) { modifier, shape ->
                            CheckboxButton(
                                option in picked, { on -> chosen = chosen + (question.question to if (on) picked + option else picked - option) }, modifier, transformation = shape,
                                secondaryLabel = hint?.let { { Text(it, maxLines = 2, overflow = TextOverflow.Ellipsis) } },
                            ) { Text(option, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                        }
                        else -> row(key) { modifier, shape ->
                            RadioButton(
                                picked == listOf(option), { chosen = chosen + (question.question to listOf(option)) }, modifier, transformation = shape,
                                secondaryLabel = hint?.let { { Text(it, maxLines = 2, overflow = TextOverflow.Ellipsis) } },
                            ) { Text(option, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                        }
                    }
                }
                val own = picked.filter { it !in question.options }
                if (question.multiSelect) {
                    for (text in own) row("own" + question.question + text) { modifier, shape ->
                        CheckboxButton(true, { chosen = chosen + (question.question to picked - text) }, modifier, transformation = shape) { Text("“$text”", maxLines = 3, overflow = TextOverflow.Ellipsis) }
                    }
                    button(tr(R.string.another_answer), R.drawable.otg_mic, if (own.isEmpty()) tr(R.string.speak) else tr(R.string.speak_one_more), enabled, "v" + question.question) {
                        asked = question.question
                        voice.speak()
                    }
                } else if (simple == null) {
                    button(if (own.isEmpty()) tr(R.string.another_answer) else "“" + own.first() + "”", R.drawable.otg_mic, if (own.isEmpty()) null else tr(R.string.tap_speak_again), enabled, "v" + question.question) {
                        asked = question.question
                        voice.speak()
                    }
                }
                if (simple == null) {
                    button(tr(R.string.keyboard), R.drawable.otg_keyboard, tr(R.string.write_answer), enabled, "k" + question.question) {
                        asked = question.question
                        voice.type()
                    }
                }
            }
            if (simple != null) button(tr(R.string.keyboard), R.drawable.otg_keyboard, enabled = enabled, click = voice.type)
        } else {
            note(pending.body)
            button(tr(R.string.answer_on_phone), R.drawable.otg_phone, colors = { primary() }) { phone(link) }
        }
        button(tr(R.string.see_talk), R.drawable.otg_message) { nav.chat(model, ask.machine, pending.session) }
    }
    Confirmation(confirm) { confirm = null }
}
