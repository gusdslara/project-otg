package otg

import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Executa o que foi tocado na notificação, sem abrir o app. */
class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val kind = intent.data?.getQueryParameter("do") ?: return
        val alert = runCatching { Alert.load(JSONObject(intent.getStringExtra(ALERT).orEmpty())) }.getOrNull() ?: return
        val app = context.applicationContext
        if (kind == "hush") return AlertCenter.hush(app, alert)
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXT)?.toString() ?: intent.getStringExtra(VALUE)
        AlertCenter.show(app, alert, status = "Enviando…", step = AlertCenter.Step.SENDING)
        // Só existe quando o sistema entregou o pedido; chamado direto, não há o que segurar.
        val result: PendingResult? = goAsync()
        scope.launch {
            val done = try {
                perform(app, Otg.api(app), alert, kind, text)
            } finally {
                result?.finish()
            }
            if (done) {
                delay(SHOWN)
                AlertCenter.settle(app, alert)
            }
        }
    }

    companion object {
        const val TEXT = "text"
        private const val VALUE = "value"
        private const val ALERT = "alert"

        /** Quanto tempo a confirmação de envio fica na bandeja. */
        private const val SHOWN = 5_000L
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        /** O endereço diferencia os PendingIntents: extras sozinhos não contam. */
        fun intent(context: Context, alert: Alert, kind: String, value: String?): Intent = Intent(context, ActionReceiver::class.java)
            .setData(Uri.Builder().scheme("otg").authority("action").appendQueryParameter("tag", alert.tag).appendQueryParameter("do", kind).build())
            .putExtra(ALERT, alert.save().toString())
            .apply { if (value != null) putExtra(VALUE, value) }

        /** Devolve se não há mais o que responder neste aviso: enviado, ou já resolvido em outro lugar. */
        fun perform(context: Context, api: Api, alert: Alert, kind: String, text: String?): Boolean {
            val status = try {
                send(api, alert, kind, text)
            } catch (error: Failure) {
                // 409: outra tela já resolveu, ou o prazo passou. Não há mais o que responder aqui.
                if (error.status != 409 || alert.pending == null) {
                    AlertCenter.show(context, alert, status = "Não foi enviado: " + error.message)
                    return false
                }
                "Já foi resolvido em outro lugar."
            }
            AlertCenter.answered(context, alert)
            // Só cancelar deixaria "Enviando…" preso: o Android segura o aviso que recebeu resposta escrita até ele ser atualizado.
            AlertCenter.show(context, alert, status = status, step = AlertCenter.Step.SENT)
            return true
        }

        /** Envia e devolve a confirmação que o dono vai ler. */
        private fun send(api: Api, alert: Alert, kind: String, text: String?): String {
            // A mesma chave na repetição deste aviso: se a primeira tentativa chegou, o PC devolve a mesma resposta.
            val key = "n-" + digest(listOf(alert.key, kind, text.orEmpty()).joinToString("|")).take(40)
            val pending = alert.pending
            if (pending != null) {
                val body = when {
                    kind == "allow" -> {
                        if (alert.risk != null || Risk.reason(pending) != null) throw Failure(400, "Abra a conversa para ler antes de permitir.")
                        pending.allowBody()
                    }
                    kind == "deny" -> pending.denyBody()
                    else -> text?.trim()?.takeIf { it.isNotEmpty() }?.let(pending::answerBody)
                } ?: throw Failure(400, "Responda na conversa.")
                api.post(machine(api, alert), "/v1/decision", body, key)
                return if (kind == "allow") "Permitido" else if (kind == "deny") "Negado" else "Enviado"
            }
            if (kind == "retry") {
                api.kanban("/cards/${alert.card}/action", json("action" to "retry"), key = key)
                return "Tentando de novo"
            }
            if (text.isNullOrBlank()) throw Failure(400, "Mensagem vazia.")
            if (alert.card.isNotEmpty()) {
                val reply = api.kanban("/cards/${alert.card}/comment", json("text" to text.trim(), "toSession" to true), key = key)
                return when (reply.text("delivered")) {
                    "next_round" -> "Enviado: a IA lê na próxima rodada"
                    "reopened" -> "Enviado: o card voltou a andar"
                    else -> "Enviado"
                }
            }
            val reply = api.post(machine(api, alert), "/v1/message", json("session" to alert.session, "text" to text.trim()), key)
            return if (reply.optBoolean("queued")) "Enviado: entrou na fila" else "Enviado"
        }

        private fun machine(api: Api, alert: Alert) = api.vault.machine(alert.pc) ?: throw Failure(404, "Este PC não está mais neste aparelho.")
    }
}
