package otg

import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Executa o que foi tocado na notificação, sem abrir o app. */
class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val tag = intent.data?.getQueryParameter("tag") ?: return
        val kind = intent.data?.getQueryParameter("do") ?: return
        val alert = AlertCenter.find(context, tag) ?: runCatching { Alert.load(JSONObject(intent.getStringExtra(ALERT).orEmpty())) }.getOrNull() ?: return
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXT)?.toString() ?: intent.getStringExtra(VALUE)
        val app = context.applicationContext
        val result = goAsync()
        AlertCenter.show(app, alert, status = "Enviando…", sending = true)
        scope.launch {
            try {
                perform(app, Otg.api(app), alert, kind, text)
            } finally {
                result.finish()
            }
        }
    }

    companion object {
        const val TEXT = "text"
        const val VALUE = "value"
        const val ALERT = "alert"
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        /** O endereço diferencia os PendingIntents: extras sozinhos não contam. */
        fun intent(context: Context, tag: String, kind: String, value: String?): Intent = Intent(context, ActionReceiver::class.java)
            .setData(Uri.Builder().scheme("otg").authority("action").appendQueryParameter("tag", tag).appendQueryParameter("do", kind).build())
            .apply { if (value != null) putExtra(VALUE, value) }

        fun perform(context: Context, api: Api, alert: Alert, kind: String, text: String?): Boolean {
            try {
                val pending = alert.pending
                // A mesma chave na repetição: se a primeira tentativa chegou, o PC devolve a mesma resposta.
                val key = "n-" + digest(listOf(alert.tag, kind, text.orEmpty(), if (pending == null) alert.body else "").joinToString("|")).take(40)
                when {
                    pending != null -> {
                        val body = when {
                            kind.startsWith("allow") -> {
                                if (alert.risk != null || Risk.reason(pending) != null) throw Failure(400, "Abra a conversa para ler antes de permitir.")
                                pending.allowBody()
                            }
                            kind.startsWith("deny") -> pending.denyBody()
                            else -> text?.trim()?.takeIf { it.isNotEmpty() }?.let(pending::answerBody)
                        } ?: throw Failure(400, "Responda na conversa.")
                        api.post(machine(api, alert), "/v1/decision", body, key)
                    }
                    text.isNullOrBlank() -> throw Failure(400, "Mensagem vazia.")
                    alert.card.isNotEmpty() -> api.kanban("/cards/${alert.card}/comment", json("text" to text.trim(), "toSession" to true), key = key)
                    else -> api.post(machine(api, alert), "/v1/message", json("session" to alert.session, "text" to text.trim()), key)
                }
                AlertCenter.cancel(context, alert.tag)
                return true
            } catch (error: Failure) {
                // 409: outra tela já resolveu, ou o prazo passou. Não há mais o que responder aqui.
                if (error.status == 409 && alert.pending != null) {
                    AlertCenter.cancel(context, alert.tag)
                    return false
                }
                AlertCenter.show(context, alert, status = "Não foi enviado: " + error.message)
                return false
            }
        }

        private fun machine(api: Api, alert: Alert) = api.vault.machine(alert.pc) ?: throw Failure(404, "Este PC não está mais neste aparelho.")
    }
}
