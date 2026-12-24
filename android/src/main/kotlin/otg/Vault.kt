package otg

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import otg.project.BuildConfig

/** Um PC que este aparelho alcança, com a credencial dele. */
data class Machine(
    val id: String,
    val name: String,
    val remote: String = "",
    val local: String = "",
    val pin: String = "",
    val token: String = "",
    /** Alcançado pelo celular pareado (só no relógio). */
    val viaPhone: Boolean = false,
    /** Usa a sessão de 8 horas da senha, porque o PC ainda não emitiu credencial própria. */
    val account: Boolean = false,
) {
    val route get() = if (remote.isEmpty()) "" else "$remote/pc/$id"

    override fun toString() = "Machine($id)"
}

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

    /** Sessão da senha: vale 8 horas no servidor e só serve de ponte até cada PC emitir a credencial própria. */
    data class Account(val remote: String, val token: String, val pcs: List<String>, val terminal: Boolean)

    fun machines(): List<Machine> {
        val result = saved.all.values.mapNotNull { value ->
            runCatching {
                val data = JSONObject(sealer.open(value.toString()))
                Machine(
                    data.getString("id"), data.getString("name"), data.getString("remote"), data.getString("local"),
                    data.getString("pin"), data.getString("token"), data.optBoolean("viaPhone"),
                )
            }.getOrNull()
        }.toMutableList()
        account()?.let { session ->
            for (id in session.pcs) {
                if (result.any { it.id == id && !it.viaPhone }) continue
                result.removeAll { it.id == id }
                result += Machine(id, id, session.remote, token = session.token, account = true)
            }
        }
        return result.sortedBy { it.name.lowercase() }
    }

    fun machine(id: String): Machine? = machines().firstOrNull { it.id == id }

    @Synchronized
    fun save(machine: Machine) {
        val data = json(
            "id" to machine.id, "name" to machine.name, "remote" to machine.remote, "local" to machine.local,
            "pin" to machine.pin, "token" to machine.token, "viaPhone" to machine.viaPhone,
        )
        if (!saved.edit().putString(machine.id, sealer.seal(data.toString())).commit()) throw IOException("Não foi possível salvar o pareamento.")
    }

    fun forget(id: String) {
        saved.edit().remove(id).commit()
        account()?.let { session -> if (id in session.pcs) saveAccount(session.copy(pcs = session.pcs - id)) }
    }

    fun account(): Account? = login.getString("session", null)?.let { sealed ->
        runCatching {
            val data = JSONObject(sealer.open(sealed))
            Account(
                data.getString("remote"), data.getString("token"),
                data.getJSONArray("machines").objects().map { it.getString("id") }.filter { ID.matches(it) }, data.optBoolean("terminal"),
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
                "remote" to account.remote, "token" to account.token, "terminal" to account.terminal,
                "machines" to org.json.JSONArray(account.pcs.map { json("id" to it) }),
            )
            edit.putString("session", sealer.seal(data.toString()))
        }
        if (account != null) edit.putString("server", account.remote)
        if (!edit.commit()) throw IOException("Não foi possível salvar a sessão.")
    }

    /** O último servidor usado: o do login ou o de um PC pareado. */
    val server: String get() = login.getString("server", null) ?: machines().firstOrNull { it.remote.isNotEmpty() }?.remote ?: DEFAULT_SERVER

    companion object {
        const val DEFAULT_SERVER = "https://projetos.gustavolara.pro"

        /** Endereço base sem barra final. Só HTTPS; HTTP em loopback existe apenas nos builds de depuração. */
        fun endpoint(value: String?): String {
            val clean = value?.trim().orEmpty()
            if (clean.isEmpty()) return ""
            val uri = runCatching { URI(if ("://" in clean) clean else "https://$clean") }.getOrNull()
            val loopback = BuildConfig.DEBUG && uri?.scheme == "http" && uri.host in setOf("localhost", "127.0.0.1")
            if (uri?.host.isNullOrEmpty() || uri.scheme != "https" && !loopback || uri.userInfo != null || uri.query != null || uri.fragment != null) {
                throw Failure(400, "Use um endereço HTTPS válido.")
            }
            return uri.toString().trimEnd('/')
        }
    }
}
