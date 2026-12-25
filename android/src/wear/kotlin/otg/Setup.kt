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
import otg.project.R

/** Sessão nova em três toques: a pasta e o agente usados por último já vêm escolhidos; falta dizer o pedido e confirmar. */
@Composable
internal fun NewSession(state: WearState, model: WearModel, nav: NavHostController) {
    val draft = state.draft
    val folder = Overview.folders(state).firstOrNull { it.machine.id == draft.pc && it.project.id == draft.project }
    val agent = state.pcs[draft.pc]?.agents?.firstOrNull { it.id == draft.agent }
    val input = rememberInput(model, "O que a IA deve fazer?", review = false) { text -> model.compose(state.draft.copy(text = text)) }
    val able = folder?.project?.ability?.ready == true && agent?.ability?.ready == true
    Screen(top = draft.text, edge = {
        if (able && draft.text.isNotBlank()) Edge("Começar", R.drawable.otg_play, !state.busy) { model.start(draft) } else Edge("Falar", R.drawable.otg_mic, able && !state.busy, click = input.speak)
    }) {
        title("Nova sessão")
        if (draft.text.isNotBlank()) note("“" + draft.text + "”", "said") { MaterialTheme.colorScheme.onSurface }
        if (!state.loaded) loading()
        button(
            folder?.project?.name ?: "Escolher projeto", R.drawable.otg_folder,
            folder?.let { it.project.ability.reason.ifEmpty { if (state.machines.size > 1) it.machine.name + " · tocar troca" else "Projeto · tocar troca" } } ?: "Nenhuma pasta disponível",
            state.loaded,
        ) { nav.to("pickFolder") }
        button(agent?.name ?: "Escolher agente", R.drawable.otg_bot, agent?.let { it.ability.reason.ifEmpty { "Agente · tocar troca" } } ?: "Nenhum agente pronto neste PC", folder != null) { nav.to("pickAgent") }
        if (draft.text.isNotBlank()) {
            button("Falar de novo", R.drawable.otg_mic, enabled = able, click = input.speak)
        }
        button("Teclado", R.drawable.otg_keyboard, enabled = able, click = input.type)
        if (agent != null && able) {
            if (agent.models.isNotEmpty()) button(agent.models.name(draft.model), R.drawable.otg_sparkles, "Modelo · tocar troca", key = "model") { nav.to("pickModel") }
            if (agent.efforts.isNotEmpty()) button(agent.efforts.name(draft.effort), R.drawable.otg_gauge, "Esforço · tocar troca", key = "effort") { nav.to("pickEffort") }
        }
    }
}

/** Pastas de todos os PCs; a que não pode ser usada aparece desligada, com o motivo. */
@Composable
internal fun PickFolder(state: WearState, model: WearModel, nav: NavHostController) = Screen {
    title("Projeto")
    val several = state.machines.size > 1
    for (folder in Overview.folders(state)) {
        val chosen = folder.machine.id == state.draft.pc && folder.project.id == state.draft.project
        button(
            folder.project.name, if (chosen) R.drawable.otg_check else R.drawable.otg_folder,
            folder.project.ability.reason.ifEmpty { listOfNotNull(folder.machine.name.takeIf { several }, age(folder.last).ifEmpty { null }).joinToString(" · ") }, folder.project.ability.ready,
            folder.machine.id + folder.project.id,
        ) {
            // O agente volta ao padrão da pasta nova: o escolhido antes pode nem existir no outro PC.
            model.compose(Overview.session(state, state.draft.copy(pc = folder.machine.id, project = folder.project.id, agent = "")))
            nav.popBackStack()
        }
    }
}

@Composable
internal fun PickAgent(state: WearState, model: WearModel, nav: NavHostController) = Screen {
    title("Agente")
    for (agent in state.pcs[state.draft.pc]?.agents.orEmpty()) {
        button(agent.name, if (agent.id == state.draft.agent) R.drawable.otg_check else R.drawable.otg_bot, agent.ability.reason, agent.ability.ready, agent.id) {
            if (agent.id != state.draft.agent) model.compose(state.draft.copy(agent = agent.id, model = "", effort = ""))
            nav.popBackStack()
        }
    }
}

