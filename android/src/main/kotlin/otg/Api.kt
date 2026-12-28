package otg

import android.content.Context
import android.net.Uri
import androidx.annotation.VisibleForTesting
import kotlinx.coroutines.flow.update
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager
import otg.project.R

/** Caminho até a máquina pelo outro aparelho (relógio → celular). */
fun interface Bridge {
    fun call(payload: JSONObject): JSONObject
}

/** Chamadas ao host e ao relay. Todas bloqueiam: use fora da thread principal. */
class Api(val vault: Vault, private val bridge: Bridge? = null) {
    fun get(machine: Machine, path: String) = request(machine, path, null, null)

    fun post(machine: Machine, path: String, body: JSONObject, key: String = UUID.randomUUID().toString()) = request(machine, path, body, key)

    fun request(machine: Machine, path: String, body: JSONObject?, key: String?): JSONObject = send(machine, path, body, key).also {
        // A primeira resposta é a aprovação: ninguém avisa este aparelho dela.
        if (machine.pending) vault.machine(machine.id)?.takeIf { it.pending && it.token == machine.token }?.let {
            vault.save(it.copy(pending = false))
            Vault.approved.update { count -> count + 1 }
        }
    }

    private fun send(machine: Machine, path: String, body: JSONObject?, key: String?): JSONObject {
        if (machine.viaPhone) {
            val link = bridge ?: throw Failure(503, tr(R.string.bridge_missing))
            return link.call(json("machine" to machine.id, "path" to path, "body" to body, "requestId" to key))
        }
        val local = if (machine.pin.isEmpty()) "" else lan[machine.id] ?: machine.local
        if (local.isNotEmpty()) {
            try {
                return fetch(client(machine.pin), local + path, machine.near, if (body == null) "GET" else "POST", body, key)
            } catch (error: IOException) {
                if (machine.route.isEmpty()) throw lost(error, tr(R.string.machine_unreachable_lan), body != null)
            }
        }
        if (machine.route.isEmpty()) throw Failure(503, tr(R.string.no_path))
        try {
            return fetch(shared, machine.route + path, machine.token, if (body == null) "GET" else "POST", body, key)
        } catch (error: Failure) {
            if (error.status == 401 && machine.account) throw Failure(401, EXPIRED)
            throw error
        } catch (error: IOException) {
            throw lost(error, tr(R.string.server_unreachable), body != null)
        }
    }

    /** Kanban: responde o relay, com qualquer credencial aceita por ele. */
    fun kanban(path: String, body: JSONObject? = null, method: String = if (body == null) "GET" else "POST", key: String = UUID.randomUUID().toString()): JSONObject {
        val machines = vault.machines()
        val direct = machines.forBoard()
        if (direct.isEmpty()) {
            if (machines.none { it.viaPhone } || bridge == null) throw Failure(503, tr(R.string.kanban_needs_server))
            return bridge.call(json("operation" to "kanban", "path" to path, "method" to method, "body" to body, "requestId" to key))
        }
        var denied: Failure? = null
        var narrow: JSONObject? = null
        // Uma credencial revogada em uma máquina não pode derrubar o quadro inteiro.
        for (machine in direct) {
            if (narrow != null && machine.limited) break
            try {
                val result = fetch(shared, machine.remote + "/v1/kanban" + path, machine.token, method, body, if (body == null) null else key)
                if (path != "/board") return result
                // O servidor diz quando a credencial só vê os cards da máquina de origem, e o próximo login a troca. Outra pode ver todos.
                if (result.optBoolean("limited") && !machine.limited) vault.machine(machine.id)?.takeIf { it.token == machine.token && !it.account }?.let { vault.save(it.copy(limited = true)) }
                // A tela avisa que faltam os cards das outras máquinas.
                if (!machine.limited && !result.optBoolean("limited")) return result.put("limited", false)
                if (narrow == null) narrow = result.put("limited", true)
            } catch (error: Failure) {
                if (narrow != null) continue
                if (error.status != 401 && !error.unapproved) throw error
                // Esperar aprovação não é recusa: com as duas, é ela que explica o quadro vazio.
                if (denied?.unapproved != true) denied = if (machine.account && !error.unapproved) Failure(401, EXPIRED) else error
            } catch (error: IOException) {
                if (narrow != null) continue
                throw lost(error, tr(R.string.server_unreachable), body != null)
            }
        }
        return narrow ?: throw denied!!
    }

    /** Sem chegar a conectar, nada foi enviado. Depois disso o pedido pode ter chegado, mesmo sem resposta. */
    private fun lost(error: IOException, text: String, sending: Boolean): Failure {
        val slow = error is SocketTimeoutException && !error.message.orEmpty().contains("connect", ignoreCase = true)
        val unsure = sending && (slow || error !is SocketTimeoutException && error !is ConnectException && error !is UnknownHostException)
        return Failure(0, if (unsure) tr(R.string.server_unconfirmed) else if (slow) tr(R.string.server_slow) else text, unsure = unsure)
    }

    /** `kept`: a máquina já funcionava aqui, e a credencial que ela tinha ficou no lugar da nova, que espera aprovação. */
    data class Paired(val machine: Machine, val kept: Boolean = false)

