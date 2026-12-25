package otg

import android.net.Uri
import android.view.View
import android.view.ViewGroup
import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.TextObfuscationMode
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import otg.project.R

@Composable
fun PhoneApp(app: OtgActivity) = OtgTheme {
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        // Barras do sistema, recorte da câmera e teclado: o console recebe só a área livre.
        Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.union(WindowInsets.ime))) {
            if (app.locked) {
                LockScreen(app)
            } else {
                when (app.screen) {
                    OtgActivity.Screen.LOGIN -> LoginScreen(app)
                    OtgActivity.Screen.ALERTS -> AlertsScreen(app)
                    OtgActivity.Screen.CONSOLE -> ConsoleScreen(app)
                    OtgActivity.Screen.SETTINGS -> SettingsScreen(app)
                }
                app.invite?.let { InviteDialog(app, it) }
            }
            SnackbarHost(app.snackbar, Modifier.align(Alignment.BottomCenter).widthIn(max = 560.dp))
        }
    }
}

@Composable
private fun LockScreen(app: OtgActivity) = Message(
    R.drawable.otg_lock, "Project OTG bloqueado", app.lockProblem ?: "Use sua biometria ou o bloqueio do aparelho.", "Desbloquear", app::unlock,
)

@Composable
fun Page(title: String, back: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxSize()) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (back != null) {
            IconButton(back) { Icon(painterResource(R.drawable.otg_back), "Voltar") }
        } else {
            Spacer(Modifier.size(8.dp))
        }
        Text(title, Modifier.padding(horizontal = 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.widthIn(max = 560.dp).fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 32.dp), Arrangement.spacedBy(12.dp), content = content)
    }
}

@Composable
fun Problem(text: String?) {
    if (text == null) return
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.errorContainer).padding(12.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        Arrangement.spacedBy(10.dp),
    ) {
        Glyph(R.drawable.otg_alert, MaterialTheme.colorScheme.error)
        Text(text, color = MaterialTheme.colorScheme.onErrorContainer, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun LoginScreen(app: OtgActivity) {
    val first = app.machines.isEmpty()
    var code by rememberSaveable { mutableStateOf(false) }
    Page(if (first) "Project OTG" else "Entrar de novo", if (first) null else app::openConsole) {
        if (first) Image(painterResource(R.drawable.otg_mark), null, Modifier.align(Alignment.CenterHorizontally).size(120.dp))
        Text(
            if (code) {
                "Use o código mostrado no PC. Se ele mostrar um QR, aponte a câmera do celular: o app abre sozinho."
            } else {
                "A senha é pedida só agora. Depois, cada PC dá a este aparelho um acesso próprio, que você pode revogar."
            },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Problem(app.error)
        if (code) CodeForm(app) else PasswordForm(app)
        TextButton(
            {
                code = !code
                app.error = null
            },
            Modifier.align(Alignment.CenterHorizontally).heightIn(min = 48.dp), enabled = !app.busy,
        ) { Text(if (code) "Entrar com a senha" else "Parear com código") }
    }
}

@Composable
private fun PasswordForm(app: OtgActivity) {
    var server by rememberServer(app)
    var editing by rememberSaveable { mutableStateOf(server.isEmpty()) }
    // Só na memória: a senha não vai para o estado que o sistema guarda.
    val password = remember { TextFieldState() }
    var reveal by remember { mutableStateOf(false) }
    var terminal by rememberSaveable { mutableStateOf(false) }
    val submit = {
        val typed = password.text.toString()
        password.clearText()
        app.login(server, typed, terminal)
    }
    if (editing) {
        OutlinedTextField(
            server, { server = it }, Modifier.fillMaxWidth(), label = { Text("Servidor") }, singleLine = true, enabled = !app.busy,
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
        )
    } else {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(server.removePrefix("https://"), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
            TextButton({ editing = true }, Modifier.heightIn(min = 48.dp), enabled = !app.busy) { Text("Trocar") }
        }
    }
    OutlinedSecureTextField(
        password, Modifier.fillMaxWidth(), label = { Text("Senha do console") }, enabled = !app.busy,
        textObfuscationMode = if (reveal) TextObfuscationMode.Visible else TextObfuscationMode.RevealLastTyped,
        trailingIcon = { TextButton({ reveal = !reveal }) { Text(if (reveal) "Ocultar" else "Mostrar") } },
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
        onKeyboardAction = { if (password.text.isNotEmpty()) submit() },
    )
    Toggle("Liberar o terminal neste aparelho", "Permite abrir um terminal dos PCs por aqui, sem pedir a senha.", terminal) { terminal = it }
    Button(submit, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = password.text.isNotEmpty() && !app.busy) { Waiting(app.busy, "Entrar") }
}

/** O endereço digitado fica guardado a cada letra: trocar de formulário, bloquear ou fechar o app não traz de volta o de fábrica. */
@Composable
private fun rememberServer(app: OtgActivity): MutableState<String> {
    val state = rememberSaveable { mutableStateOf(app.server) }
    LaunchedEffect(state.value) { if (state.value != app.server) app.server = state.value }
    return state
}

@Composable
private fun Waiting(busy: Boolean, label: String) {
    if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) else Text(label)
}

@Composable
private fun CodeForm(app: OtgActivity) {
    var server by rememberServer(app)
    var pc by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    val pasted = code.trim().startsWith("otg://")
    val plain = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false)
    if (!pasted) {
        OutlinedTextField(server, { server = it }, Modifier.fillMaxWidth(), label = { Text("Servidor") }, singleLine = true, keyboardOptions = plain.copy(keyboardType = KeyboardType.Uri))
        OutlinedTextField(pc, { pc = it }, Modifier.fillMaxWidth(), label = { Text("ID do PC") }, placeholder = { Text("casa") }, singleLine = true, keyboardOptions = plain)
    }
    OutlinedTextField(code, { code = it }, Modifier.fillMaxWidth(), label = { Text("Código de 12 caracteres ou link") }, singleLine = true, keyboardOptions = plain)
    Button(
        {
            val link = if (pasted) {
                Uri.parse(code.trim())
            } else {
                Uri.Builder().scheme("otg").authority("pair").appendQueryParameter("remote", server.trim()).appendQueryParameter("id", pc.trim())
                    .appendQueryParameter("code", code.trim()).build()
            }
            app.pair(link)
        },
        Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !app.busy && code.isNotBlank() && (pasted || pc.isNotBlank()),
    ) { Waiting(app.busy, "Parear") }
}

@Composable
private fun InviteDialog(app: OtgActivity, link: Uri) {
    val name = (link.getQueryParameter("name") ?: link.getQueryParameter("id") ?: "este PC").take(60)
    val host = Uri.parse(link.getQueryParameter("remote") ?: link.getQueryParameter("local") ?: "").host ?: "endereço desconhecido"
    AlertDialog(
        { app.invite = null }, title = { Text("Parear com $name?") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Este aparelho passa a controlar os agentes desse PC por $host. Só continue se foi você que gerou o código.")
                Problem(app.error)
            }
        },
        confirmButton = { TextButton({ app.pair(link) }, enabled = !app.busy) { Text(if (app.busy) "Pareando…" else "Parear") } },
        dismissButton = { TextButton({ app.invite = null }) { Text("Cancelar") } },
    )
}

