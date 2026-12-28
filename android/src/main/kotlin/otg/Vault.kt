package otg

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import otg.project.BuildConfig
import otg.project.R

/** Uma máquina que este aparelho alcança, com a credencial dele. */
data class Machine(
    val id: String,
    val name: String,
    val remote: String = "",
    val local: String = "",
    val pin: String = "",
    val token: String = "",
    /** Alcançado pelo celular pareado (só no relógio). */
    val viaPhone: Boolean = false,
    /** Usa a sessão de 8 horas da senha, porque a máquina ainda não emitiu credencial própria. */
    val account: Boolean = false,
    /** Feita pela própria máquina, por um código ou por uma versão anterior dela: só vale nela, também no quadro. A criada com a senha alcança os de todos. */
    val limited: Boolean = false,
    /** Pareado, mas um administrador ainda não aprovou este aparelho: tudo responde 403 até lá. A credencial vale, é só esperar. */
    val pending: Boolean = false,
    /** Id da pessoa a quem a credencial pertence. Vazio quando não se sabe: pareada com código, de servidor sem contas ou de versão anterior do app. */
    val owner: String = "",
    /** O nome da credencial na rede local, quando o servidor dá um: a que vale em todas as máquinas não é mostrada a nenhuma. */
    val direct: String = "",
) {
    val route get() = if (remote.isEmpty()) "" else "$remote/pc/$id"
    val near get() = direct.ifEmpty { token }

    override fun toString() = "Machine($id)"
}

/** As credenciais que servem ao quadro, primeiro a que vê os cards de todas as máquinas. */
fun List<Machine>.forBoard() = filter { !it.viaPhone && it.remote.isNotEmpty() }.sortedWith(compareBy({ it.limited }, { it.account }))

/** Cifra usada para guardar credenciais. Trocável nos testes; o formato "iv.dados" é o mesmo desde a versão 0.1. */
abstract class Sealer {
    protected abstract fun key(): SecretKey

    fun seal(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val data = cipher.doFinal(plain.toByteArray())
        return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + "." + Base64.encodeToString(data, Base64.NO_WRAP)
    }

    fun open(sealed: String): String {
        val (iv, data) = sealed.split(".", limit = 2)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
        return String(cipher.doFinal(Base64.decode(data, Base64.NO_WRAP)))
    }
}

object KeystoreSealer : Sealer() {
    private const val ALIAS = "otg-device"

    @Synchronized
    override fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build(),
            )
        }.generateKey()
    }
}

/**
 * Credenciais salvas. Usa os mesmos arquivos e o mesmo formato da versão 0.1 ("machines" e "relayLogin"), então quem
 * atualiza continua conectado sem conversão.
 */
class Vault(context: Context, private val sealer: Sealer = KeystoreSealer) {
    private val saved = context.getSharedPreferences("machines", Context.MODE_PRIVATE)
    private val login = context.getSharedPreferences("relayLogin", Context.MODE_PRIVATE)

    /** Sessão da senha: vale 8 horas no servidor e só serve de ponte até cada máquina emitir a credencial própria. */
    data class Account(
        val remote: String, val token: String, val pcs: List<String>, val terminal: Boolean,
        /** O nome que o servidor dá a cada máquina, para as telas e os avisos enquanto ela não responde. */
        val names: Map<String, String> = emptyMap(),
        /** Id de quem entrou, quando o servidor tem contas. */
        val owner: String = "",
    ) {
        fun name(id: String) = names[id] ?: id
    }

    fun machines(): List<Machine> {
        val result = saved.all.values.mapNotNull { value ->
            runCatching {
                val data = JSONObject(sealer.open(value.toString()))
                Machine(
                    data.getString("id"), data.getString("name"), data.getString("remote"), data.getString("local"),
                    data.getString("pin"), data.getString("token"), data.optBoolean("viaPhone"),
                    // O servidor só passou a separar os cards por máquina depois das credenciais gravadas sem esta marca: para ele, são de uma máquina só.
                    limited = data.optBoolean("limited", true), pending = data.optBoolean("pending"), owner = data.text("owner"), direct = data.text("direct"),
                )
            }.getOrNull()
        }.toMutableList()
        account()?.let { session ->
            for (id in session.pcs) {
                if (result.any { it.id == id && !it.viaPhone }) continue
                result.removeAll { it.id == id }
                result += Machine(id, session.name(id), session.remote, token = session.token, account = true, owner = session.owner)
            }
        }
        return result.sortedBy { it.name.lowercase() }
    }

