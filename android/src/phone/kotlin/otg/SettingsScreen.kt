package otg

import android.app.NotificationManager
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import otg.project.BuildConfig
import otg.project.R
import pro.gustavolara.apps.AppUpdater

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.padding(top = 8.dp)) {
    Text(
        title, Modifier.padding(bottom = 6.dp).semantics { heading() }, MaterialTheme.colorScheme.primary,
        style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
    )
    Column(content = content)
    HorizontalDivider(Modifier.padding(top = 12.dp))
}

@Composable
private fun PcRow(app: OtgActivity, machine: Machine, remove: () -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = 56.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    val refused = machine.id in app.refused
    Glyph(R.drawable.otg_monitor)
    Column(Modifier.weight(1f)) {
        Text(machine.name, style = MaterialTheme.typography.bodyLarge)
        val state = when {
            refused -> "Acesso recusado: entre de novo"
            machine.account -> "Acesso temporário até o PC ligar"
            machine.remote.isEmpty() -> "Só na rede local"
            else -> machine.remote.removePrefix("https://")
        }
        Text(state, style = MaterialTheme.typography.bodyMedium, color = if (refused) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
    }
    TextButton(remove, Modifier.heightIn(min = 48.dp), enabled = !app.busy) { Text("Remover") }
}

@Composable
fun SettingsScreen(app: OtgActivity) = Page("Este aparelho", app::openConsole) {
    val context = LocalContext.current
    var enabled by remember { mutableStateOf(AlertCenter.enabled(context)) }
    var live by remember { mutableStateOf(AlertCenter.live(context)) }
    var lock by remember { mutableStateOf(app.lockEnabled) }
    var watch by remember { mutableStateOf(Peer.sharing(context)) }
    var removing by remember { mutableStateOf<Machine?>(null) }
    var blocked by remember { mutableStateOf(false) }
    var open by remember { mutableStateOf(app.showsLocked()) }
    // Volta dos ajustes do Android com a resposta nova.
    LifecycleResumeEffect(Unit) {
        blocked = !context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
        open = app.showsLocked()
        onPauseOrDispose {}
    }
    val watches by produceState<List<String>?>(null) { value = withContext(Dispatchers.IO) { Peer.watches(context) } }
    Problem(app.error)
    Section("PCs") {
        for (machine in app.machines) PcRow(app, machine) { removing = machine }
        OutlinedButton(app::openLogin, Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = 48.dp)) { Text("Adicionar ou entrar de novo") }
    }
    Section("Avisos") {
        AlertChoice(if (live) 0 else if (enabled) 1 else 2) {
            enabled = it < 2
            live = it == 0
            app.alerts(enabled, live)
        }
        if (enabled && blocked) {
            Problem("O Android está bloqueando as notificações deste app: nenhum aviso aparece.")
            Button(app::openNotices, Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = 48.dp)) { Text("Liberar as notificações") }
        } else if (enabled) {
            TextButton(app::openNotices, Modifier.heightIn(min = 48.dp)) { Text("Som de cada tipo de aviso") }
        }
        if (enabled && !blocked && app.deviceSecure) {
            Text(
                when (open) {
                    true -> "Com o celular bloqueado, o Android está mostrando o conteúdo dos avisos: conversa, pergunta e comando."
                    false -> "Com o celular bloqueado, aparece só que há algo à espera."
                    null -> "Com o celular bloqueado, o Android decide se o conteúdo dos avisos aparece."
                },
                Modifier.padding(top = 8.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
            )
            TextButton(app::openLockScreen, Modifier.heightIn(min = 48.dp)) { Text(if (open == false) "Mudar na tela de bloqueio" else "Esconder na tela de bloqueio") }
        }
        if (live) {
            TextButton({ runCatching { context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } }, Modifier.heightIn(min = 48.dp)) {
                Text("Avisos atrasando? Otimização de bateria")
            }
        }
    }
    Section("Segurança") {
        val about = if (app.deviceSecure) {
            "Biometria ou bloqueio do aparelho, depois de 5 minutos fora do app. Também esconde o app nas capturas de tela."
        } else {
            "Configure um PIN, senha ou biometria no Android para usar."
        }
        Toggle("Pedir desbloqueio ao abrir", about, lock, app.deviceSecure) {
            lock = it
            app.lockEnabled = it
        }
    }
    Section("Relógio") {
        val near = watches
        val about = when {
            near == null -> ""
            near.isEmpty() -> " Nenhum relógio conectado agora."
            else -> " Conectado agora: ${near.joinToString()}."
        }
        Toggle("Permitir o relógio pareado", "O relógio usa a conexão deste telefone para ver e responder os agentes.$about", watch) {
            watch = it
            app.share(it)
        }
    }
    Section("Aplicativo") {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Versão " + BuildConfig.VERSION_NAME, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
            TextButton({ AppUpdater.checkNow(app) }, Modifier.heightIn(min = 48.dp)) { Text("Procurar atualização") }
        }
    }
    removing?.let { machine ->
        AlertDialog(
            { removing = null }, title = { Text("Remover ${machine.name}?") },
            text = { Text("Este aparelho perde o acesso e deixa de receber avisos desse PC. As conversas continuam nele.") },
            confirmButton = {
                TextButton({
                    removing = null
                    app.remove(machine)
                }) { Text("Remover", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton({ removing = null }) { Text("Cancelar") } },
        )
    }
}
