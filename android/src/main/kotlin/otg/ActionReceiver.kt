package otg

import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.annotation.VisibleForTesting
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.coroutineContext
import otg.project.R

/** Executa o que foi tocado na notificação, sem abrir o app. */
class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val kind = intent.data?.getQueryParameter("do") ?: return
        val alert = runCatching { Alert.load(JSONObject(intent.getStringExtra(ALERT).orEmpty())) }.getOrNull() ?: return
        val app = context.applicationContext
        if (kind == "hush") return AlertCenter.hush(app, alert)
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXT)?.toString() ?: intent.getStringExtra(VALUE)
        AlertCenter.show(app, alert, status = tr(R.string.sending), step = AlertCenter.Step.SENDING)
        // Só existe quando o sistema entregou o pedido; chamado direto, não há o que segurar.
        val result: PendingResult? = goAsync()
        val sending = send(app, alert, kind, text)
        scope.launch {
            // O sistema derruba o app que segura um toque por 10 segundos: um envio mais longo que isso segue em um serviço.
            if (withTimeoutOrNull(hold) { sending.join() } == null) SendJob.schedule(app, alert, kind, text)
            result?.finish()
            sending.join()
            SendJob.cancel(app, alert)
        }
    }

    companion object {
        const val TEXT = "text"
        private const val VALUE = "value"
        private const val ALERT = "alert"

        /** Quanto tempo a confirmação de envio fica na bandeja. */
        private const val SHOWN = 5_000L
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        /** Por quanto tempo segurar o toque. */
        @VisibleForTesting var hold = 8_000L

        /** Espera antes de conferir um envio que ficou sem resposta. */
        @VisibleForTesting var pause = 2_000L
        private const val TRIES = 3

        /** Envios em andamento, pela chave: quem pedir o mesmo de novo acompanha o que já está indo. */
        private val sending = ConcurrentHashMap<String, Job>()

        /** Envia sem depender de quem pediu continuar vivo. */
        fun send(app: Context, alert: Alert, kind: String, text: String?): Job = sending.compute(key(alert, kind, text)) { key, current ->
            current?.takeIf { it.isActive } ?: scope.launch {
                try {
                    if (perform(app, Otg.api(app), alert, kind, text)) scope.launch {
                        delay(SHOWN)
                        AlertCenter.settle(app, alert)
                    }
                } finally {
                    sending.remove(key, coroutineContext[Job])
                }
            }
        }!!

        /** A mesma chave na repetição deste aviso: se a primeira tentativa chegou, a máquina devolve a mesma resposta. */
        private fun key(alert: Alert, kind: String, text: String?) = "n-" + digest(listOf(alert.key, kind, text.orEmpty()).joinToString("|")).take(40)

        /** O endereço diferencia os PendingIntents: extras sozinhos não contam. */
        fun intent(context: Context, alert: Alert, kind: String, value: String?): Intent = Intent(context, ActionReceiver::class.java)
            .setData(Uri.Builder().scheme("otg").authority("action").appendQueryParameter("tag", alert.tag).appendQueryParameter("do", kind).build())
            .putExtra(ALERT, alert.save().toString())
            .apply { if (value != null) putExtra(VALUE, value) }

        /** Devolve se não há mais o que responder neste aviso: enviado, ou já resolvido em outro lugar. */
        fun perform(context: Context, api: Api, alert: Alert, kind: String, text: String?): Boolean {
            var unsure = false
            var left = TRIES
            var status: String? = null
            while (status == null) {
                left--
                status = try {
                    post(api, alert, kind, text)
                } catch (error: Failure) {
                    unsure = unsure || error.unsure
                    when {
                        // Faltou só a resposta: dizer que não foi enviado seria chute. Repetir com a mesma chave confere sem enviar em dobro.
                        unsure && left > 0 && (error.unsure || error.status == 0) -> {
                            AlertCenter.show(context, alert, status = tr(R.string.sending_unsure), step = AlertCenter.Step.SENDING)
                            Thread.sleep(pause)
                            null
                        }
                        // 409: outra tela já resolveu, ou o prazo passou. Não há mais o que responder aqui.
                        error.status == 409 && alert.pending != null -> tr(R.string.already_solved)
                        else -> {
                            AlertCenter.show(context, alert, status = if (unsure) tr(R.string.send_unsure) else tr(R.string.send_failed, error.message.orEmpty()))
                            return false
                        }
                    }
                }
            }
            AlertCenter.answered(context, alert)
            // Só cancelar deixaria "Enviando…" preso: o Android segura o aviso que recebeu resposta escrita até ele ser atualizado.
            AlertCenter.show(context, alert, status = status, step = AlertCenter.Step.SENT)
            return true
        }

        /** Envia e devolve a confirmação que o dono vai ler. */
        private fun post(api: Api, alert: Alert, kind: String, text: String?): String {
            val key = key(alert, kind, text)
            val pending = alert.pending
            if (pending != null) {
                val body = when {
                    kind == "allow" -> {
                        if (alert.risk != null || Risk.reason(pending) != null) throw Failure(400, tr(R.string.read_before_allow))
                        pending.allowBody()
                    }
                    kind == "deny" -> pending.denyBody()
                    else -> text?.trim()?.takeIf { it.isNotEmpty() }?.let(pending::answerBody)
                } ?: throw Failure(400, tr(R.string.answer_in_talk))
                api.post(machine(api, alert), "/v1/decision", body, key)
                return if (kind == "allow") tr(R.string.allowed) else if (kind == "deny") tr(R.string.denied) else tr(R.string.sent)
            }
            if (kind == "retry") {
                api.kanban("/cards/${alert.card}/action", json("action" to "retry"), key = key)
                return tr(R.string.retrying)
            }
            if (text.isNullOrBlank()) throw Failure(400, tr(R.string.empty_message))
            if (alert.card.isNotEmpty()) {
                val reply = api.kanban("/cards/${alert.card}/comment", json("text" to text.trim(), "toSession" to true), key = key)
                return when (reply.text("delivered")) {
                    "next_round" -> tr(R.string.sent_next_round)
                    "reopened" -> tr(R.string.sent_reopened)
                    else -> tr(R.string.sent)
                }
            }
            val reply = api.post(machine(api, alert), "/v1/message", json("session" to alert.session, "text" to text.trim()), key)
            return if (reply.has("aside")) tr(R.string.sent_aside) else if (reply.optBoolean("queued")) tr(R.string.sent_queued) else tr(R.string.sent)
        }

        private fun machine(api: Api, alert: Alert) = api.vault.machine(alert.pc) ?: throw Failure(404, tr(R.string.machine_gone))
    }
}
