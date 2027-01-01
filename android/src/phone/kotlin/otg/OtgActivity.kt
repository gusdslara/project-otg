package otg

import android.Manifest
import android.annotation.SuppressLint
import android.app.UiModeManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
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
import androidx.lifecycle.withStarted
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import otg.project.R
import java.io.File

/** Tela única do telefone: entrada, console web, ajustes do aparelho e bloqueio. */
// O lint olha a versão de uma biblioteca de Fragment que vem de carona; esta Activity não usa Fragment.
@SuppressLint("InvalidFragmentVersionForActivityResult")
class OtgActivity : ComponentActivity() {
    enum class Screen { LOGIN, ALERTS, CONSOLE, SETTINGS }

    enum class Page { LOADING, READY, OFFLINE }

    var screen by mutableStateOf(Screen.LOGIN)
        private set
    var page by mutableStateOf(Page.LOADING)
        private set
    var console by mutableStateOf<Console?>(null)
        private set
    /** O que impediu o console de abrir, para a tela sem conexão. */
    var trouble by mutableStateOf("")
        private set

    /** Uma nova tentativa está em curso com a tela sem conexão ainda visível. */
    var trying by mutableStateOf(false)
        private set
    var locked by mutableStateOf(false)
        private set
    var lockProblem by mutableStateOf<String?>(null)
        private set

    /** Há um relógio pareado e o dono ainda não disse se ele pode usar este telefone. */
    var watch by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
    var route by mutableStateOf("")
        private set

    /** O que o servidor do formulário pede além da senha. */
    var form by mutableStateOf(Enrollment.Asks())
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
    private var pendingShare: Shared? = null
    private var chooser: ValueCallback<Array<Uri>>? = null
    private var captures = emptyList<Uri>()
    private val recorders = mutableSetOf<PermissionRequest>()
    private var onMicrophone: ((Boolean) -> Unit)? = null
    private val voice by lazy { Voice(this, ::withMicrophone) { id, state, text, more -> console?.dictation(id, state, text, more) } }
    private var returning: SignInReturn? = null
    private var retrying: Job? = null
    private var pause = FIRST_RETRY
    private val crashes = ArrayDeque<Long>()

