package otg

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.view.WindowManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import androidx.core.content.edit
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import otg.project.R
import java.io.File

/** Tela única do telefone: entrada, console web, ajustes do aparelho e bloqueio. */
class OtgActivity : ComponentActivity() {
    enum class Screen { LOGIN, ALERTS, CONSOLE, SETTINGS }

    enum class Page { LOADING, READY, OFFLINE }

    var screen by mutableStateOf(Screen.LOGIN)
        private set
    var page by mutableStateOf(Page.LOADING)
        private set
    var console by mutableStateOf<Console?>(null)
        private set
    var locked by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
    var route by mutableStateOf("")
        private set

    /** Convite de pareamento recebido por link ou QR, à espera de confirmação. */
    var invite by mutableStateOf<Uri?>(null)
    val machines = mutableStateListOf<Machine>()
    val refused = mutableStateListOf<String>()
    val snackbar = SnackbarHostState()

    private val api by lazy { Otg.api(this) }
    private val prefs by lazy { getSharedPreferences("app", MODE_PRIVATE) }
    private val lan by lazy { LanFinder(this) }
    private var pendingHash: String? = null
    private var pendingShare: Pair<List<Uri>, String?>? = null
    private var chooser: ValueCallback<Array<Uri>>? = null
    private var captures = emptyList<Uri>()
    private var microphone: PermissionRequest? = null

    private val picker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        val picked = if (result.resultCode != RESULT_OK) {
            emptyList()
        } else {
            val clip = data?.clipData
            when {
                clip != null -> (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
                data?.data != null -> listOfNotNull(data.data)
                // A câmera grava no endereço que demos e não devolve nada.
                else -> captures.filter { size(it) > 0 }
            }
        }
        chooser?.onReceiveValue(picked.filter(::foreign).toTypedArray().ifEmpty { null })
        chooser = null
        captures = emptyList()
    }

