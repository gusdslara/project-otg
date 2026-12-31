package otg

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicSecureTextField
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.SwitchButton
import androidx.wear.compose.material3.Text
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import otg.project.R

/** Sessão nova em três toques: a pasta e o agente usados por último já vêm escolhidos; falta dizer o pedido e confirmar. */
@Composable
internal fun NewSession(state: WearState, model: WearModel, nav: NavHostController) {
    val draft = state.draft
    val folder = Overview.folder(state, draft.pc, draft.project)
    val agent = state.pcs[draft.pc]?.agents?.firstOrNull { it.id == draft.agent }
    val input = rememberInput(model, tr(R.string.what_should_ai_do), review = false) { text -> model.compose(state.draft.copy(text = text)) }
    val able = folder?.project?.ability?.ready == true && agent?.ability?.ready == true
    Screen(top = draft.text, edge = {
        if (able && draft.text.isNotBlank()) Edge(tr(R.string.action_start), R.drawable.otg_play, !state.busy) { model.start(draft) } else Edge(tr(R.string.speak), R.drawable.otg_mic, able && !state.busy, click = input.speak)
    }) {
        title(tr(R.string.new_session))
        if (draft.text.isNotBlank()) note("“" + draft.text + "”", "said") { MaterialTheme.colorScheme.onSurface }
        if (!state.loaded) loading()
        button(
            folder?.project?.name ?: tr(R.string.pick_project), R.drawable.otg_folder,
            folder?.let { it.project.ability.reason.ifEmpty { if (state.machines.size > 1) tr(R.string.machine_swap, it.machine.name) else tr(R.string.project_swap) } } ?: tr(R.string.no_folder),
            state.loaded,
        ) { nav.to("pickFolder") }
        button(agent?.name ?: tr(R.string.pick_agent), R.drawable.otg_bot, agent?.let { it.ability.reason.ifEmpty { tr(R.string.agent_swap) } } ?: tr(R.string.no_agent_ready), folder != null) { nav.to("pickAgent") }
        if (draft.text.isNotBlank()) {
            button(tr(R.string.speak_again), R.drawable.otg_mic, enabled = able, click = input.speak)
        }
        button(tr(R.string.keyboard), R.drawable.otg_keyboard, enabled = able, click = input.type)
        if (agent != null && able) {
            if (agent.models.isNotEmpty()) button(agent.models.name(draft.model), R.drawable.otg_sparkles, tr(R.string.model_swap), key = "model") { nav.to("pickModel") }
            if (agent.efforts.isNotEmpty()) button(agent.efforts.name(draft.effort), R.drawable.otg_gauge, tr(R.string.effort_swap), key = "effort") { nav.to("pickEffort") }
        }
    }
}

/** Os projetos, um por repositório, de todas as máquinas; o que não pode ser usada aparece desligada, com o motivo. */
@Composable
internal fun PickFolder(state: WearState, model: WearModel, nav: NavHostController) = Screen {
    title(tr(R.string.project))
    val several = state.machines.size > 1
    // O mesmo projeto pode ter sido escolhido em outra máquina: na lista ele é um só.
    val picked = Overview.folder(state, state.draft.pc, state.draft.project)?.project?.name
    for (folder in Overview.folders(state)) {
        val chosen = folder.project.name == picked
        button(
            folder.project.name, if (chosen) R.drawable.otg_check else R.drawable.otg_folder,
            folder.project.ability.reason.ifEmpty { listOfNotNull(folder.machine.name.takeIf { several }, age(folder.last).ifEmpty { null }).joinToString(" · ") }, folder.project.ability.ready,
            folder.machine.id + folder.project.id,
        ) {
            // O agente volta ao padrão da pasta nova: o escolhido antes pode nem existir no outra máquina.
            model.compose(Overview.session(state, state.draft.copy(pc = folder.machine.id, project = folder.project.id, agent = "")))
            nav.popBackStack()
        }
    }
}

@Composable
internal fun PickAgent(state: WearState, model: WearModel, nav: NavHostController) = Screen {
    title(tr(R.string.agent))
    for (agent in state.pcs[state.draft.pc]?.agents.orEmpty()) {
        button(agent.name, if (agent.id == state.draft.agent) R.drawable.otg_check else R.drawable.otg_bot, agent.ability.reason, agent.ability.ready, agent.id) {
            if (agent.id != state.draft.agent) model.compose(state.draft.copy(agent = agent.id, model = "", effort = ""))
            nav.popBackStack()
        }
    }
}

private fun List<Choice>.name(id: String) = firstOrNull { it.id == id }?.name ?: tr(R.string.agent_default)

@Composable
internal fun PickModel(state: WearState, model: WearModel, nav: NavHostController) =
    Pick(tr(R.string.model), R.drawable.otg_sparkles, state.agent?.models.orEmpty(), state.draft.model, nav) { model.compose(state.draft.copy(model = it)) }

@Composable
internal fun PickEffort(state: WearState, model: WearModel, nav: NavHostController) =
    Pick(tr(R.string.effort), R.drawable.otg_gauge, state.agent?.efforts.orEmpty(), state.draft.effort, nav) { model.compose(state.draft.copy(effort = it)) }