    fun pair(link: Uri, device: String): Paired {
        if (link.scheme != "otg" || link.host != "pair") throw Failure(400, tr(R.string.bad_pair_link))
        val id = link.getQueryParameter("id").orEmpty()
        val code = link.getQueryParameter("code").orEmpty()
        val remote = Vault.endpoint(link.getQueryParameter("remote"))
        val local = Vault.endpoint(link.getQueryParameter("local"))
        val pin = link.getQueryParameter("pin").orEmpty()
        val pinned = Regex("[a-fA-F0-9]{64}").matches(pin)
        if (!ID.matches(id) || !Regex("[a-fA-F0-9]{12}").matches(code) || remote.isEmpty() && local.isEmpty() || local.isNotEmpty() && !pinned) {
            throw Failure(400, tr(R.string.check_pairing))
        }
        val unpaired = Machine(id, id, remote, local, if (pinned) pin else "", limited = true)
        val result = request(unpaired, "/v1/pair", json("code" to code, "name" to device), null)
        val identity = result.getJSONObject("machine")
        if (identity.getString("id") != id) throw Failure(401, tr(R.string.wrong_identity))
        if (remote.isNotEmpty()) vault.server = remote
        val fresh = unpaired.copy(name = identity.text("name").ifEmpty { id }, token = result.getString("token"), pending = result.optBoolean("pending"))
        // A nova não abre nada até um administrador aprovar: trocar a que funciona deixaria o aparelho de fora. Não dá para
        // revogá-la daqui, porque o servidor recusa tudo de quem espera; o pedido fica com o administrador.
        val old = vault.machine(id)?.takeIf { fresh.pending && !it.viaPhone && !it.pending && it.remote == remote && works(it) }
        if (old != null) return Paired(old, kept = true)
        vault.save(fresh)
        return Paired(fresh)
    }

    /** A credencial ainda abre esta máquina. Uma falha de rede não prova o contrário. */
    private fun works(machine: Machine): Boolean = try {
        get(machine, "/v1/inventory")
        true
    } catch (error: Failure) {
        error.status !in setOf(401, 403, 404)
    }

    /** Conferência rápida da credencial: o relay valida o acesso antes de qualquer outra coisa quando a máquina está ligada. */
    fun authorized(machine: Machine): Boolean = try {
        get(machine, "/v1/inventory")
        true
    } catch (error: Failure) {
        error.status != 401
    }

    companion object {
        const val SILENCE = 40L

        /** O mesmo texto do servidor, também quando ele já esqueceu a sessão. */
        val EXPIRED: String get() = tr(R.string.expired)
        private val JSON = "application/json".toMediaType()

        /** Endereço descoberto na rede local nesta execução, por máquina. */
        val lan = ConcurrentHashMap<String, String>()

        /** Uma conexão HTTP/2 para todas as máquinas do mesmo servidor: menos rádio ligado, menos bateria. */
        val shared: OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS).readTimeout(26, TimeUnit.SECONDS).writeTimeout(20, TimeUnit.SECONDS)
            .followRedirects(false).followSslRedirects(false).build()

        private val pinned = ConcurrentHashMap<String, OkHttpClient>()

        fun client(pin: String): OkHttpClient = if (pin.isEmpty()) shared else pinned.getOrPut(pin.lowercase()) {
            val trust = PinnedTrust(pin)
            val ssl = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), SecureRandom()) }
            shared.newBuilder().connectTimeout(2300, TimeUnit.MILLISECONDS).sslSocketFactory(ssl.socketFactory, trust)
                .hostnameVerifier { _, session -> matches(session.peerCertificates.firstOrNull() as? X509Certificate, pin) }.build()
        }

        fun matches(certificate: X509Certificate?, pin: String): Boolean = certificate != null && pin.isNotEmpty() &&
            MessageDigest.getInstance("SHA-256").digest(certificate.encoded).joinToString("") { "%02x".format(it) }.equals(pin, true)

        fun fetch(client: OkHttpClient, address: String, token: String, method: String, body: JSONObject?, key: String?): JSONObject {
            val request = Request.Builder().url(address.toHttpUrl()).header("Accept", "application/json")
            if (token.isNotEmpty()) request.header("Authorization", "Bearer $token")
            if (key != null) request.header("Idempotency-Key", key)
            request.method(method, body?.toString()?.toRequestBody(JSON) ?: if (method == "GET") null else "{}".toRequestBody(JSON))
            client.newCall(request.build()).execute().use { response ->
                val source = response.body.source()
                if (source.request(MAX_BODY + 1)) throw Failure(response.code, tr(R.string.reply_too_big))
                val text = source.readUtf8()
                val result = try {
                    if (text.isBlank()) JSONObject() else JSONObject(text)
                } catch (_: JSONException) {
                    throw Failure(if (response.isSuccessful) 502 else response.code, tr(R.string.reply_invalid))
                }
                if (!response.isSuccessful) throw Failure(response.code, said(result.text("error")).ifEmpty { tr(R.string.machine_unavailable) }, result)
                return result
            }
        }

        private const val MAX_BODY = 4L * 1024 * 1024
    }

    @android.annotation.SuppressLint("CustomX509TrustManager")
    private class PinnedTrust(private val pin: String) : X509TrustManager {
        override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()

        override fun checkClientTrusted(chain: Array<X509Certificate>?, auth: String?) = throw CertificateException()

        override fun checkServerTrusted(chain: Array<X509Certificate>?, auth: String?) {
            val leaf = chain?.firstOrNull() ?: throw CertificateException()
            leaf.checkValidity()
            if (!matches(leaf, pin)) throw CertificateException(tr(R.string.lan_certificate))
        }
    }
}

/** Ponto único de acesso para telas, serviço e notificações. */
object Otg {
    /** Os testes trocam por uma cifra sem o cofre de chaves do Android. */
    @VisibleForTesting
    var sealer: Sealer = KeystoreSealer

    fun api(context: Context): Api = Api(Vault(context.applicationContext, sealer), Peer.bridge(context.applicationContext))
}
