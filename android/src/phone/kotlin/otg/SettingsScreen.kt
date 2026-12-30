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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
import otg.updater.AppUpdater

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
            refused -> tr(R.string.refused_sign_in)
            machine.pending -> tr(R.string.waiting_approval_about)
            machine.account && !machine.lasting -> tr(R.string.temporary_access)
            machine.remote.isEmpty() -> tr(R.string.lan_only)
            else -> machine.remote.removePrefix("https://")
        }
        Text(state, style = MaterialTheme.typography.bodyMedium, color = if (refused) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
    }
    TextButton(remove, Modifier.heightIn(min = 48.dp), enabled = !app.busy) { Text(tr(R.string.remove)) }
}

@Composable
fun SettingsScreen(app: OtgActivity) = Page(tr(R.string.this_device), app::openConsole) {
    val context = LocalContext.current
    var enabled by remember { mutableStateOf(AlertCenter.enabled(context)) }
    var live by remember { mutableStateOf(AlertCenter.live(context)) }
    var lock by remember { mutableStateOf(app.lockEnabled) }
    var watch by remember { mutableStateOf(Peer.sharing(context)) }
    var removing by remember { mutableStateOf<Machine?>(null) }
    var blocked by remember { mutableStateOf(false) }
    var notices by remember { mutableStateOf(false) }
    var open by remember { mutableStateOf(app.showsLocked()) }
    // Volta dos ajustes do Android com a resposta nova.
    LifecycleResumeEffect(Unit) {
        blocked = !context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
        open = app.showsLocked()
        onPauseOrDispose {}
    }
    val watches by produceState<List<String>?>(null) { value = withContext(Dispatchers.IO) { Peer.watches(context) } }
    Problem(app.error)
    Section(tr(R.string.machines)) {
        for (machine in app.machines) PcRow(app, machine) { removing = machine }
        OutlinedButton(app::openLogin, Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = 48.dp)) { Text(tr(R.string.add_or_sign_in)) }
    }
    Section(tr(R.string.alerts)) {
        AlertChoice(if (live) 0 else if (enabled) 1 else 2) {
            enabled = it < 2
            live = it == 0
            app.alerts(enabled, live)
        }
        if (enabled && blocked) {
            Problem(tr(R.string.android_blocks))
            Button(app::openNotices, Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = 48.dp)) { Text(tr(R.string.allow_notices)) }
        } else if (enabled) {
            TextButton(app::openNotices, Modifier.heightIn(min = 48.dp)) { Text(tr(R.string.alert_sounds)) }
        }
        if (enabled && !blocked && app.deviceSecure) {
            Text(
                when (open) {
                    true -> tr(R.string.lock_shows)
                    false -> tr(R.string.lock_hides)
                    null -> tr(R.string.lock_depends)
                },
                Modifier.padding(top = 8.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
            )
            TextButton(app::openLockScreen, Modifier.heightIn(min = 48.dp)) { Text(if (open == false) tr(R.string.lock_change) else tr(R.string.lock_hide)) }
        }
        if (live) {
            TextButton({ runCatching { context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } }, Modifier.heightIn(min = 48.dp)) {
                Text(tr(R.string.battery_tip))
            }
        }
    }
    Section(tr(R.string.security)) {
        val about = if (app.deviceSecure) {
            tr(R.string.lock_about)
        } else {
            tr(R.string.lock_missing)
        }
        Toggle(tr(R.string.lock_on_open), about, lock, app.deviceSecure) {
            lock = it
            app.lockEnabled = it
        }
    }
    Section(tr(R.string.watch)) {
        val near = watches
        val about = when {
            near == null -> ""
            near.isEmpty() -> " " + tr(R.string.no_watch_near)
            else -> " " + tr(R.string.watch_near, near.joinToString())
        }
        Toggle(tr(R.string.allow_watch), tr(R.string.allow_watch_about) + about, watch) {
            watch = it
            app.share(it)
        }
    }
    Section(tr(R.string.app_section)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(tr(R.string.version, BuildConfig.VERSION_NAME), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
            if (BuildConfig.UPDATES) TextButton({ AppUpdater.checkNow(app) }, Modifier.heightIn(min = 48.dp)) { Text(tr(R.string.check_update)) }
        }
        TextButton({ notices = true }, Modifier.heightIn(min = 48.dp)) { Text(tr(R.string.notices)) }
    }
    if (notices) {
        val parts by produceState(emptyList<String>()) {
            value = withContext(Dispatchers.IO) { context.assets.open("licencas.txt").bufferedReader().use { it.readText() }.split("\n\n") }
        }
        AlertDialog(
            { notices = false }, title = { Text(tr(R.string.notices)) },
            text = { LazyColumn { items(parts) { Text(it, Modifier.padding(bottom = 12.dp), style = MaterialTheme.typography.bodySmall) } } },
            confirmButton = { TextButton({ notices = false }) { Text(tr(R.string.close)) } },
        )
    }
    removing?.let { machine ->
        AlertDialog(
            { removing = null }, title = { Text(tr(R.string.remove_ask, machine.name)) },
            text = { Text(tr(R.string.remove_about)) },
            confirmButton = {
                TextButton({
                    removing = null
                    app.remove(machine)
                }) { Text(tr(R.string.remove), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton({ removing = null }) { Text(tr(R.string.cancel)) } },
        )
    }
}
