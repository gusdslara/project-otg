package otg

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import androidx.core.net.toUri
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import otg.project.R

/** Antes do console: explica, liga o servidor deste aparelho e cria a primeira conta. Depois disso só aparece pela notificação. */
class ServerActivity : ComponentActivity() {
    private var managing by mutableStateOf(false)
    private var busy by mutableStateOf(false)
    private var error by mutableStateOf<String?>(null)
    private var saving by mutableStateOf(false)
    private val box by lazy { Box(this) }
    private val notices = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ServerService.start(this) }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        enableEdgeToEdge()
        managing = intent.getBooleanExtra(MANAGE, false)
        if (ServerService.isWanted(this) && !managing) ServerService.start(this)
        setContent { OtgTheme { Surface(Modifier.fillMaxSize()) { Screen() } } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        managing = intent.getBooleanExtra(MANAGE, false)
    }

    override fun onResume() {
        super.onResume()
        saving = !getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
    }

    private fun begin() {
        // Sem a permissão o servidor liga do mesmo jeito; só a notificação dele não aparece.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) notices.launch(Manifest.permission.POST_NOTIFICATIONS) else ServerService.start(this)
    }

    /** Até a versão trazida por um app mais novo ser vista, abrir o app passa por Manage, que pergunta antes de trocar. */
    private val seen by lazy { getSharedPreferences("servidor-versao", MODE_PRIVATE) }

    private fun offered() = offers(box.carried, box.installed, seen.getString(SEEN, null))

    private fun enter() {
        box.carried?.let { seen.edit { putString(SEEN, it) } }
        Otg.api(this).vault.suggest(box.address)
        startActivity(Intent(this, OtgActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
        finish()
    }

    /** O sistema abre a própria pergunta; quem responde é a pessoa. */
    @SuppressLint("BatteryLife")
    private fun battery() {
        runCatching { startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:$packageName".toUri())) }
            .onFailure { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
    }

    private fun create(ready: ServerService.State.Ready, name: String, user: String, password: String) {
        busy = true
        error = null
        lifecycleScope.launch {
            val failed = withContext(Dispatchers.IO) {
                runCatching {
                    Api.fetch(Api.shared, ready.address + "/v1/setup", "", "POST", json("code" to ready.code, "organization" to tr(R.string.server_organization), "name" to name.trim(), "email" to user.trim(), "password" to password, "language" to tr(R.string.language)), null)
                    Enrollment(Otg.api(this@ServerActivity), Peer.deviceName).login(ready.address, password, terminal = true, email = user.trim())
                }.exceptionOrNull()
            }
            busy = false
            if (failed == null) { ServerService.owned(); enter() } else error = (failed as? Failure)?.message ?: tr(R.string.failed_try_again)
        }
    }

    @Composable
    private fun Screen() {
        val now by ServerService.state.collectAsState()
        val entered = remember { Otg.api(this).vault.machines().isNotEmpty() }
        val ready = now as? ServerService.State.Ready
        LaunchedEffect(ready, managing) { if (ready != null && ready.code == null && !managing) { if (offered()) managing = true else enter() } }
        Column(Modifier.safeDrawingPadding()) {
            Page(tr(R.string.server_app_name)) {
                Image(painterResource(R.drawable.otg_mark), null, Modifier.align(Alignment.CenterHorizontally).size(96.dp))
                when {
                    ready?.code != null -> Account(ready)
                    managing || now is ServerService.State.Failed -> Manage(now, entered)
                    now is ServerService.State.Off && !ServerService.isWanted(this@ServerActivity) -> Welcome()
                    else -> Waiting(now)
                }
            }
        }
    }

    @Composable
    private fun Welcome() {
        Text(tr(R.string.server_welcome), style = MaterialTheme.typography.titleMedium)
        for (line in listOf(R.string.server_about_runs, R.string.server_about_space, R.string.server_about_battery)) Text(tr(line), color = MaterialTheme.colorScheme.onSurfaceVariant)
        Button(::begin, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(tr(R.string.server_begin)) }
    }

    @Composable
    private fun Waiting(now: ServerService.State) {
        Text(ServerService.tell(now), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.titleMedium)
        if (now is ServerService.State.Unpacking) LinearProgressIndicator({ now.percent / 100f }, Modifier.fillMaxWidth()) else LinearProgressIndicator(Modifier.fillMaxWidth())
        if (now is ServerService.State.Unpacking || (now as? ServerService.State.Starting)?.first == true) Text(tr(R.string.server_once), color = MaterialTheme.colorScheme.onSurfaceVariant)
        Battery()
    }

    @Composable
    private fun Battery() {
        if (!saving) return
        Text(tr(R.string.server_battery), color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedButton(::battery, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(tr(R.string.server_battery_allow)) }
    }

    @Composable
    private fun Account(ready: ServerService.State.Ready) {
        var name by rememberSaveable { mutableStateOf("") }
        var user by rememberSaveable { mutableStateOf("") }
        // Só na memória, como na tela de entrar.
        val password = remember { TextFieldState() }
        val plain = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false)
        Text(tr(R.string.server_account), style = MaterialTheme.typography.titleMedium)
        Text(tr(R.string.server_account_about), color = MaterialTheme.colorScheme.onSurfaceVariant)
        Problem(error)
        OutlinedTextField(name, { name = it }, Modifier.fillMaxWidth(), label = { Text(tr(R.string.server_name)) }, singleLine = true, enabled = !busy)
        OutlinedTextField(user, { user = it }, Modifier.fillMaxWidth(), label = { Text(tr(R.string.server_user)) }, singleLine = true, enabled = !busy, keyboardOptions = plain.copy(keyboardType = KeyboardType.Email))
        OutlinedSecureTextField(password, Modifier.fillMaxWidth(), label = { Text(tr(R.string.password)) }, supportingText = { Text(tr(R.string.server_password_rule)) }, enabled = !busy)
        Button({ create(ready, name, user, password.text.toString()) }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !busy && name.isNotBlank() && user.isNotBlank() && password.text.length >= 12) {
            if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) else Text(tr(R.string.server_create))
        }
    }

    @Composable
    private fun Manage(now: ServerService.State, entered: Boolean) {
        Text(ServerService.tell(now), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.titleMedium)
        if (now is ServerService.State.Failed) Problem(now.reason)
        val on = now !is ServerService.State.Off
        if (now is ServerService.State.Ready) Button(::enter, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(tr(R.string.open)) }
        val carried = box.carried
        val installed = box.installed
        if (now is ServerService.State.Ready && carried != null && installed != null && isNewer(carried, installed)) {
            Text(tr(R.string.server_newer, carried, installed), color = MaterialTheme.colorScheme.onSurfaceVariant)
            OutlinedButton({ ServerService.update(this) }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(tr(R.string.server_update)) }
        }
        OutlinedButton({ if (on) ServerService.stop(this) else ServerService.start(this) }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(tr(if (on) R.string.server_stop else R.string.server_start)) }
        Battery()
        Text(tr(R.string.server_killed), color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (!entered && now is ServerService.State.Off) Text(tr(R.string.server_about_runs), color = MaterialTheme.colorScheme.onSurfaceVariant)
    }

    companion object {
        const val MANAGE = "manage"
        private const val SEEN = "vista"

        /** O app trouxe um servidor mais novo que o em uso, e a pessoa ainda não respondeu sobre ele. */
        fun offers(carried: String?, installed: String?, seen: String?) = carried != null && installed != null && carried != seen && isNewer(carried, installed)

        /** "1.10.0" vem depois de "1.9.0". */
        fun isNewer(version: String, than: String): Boolean {
            val (a, b) = listOf(version, than).map { text -> text.substringBefore('-').split('.').map { it.toIntOrNull() ?: 0 } }
            for (at in 0 until maxOf(a.size, b.size)) { val left = a.getOrElse(at) { 0 }; val right = b.getOrElse(at) { 0 }; if (left != right) return left > right }
            return false
        }
    }
}