private fun List<Choice>.name(id: String) = firstOrNull { it.id == id }?.name ?: "Padrão do agente"

@Composable
internal fun PickModel(state: WearState, model: WearModel, nav: NavHostController) =
    Pick("Modelo", R.drawable.otg_sparkles, state.agent?.models.orEmpty(), state.draft.model, nav) { model.compose(state.draft.copy(model = it)) }

@Composable
internal fun PickEffort(state: WearState, model: WearModel, nav: NavHostController) =
    Pick("Esforço", R.drawable.otg_gauge, state.agent?.efforts.orEmpty(), state.draft.effort, nav) { model.compose(state.draft.copy(effort = it)) }

private val WearState.agent get() = pcs[draft.pc]?.agents?.firstOrNull { it.id == draft.agent }

@Composable
private fun Pick(title: String, @DrawableRes icon: Int, choices: List<Choice>, chosen: String, nav: NavHostController, pick: (String) -> Unit) = Screen {
    title(title)
    for (choice in listOf(Choice("", "Padrão do agente")) + choices) {
        button(choice.name, if (choice.id == chosen) R.drawable.otg_check else icon, key = "c" + choice.id) {
            pick(choice.id)
            nav.popBackStack()
        }
    }
}

/** Ajustes: os PCs, os avisos sem o celular e as formas de entrar. Com nenhum PC, é a tela de entrada. `start`: abre direto nesse formulário. */
@Composable
internal fun Connect(state: WearState, model: WearModel, nav: NavHostController, start: String = "") {
    var mode by rememberSaveable { mutableStateOf(start) }
    val server = rememberTextFieldState(model.server)
    // Guardado a cada letra: fechar o app não traz de volta o endereço de fábrica.
    LaunchedEffect(server) { snapshotFlow { server.text.toString() }.collect { if (it != model.server) model.server = it } }
    val pc = rememberTextFieldState()
    // A senha fica só na memória: não vai para o estado que o sistema guarda.
    val secret = remember { TextFieldState() }
    // Fecha só quando entrou. Com a senha errada, o que foi digitado continua aqui para corrigir.
    val leave = {
        secret.clearText()
        if (start.isEmpty()) mode = "" else nav.popBackStack()
    }
    LaunchedEffect(Unit) { model.entered.collect { leave() } }
    val direct = state.machines.any { !it.viaPhone }
    // Cada passo é uma lista própria: o formulário abre do começo, não na altura em que o botão estava.
    key(mode) {
        Screen {
            title(if (state.machines.isEmpty()) "Project OTG" else "Ajustes")
            if (mode.isEmpty()) {
                for (machine in state.machines) {
                    button(machine.name, R.drawable.otg_monitor, state.errors[machine.name] ?: if (machine.viaPhone) "Pelo celular" else "Direto", key = "pc" + machine.id) {
                        model.about(machine.id)
                        nav.to("pc")
                    }
                }
                if (state.machines.isEmpty()) note("Cuide dos agentes dos seus PCs pelo celular pareado ou direto por Wi-Fi e LTE.")
                if (state.machines.isNotEmpty()) {
                    row("immediate") { modifier, shape ->
                        SwitchButton(
                            state.immediate && direct, model::immediate, modifier, enabled = direct, transformation = shape,
                            secondaryLabel = {
                                Text(
                                    when {
                                        !direct -> "Entre com a senha para avisar sem o celular"
                                        !state.immediate -> "Sem o celular, confere a cada 15 min"
                                        state.alone && state.live -> "Celular longe: avisando na hora"
                                        state.alone -> "Celular longe: conferindo a cada 15 min"
                                        else -> "Ligam sozinhos quando o celular some"
                                    },
                                    maxLines = 3, overflow = TextOverflow.Ellipsis,
                                )
                            },
                        ) { Text("Avisos imediatos") }
                    }
                }
                val written = model.transcriber() != null
                if (written || state.pcs.isNotEmpty()) {
                    row("byPc") { modifier, shape ->
                        SwitchButton(
                            state.byPc && written, model::speechByPc, modifier, enabled = written, transformation = shape,
                            secondaryLabel = {
                                Text(
                                    if (!written) state.pcs.values.first().transcription.reason.ifEmpty { "Nenhum PC transcreve a fala agora" } else if (state.byPc) "Grava aqui e o PC transcreve" else "O relógio transcreve; se não der, o PC",
                                    maxLines = 3, overflow = TextOverflow.Ellipsis,
                                )
                            },
                        ) { Text("Voz pelo PC") }
                    }
                }
                if (state.blocked) button("Avisos bloqueados", R.drawable.otg_bell, "Tocar para permitir", key = "blocked", colors = { toned(Tone.WARN) }) { model.permit(true) }
                button("Usar o celular", R.drawable.otg_phone, enabled = !state.busy, colors = { if (state.machines.isEmpty()) primary() else ButtonDefaults.filledTonalButtonColors() }) { model.usePhone() }
                button("Entrar com a senha", R.drawable.otg_log_in, "Funciona sem o celular") { mode = "login" }
                button("Parear com código", R.drawable.otg_plus) { mode = "pair" }
            } else {
                if (state.refused.isNotEmpty()) note(Api.EXPIRED, "why") { Tone.WARN.color() } else if (state.limited && mode == "login") note("Com a senha, o quadro mostra os cards de todos os PCs.", "why")
                plain { modifier -> Field("Servidor", server, modifier, KeyboardType.Uri) }
                if (mode == "pair") plain { modifier -> Field("ID do PC", pc, modifier) }
                plain { modifier -> Field(if (mode == "pair") "Código" else "Senha do console", secret, modifier, if (mode == "pair") KeyboardType.Text else KeyboardType.Password) }
                button(if (mode == "pair") "Parear" else "Entrar", R.drawable.otg_check, enabled = secret.text.isNotBlank() && !state.busy, colors = { primary() }) {
                    val typed = secret.text.toString()
                    if (mode == "pair") model.pair(server.text.toString(), pc.text.trim().toString(), typed.trim()) else model.login(server.text.toString(), typed)
                }
                button("Voltar", R.drawable.otg_back) { leave() }
            }
            if (state.busy) plain { modifier -> Box(modifier, Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp)) } }
        }
    }
}