    private val audioPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        microphone?.let { if (granted) it.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else it.deny() }
        microphone = null
        if (!granted) say("Sem acesso ao microfone. Libere nas permissões do app para gravar.")
    }

    private val noticePermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!granted) say("As notificações do Project OTG estão bloqueadas no Android.")
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        enableEdgeToEdge()
        AlertCenter.channels(this)
        File(cacheDir, "captures").listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 86_400_000 }?.forEach { it.delete() }
        locked = lockEnabled && !recentlyUnlocked()
        protect()
        reload()
        screen = if (machines.isEmpty()) Screen.LOGIN else Screen.CONSOLE
        if (state == null) receive(intent)
        onBackPressedDispatcher.addCallback(this) { back() }
        setContent { PhoneApp(this@OtgActivity) }
        if (screen == Screen.CONSOLE && !locked) show()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        receive(intent)
        if (!locked) deliver()
    }

    override fun onStart() {
        super.onStart()
        if (lockEnabled && !recentlyUnlocked()) locked = true
        if (locked && !prompting && SystemClock.elapsedRealtime() - dismissed > 1500) unlock()
        lan.start()
    }

    override fun onResume() {
        super.onResume()
        AlertCenter.visible = !locked
        console?.view?.onResume()
        lifecycleScope.launch {
            val added = withContext(Dispatchers.IO) { runCatching { Enrollment(api, Peer.deviceName).complete().added }.getOrDefault(emptyList()) }
            if (added.isNotEmpty()) changed("Agora com acesso próprio: " + added.joinToString())
            LiveService.sync(this@OtgActivity)
        }
    }

    override fun onPause() {
        AlertCenter.visible = false
        console?.view?.onPause()
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        if (!locked) lastSeen = SystemClock.elapsedRealtime()
        lan.stop()
    }

    override fun onDestroy() {
        chooser?.onReceiveValue(null)
        console?.destroy()
        super.onDestroy()
    }

    override fun onConfigurationChanged(config: Configuration) {
        super.onConfigurationChanged(config)
        // A WebView lê claro/escuro do tema da Activity, que precisa ser reaplicado.
        setTheme(R.style.Theme_Otg)
        enableEdgeToEdge()
        window.setBackgroundDrawableResource(R.color.otg_background)
        console?.view?.setBackgroundColor(getColor(R.color.otg_background))
        console?.update()
    }

    // ---------- Bloqueio ----------

    val deviceSecure get() = getSystemService(android.app.KeyguardManager::class.java).isDeviceSecure

    /** Ligado de fábrica, como na versão 0.1, quando o aparelho tem PIN, senha ou biometria. */
    var lockEnabled: Boolean
        get() = deviceSecure && prefs.getBoolean("lock", true)
        set(value) {
            prefs.edit { putBoolean("lock", value) }
            protect()
        }

    private fun recentlyUnlocked() = lastSeen != 0L && SystemClock.elapsedRealtime() - lastSeen < TOLERANCE

    private fun protect() = if (lockEnabled) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)

    private var prompting = false
    private var dismissed = 0L

    fun unlock() {
        prompting = true
        val prompt = android.hardware.biometrics.BiometricPrompt.Builder(this).setTitle("Project OTG").setSubtitle("Desbloqueie para controlar seus PCs")
            .setAllowedAuthenticators(
                android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK or
                    android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL,
            ).build()
        prompt.authenticate(
            CancellationSignal(), mainExecutor,
            object : android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: android.hardware.biometrics.BiometricPrompt.AuthenticationResult) {
                    prompting = false
                    lastSeen = SystemClock.elapsedRealtime()
                    locked = false
                    AlertCenter.visible = true
                    if (screen == Screen.CONSOLE && console == null) show() else deliver()
                }

                override fun onAuthenticationError(code: Int, message: CharSequence) {
                    prompting = false
                    dismissed = SystemClock.elapsedRealtime()
                }
            },
        )
    }

    // ---------- Entrada ----------

    private fun reload() {
        machines.clear()
        machines += api.vault.machines().filter { !it.viaPhone }
        refused.clear()
        refused += machines.filter { AlertCenter.isRefused(this, it.id) }.map { it.id }
    }

    val server get() = api.vault.server
    val waiting get() = machines.filter { it.account }

    private fun work(task: () -> String?, done: (String?) -> Unit) {
        busy = true
        error = null
        lifecycleScope.launch {
            try {
                val message = withContext(Dispatchers.IO) { task() }
                done(message)
            } catch (failure: Failure) {
                error = failure.message
            } catch (_: Exception) {
                error = "Não foi possível concluir. Tente de novo."
            } finally {
                busy = false
            }
        }
    }

    fun login(address: String, password: String, terminal: Boolean) = work({
        val result = Enrollment(api, Peer.deviceName).login(address, password, terminal, renew = refused.toSet())
        if (result.waiting.isEmpty()) null else "Desligado agora: ${result.waiting.joinToString()}. Entra sozinho quando ligar."
    }) { entered(it) }

    fun pair(link: Uri) = work({ api.pair(link, Peer.deviceName).name + " pareado" }) {
        invite = null
        entered(it)
    }

    private fun entered(message: String?) {
        for (id in refused.toList()) AlertCenter.forget(this, id)
        AlertCenter.forget(this, "conta")
        changed(message)
        screen = if (prefs.getBoolean("alertsAsked", false) || AlertCenter.enabled(this)) Screen.CONSOLE else Screen.ALERTS
        if (screen == Screen.CONSOLE) show()
    }

    /** As credenciais mudaram: serviço, console e telas passam a usar as novas. */
    private fun changed(message: String? = null) {
        reload()
        LiveService.sync(this)
        Peer.publish(this, AlertCenter.counts(this))
        console?.update()
        message?.let(::say)
    }

    fun remove(machine: Machine) = work({
        // Sem rede a credencial some só daqui; o aviso explica como revogar no PC.
        val revoked = machine.account || runCatching { api.post(machine, "/v1/revoke", json()) }.isSuccess
        api.vault.forget(machine.id)
        AlertCenter.forget(this, machine.id)
        if (revoked) "${machine.name} removido" else "${machine.name} removido só deste aparelho: o PC não respondeu para revogar o acesso."
    }) { message ->
        changed(message)
        if (machines.isEmpty()) {
            android.webkit.WebStorage.getInstance().deleteAllData()
            console?.view?.clearCache(true)
            console?.destroy()
            console = null
            screen = Screen.LOGIN
        } else if (console?.origin !in Origin.all(machines)) {
            show()
        }
    }

    fun alerts(enabled: Boolean, live: Boolean) {
        prefs.edit { putBoolean("alertsAsked", true) }
        AlertCenter.configure(this, enabled, live)
        if (enabled && Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            noticePermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    // ---------- Navegação ----------

    fun openLogin() {
        error = null
        screen = Screen.LOGIN
    }

    fun openSettings() {
        screen = Screen.SETTINGS
    }

    fun openConsole() {
        screen = Screen.CONSOLE
        if (console == null) show()
    }

    /** Abre o console do servidor certo, no endereço pedido. */
    fun show(origin: Origin? = null) {
        val target = origin ?: console?.origin?.takeIf { it in Origin.all(machines) } ?: Origin.all(machines).firstOrNull() ?: return
        screen = Screen.CONSOLE
        console?.destroy()
        page = Page.LOADING
        console = Console(this, target).also { it.load(pendingHash) }
        pendingHash = null
        deliver()
    }

    fun retry() {
        page = Page.LOADING
        console?.load(route.ifEmpty { null }) ?: show()
    }

    private fun back() {
        when {
            locked -> moveTaskToBack(true)
            screen == Screen.SETTINGS -> openConsole()
            screen == Screen.LOGIN && machines.isNotEmpty() -> openConsole()
            screen == Screen.CONSOLE && page == Page.READY -> console?.back { leave() } ?: leave()
            else -> leave()
        }
    }

    fun leave() {
        moveTaskToBack(true)
    }

    private fun receive(intent: Intent) {
        when (intent.action) {
            Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
                val files = if (intent.action == Intent.ACTION_SEND) {
                    listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
                } else {
                    IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
                }
                val safe = files.filter(::foreign)
                val text = listOfNotNull(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getStringExtra(Intent.EXTRA_TEXT)).distinct().joinToString("\n").ifBlank { null }
                if (safe.size > 10) say("Cada mensagem aceita até 10 arquivos: os demais ficaram de fora.")
                if (safe.isNotEmpty() || text != null) pendingShare = safe.take(10) to text
                if (machines.isEmpty()) say("Entre primeiro; o que você compartilhou fica guardado.")
            }
            Intent.ACTION_VIEW -> {
                val link = intent.data ?: return
                val hash = Links.hash(link.scheme, link.host, link.pathSegments)
                when {
                    hash != null -> {
                        pendingHash = hash
                        // A conversa pode estar em outro servidor que não o aberto agora.
                        if (link.host == "session" || link.scheme == "otg-session") {
                            val target = machines.firstOrNull { it.id == link.pathSegments[0] }?.let(Origin::of)
                            if (target != null && console != null && console?.origin != target && !locked) return show(target)
                        }
                        if (machines.isNotEmpty()) screen = Screen.CONSOLE
                    }
                    link.scheme != "otg" -> Unit
                    link.host == "pair" -> invite = link
                    link.host == "settings" -> screen = Screen.SETTINGS
                    link.host == "login" -> openLogin()
                }
            }
        }
        // Voltar pela lista de recentes não pode repetir o compartilhamento.
        intent.action = Intent.ACTION_MAIN
        intent.data = null
    }

    private fun deliver() {
        if (machines.isEmpty() || locked) return
        val open = console ?: return
        pendingHash?.let(open::open)
        pendingHash = null
        pendingShare?.let { (files, text) ->
            screen = Screen.CONSOLE
            open.share(files, text)
        }
        pendingShare = null
    }

    // ---------- Chamadas do console ----------

    fun route(hash: String) {
        route = hash
    }

    fun loaded() {
        page = Page.READY
    }

    fun offline() {
        page = Page.OFFLINE
    }

    fun crashed() {
        console?.view?.destroy()
        console = null
        show()
        say("O console foi reiniciado.")
    }

    /** O console recebeu 401. Confere antes de incomodar: pode ter sido uma falha passageira. */
    fun expired(pc: String) {
        val machine = machines.firstOrNull { it.id == pc } ?: return
        lifecycleScope.launch {
            if (withContext(Dispatchers.IO) { runCatching { api.authorized(machine) }.getOrDefault(true) }) return@launch
            AlertCenter.refused(this@OtgActivity, machine)
            if (pc !in refused) refused += pc
        }
    }

    fun external(url: String) {
        val uri = Uri.parse(url)
        if (uri.scheme?.lowercase() !in setOf("https", "http", "mailto", "tel")) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: ActivityNotFoundException) {
            say("Nenhum app abre este endereço.")
        }
    }

    fun say(text: String, action: String? = null, click: () -> Unit = {}) {
        lifecycleScope.launch {
            snackbar.currentSnackbarData?.dismiss()
            if (snackbar.showSnackbar(text, action, withDismissAction = action == null, duration = SnackbarDuration.Long) == SnackbarResult.ActionPerformed) click()
        }
    }

    fun microphone(request: PermissionRequest) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        } else {
            microphone?.deny()
            microphone = request
            audioPermission.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    fun microphoneCanceled(request: PermissionRequest) {
        if (microphone == request) microphone = null
    }

    fun pick(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
        chooser?.onReceiveValue(null)
        chooser = callback
        val types = params.acceptTypes.flatMap { it.split(",") }.map { it.trim() }.filter { "/" in it }
        val intent = if (params.isCaptureEnabled) {
            val photo = types.isEmpty() || types.any { it.startsWith("image/") }
            val video = types.any { it.startsWith("video/") }
            val shots = listOfNotNull(if (photo) capture(MediaStore.ACTION_IMAGE_CAPTURE, "foto", "jpg") else null, if (video) capture(MediaStore.ACTION_VIDEO_CAPTURE, "video", "mp4") else null)
            if (shots.size == 1) {
                shots[0]
            } else {
                Intent.createChooser(shots[0], "Foto ou vídeo").putExtra(Intent.EXTRA_INITIAL_INTENTS, shots.drop(1).toTypedArray())
            }
        } else {
            Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(types.singleOrNull() ?: "*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
                .apply { if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray()) }
        }
        try {
            picker.launch(intent)
        } catch (_: ActivityNotFoundException) {
            chooser = null
            callback.onReceiveValue(null)
            say(if (params.isCaptureEnabled) "Nenhum app de câmera disponível." else "Nenhum app de arquivos disponível.")
        }
        return true
    }

    /** O app de câmera grava em um arquivo nosso; por isso este app não precisa da permissão de câmera. */
    private fun capture(action: String, prefix: String, extension: String): Intent {
        val folder = File(cacheDir, "captures").apply { mkdirs() }
        val name = prefix + "-" + java.text.SimpleDateFormat("yyyyMMdd-HHmmss", java.util.Locale.ROOT).format(java.util.Date())
        val uri = FileProvider.getUriForFile(this, "$packageName.files", File(folder, "$name.$extension"))
        captures = captures + uri
        val flags = Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION
        for (camera in packageManager.queryIntentActivities(Intent(action), 0)) grantUriPermission(camera.activityInfo.packageName, uri, flags)
        return Intent(action).putExtra(MediaStore.EXTRA_OUTPUT, uri).addFlags(flags).apply { clipData = android.content.ClipData.newRawUri(null, uri) }
    }

    /**
     * Só aceita conteúdo oferecido por outro app. Um file:// ou um endereço do nosso próprio provedor permitiria que
     * qualquer app nos fizesse enviar os arquivos privados do Project OTG.
     */
    private fun foreign(uri: Uri): Boolean =
        uri.scheme == "content" && (uri in captures || uri.authority?.substringAfterLast('@')?.startsWith(packageName) == false)

    fun describe(uri: Uri): Pair<String, String> {
        val mime = contentResolver.getType(uri) ?: "application/octet-stream"
        val name = runCatching {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
        }.getOrNull()
        return (name ?: "arquivo." + (android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "bin")) to mime
    }

    private fun size(uri: Uri) = runCatching { contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize } }.getOrNull() ?: 0L

    fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    private companion object {
        const val TOLERANCE = 5 * 60_000L

        /** Quando o app saiu da frente. Vive só no processo: abrir do zero sempre pede o desbloqueio. */
        var lastSeen = 0L
    }
}
