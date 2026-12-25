package otg

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.HapticFeedbackConstants
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.edit
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.wear.remote.interactions.RemoteActivityHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class OtgActivity : ComponentActivity() {
    private val model by lazy { WearModel(applicationContext, Otg.api(this)) }

    /** Tela pedida por uma notificação, pelo bloco ou pela complicação. */
    private val link = MutableStateFlow<String?>(null)

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        model.haptic = { ok -> runOnUiThread { window.decorView.performHapticFeedback(if (ok) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.REJECT) } }
        // A tela volta para trás ou segue para o que acabou de ser criado.
        model.open = { link.value = it }
        model.permit = { insist -> runOnUiThread { permit(insist) } }
        if (state == null) link.value = target(intent) else state.getString(STATE)?.let(model::restore)
        setContent { WearApp(model, link, ::openOnPhone) }
        // Quem já usava o relógio antes de este pedido existir também precisa dele. Depois da primeira vez, só pelos Ajustes.
        if (state == null && AlertCenter.blocked(this) && !asked) permit(false)
        lifecycleScope.launch(Dispatchers.IO) {
            repeatOnLifecycle(Lifecycle.State.RESUMED) {
                launch {
                    // Agenda a verificação e repõe a conexão e os avisos que o sistema possa ter derrubado.
                    LiveService.sync(this@OtgActivity)
                    Peer.shouldPoll(this@OtgActivity)
                }
                AlertCenter.visible = true
                try {
                    model.watch()
                } finally {
                    AlertCenter.visible = false
                }
            }
        }
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        state.putString(STATE, model.save())
    }

    override fun onResume() {
        super.onResume()
        model.permitted()
        if (unanswered) permit(false)
    }

    private val prefs get() = getSharedPreferences("glance", MODE_PRIVATE)
    private val asked get() = prefs.getBoolean("askedNotice", false)

    /** O pedido em curso foi um toque do dono em "Avisos bloqueados". */
    private var insisting = false

    /** O pedido sumiu sem resposta: um link abriu o app por cima dele. Volta assim que a tela aparece. */
    private var unanswered = false

    /** O pedido está na tela: um segundo por cima dele voltaria vazio e faria perguntar duas vezes. */
    private var asking = false
    private val permission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { answer ->
        asking = false
        unanswered = answer.isEmpty()
        if (unanswered) return@registerForActivityResult
        prefs.edit { putBoolean("askedNotice", true) }
        model.permitted()
        // Recusado antes, o sistema nem mostra mais o pedido: só nos ajustes dele.
        if (answer.values.none { it } && insisting) settings()
    }

    /** No Android 13 ou mais novo, um app não avisa nada sem esta permissão. */
    private fun permit(insist: Boolean) {
        unanswered = false
        if (asking || !AlertCenter.blocked(this) || !insist && asked && !shouldShowRequestPermissionRationale(NOTIFY)) return
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(NOTIFY) == PackageManager.PERMISSION_GRANTED) {
            if (insist) settings()
            return
        }
        insisting = insist
        asking = true
        permission.launch(arrayOf(NOTIFY))
    }

    private fun settings() {
        val app = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        runCatching { startActivity(app) }
            .recoverCatching { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))) }
            .onFailure { model.say("Permita as notificações do Project OTG nos ajustes do relógio.") }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        link.value = target(intent)
    }

    private fun target(intent: Intent): String? = intent.dataString ?: intent.getStringExtra("link")

    private fun openOnPhone(address: String) {
        lifecycleScope.launch {
            val ok = runCatching {
                withContext(Dispatchers.IO) {
                    RemoteActivityHelper(this@OtgActivity).startRemoteActivity(
                        Intent(Intent.ACTION_VIEW, Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE),
                    ).get()
                }
            }.isSuccess
            model.haptic(ok)
            model.say(if (ok) "Aberto no celular" else "Celular fora de alcance")
        }
    }

    private companion object {
        const val STATE = "otg"
        const val NOTIFY = "android.permission.POST_NOTIFICATIONS"
    }
}