/** Um PC: o que ele oferece, cada opção ligada ou desligada com o motivo, e a saída, que pede confirmação. */
@Composable
internal fun PcScreen(state: WearState, model: WearModel) {
    val machine = state.machines.firstOrNull { it.id == state.pc } ?: return Screen { note("Este PC não está mais neste relógio.") }
    val about = state.pcs[machine.id]
    var confirm by remember { mutableStateOf<Confirm?>(null) }
    Screen {
        title(machine.name)
        note(state.errors[machine.name] ?: if (machine.viaPhone) "Pelo celular pareado" else "Direto, sem o celular") { if (machine.name in state.errors) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant }
        if (about != null) {
            ability("Comando por voz", about.command)
            ability("Transcrição da fala", about.transcription)
            ability("Imagens", about.images)
            for (agent in about.agents) ability(agent.name, agent.ability)
        }
        button("Remover", R.drawable.otg_log_out, if (machine.viaPhone) "Volta com “Usar o celular”" else "Para voltar, entre de novo", !state.busy, colors = { danger() }) {
            confirm = Confirm("Remover ${machine.name}?", if (machine.viaPhone || machine.account) "Ele sai deste relógio." else "A credencial deste relógio é apagada no PC.") { model.remove(machine) }
        }
    }
    Confirmation(confirm) { confirm = null }
}

private fun Rows.ability(name: String, ability: Ability) = plain("able$name") { modifier ->
    Column(modifier.padding(horizontal = 8.dp, vertical = 2.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Tag(if (ability.ready) R.drawable.otg_circle_check else R.drawable.otg_circle_x, name + if (ability.ready) ": pronto" else ": desligado", if (ability.ready) Tone.OK.color() else Tone.MUTED.color())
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
