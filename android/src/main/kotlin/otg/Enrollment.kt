package otg

import org.json.JSONObject
import java.io.IOException

/**
 * Troca a senha do console, que só dá uma sessão de 8 horas, por uma credencial durável e revogável em cada PC.
 * A senha nunca é guardada. Um PC desligado no momento entra depois, enquanto a sessão ainda permite.
 */
class Enrollment(private val api: Api, private val device: String) {
    data class Result(val added: List<String>, val waiting: List<String>)

    private val vault get() = api.vault

    fun login(address: String, password: String, terminal: Boolean, renew: Set<String> = emptySet()): Result {
        val remote = Vault.endpoint(address)
        if (remote.isEmpty() || password.isEmpty()) throw Failure(400, "Informe o servidor e a senha.")
        vault.server = remote
        val session = call("$remote/v1/login", "", json("password" to password))
        val token = session.getString("token")
        val pcs = session.getJSONArray("machines").objects()
        val online = pcs.filter { it.optBoolean("online") }.map { it.getString("id") }.toSet()
        val own = vault.machines().filter { !it.viaPhone && !it.account && it.remote == remote }
        // A tela pode ainda não saber de uma recusa: quem diz se a credencial vale é o próprio PC.
        val good = own.filter { it.id !in renew && (it.id !in online || api.authorized(it)) }
        // A de um pareamento com código funciona, mas não vê o quadro dos outros PCs: a senha a troca por uma que vê.
        // Marcar o terminal vale também para os PCs que já estavam aqui: só uma credencial nova o libera, e só com o PC ligado.
        val known = good.filter { !it.limited && !(terminal && it.id in online) }.map { it.id }.toSet()
        val wanted = pcs.map { it.getString("id") }.filter { ID.matches(it) && it !in known }
        if (pcs.isEmpty()) throw Failure(404, "Nenhum PC cadastrado neste servidor.")
        // Credenciais recusadas dão lugar às novas; as que funcionam ficam.
        for (machine in own - good.toSet()) if (machine.id in wanted) vault.forget(machine.id)
        vault.saveAccount(Vault.Account(remote, token, wanted, terminal))
        if (wanted.isEmpty()) {
            close(remote, token)
            return Result(emptyList(), emptyList())
        }
        try {
            call("$remote/v1/elevate", token, json("password" to password))
        } catch (error: Failure) {
            // Servidor antigo: segue com a sessão da senha, como nas versões anteriores do app.
            if (error.status != 404) throw error
            val kept = good.map { it.id }.toSet()
            vault.saveAccount(vault.account()?.let { it.copy(pcs = it.pcs - kept) })
            return Result(emptyList(), wanted - kept)
        }
        return complete { it in online }
    }

    /** Emite a credencial dos PCs que faltam. Chamado de novo quando o app abre ou o serviço acorda. */
    fun complete(online: (String) -> Boolean = { true }): Result {
        val account = vault.account() ?: return Result(emptyList(), emptyList())
        val added = mutableListOf<String>()
        for (id in account.pcs.filter(online)) {
            try {
                val route = "${account.remote}/pc/$id/v1/devices"
                // A mesma chave na repetição: uma resposta perdida não cria dois aparelhos no PC.
                val reply = call(route, account.token, json("action" to "create", "name" to device), "enroll-" + digest(account.token + id).take(40))
                val identity = reply.optJSONObject("machine") ?: JSONObject()
                val name = identity.text("name").ifEmpty { id }
                val old = vault.machine(id)?.takeIf { !it.viaPhone && !it.account && it.remote == account.remote }
                // O caminho pela rede local continua o mesmo; só a credencial muda.
                vault.save((old ?: Machine(id, name, account.remote)).copy(name = name, token = reply.getString("token"), limited = false))
                if (old != null) runCatching { api.post(old, "/v1/revoke", json()) }
                added += name
                vault.saveAccount(vault.account()?.let { it.copy(pcs = it.pcs - id) })
                if (account.terminal) {
                    runCatching { call(route, account.token, json("action" to "terminal", "device" to reply.text("id"), "allowed" to true)) }
                }
            } catch (error: Failure) {
                if (error.status == 401) break
            } catch (_: IOException) {
                // Sem rede agora: fica para a próxima.
            }
        }
        val waiting = vault.account()?.pcs.orEmpty()
        if (waiting.isEmpty()) close(account.remote, account.token)
        return Result(added, waiting)
    }

    private fun close(remote: String, token: String) {
        runCatching { call("$remote/v1/logout", token, JSONObject()) }
    }

    private fun call(url: String, token: String, body: JSONObject, key: String = java.util.UUID.randomUUID().toString()) = try {
        Api.fetch(Api.shared, url, token, "POST", body, key)
    } catch (_: IOException) {
        throw Failure(0, "Sem conexão com o servidor.")
    }
}

fun digest(value: String): String =
    java.security.MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