    fun machine(id: String): Machine? = machines().firstOrNull { it.id == id }

    @Synchronized
    fun save(machine: Machine) {
        val data = json(
            "id" to machine.id, "name" to machine.name, "remote" to machine.remote, "local" to machine.local,
            "pin" to machine.pin, "token" to machine.token, "direct" to machine.direct, "viaPhone" to machine.viaPhone, "limited" to machine.limited, "pending" to machine.pending, "owner" to machine.owner,
        )
        if (!saved.edit().putString(machine.id, sealer.seal(data.toString())).commit()) throw IOException(tr(R.string.pairing_not_saved))
    }

    fun forget(id: String) {
        // Sem máquina nenhuma, o formulário voltaria sozinho ao endereço de fábrica.
        machine(id)?.remote?.let(::suggest)
        saved.edit().remove(id).commit()
        account()?.let { session -> if (id in session.pcs) saveAccount(session.copy(pcs = session.pcs - id)) }
    }

    fun account(): Account? = login.getString("session", null)?.let { sealed ->
        runCatching {
            val data = JSONObject(sealer.open(sealed))
            val rows = data.getJSONArray("machines").objects().filter { ID.matches(it.text("id")) }
            Account(
                data.getString("remote"), data.getString("token"), rows.map { it.text("id") }, data.optBoolean("terminal"),
                rows.filter { it.text("name").isNotBlank() }.associate { it.text("id") to it.text("name") }, data.text("owner"),
            )
        }.getOrNull()
    }

    @Synchronized
    fun saveAccount(account: Account?) {
        val edit = login.edit()
        if (account == null || account.pcs.isEmpty()) {
            edit.remove("session")
        } else {
            val data = json(
                "remote" to account.remote, "token" to account.token, "terminal" to account.terminal, "owner" to account.owner,
                "machines" to org.json.JSONArray(account.pcs.map { json("id" to it, "name" to account.names[it]) }),
            )
            edit.putString("session", sealer.seal(data.toString()))
        }
        if (account != null) edit.putString("server", account.remote)
        if (!edit.commit()) throw IOException(tr(R.string.session_not_saved))
    }

    /**
     * O servidor do formulário: o último que o dono digitou ou usou, mesmo que o login não tenha dado certo. O endereço de
     * fábrica, vazio em quem compila sem dizer um, só aparece enquanto não houver nenhum outro.
     */
    var server: String
        get() = login.getString("server", null) ?: machines().firstOrNull { it.remote.isNotEmpty() }?.remote ?: BuildConfig.DEFAULT_SERVER
        set(value) = login.edit().putString("server", value.trim()).apply()

    /** Guarda o servidor só se o dono ainda não usou nenhum. */
    fun suggest(server: String) {
        if (server.isNotEmpty() && !login.contains("server")) this.server = server
    }

    companion object {
        /** Quantos aparelhos em espera já foram aprovados nesta execução: as telas abertas releem as máquinas a cada um. */
        val approved = MutableStateFlow(0)

        /** Endereço base sem barra final. Só HTTPS; HTTP em loopback existe apenas nos builds de depuração. */
        fun endpoint(value: String?): String {
            val clean = value?.trim().orEmpty()
            if (clean.isEmpty()) return ""
            val uri = runCatching { URI(if ("://" in clean) clean else "https://$clean") }.getOrNull()
            val loopback = BuildConfig.DEBUG && uri?.scheme == "http" && uri.host in setOf("localhost", "127.0.0.1")
            if (uri?.host.isNullOrEmpty() || uri.scheme != "https" && !loopback || uri.userInfo != null || uri.query != null || uri.fragment != null) {
                throw Failure(400, tr(R.string.need_https))
            }
            return uri.toString().trimEnd('/')
        }
    }
}