private val WearState.agent get() = pcs[draft.pc]?.agents?.firstOrNull { it.id == draft.agent }

@Composable
private fun Pick(title: String, @DrawableRes icon: Int, choices: List<Choice>, chosen: String, nav: NavHostController, pick: (String) -> Unit) = Screen {
    title(title)
    for (choice in listOf(Choice("", tr(R.string.agent_default))) + choices) {
        button(choice.name, if (choice.id == chosen) R.drawable.otg_check else icon, key = "c" + choice.id) {
            pick(choice.id)
            nav.popBackStack()
        }
    }
}

/** Ajustes: as máquinas, os avisos sem o celular e as formas de entrar. Com nenhuma máquina, é a tela de entrada. `start`: abre direto nesse formulário. */
@Composable
internal fun Connect(state: WearState, model: WearModel, nav: NavHostController, start: String = "") {
    var mode by rememberSaveable { mutableStateOf(start) }
    val server = rememberTextFieldState(model.server)
    // Guardado a cada letra: fechar o app não traz de volta o endereço de fábrica.
    LaunchedEffect(server) { snapshotFlow { server.text.toString() }.collect { if (it != model.server) model.server = it } }
    LaunchedEffect(mode, server) {
        if (mode == "login") snapshotFlow { server.text.toString() }.collectLatest {
            delay(400)
            model.look(it)
        }
    }
    val email = rememberTextFieldState()
    val code = remember { TextFieldState() }
    LaunchedEffect(mode, state.form) {
        if (mode == "login") snapshotFlow { server.text.toString() to email.text.toString() }.collect { (address, person) -> model.typed(address, person) }
    }
    DisposableEffect(mode) {
        val login = mode == "login"
        onDispose { if (login) model.forgetCode() }
    }
    val pc = rememberTextFieldState()
    // A senha fica só na memória: não vai para o estado que o sistema guarda.
    val secret = remember { TextFieldState() }
    // Fecha só quando entrou. Com a senha errada, o que foi digitado continua aqui para corrigir.
    val leave = {
        secret.clearText()
        code.clearText()
        if (start.isEmpty()) mode = "" else nav.popBackStack()
    }
    LaunchedEffect(Unit) { model.entered.collect { leave() } }
    val direct = state.machines.any { !it.viaPhone }
    // Cada passo é uma lista própria: o formulário abre do começo, não na altura em que o botão estava.
    key(mode) {
        Screen {
            title(if (state.machines.isEmpty()) "Project OTG" else tr(R.string.settings))
            if (mode.isEmpty()) {
                for (machine in state.machines) {
                    button(machine.name, R.drawable.otg_monitor, state.errors[machine.name] ?: if (machine.viaPhone) tr(R.string.through_phone) else tr(R.string.direct), key = "pc" + machine.id) {
                        model.about(machine.id)
                        nav.to("pc")
                    }
                }
                if (state.machines.isEmpty()) note(tr(R.string.setup_about))
                if (state.machines.isNotEmpty()) {
                    row("immediate") { modifier, shape ->
                        SwitchButton(
                            state.immediate && direct, model::immediate, modifier, enabled = direct, transformation = shape,
                            secondaryLabel = {
                                Text(
                                    when {
                                        !direct -> tr(R.string.alone_password)
                                        !state.immediate -> tr(R.string.alone_slow)
                                        state.alone && state.live -> tr(R.string.away_live)
                                        state.alone -> tr(R.string.away_slow)
                                        else -> tr(R.string.away_auto)
                                    },
                                    maxLines = 3, overflow = TextOverflow.Ellipsis,
                                )
                            },
                        ) { Text(tr(R.string.immediate_alerts)) }
                    }
                }
                val written = model.transcriber() != null
                if (written || state.pcs.isNotEmpty()) {
                    row("byPc") { modifier, shape ->
                        SwitchButton(
                            state.byPc && written, model::speechByPc, modifier, enabled = written, transformation = shape,
                            secondaryLabel = {
                                Text(
                                    if (!written) state.pcs.values.first().transcription.reason.ifEmpty { tr(R.string.no_transcriber) } else if (state.byPc) tr(R.string.machine_transcribes) else tr(R.string.watch_transcribes),
                                    maxLines = 3, overflow = TextOverflow.Ellipsis,
                                )
                            },
                        ) { Text(tr(R.string.voice_by_machine)) }
                    }
                }
                if (state.blocked) button(tr(R.string.alerts_blocked), R.drawable.otg_bell, tr(R.string.tap_to_allow), key = "blocked", colors = { toned(Tone.WARN) }) { model.permit(true) }
                button(tr(R.string.use_phone), R.drawable.otg_phone, enabled = !state.busy, colors = { if (state.machines.isEmpty()) primary() else ButtonDefaults.filledTonalButtonColors() }) { model.usePhone() }
                button(tr(R.string.sign_in_password), R.drawable.otg_log_in, tr(R.string.works_without_phone)) { mode = "login" }
                button(tr(R.string.pair_with_code), R.drawable.otg_plus) { mode = "pair" }
            } else {
                val form = if (mode == "login") state.form else Enrollment.Asks()
                if (form.code) note(tr(R.string.need_second_code), "why") { Tone.WARN.color() } else if (state.refused.isNotEmpty()) note(Api.EXPIRED, "why") { Tone.WARN.color() } else if (state.limited && mode == "login") note(tr(R.string.password_board), "why")
                plain { modifier -> Field(tr(R.string.server), server, modifier, KeyboardType.Uri) }
                if (mode == "pair") plain { modifier -> Field(tr(R.string.machine_id), pc, modifier) }
                if (form.email) plain { modifier -> Field(tr(if (form.optional) R.string.email_optional else R.string.email), email, modifier, KeyboardType.Email) }
                // Com a senha já aceita, o que falta vem primeiro.
                if (form.code) plain { modifier -> Field(tr(R.string.second_code), code, modifier, KeyboardType.Ascii) }
                plain { modifier -> Field(if (mode == "pair") tr(R.string.code) else tr(R.string.password), secret, modifier, if (mode == "pair") KeyboardType.Text else KeyboardType.Password) }
                button(if (mode == "pair") tr(R.string.pair) else tr(R.string.sign_in), R.drawable.otg_check, enabled = secret.text.isNotBlank() && (!form.email || form.optional || email.text.isNotBlank()) && (!form.code || code.text.isNotBlank()) && !state.busy, colors = { primary() }) {
                    val typed = secret.text.toString()
                    if (mode == "pair") {
                        model.pair(server.text.toString(), pc.text.trim().toString(), typed.trim())
                    } else {
                        model.login(server.text.toString(), typed, if (form.email) email.text.toString() else "", if (form.code) code.text.toString() else "")
                        // Um código vale uma vez só: recusado, é preciso digitar o próximo.
                        code.clearText()
                    }
                }
                button(tr(R.string.back), R.drawable.otg_back) { leave() }
            }
            if (state.busy) plain { modifier -> Box(modifier, Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp)) } }
        }
    }
}

