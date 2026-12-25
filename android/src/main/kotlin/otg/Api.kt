package otg

import android.content.Context
import android.net.Uri
import androidx.annotation.VisibleForTesting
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

/** Caminho até o PC pelo outro aparelho (relógio → celular). */
fun interface Bridge {
    fun call(payload: JSONObject): JSONObject
}

/** Chamadas ao host e ao relay. Todas bloqueiam: use fora da thread principal. */
class Api(val vault: Vault, private val bridge: Bridge? = null) {
    fun get(machine: Machine, path: String) = request(machine, path, null, null)

    fun post(machine: Machine, path: String, body: JSONObject, key: String = UUID.randomUUID().toString()) = request(machine, path, body, key)

    fun request(machine: Machine, path: String, body: JSONObject?, key: String?): JSONObject {
        if (machine.viaPhone) {
            val link = bridge ?: throw Failure(503, "Integração com o celular indisponível.")
            return link.call(json("machine" to machine.id, "path" to path, "body" to body, "requestId" to key))
        }
        val local = if (machine.pin.isEmpty()) "" else lan[machine.id] ?: machine.local
        if (local.isNotEmpty()) {
            try {
                return fetch(client(machine.pin), local + path, machine.token, if (body == null) "GET" else "POST", body, key)
            } catch (error: IOException) {
                if (machine.route.isEmpty()) throw lost(error, "Sem conexão com o PC nesta rede.", body != null)
            }
        }
        if (machine.route.isEmpty()) throw Failure(503, "Nenhum caminho disponível para este PC.")
        try {
            return fetch(shared, machine.route + path, machine.token, if (body == null) "GET" else "POST", body, key)
        } catch (error: Failure) {
            if (error.status == 401 && machine.account) throw Failure(401, EXPIRED)
            throw error
        } catch (error: IOException) {
            throw lost(error, "Sem conexão com o servidor.", body != null)
        }
    }

    /** Kanban: responde o relay, com qualquer credencial aceita por ele. */
    fun kanban(path: String, body: JSONObject? = null, method: String = if (body == null) "GET" else "POST", key: String = UUID.randomUUID().toString()): JSONObject {
        val machines = vault.machines()
        val direct = machines.forBoard()
        if (direct.isEmpty()) {
            if (machines.none { it.viaPhone } || bridge == null) throw Failure(503, "O Kanban precisa do endereço da VPS.")
            return bridge.call(json("operation" to "kanban", "path" to path, "method" to method, "body" to body, "requestId" to key))
        }
        var denied: Failure? = null
        // Uma credencial revogada em um PC não pode derrubar o quadro inteiro.
        for (machine in direct) {
            try {
                val result = fetch(shared, machine.remote + "/v1/kanban" + path, machine.token, method, body, if (body == null) null else key)
                // A tela avisa que faltam os cards dos outros PCs.
                return if (path == "/board") result.put("limited", machine.limited) else result
            } catch (error: Failure) {
                if (error.status != 401) throw error
                denied = if (machine.account) Failure(401, EXPIRED) else error
            } catch (error: IOException) {
                throw lost(error, "Sem conexão com o servidor.", body != null)
            }
        }
        throw denied!!
    }

    /** Sem chegar a conectar, nada foi enviado. Depois disso o pedido pode ter chegado, mesmo sem resposta. */
    private fun lost(error: IOException, text: String, sending: Boolean): Failure {
        val slow = error is SocketTimeoutException && !error.message.orEmpty().contains("connect", ignoreCase = true)
        val unsure = sending && (slow || error !is SocketTimeoutException && error !is ConnectException && error !is UnknownHostException)
        return Failure(0, if (unsure) "O servidor não confirmou. Confira antes de repetir." else if (slow) "O servidor demorou a responder." else text, unsure = unsure)
    }

    fun pair(link: Uri, device: String): Machine {
        if (link.scheme != "otg" || link.host != "pair") throw Failure(400, "Link de pareamento inválido.")
        val id = link.getQueryParameter("id").orEmpty()
        val code = link.getQueryParameter("code").orEmpty()
        val remote = Vault.endpoint(link.getQueryParameter("remote"))
        val local = Vault.endpoint(link.getQueryParameter("local"))
        val pin = link.getQueryParameter("pin").orEmpty()
        val pinned = Regex("[a-fA-F0-9]{64}").matches(pin)
        if (!ID.matches(id) || !Regex("[a-fA-F0-9]{12}").matches(code) || remote.isEmpty() && local.isEmpty() || local.isNotEmpty() && !pinned) {
            throw Failure(400, "Confira o PC, o endereço e o código de pareamento.")
        }
        val unpaired = Machine(id, id, remote, local, if (pinned) pin else "", limited = true)
        val result = request(unpaired, "/v1/pair", json("code" to code, "name" to device), null)
        val identity = result.getJSONObject("machine")
        if (identity.getString("id") != id) throw Failure(401, "A identidade do PC não corresponde ao pareamento.")
        return unpaired.copy(name = identity.text("name").ifEmpty { id }, token = result.getString("token")).also(vault::save).also {
            if (remote.isNotEmpty()) vault.server = remote
        }
    }

    /** Conferência rápida da credencial: o relay valida o acesso antes de qualquer outra coisa quando o PC está ligado. */
    fun authorized(machine: Machine): Boolean = try {
        get(machine, "/v1/inventory")
        true
    } catch (error: Failure) {
        error.status != 401
    }

    companion object {
        const val SILENCE = 40L

        /** O mesmo texto do servidor, também quando ele já esqueceu a sessão. */
        const val EXPIRED = "Sessão expirada. Entre de novo."
        private val JSON = "application/json".toMediaType()

        /** Endereço descoberto na rede local nesta execução, por PC. */
        val lan = ConcurrentHashMap<String, String>()

        /** Uma conexão HTTP/2 para todos os PCs do mesmo servidor: menos rádio ligado, menos bateria. */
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
                if (source.request(MAX_BODY + 1)) throw Failure(response.code, "Resposta do PC muito grande.")
                val text = source.readUtf8()
                val result = try {
                    if (text.isBlank()) JSONObject() else JSONObject(text)
                } catch (_: JSONException) {
                    throw Failure(if (response.isSuccessful) 502 else response.code, "Resposta inválida do servidor OTG.")
                }
                if (!response.isSuccessful) throw Failure(response.code, result.text("error").ifEmpty { "PC indisponível." }, result)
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
            if (!matches(leaf, pin)) throw CertificateException("Certificado LAN diferente.")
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
