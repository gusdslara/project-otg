package otg

import android.net.Uri

/** Onde o console está publicado. Tudo o que a WebView pode fazer é medido contra este endereço. */
class Origin(val base: String, val pin: String = "") {
    private val uri: Uri = Uri.parse(base)

    /** No formato das regras de origem do WebView: esquema, host e porta. */
    val rule: String = uri.scheme + "://" + uri.encodedAuthority

    private val path = uri.encodedPath.orEmpty().trimEnd('/')

    // Na rede local o endereço da máquina muda com o roteador; quem o identifica é o certificado.
    override fun equals(other: Any?) = other is Origin && pin.equals(other.pin, true) && (pin.isNotEmpty() || base == other.base)

    override fun hashCode() = if (pin.isNotEmpty()) pin.lowercase().hashCode() else base.hashCode()

    fun prefix(machine: Machine) = if (machine.remote.isEmpty()) path else path + "/pc/" + machine.id

    fun page(hash: String?) = "$base/?app=android" + (hash ?: "")

    fun contains(target: Uri?): Boolean = target != null && same(target)

    private fun same(target: Uri): Boolean {
        fun port(value: Uri) = if (value.port != -1) value.port else if (value.scheme == "https") 443 else 80
        return target.scheme.equals(uri.scheme, true) && target.host.equals(uri.host, true) && port(target) == port(uri) && target.userInfo == null
    }

    companion object {
        /** Um endereço por servidor. Máquinas pareadas só pela rede local abrem o console da própria máquina. */
        fun all(machines: List<Machine>): List<Origin> = machines.filter { !it.viaPhone }
            .map { if (it.remote.isNotEmpty()) Origin(it.remote) else Origin(Api.lan[it.id] ?: it.local, it.pin) }
            .filter { it.base.isNotEmpty() }.distinct()

        fun of(machine: Machine) = all(listOf(machine)).firstOrNull()
    }
}