/** Uma máquina: o que ele oferece, cada opção ligada ou desligada com o motivo, e a saída, que pede confirmação. */
@Composable
internal fun PcScreen(state: WearState, model: WearModel) {
    val machine = state.machines.firstOrNull { it.id == state.pc } ?: return Screen { note(tr(R.string.machine_not_on_watch)) }
    val about = state.pcs[machine.id]
    var confirm by remember { mutableStateOf<Confirm?>(null) }
    Screen {
        title(machine.name)
        note(state.errors[machine.name] ?: if (machine.viaPhone) tr(R.string.by_paired_phone) else tr(R.string.direct_alone)) { if (machine.name in state.errors) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant }
        if (about != null) {
            ability(tr(R.string.voice_command), about.command)
            ability(tr(R.string.transcription), about.transcription)
            ability(tr(R.string.images), about.images)
            for (agent in about.agents) ability(agent.name, agent.ability)
        }
        button(tr(R.string.remove), R.drawable.otg_log_out, if (machine.viaPhone) tr(R.string.back_with_phone) else tr(R.string.back_with_sign_in), !state.busy, colors = { danger() }) {
            confirm = Confirm(tr(R.string.remove_ask, machine.name), if (machine.viaPhone || machine.account && !machine.lasting) tr(R.string.leaves_watch) else tr(R.string.credential_erased)) { model.remove(machine) }
        }
    }
    Confirmation(confirm) { confirm = null }
}

private fun Rows.ability(name: String, ability: Ability) = plain("able$name") { modifier ->
    Column(modifier.padding(horizontal = 8.dp, vertical = 2.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Tag(if (ability.ready) R.drawable.otg_circle_check else R.drawable.otg_circle_x, tr(if (ability.ready) R.string.ability_on else R.string.ability_off, name), if (ability.ready) Tone.OK.color() else Tone.MUTED.color())
        if (!ability.ready && ability.reason.isNotBlank()) Text(ability.reason, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun Field(label: String, state: TextFieldState, modifier: Modifier, type: KeyboardType = KeyboardType.Text) = Column(modifier) {
    // No meio: junto à margem, a curva do topo cortava a primeira letra.
    Text(label, Modifier.fillMaxWidth().padding(bottom = 2.dp), MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium)
    val shape = Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(24.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh)
        .padding(horizontal = 16.dp, vertical = 14.dp).semantics { contentDescription = label }
    val style = MaterialTheme.typography.bodyMedium.copy(MaterialTheme.colorScheme.onSurface)
    val cursor = SolidColor(MaterialTheme.colorScheme.primary)
    if (type == KeyboardType.Password) {
        BasicSecureTextField(state, shape, textStyle = style, cursorBrush = cursor)
    } else {
        BasicTextField(
            state, shape, textStyle = style, cursorBrush = cursor, lineLimits = TextFieldLineLimits.SingleLine,
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = type),
        )
    }
}
