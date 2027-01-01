package otg

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.ActivityNotFoundException
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.net.http.SslError
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.ViewGroup
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.content.edit
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import otg.project.BuildConfig
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import otg.project.R

/** O console web dentro do app. Só a origem configurada carrega aqui e só ela enxerga a ponte. */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class Console(private val activity: OtgActivity, val origin: Origin) {
    val view = WebView(activity).apply {
        // Sem isto a altura entra como "do tamanho do conteúdo" e, para a página, 100dvh vale zero.
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    }
    private var script: ScriptHandler? = null
    private var proxy: JavaScriptReplyProxy? = null
    private val queue = ArrayDeque<JSONObject>()
    private val shared = ConcurrentHashMap<String, Shared>()
    private val files = Executors.newSingleThreadExecutor()
    private val saving = HashMap<String, Saving>()
    private var session = ""
    private var failed = false

    /** Cópia do que estava sendo escrito, para a página que abrir depois de o sistema encerrar o app. */
    private val drafts = activity.getSharedPreferences(DRAFTS, Context.MODE_PRIVATE)
    private val kept get() = drafts.getString(origin.rule, null) ?: "{}"

    /** A página já abriu inteira: daí em diante um arquivo que falte é problema dela, não do endereço. */
    private var opened = false

    private class Shared(val uri: Uri, val mime: String)

    private class Saving(val uri: Uri, val stream: OutputStream, val name: String, val mime: String, var left: Long)

    init {
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
            setSupportMultipleWindows(false)
            setSupportZoom(false)
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        view.setBackgroundColor(activity.getColor(otg.project.R.color.otg_background))
        view.webViewClient = Client()
        view.webChromeClient = Chrome()
        view.setDownloadListener { url, _, _, _, _ -> if (!url.startsWith("blob:")) activity.external(url) }
        ServiceWorkerController.getInstance().setServiceWorkerClient(object : ServiceWorkerClient() {
            override fun shouldInterceptRequest(request: WebResourceRequest) = attachment(request.url)
        })
        WebViewCompat.addWebMessageListener(view, "OtgPort", setOf(origin.rule)) { _, message, source, main, reply ->
            // Roda na thread principal: um recado que não é JSON, de qualquer script da página, não pode derrubar o app.
            if (main && origin.contains(source)) message.data?.let { text -> runCatching { JSONObject(text) }.getOrNull()?.let { receive(it, reply) } }
        }
    }

    fun load(hash: String?) {
        failed = false
        opened = false
        inject()
        proxy = null
        view.loadUrl(origin.page(hash))
    }

    /** Credenciais mudaram: atualiza a ponte e, se o console não souber trocar em uso, recarrega. */
    fun update() {
        val next = describe()
        if (next == session) return
        fun pcs(text: String) = JSONObject(text.ifEmpty { "{}" }).text("pcs")
        val same = pcs(session) == pcs(next)
        inject()
        if (proxy != null) post(json("t" to "session", "value" to next, "reload" to !same))
    }

    /** O tema entra em `session()` e também no prefers-color-scheme da página. */
    private fun describe(): String {
        val pcs = Otg.api(activity).vault.machines().filter { Origin.of(it) == origin }.sortedBy { it.limited }.map {
            json("id" to it.id, "name" to it.name, "prefix" to origin.prefix(it), "token" to it.token)
        }
        val night = activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        return json("pcs" to JSONArray(pcs), "theme" to if (night) "dark" else "light").toString()
    }

    private fun inject() {
        session = describe()
        val source = activity.assets.open("otg-native.js").bufferedReader().use { it.readText() }
        script?.remove()
        // JSON dentro de aspas JSON: o texto das credenciais nunca vira código.
        script = WebViewCompat.addDocumentStartJavaScript(view, source.replace("__TEXTS__", texts()).replace("__SESSION__", JSONObject.quote(session)).replace("__KEPT__", JSONObject.quote(kept)), setOf(origin.rule))
    }

    /** O que a ponte diz à pessoa, no idioma do aparelho. */
    private fun texts() = json(
        "refused" to tr(R.string.share_refused), "notTaken" to tr(R.string.share_not_taken), "notSaved" to tr(R.string.save_failed), "file" to tr(R.string.file),
    ).toString()

    private fun post(message: JSONObject) {
        proxy?.postMessage(message.toString()) ?: queue.addLast(message)
    }

    fun open(hash: String) = post(json("t" to "open", "hash" to hash))

    /** Só interessa à página que pediu: sem ela por perto, não fica guardado. */
    fun dictation(id: String, state: Dictation.State, text: String, more: Voice.More) {
        val value = json("id" to id, "state" to state.id, "text" to text, "steady" to true, "settled" to more.settled)
        more.ended?.let { value.put("ended", it.id) }
        if (more.why.isNotEmpty()) value.put("why", more.why)
        proxy?.postMessage(json("t" to "dictation", "value" to value).toString())
    }

    /** O endereço para onde a página de entrada voltou. */
    fun returned(address: String) = post(json("t" to "returned", "value" to address))

    fun share(items: List<Uri>, text: String?) {
        shared.clear()
        val id = UUID.randomUUID().toString()
        val list = items.mapIndexed { index, uri ->
            val (name, mime) = activity.describe(uri)
            shared["$id/$index"] = Shared(uri, mime)
            json("url" to "${origin.rule}$SHARE$id/$index", "name" to name, "mime" to mime)
        }
        post(json("t" to "share", "id" to id, "files" to JSONArray(list), "text" to text.orEmpty()))
    }

    /**
     * Pergunta ao console se ele trata o voltar. Sem resposta a tempo, o app decide. Um painel lateral aberto está no endereço
     * da página: se o console não o fechou, voltar uma página fecha, e o app nunca sai com ele na tela.
     */
    fun back(otherwise: () -> Unit) {
        var answered = false
        val leave = { if (hasPanel(activity.route) && view.canGoBack()) view.goBack() else otherwise() }
        val fallback = Runnable {
            if (!answered) {
                answered = true
                leave()
            }
        }
        view.postDelayed(fallback, 700)
        view.evaluateJavascript("typeof window.otgBack === 'function' ? Boolean(window.otgBack()) : null") { result ->
            if (answered) return@evaluateJavascript
            answered = true
            view.removeCallbacks(fallback)
            when {
                result == "true" -> Unit
                result == "null" && view.canGoBack() -> view.goBack()
                else -> leave()
            }
        }
    }

    fun destroy() {
        files.shutdown()
        for (item in saving.values) discard(item)
        view.stopLoading()
        view.destroy()
    }

    private fun receive(data: JSONObject, reply: JavaScriptReplyProxy) {
        when (data.text("m")) {
            "hello" -> {
                // Uma página nova não sabe do ditado que a anterior pediu.
                activity.hush()
                view.keepScreenOn = false
                proxy = reply
                activity.route(data.text("a"))
                while (queue.isNotEmpty()) reply.postMessage(queue.removeFirst().toString())
            }
            "route" -> activity.route(data.text("a"))
            "expired" -> data.text("a").takeIf(ID::matches)?.let(activity::expired)
            "back" -> activity.leave()
            "external" -> activity.external(data.text("a"))
            "signin" -> activity.signIn(data.text("a"))
            "settings" -> activity.openSettings()
            "dictate" -> data.text("a").takeIf(ID::matches)?.let(activity::dictate)
            // Só esta tela, enquanto alguém fala: a que apaga no meio solta o microfone. Nada muda nos ajustes do aparelho.
            "awake" -> view.keepScreenOn = data.optBoolean("a")
            "dictate-stop" -> activity.stopDictation(data.text("a"))
            "haptic" -> view.performHapticFeedback(
                when (data.text("a")) {
                    "success" -> HapticFeedbackConstants.CONFIRM
                    "error" -> HapticFeedbackConstants.REJECT
                    else -> HapticFeedbackConstants.CLOCK_TICK
                },
            )
            "keep" -> data.text("a").takeIf { it.length <= MAX_DRAFTS }?.let { drafts.edit { putString(origin.rule, it) } }
            "theme" -> activity.theme(data.text("a"))
            "badge" -> badge(data.text("a"))
            "shared" -> Unit
            "share-failed" -> activity.say(data.text("a").take(200).ifEmpty { tr(R.string.attach_failed) })
            "save", "save-part", "save-end", "save-cancel" -> data.optJSONObject("a")?.let { save(data.text("m"), it, reply) }
        }
    }

    @Suppress("DEPRECATION")
    private fun badge(text: String) {
        val label = if (text.isBlank() || text == "0") "Project OTG" else "Project OTG (${text.take(6)})"
        activity.setTaskDescription(ActivityManager.TaskDescription(label))
    }

    private fun save(step: String, data: JSONObject, reply: JavaScriptReplyProxy) {
        val id = data.text("id")
        files.execute {
            val ok = runCatching {
                when (step) {
                    "save" -> saving[id] = begin(data.text("name"), data.text("mime"), data.optLong("size"))
                    "save-part" -> {
                        val item = saving.getValue(id)
                        val bytes = Base64.decode(data.getString("data"), Base64.DEFAULT)
                        item.left -= bytes.size
                        check(item.left >= 0)
                        item.stream.write(bytes)
                    }
                    "save-end" -> finish(saving.remove(id)!!)
                    else -> saving.remove(id)?.let(::discard)
                }
            }.isSuccess
            if (step == "save-cancel") activity.say(tr(R.string.save_failed))
            view.post { runCatching { reply.postMessage(json("t" to "ack", "id" to id, "ok" to ok).toString()) } }
        }
    }

    private fun begin(name: String, mime: String, size: Long): Saving {
        require(size in 0..MAX_SAVE)
        val clean = name.substringAfterLast('/').replace(Regex("[\\\\:*?\"<>|\\p{Cntrl}]"), "_").trim().trimStart('.').take(120).ifEmpty { tr(R.string.file) }
        val type = mime.substringBefore(';').ifEmpty { "application/octet-stream" }
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, clean)
            put(MediaStore.Downloads.MIME_TYPE, type)
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Project OTG")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = activity.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!
        return Saving(uri, activity.contentResolver.openOutputStream(uri)!!, clean, type, size)
    }

    private fun finish(item: Saving) {
        item.stream.close()
        activity.contentResolver.update(item.uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        activity.say(tr(R.string.saved_to, item.name), tr(R.string.open)) {
            val intent = Intent(Intent.ACTION_VIEW).setDataAndType(ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentUris.parseId(item.uri)), item.mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            try {
                activity.startActivity(intent)
            } catch (_: ActivityNotFoundException) {
                activity.say(tr(R.string.no_app_file))
            }
        }
    }

    private fun discard(item: Saving) {
        runCatching { item.stream.close() }
        runCatching { activity.contentResolver.delete(item.uri, null, null) }
    }

    /** Entrega à página, na própria origem, o arquivo que outro app compartilhou. */
    private fun attachment(url: Uri): WebResourceResponse? {
        val path = url.path ?: return null
        if (!origin.contains(url) || !path.startsWith(SHARE)) return null
        val item = shared[path.removePrefix(SHARE)]
        val stream = item?.let { runCatching { activity.contentResolver.openInputStream(it.uri) }.getOrNull() }
            ?: return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), "".byteInputStream())
        return WebResourceResponse(item.mime, null, 200, "OK", mapOf("Cache-Control" to "no-store"), stream)
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(web: WebView, request: WebResourceRequest) = attachment(request.url)

        override fun shouldOverrideUrlLoading(web: WebView, request: WebResourceRequest): Boolean {
            if (origin.contains(request.url)) return false
            if (request.isForMainFrame) activity.external(request.url.toString())
            return true
        }

        override fun onPageStarted(web: WebView, url: String, icon: android.graphics.Bitmap?) {
            // Rede de segurança para o que não passa pelo shouldOverrideUrlLoading (ex.: envio de formulário).
            if (url != "about:blank" && !origin.contains(Uri.parse(url))) {
                web.stopLoading()
                load(null)
            }
        }

        override fun doUpdateVisitedHistory(web: WebView, url: String, reload: Boolean) {
            AlertCenter.page = Uri.parse(url).fragment.orEmpty()
        }

        override fun onPageFinished(web: WebView, url: String) {
            if (failed) return
            opened = true
            activity.loaded()
        }

        override fun onReceivedError(web: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (needed(request)) fail(tr(R.string.server_no_reply))
        }

        override fun onReceivedHttpError(web: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (needed(request)) fail(tr(R.string.server_error, response.statusCode))
        }

        /** Sem o próprio endereço ou sem o código dele o console seria uma tela vazia. */
        private fun needed(request: WebResourceRequest) =
            request.isForMainFrame || !opened && origin.contains(request.url) && request.url.path.orEmpty().endsWith(".js") && request.url.path != "/sw.js"

        /** Só a máquina pareada pela rede local usa certificado próprio, e ele tem de ser exatamente o do pareamento. */
        override fun onReceivedSslError(web: WebView, handler: SslErrorHandler, error: SslError) {
            if (origin.contains(Uri.parse(error.url)) && Api.matches(error.certificate.x509Certificate, origin.pin)) return handler.proceed()
            handler.cancel()
            if (!opened) fail(tr(R.string.bad_certificate))
        }

        override fun onRenderProcessGone(web: WebView, detail: RenderProcessGoneDetail): Boolean {
            activity.crashed()
            return true
        }

        private fun fail(reason: String) {
            if (failed) return
            failed = true
            proxy = null
            activity.offline(reason)
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(web: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean =
            activity.pick(callback, params)

        override fun onPermissionRequest(request: PermissionRequest) {
            // Só o microfone, e só para o console.
            val audio = request.resources.toList() == listOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
            if (audio && origin.contains(request.origin)) activity.microphone(request) else request.deny()
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) = activity.microphoneCanceled(request)
    }

    companion object {
        /** `?lado=tipo:id` no endereço: há um painel lateral por cima da tela. */
        fun hasPanel(route: String) = Regex("[?&]lado=[^&]").containsMatchIn(route)

        private const val SHARE = "/.otg-compartilhado/"
        /** Arquivo com os rascunhos guardados. */
        const val DRAFTS = "drafts"
        private const val MAX_DRAFTS = 200_000
        private const val MAX_SAVE = 300L * 1024 * 1024

        /** O estilo do console (cores oklch e @property) só funciona daqui em diante. */
        const val OLDEST = 111

        /** Versão do componente que mostra páginas, dita por ele mesmo; 0 quando não há nenhum. */
        fun version(agent: String): Int = Regex("Chrome/(\\d+)").find(agent)?.groupValues?.get(1)?.toIntOrNull() ?: 0

        /** As duas funções prendem a ponte à origem: sem elas o console não abre. */
        fun supported(context: Context) = version(runCatching { WebSettings.getDefaultUserAgent(context) }.getOrDefault("")) >= OLDEST &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
    }
}
