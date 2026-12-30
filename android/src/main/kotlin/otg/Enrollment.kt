package otg

import org.json.JSONObject
import java.io.IOException
import otg.project.R

/**
 * Troca a senha do console, que só dá uma sessão de 8 horas, por uma credencial durável e revogável em cada máquina.
 * A senha nunca é guardada, e não é pedida de novo: as máquinas desligadas no momento ficam com uma credencial do aparelho, que não vence.
 *
 * `swapped` é chamado assim que outra pessoa entra em um servidor, com as máquinas que eram da anterior: o que ela deixou nas telas e
 * nos avisos também tem de sair, mesmo que o resto da entrada falhe.
 */
class Enrollment(private val api: Api, private val device: String, private val swapped: (remote: String, machines: Set<String>) -> Unit = { _, _ -> }) {
    /** Os nomes das máquinas que já deram a credencial e os das que faltam. `renewed`: as que faltavam deixaram de depender da sessão. */
    data class Result(val added: List<String>, val waiting: List<String>, val renewed: Boolean = false) {
        /** As credenciais guardadas mudaram: quem está conectado com as de antes precisa das novas. */
        val changed get() = added.isNotEmpty() || renewed
    }

    /** O que o formulário precisa pedir além da senha. */
    data class Asks(
        val email: Boolean = false, val optional: Boolean = false, val code: Boolean = false,
        /** Para que servidor e e-mail o código foi pedido: outra pessoa, ou outro servidor, pode não ter segundo fator. */
        val asker: String = "",
    ) {
        /** Depois de uma recusa: o servidor diz o que faltou. Sem novidade, o que já se pedia continua. */
        fun after(error: Failure, address: String = "", email: String = "") = when {
            error.needsCode -> copy(code = true, asker = who(address, email))
            error.needsEmail -> copy(email = true, optional = false)
            else -> this
        }

        /** O que vale para o que está escrito agora: o código só continua com o mesmo servidor e o mesmo e-mail. */
        fun of(address: String, email: String) = if (code && asker != who(address, if (this.email) email else "")) forget() else this

        fun forget() = copy(code = false, asker = "")

        /** O que outra consulta ao servidor não sabe: que o código já foi pedido. */
        fun keeping(old: Asks) = copy(code = old.code, asker = old.asker)

        private fun who(address: String, email: String) = (runCatching { Vault.endpoint(address) }.getOrDefault(address.trim()) + " " + email.trim().lowercase()).trim()
    }

    private val vault get() = api.vault

    /** O que este servidor pede para entrar. Um que não responde, ou que é de antes das contas, pede só a senha. */
    fun asks(address: String): Asks = runCatching {
        when (Api.fetch(Api.shared, Vault.endpoint(address) + "/v1/access", "", "GET", null, null).text("email")) {
            "required" -> Asks(email = true)
            "optional" -> Asks(email = true, optional = true)
            else -> Asks()
        }
    }.getOrDefault(Asks())

    /** `email` e `code` só vão quando preenchidos: servidor sem contas recusa quem manda e-mail. */
    fun login(address: String, password: String, terminal: Boolean, renew: Set<String> = emptySet(), email: String = "", code: String = ""): Result {
        val remote = Vault.endpoint(address)
        if (remote.isEmpty() || password.isEmpty()) throw Failure(400, tr(R.string.need_server_password))
        vault.server = remote
        val session = call("$remote/v1/login", "", json("password" to password).apply {
            if (email.isNotBlank()) put("email", email.trim())
            if (code.isNotBlank()) put("code", code.trim())
        })
        val token = session.getString("token")
        return synchronized(LOCK) { enter(remote, session, token, password, terminal, renew) }
    }

