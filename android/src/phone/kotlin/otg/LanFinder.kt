package otg

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import java.net.Inet6Address

/** Procura as máquinas pareadas na rede local enquanto o app está aberto. O certificado fixado no pareamento é que as identifica. */
class LanFinder(context: Context) {
    private val nsd = context.getSystemService(NsdManager::class.java)
    private val vault = Otg.api(context).vault
    private var listener: NsdManager.DiscoveryListener? = null

    fun start() {
        if (listener != null || vault.machines().none { it.pin.isNotEmpty() }) return
        val next = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(type: String) = Unit

            override fun onDiscoveryStopped(type: String) = Unit

            override fun onStartDiscoveryFailed(type: String, code: Int) {
                listener = null
            }

            override fun onStopDiscoveryFailed(type: String, code: Int) = Unit

            override fun onServiceLost(service: NsdServiceInfo) {
                Api.lan.remove(service.serviceName)
            }

            override fun onServiceFound(service: NsdServiceInfo) {
                runCatching { resolve(service) }
            }
        }
        listener = next
        runCatching { nsd.discoverServices("_projectotg._tcp.", NsdManager.PROTOCOL_DNS_SD, next) }.onFailure { listener = null }
    }

    @Suppress("DEPRECATION")
    private fun resolve(service: NsdServiceInfo) = nsd.resolveService(service, object : NsdManager.ResolveListener {
        override fun onResolveFailed(info: NsdServiceInfo, code: Int) = Unit

        override fun onServiceResolved(info: NsdServiceInfo) {
            val address = info.host ?: return
            val ip = address.hostAddress?.takeIf { '%' !in it } ?: return
            Api.lan[info.serviceName] = "https://" + (if (address is Inet6Address) "[$ip]" else ip) + ":" + info.port
        }
    })

    fun stop() {
        listener?.let { runCatching { nsd.stopServiceDiscovery(it) } }
        listener = null
    }
}