    private val networks = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = runOnUiThread { if (page == Page.OFFLINE && !trying) retry() }
    }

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
        onMicrophone?.invoke(granted)
        onMicrophone = null
        if (!granted) say(tr(R.string.microphone_denied), tr(R.string.open_settings)) { system(Settings.ACTION_APPLICATION_DETAILS_SETTINGS) }
    }

    /** O pedido de notificar sumiu sem resposta: um link abriu o app por cima dele. */
    private var unanswered = false
    private val noticePermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { answer ->
        unanswered = answer.isEmpty()
        // O que já esperava resposta ainda não tinha como aparecer.
        if (answer.values.any { it }) AlertCenter.restore(this) else if (!unanswered) say(tr(R.string.notices_blocked), tr(R.string.open_settings), ::openNotices)
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        enableEdgeToEdge()
        AlertCenter.channels(this)
        File(cacheDir, "captures").listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 86_400_000 }?.forEach { it.delete() }
        // Aberto pelo dono, pede o desbloqueio, mesmo com o serviço de avisos mantendo o processo vivo. Recriado pelo sistema, não.
        if (state == null) opened = false
        reload()
        // Antes do primeiro login não há o que proteger: a senha vem primeiro.
        locked = lockEnabled && !opened && machines.isNotEmpty()
        opened = !locked
        protect()
        screen = if (machines.isEmpty()) Screen.LOGIN else landing()
        // Recriada pelo sistema, volta para onde estava; o pedido que a abriu da primeira vez já foi atendido.
        if (state == null) receive(intent) else pendingHash = state.getString(ROUTE)
        lifecycleScope.launch { AlertCenter.refusals.collect { mark() } }
        // Quem aprova é um administrador, em outro lugar: só a primeira resposta aceita conta que já valeu.
        lifecycleScope.launch { Vault.approved.collect { reload() } }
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

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        state.putString(ROUTE, (pendingHash ?: route).ifEmpty { null })
    }

    override fun onStart() {
        super.onStart()
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(networks)
        // Sem PIN no aparelho não há mais com o que desbloquear.
        if (locked && !lockEnabled) unlocked()
        if (locked && !prompting && SystemClock.elapsedRealtime() - dismissed > 1500) unlock()
        lan.start()
    }

    override fun onResume() {
        super.onResume()
        AlertCenter.visible = !locked
        if (unanswered) askNotices()
        console?.view?.onResume()
        // O componente que mostra páginas pode ter sido atualizado enquanto o app esperava.
        if (screen == Screen.CONSOLE && console == null && !locked) show()
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { AlertCenter.complete(this@OtgActivity, api) }.getOrNull() }
            if (result?.changed == true) changed(result.added.takeIf { it.isNotEmpty() }?.let { tr(R.string.own_access, it.joinToString()) })
            LiveService.sync(this@OtgActivity)
            findWatch()
        }
    }

    override fun onPause() {
        AlertCenter.visible = false
        console?.view?.onPause()
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        voice.close()
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(networks)
        lan.stop()
    }

    override fun onDestroy() {
        chooser?.onReceiveValue(null)
        returning?.close()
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

    /** Depois da primeira senha, enquanto o dono não escolheu: abrir só com a impressão digital? */
    var offering by mutableStateOf(false)
        private set

    fun answer(fingerprint: Boolean) {
        offering = false
        lockEnabled = fingerprint
    }

    /** Sem resposta o bloqueio segue ligado, como vem de fábrica, e a pergunta volta no próximo login. */
    fun later() {
        offering = false
    }

    /** O bloqueio esconde a miniatura em Recentes (Android 13+). A captura de tela fica sempre livre: é com ela que se mostra a tela à IA. */
    private fun protect() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(!lockEnabled)
    }

    private var prompting = false
    private var dismissed = 0L

    private fun unlocked() {
        locked = false
        opened = true
        lockProblem = null
        AlertCenter.visible = true
        if (screen == Screen.CONSOLE && console == null) show() else deliver()
    }

    fun unlock() {
        prompting = true
        lockProblem = null
        // O sistema recusar o pedido nunca pode fechar o app: a tela de bloqueio fica e oferece tentar de novo.
        runCatching(::prompt).onFailure {
            prompting = false
            dismissed = SystemClock.elapsedRealtime()
            lockProblem = tr(R.string.unlock_failed)
        }
    }

    private fun prompt() {
        val prompt = android.hardware.biometrics.BiometricPrompt.Builder(this).setTitle("Project OTG").setSubtitle(tr(R.string.unlock_about))
            .setAllowedAuthenticators(
                android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK or
                    android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL,
            ).build()
        prompt.authenticate(
            CancellationSignal(), mainExecutor,
            object : android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: android.hardware.biometrics.BiometricPrompt.AuthenticationResult) {
                    prompting = false
                    unlocked()
                }

                override fun onAuthenticationError(code: Int, message: CharSequence) {
                    prompting = false
                    dismissed = SystemClock.elapsedRealtime()
                    val gaveUp = code == android.hardware.biometrics.BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED ||
                        code == android.hardware.biometrics.BiometricPrompt.BIOMETRIC_ERROR_CANCELED
                    lockProblem = message.toString().takeIf { it.isNotBlank() && !gaveUp }
                }
            },
        )
    }

    // ---------- Entrada ----------

    private fun reload() {
        machines.clear()
        machines += api.vault.machines().filter { !it.viaPhone }
        mark()
    }

    /** Quais máquinas recusaram a credencial, segundo o serviço de avisos ou o próprio console. */
    private fun mark() {
        refused.clear()
        refused += machines.filter { AlertCenter.isRefused(this, if (it.account) "conta" else it.id) }.map { it.id }
        narrow = machines.forBoard().firstOrNull()?.takeIf { it.limited && prefs.getBoolean("boardHint", true) }?.name
    }

    var server: String
        get() = api.vault.server
        set(value) {
            api.vault.server = value
        }

    /** Por que é preciso entrar de novo, ou nulo quando nenhuma máquina recusou este aparelho. */
    val refusal: String? get() {
        val gone = machines.filter { it.id in refused }
        return when {
            gone.isEmpty() -> null
            gone.any { it.account } -> Api.EXPIRED
            else -> tr(R.string.access_ended, gone.joinToString { it.name })
        }
    }

    /** A máquina a que o quadro se limita, quando este aparelho entrou só com código. Nulo também depois de o dono dispensar o aviso. */
    var narrow by mutableStateOf<String?>(null)
        private set

    fun dismissNarrow() {
        prefs.edit { putBoolean("boardHint", false) }
        narrow = null
    }

    val waiting get() = machines.filter { it.account }

    private fun work(task: () -> String?, failed: () -> Unit = {}, done: (String?) -> Unit) {
        busy = true
        error = null
        lifecycleScope.launch {
            try {
                val message = withContext(Dispatchers.IO) { task() }
                done(message)
            } catch (failure: Failure) {
                error = failure.message
                failed()
            } catch (_: Exception) {
                error = tr(R.string.failed_try_again)
                failed()
            } finally {
                busy = false
            }
        }
    }

    /** Confere o que o servidor pede. O campo do código, que só aparece depois da senha certa, continua. */
    suspend fun look(address: String) {
        val asks = withContext(Dispatchers.IO) { Enrollment(api, Peer.deviceName).asks(address) }
        form = asks.keeping(form)
    }

    /** O servidor ou o e-mail do formulário mudou: o código pedido para outros não vale. */
    fun typed(address: String, email: String) {
        form = form.of(address, email)
    }

    /** O formulário saiu da tela e a senha com ele: o servidor pede o código de novo se for o caso. */
    fun forgetCode() {
        form = form.forget()
    }

    /** `refused` recebe se vale a pena guardar a senha digitada: falta só o e-mail ou o código. */
    fun login(address: String, password: String, terminal: Boolean, email: String = "", code: String = "", refused: (keep: Boolean) -> Unit = {}) {
        var more = false
        work({
            val renew = this.refused.toSet()
            val result = try {
                Enrollment(api, Peer.deviceName, ::swapped).login(address, password, terminal, renew, email, code)
            } catch (error: Failure) {
                more = error.needsCode || error.needsEmail
                form = form.after(error, address, email)
                throw error
            }
            if (result.waiting.isEmpty()) null else tr(R.string.waiting_offline, result.waiting.joinToString())
        }, { refused(more) }) {
            form = Enrollment.Asks()
            entered(it)
            offering = deviceSecure && !prefs.contains("lock")
        }
    }

    fun pair(link: Uri) = work({ api.pair(link, Peer.deviceName).let { tr(if (it.kept) R.string.already_here else if (it.machine.pending) R.string.paired_waiting else R.string.paired_name, it.machine.name) } }) {
        invite = null
        entered(it)
    }

    /** Outra pessoa entrou neste servidor: o que a anterior escreveu, leu e deixou aberto não passa para ela. */
    private fun swapped(remote: String, ids: Set<String>) {
        AlertCenter.swapped(this, ids)
        runOnUiThread { wipe(Origin(remote).rule) }
    }

    /** Apaga o que o console guardou. O rascunho sai só do servidor pedido; o resto do armazenamento da página não se separa por servidor. */
    private fun wipe(rule: String?) {
        // Primeiro a página: aberta, ela ainda poderia mandar o rascunho de volta.
        console?.view?.clearCache(true)
        console?.destroy()
        console = null
        route = ""
        android.webkit.WebStorage.getInstance().deleteAllData()
        getSharedPreferences(Console.DRAFTS, MODE_PRIVATE).edit(commit = true) { if (rule == null) clear() else remove(rule) }
    }

    private fun entered(message: String?) {
        reload()
        for (id in refused.toList()) AlertCenter.forget(this, id)
        AlertCenter.forget(this, "conta")
        changed(message)
        screen = landing()
        if (screen == Screen.CONSOLE) show()
        lifecycleScope.launch { findWatch() }
    }

    /**
     * A tela de quem já entrou: a dos avisos até o dono escolher, depois o console. Enquanto ele não escolhe os avisos ficam
     * ligados, para um link, uma queda ou o voltar no meio do caminho não os deixar desligados sem ninguém ter pedido.
     */
    private fun landing(): Screen {
        if (prefs.getBoolean("alertsAsked", AlertCenter.decided(this))) return Screen.CONSOLE
        prefs.edit { putBoolean("alertsAsked", false) }
        if (!AlertCenter.decided(this)) AlertCenter.configure(this, enabled = true, live = true)
        return Screen.ALERTS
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
        // Sem rede a credencial some só daqui; o aviso explica como revogar na máquina.
        val revoked = Enrollment(api, Peer.deviceName).remove(machine)
        AlertCenter.forget(this, machine.id)
        tr(if (revoked) R.string.removed_name else R.string.removed_here_only, machine.name)
    }) { message ->
        changed(message)
        if (machines.isEmpty()) {
            wipe(null)
            theme("system")
            screen = Screen.LOGIN
        } else {
            // Era a última deste servidor: quem entrar nele depois pode ser outra pessoa.
            Origin.of(machine)?.takeIf { it !in Origin.all(machines) }?.let { gone ->
                if (console?.origin == gone) wipe(gone.rule) else getSharedPreferences(Console.DRAFTS, MODE_PRIVATE).edit { remove(gone.rule) }
            }
            if (console?.origin !in Origin.all(machines)) show()
        }
    }

    fun alerts(enabled: Boolean, live: Boolean) {
        prefs.edit { putBoolean("alertsAsked", true) }
        AlertCenter.configure(this, enabled, live)
        askNotices()
    }

    /** A tela de avisos pediu a permissão nesta abertura do app. */
    private var offered = false

    /**
     * A tela de avisos já os mostra ligados. No Android 13 ou mais novo nada aparece sem a permissão, então ela é pedida ao
     * abrir a tela, e não só no Continuar: quem sai dali por um link, pelo voltar ou fechando o app também é avisado.
     */
    fun offerNotices() {
        if (offered) return
        offered = true
        askNotices()
    }

    private fun askNotices() {
        unanswered = false
        if (AlertCenter.enabled(this) && Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            noticePermission.launch(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
        }
    }

    fun openNotices() = system(Settings.ACTION_APP_NOTIFICATION_SETTINGS)

    /** Mostrar ou esconder o conteúdo com o aparelho bloqueado é uma escolha do Android, igual para todos os apps. */
    fun openLockScreen() {
        runCatching { startActivity(Intent("android.settings.NOTIFICATION_SETTINGS")) }.onFailure { system(Settings.ACTION_SETTINGS) }
    }

    /** O Android está mostrando o conteúdo dos avisos com o aparelho bloqueado. Nulo quando ele não conta. */
    fun showsLocked(): Boolean? = runCatching { Settings.Secure.getInt(contentResolver, "lock_screen_allow_private_notifications") != 0 }.getOrNull()

    private fun system(page: String) {
        val intent = Intent(page).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        if (page == Settings.ACTION_APPLICATION_DETAILS_SETTINGS) intent.data = Uri.fromParts("package", packageName, null)
        runCatching { startActivity(intent) }
    }

    private suspend fun findWatch() {
        watch = machines.isNotEmpty() && Peer.undecided(this) && withContext(Dispatchers.IO) { Peer.watches(this@OtgActivity) }.isNotEmpty()
    }

    /** Liga ou desliga o acesso do relógio; a pergunta não volta. */
    fun share(enabled: Boolean) {
        watch = false
        Peer.share(this, enabled)
        if (enabled) say(tr(R.string.watch_allowed))
    }

    // ---------- Navegação ----------

    fun openLogin() {
        error = refusal
        screen = Screen.LOGIN
    }

    fun openSettings() {
        screen = Screen.SETTINGS
    }

    fun openConsole() {
        screen = Screen.CONSOLE
        if (console == null) show() else deliver()
    }

    /** Abre o console do servidor certo, no endereço pedido. */
    fun show(origin: Origin? = null) {
        val target = origin ?: console?.origin?.takeIf { it in Origin.all(machines) } ?: Origin.all(machines).firstOrNull() ?: return
        screen = Screen.CONSOLE
        voice.close()
        console?.destroy()
        console = null
        if (!Console.supported(this)) return
        if (page == Page.OFFLINE) trying = true else page = Page.LOADING
        // Se a página não abrir, a nova tentativa vai para o mesmo lugar.
        route = pendingHash.orEmpty()
        console = Console(this, target).also { it.load(pendingHash) }
        pendingHash = null
        deliver()
    }

    fun retry() {
        retrying?.cancel()
        trying = true
        console?.load(route.ifEmpty { null }) ?: run {
            pendingHash = pendingHash ?: route.ifEmpty { null }
            show()
        }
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
                val shared = Shared.of(intent)
                val safe = shared.files.filter(::foreign)
                if (safe.size > 10) say(tr(R.string.too_many_files))
                if (safe.isNotEmpty() || shared.text != null) pendingShare = Shared(safe.take(10), shared.text)
                if (machines.isEmpty()) say(tr(R.string.sign_in_first))
            }
            Intent.ACTION_VIEW -> {
                val link = intent.data ?: return
                val hash = Links.hash(link.scheme, link.host, link.pathSegments)
                when {
                    hash != null -> {
                        pendingHash = hash
                        // A conversa ou a máquina pode estar em outro servidor que não o aberto agora.
                        if (screen != Screen.ALERTS && (link.host == "session" || link.host == "alerts" || link.scheme == "otg-session")) {
                            val target = machines.firstOrNull { it.id == link.pathSegments[0] }?.let(Origin::of)
                            if (target != null && console != null && console?.origin != target && !locked) return show(target)
                        }
                        // A escolha dos avisos vem antes; o endereço espera e abre logo depois dela.
                        if (machines.isNotEmpty() && screen != Screen.ALERTS) screen = Screen.CONSOLE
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
        if (machines.isEmpty() || locked || screen == Screen.ALERTS) return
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

    /** Claro, escuro ou o do sistema: o que o dono escolheu no console vale para o app inteiro. Antes do Android 12 o app só segue o sistema. */
    fun theme(name: String) {
        if (Build.VERSION.SDK_INT < 31) return
        getSystemService(UiModeManager::class.java).setApplicationNightMode(
            when (name) {
                "dark" -> UiModeManager.MODE_NIGHT_YES
                "light" -> UiModeManager.MODE_NIGHT_NO
                else -> UiModeManager.MODE_NIGHT_AUTO
            },
        )
    }

    fun route(hash: String) {
        route = hash
    }

    fun loaded() {
        retrying?.cancel()
        pause = FIRST_RETRY
        trying = false
        page = Page.READY
    }

    /** O console não abriu. Tenta de novo sozinho, cada vez mais devagar, e na hora em que a rede voltar. */
    fun offline(reason: String) {
        val online = getSystemService(ConnectivityManager::class.java).activeNetwork != null
        trouble = if (online) reason else tr(R.string.phone_offline)
        trying = false
        page = Page.OFFLINE
        retrying?.cancel()
        retrying = lifecycleScope.launch {
            delay(pause)
            pause = (pause * 2).coerceAtMost(LAST_RETRY)
            lifecycle.withStarted { retry() }
        }
    }

    fun crashed() {
        console?.view?.destroy()
        console = null
        pendingHash = pendingHash ?: route.ifEmpty { null }
        val now = SystemClock.elapsedRealtime()
        crashes.removeAll { now - it > 60_000 }
        crashes += now
        if (crashes.size >= 3) return offline(tr(R.string.console_crashing))
        show()
        say(tr(R.string.console_restarted))
    }

    /** O console recebeu 401. Confere antes de incomodar: pode ter sido uma falha passageira. */
    fun expired(pc: String) {
        val machine = machines.firstOrNull { it.id == pc } ?: return
        lifecycleScope.launch {
            if (withContext(Dispatchers.IO) { runCatching { api.authorized(machine) }.getOrDefault(true) }) return@launch
            AlertCenter.refused(this@OtgActivity, machine)
            mark()
            // Nenhuma máquina aceita mais este aparelho: no console não há o que fazer.
            if (screen == Screen.CONSOLE && refused.size == machines.size) openLogin()
        }
    }

    fun external(url: String) {
        val uri = Uri.parse(url)
        if (uri.scheme?.lowercase() !in setOf("https", "http", "mailto", "tel")) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: ActivityNotFoundException) {
            say(tr(R.string.no_app_address))
        }
    }

    /**
     * Página de entrada que no fim volta para um endereço do próprio aparelho: abre por cima do app, na aba do navegador da
     * pessoa, onde as contas dela já estão, e fecha sozinha quando a volta chega.
     */
    fun signIn(url: String) {
        val uri = Uri.parse(url)
        returning?.close()
        returning = SignInReturn.open(uri, SignInReturn.page(tr(R.string.sign_in_done), tr(R.string.sign_in_back))) { address ->
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                console?.returned(address)
                startActivity(Intent(this, OtgActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
            }
        }
        if (uri.scheme != "https") return external(url)
        // O app do próprio site pode se oferecer para abrir o endereço, e nele a entrada não termina: vai direto ao navegador.
        val browser = packageManager.resolveActivity(Intent(Intent.ACTION_VIEW, Uri.parse("http://")).addCategory(Intent.CATEGORY_BROWSABLE), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
        try {
            startActivity(
                Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(browser.takeIf { it != "android" })
                    .putExtras(Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) }),
            )
        } catch (_: ActivityNotFoundException) {
            external(url)
        }
    }

    fun say(text: String, action: String? = null, click: () -> Unit = {}) {
        lifecycleScope.launch {
            snackbar.currentSnackbarData?.dismiss()
            if (snackbar.showSnackbar(text, action, withDismissAction = action == null, duration = SnackbarDuration.Long) == SnackbarResult.ActionPerformed) click()
        }
    }

    fun microphone(request: PermissionRequest) {
        recorders += request
        withMicrophone { granted ->
            // A página pode ter desistido enquanto a permissão era pedida.
            if (recorders.remove(request)) if (granted) request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else request.deny()
        }
    }

    fun microphoneCanceled(request: PermissionRequest) {
        recorders -= request
    }

    private fun withMicrophone(then: (Boolean) -> Unit) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) return then(true)
        val waiting = onMicrophone
        onMicrophone = then
        // Um pedido por vez na tela: quem já esperava desiste, e a resposta serve a quem pediu por último.
        if (waiting != null) waiting(false) else audioPermission.launch(Manifest.permission.RECORD_AUDIO)
    }

    fun dictate(id: String) = voice.start(id)

    fun stopDictation(id: String) = voice.stop(id)

    fun hush() = voice.close()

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
                Intent.createChooser(shots[0], tr(R.string.photo_or_video)).putExtra(Intent.EXTRA_INITIAL_INTENTS, shots.drop(1).toTypedArray())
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
            say(if (params.isCaptureEnabled) tr(R.string.no_camera) else tr(R.string.no_files_app))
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
        const val ROUTE = "route"
        const val FIRST_RETRY = 2_000L
        const val LAST_RETRY = 30_000L

        /** O dono já desbloqueou, e o app não foi fechado desde então. Vive só no processo: abrir do zero sempre pede o desbloqueio. */
        var opened = false
    }
}

/** O que outro app mandou. */
data class Shared(val files: List<Uri>, val text: String?) {
    companion object {
        fun of(intent: Intent) = Shared(
            if (intent.action == Intent.ACTION_SEND) {
                listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            } else {
                IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            },
            // Texto com formatação não chega como String. O assunto costuma repetir o texto.
            listOf(Intent.EXTRA_SUBJECT, Intent.EXTRA_TEXT).mapNotNull { intent.getCharSequenceExtra(it)?.toString()?.trim() }
                .filter { it.isNotEmpty() }.distinct().joinToString("\n").ifEmpty { null },
        )
    }
}