    private fun enter(remote: String, session: JSONObject, token: String, password: String, terminal: Boolean, renew: Set<String>): Result {
        // Vazio em servidor de antes das contas: lá só existe o dono.
        val user = session.optJSONObject("user")?.text("id").orEmpty()
        val pcs = session.getJSONArray("machines").objects()
        val names = pcs.filter { it.text("name").isNotBlank() }.associate { it.getString("id") to it.text("name") }
        val online = pcs.filter { it.optBoolean("online") }.map { it.getString("id") }.toSet()
        if (pcs.isEmpty()) {
            close(remote, token)
            throw Failure(404, tr(R.string.no_machines_server))
        }
        val last = vault.account()?.takeIf { it.remote == remote }
        val before = last?.takeIf { !belongs(remote, it.token, it.owner, user) }
        val (mine, others) = vault.machines().filter { !it.viaPhone && !it.account && it.remote == remote }.partition { belongs(remote, it.token, it.owner, user) }
        if (user.isNotEmpty()) for (machine in mine) if (machine.owner != user) vault.save(machine.copy(owner = user))
        val own = mine.map { it.copy(owner = user) }
        // A tela pode ainda não saber de uma recusa: quem diz se a credencial vale é a própria máquina.
        val good = own.filter { it.id !in renew && (it.id !in online || api.authorized(it)) }
        // A que a própria máquina fez, por um código ou por uma versão anterior, funciona, mas não vê o quadro das outras máquinas: a senha a troca por uma que vê.
        // Marcar o terminal vale também para as máquinas que já estavam aqui: só uma credencial nova o libera, e só com a máquina ligada.
        val known = good.filter { !it.limited && !(terminal && it.id in online) && !narrow(it) }.map { it.id }.toSet()
        val wanted = pcs.map { it.getString("id") }.filter { ID.matches(it) && it !in known }
        // Credenciais recusadas dão lugar às novas; as que funcionam ficam.
        for (machine in own - good.toSet()) if (machine.id in wanted) vault.forget(machine.id)
        // As de outra pessoa saem todas, também de máquinas que a conta nova não alcança: com elas o aparelho agiria em nome da anterior.
        for (machine in others) vault.forget(machine.id)
        vault.saveAccount(Vault.Account(remote, token, wanted, terminal, names, user))
        // Quem só esperava aprovação ainda não tinha visto nem escrito nada aqui.
        if (before != null || others.any { !it.pending }) swapped(remote, others.map { it.id }.toSet() + before?.pcs.orEmpty())
        for (machine in others) runCatching { api.post(machine, "/v1/revoke", json()) }
        // O que o login anterior deixou já não serve a ninguém daqui.
        for (old in setOf(last?.token, last?.session)) if (!old.isNullOrEmpty() && old != token && !used(remote, old)) close(remote, old)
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
            return Result(emptyList(), (wanted - kept).map { names[it] ?: it })
        }
        return complete { it in online }
    }

    /**
     * A credencial é da pessoa que acabou de entrar. Quando o que está guardado não prova isso, como na gravada por uma versão
     * que não anotava a pessoa, quem diz é o servidor; sem resposta, conta como de outra, e uma nova é emitida.
     */
    private fun belongs(remote: String, token: String, owner: String, user: String): Boolean = user.isEmpty() || owner == user ||
        runCatching { Api.fetch(Api.shared, "$remote/v1/me", token, "GET", null, null).optJSONObject("user")?.text("id") }.getOrNull() == user

    /**
     * O servidor diz que a credencial só vale na máquina dela. Um que não diz é de antes disso, e ali ela segue como está. A que veio com
     * nome para a rede local foi feita pelo servidor, e não precisa da pergunta.
     */
    private fun narrow(machine: Machine) = machine.direct.isEmpty() && runCatching { Api.fetch(Api.shared, machine.remote + "/v1/me", machine.token, "GET", null, null).optBoolean("limited") }.getOrDefault(false)

    /** Emite a credencial das máquinas que faltam. Chamado de novo quando o app abre ou o serviço acorda. */
    fun complete(online: (String) -> Boolean = { true }): Result = synchronized(LOCK) { issue(online) }

    private fun issue(online: (String) -> Boolean): Result {
        val account = vault.account() ?: return Result(emptyList(), emptyList())
        // Já entra com a credencial do aparelho, e a sessão que emitiria as próprias acabou: não falta nada.
        val session = if (account.lasting) account.session.ifEmpty { return Result(emptyList(), emptyList()) } else account.token
        val added = mutableListOf<String>()
        var ended = false
        for (id in account.pcs.filter(online)) {
            try {
                val route = "${account.remote}/pc/$id/v1/devices"
                // "direct": na rede local vai o nome da credencial, e não ela. Sem dizer isso, o servidor só dá uma que vale na própria máquina.
                // A mesma chave na repetição: uma resposta perdida não cria dois aparelhos na máquina.
                val reply = call(route, session, json("action" to "create", "name" to device, "direct" to true), "enroll-" + digest(session + id).take(40))
                val identity = reply.optJSONObject("machine") ?: JSONObject()
                val name = identity.text("name").ifEmpty { account.name(id) }
                val old = vault.machine(id)?.takeIf { !it.viaPhone && !it.account && it.remote == account.remote }
                // O caminho pela rede local continua o mesmo; só a credencial muda. Com "direct" nulo a máquina não a conhece: tudo passa pelo servidor.
                val base = old?.let { if (reply.has("direct") && reply.isNull("direct")) it.copy(local = "", pin = "") else it }
                vault.save((base ?: Machine(id, name, account.remote)).copy(name = name, token = reply.getString("token"), direct = reply.text("direct"), limited = reply.optBoolean("limited"), pending = false, owner = account.owner))
                if (old != null) runCatching { api.post(old, "/v1/revoke", json()) }
                added += name
                vault.saveAccount(vault.account()?.let { it.copy(pcs = it.pcs - id) })
                if (account.terminal) {
                    runCatching { call(route, session, json("action" to "terminal", "device" to reply.text("id"), "allowed" to true)) }
                }
            } catch (error: Failure) {
                ended = error.status == 401
                if (ended) break
            } catch (_: IOException) {
                // Sem rede agora: fica para a próxima.
            }
        }
        val waiting = vault.account()?.pcs.orEmpty()
        val left = account.copy(pcs = waiting, session = if (ended) "" else session)
        val renewed = when {
            waiting.isEmpty() -> false
            account.lasting -> false.also { if (ended) vault.saveAccount(left) }
            else -> last(left)
        }
        if (waiting.isEmpty()) {
            close(account.remote, session)
            if (account.lasting && !used(account.remote, account.token)) close(account.remote, account.token)
        }
        return Result(added, waiting.map(account::name), renewed)
    }

    /**
     * As máquinas que não responderam passam da sessão da senha para uma credencial que não vence. Quando a sessão venceu antes disso, como na
     * de uma versão anterior do app, serve a de outra máquina daqui que valha em todas.
     */
    private fun last(account: Vault.Account): Boolean {
        // Quem já tem a credencial de um código entra com ela.
        if (vault.machines().none { it.id in account.pcs && it.account }) return false
        val token = if (account.session.isNotEmpty()) {
            runCatching { call(account.remote + "/v1/device", account.session, json("name" to device), "device-" + digest(account.session).take(40)).text("token") }.getOrDefault("")
        } else {
            vault.machines().firstOrNull { !it.viaPhone && !it.account && !it.limited && !it.pending && it.remote == account.remote && it.owner == account.owner && wide(it) }?.token.orEmpty()
        }
        if (token.isEmpty()) return false
        vault.saveAccount(account.copy(token = token, lasting = true))
        return true
    }

    /** O servidor confirma agora que a credencial vale, e não só na máquina dela. */
    private fun wide(machine: Machine) = runCatching { !Api.fetch(Api.shared, machine.remote + "/v1/me", machine.token, "GET", null, null).optBoolean("limited") }.getOrDefault(false)

    private fun used(remote: String, token: String) = vault.machines().any { it.remote == remote && it.token == token }

    /** Tira a máquina deste aparelho e encerra a credencial que nenhuma outra daqui usa. Falso: ela só saiu daqui, sem o servidor saber. */
    fun remove(machine: Machine): Boolean = synchronized(LOCK) {
        vault.forget(machine.id)
        when {
            machine.viaPhone || used(machine.remote, machine.token) -> true
            machine.account -> runCatching { call(machine.remote + "/v1/logout", machine.token, JSONObject()) }.isSuccess || !machine.lasting
            else -> runCatching { api.post(machine, "/v1/revoke", json()) }.isSuccess
        }
    }

    private fun close(remote: String, token: String) {
        runCatching { call("$remote/v1/logout", token, JSONObject()) }
    }

    private fun call(url: String, token: String, body: JSONObject, key: String = java.util.UUID.randomUUID().toString()) = try {
        Api.fetch(Api.shared, url, token, "POST", body, key)
    } catch (_: IOException) {
        throw Failure(0, tr(R.string.server_unreachable))
    }

    private companion object {
        /** O serviço de avisos também emite credenciais: a da conta anterior não pode chegar depois de outra pessoa entrar. */
        val LOCK = Any()
    }
}

fun digest(value: String): String =
    java.security.MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