@Composable
fun Toggle(title: String, about: String, on: Boolean, enabled: Boolean = true, change: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).toggleable(on, enabled, Role.Switch, onValueChange = change).padding(vertical = 8.dp),
    Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
) {
    Column(Modifier.weight(1f)) {
        Text(title, style = MaterialTheme.typography.bodyLarge)
        Text(about, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    Switch(on, null, enabled = enabled)
}

@Composable
fun AlertChoice(mode: Int, change: (Int) -> Unit) = Column(Modifier.selectableGroup()) {
    val choices = listOf(
        "Quase imediatos" to "Mantém uma conexão aberta com os PCs. Mostra um aviso fixo discreto e gasta um pouco mais de bateria.",
        "A cada 15 minutos" to "Confere de tempos em tempos, sem aviso fixo.",
        "Desligados" to "Você só vê novidades ao abrir o app.",
    )
    for ((index, choice) in choices.withIndex()) {
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).selectable(mode == index, role = Role.RadioButton) { change(index) }.padding(vertical = 10.dp),
            Arrangement.spacedBy(14.dp),
        ) {
            RadioButton(mode == index, null)
            Column(Modifier.weight(1f)) {
                Text(choice.first, style = MaterialTheme.typography.bodyLarge)
                Text(choice.second, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun AlertsScreen(app: OtgActivity) {
    var mode by rememberSaveable { mutableIntStateOf(0) }
    var watch by rememberSaveable { mutableStateOf(true) }
    LaunchedEffect(Unit) { app.offerNotices() }
    Page("Avisos") {
        Text(
            "Já estão ligados: você sabe quando a IA termina, pergunta, trava ou é interrompida e responde direto da notificação. Escolha como receber. Com o celular bloqueado, mostrar ou esconder o conteúdo segue a escolha do Android; em Ajustes você confere.",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        AlertChoice(mode) { mode = it }
        if (app.watch) {
            HorizontalDivider()
            Toggle("Usar também no relógio", "Seu relógio está conectado. Ele vê e responde os agentes pela conexão deste telefone.", watch) { watch = it }
        }
        Button(
            {
                app.alerts(mode < 2, mode == 0)
                if (app.watch) app.share(watch)
                app.openConsole()
            },
            Modifier.fillMaxWidth().heightIn(min = 48.dp),
        ) { Text("Continuar") }
    }
}

@Composable
private fun Banner(@DrawableRes icon: Int, text: String, action: String, click: () -> Unit, dismiss: (() -> Unit)? = null) = Surface(color = MaterialTheme.colorScheme.tertiaryContainer) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 16.dp, end = 4.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Glyph(icon, MaterialTheme.colorScheme.tertiary)
        Text(text, Modifier.weight(1f).padding(vertical = 8.dp), MaterialTheme.colorScheme.onTertiaryContainer, style = MaterialTheme.typography.bodyMedium)
        TextButton(click, Modifier.heightIn(min = 48.dp)) { Text(action, color = MaterialTheme.colorScheme.tertiary) }
        dismiss?.let { IconButton(it) { Icon(painterResource(R.drawable.otg_x), "Agora não", Modifier.size(20.dp), MaterialTheme.colorScheme.onTertiaryContainer) } }
    }
}

@Composable
private fun ConsoleScreen(app: OtgActivity) = Column(Modifier.fillMaxSize()) {
    if (app.console == null && !Console.supported(app)) {
        Message(
            R.drawable.otg_alert, "Atualize o Android System WebView",
            "O console precisa da versão ${Console.OLDEST} ou mais nova do componente que mostra páginas no Android. Os avisos continuam funcionando.",
            "Abrir a loja", { app.external("https://play.google.com/store/apps/details?id=com.google.android.webview") },
            "Ajustes do aparelho" to app::openSettings,
        )
        return@Column
    }
    val refusal = app.refusal
    if (refusal != null) {
        Banner(R.drawable.otg_lock, refusal, "Entrar", app::openLogin)
    } else if (app.route.startsWith("#/kanban")) {
        app.narrow?.let { name ->
            Banner(R.drawable.otg_kanban, "Aqui só aparecem os cards de $name. O quadro de todos os PCs pede entrar com a senha.", "Entrar", app::openLogin, app::dismissNarrow)
        }
    }
    if (app.watch) Banner(R.drawable.otg_watch, "Relógio conectado. Ver e responder os agentes por ele?", "Ligar", { app.share(true) }) { app.share(false) }
    // O console ainda não conhece os ajustes do aparelho: a entrada para eles aparece junto dos ajustes dele.
    if (app.route.startsWith("#/ajustes") || app.route.startsWith("#/mais")) {
        Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
            Row(
                Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = app::openSettings).heightIn(min = 52.dp).padding(horizontal = 16.dp),
                Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
            ) {
                Glyph(R.drawable.otg_phone, MaterialTheme.colorScheme.primary)
                Text("Avisos, bloqueio e PCs deste aparelho", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                Glyph(R.drawable.otg_chevron_right)
            }
        }
        HorizontalDivider()
    }
    Box(Modifier.weight(1f).fillMaxWidth()) {
        app.console?.let { console ->
            key(console) {
                AndroidView(
                    { console.view.apply { (parent as? ViewGroup)?.removeView(this) } }, Modifier.fillMaxSize(),
                    update = { it.visibility = if (app.page == OtgActivity.Page.OFFLINE) View.INVISIBLE else View.VISIBLE },
                )
            }
        }
        when (app.page) {
            OtgActivity.Page.LOADING -> LinearProgressIndicator(Modifier.fillMaxWidth())
            OtgActivity.Page.OFFLINE -> {
                Message(
                    R.drawable.otg_offline, "Sem conexão com o console", app.trouble + " O app volta sozinho assim que der.",
                    if (app.trying) "Tentando…" else "Tentar agora", app::retry, "Ajustes do aparelho" to app::openSettings,
                )
                if (app.trying) LinearProgressIndicator(Modifier.fillMaxWidth())
            }
            OtgActivity.Page.READY -> Unit
        }
    }
}

@Composable
private fun Message(@DrawableRes icon: Int, title: String, about: String, action: String, click: () -> Unit, second: Pair<String, () -> Unit>? = null) = Column(
    Modifier.fillMaxSize().padding(24.dp), Arrangement.spacedBy(14.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
) {
    Glyph(icon, MaterialTheme.colorScheme.primary, 36)
    Text(title, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
    Text(about, Modifier.widthIn(max = 420.dp), MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
    Button(click, Modifier.heightIn(min = 48.dp)) { Text(action) }
    second?.let { (label, open) -> TextButton(open, Modifier.heightIn(min = 48.dp)) { Text(label) } }
}
