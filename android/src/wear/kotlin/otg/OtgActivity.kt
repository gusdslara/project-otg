package otg

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.HapticFeedbackConstants
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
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
        if (state == null) link.value = target(intent)
        setContent { WearApp(model, link, ::openOnPhone) }
        lifecycleScope.launch(Dispatchers.IO) {
            // Agenda a verificação e repõe a conexão e os avisos que o sistema possa ter derrubado.
            LiveService.sync(this@OtgActivity)
            Peer.shouldPoll(this@OtgActivity)
            repeatOnLifecycle(Lifecycle.State.RESUMED) {
                AlertCenter.visible = true
                try {
                    model.watch()
                } finally {
                    AlertCenter.visible = false
                }
            }
        }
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
}
