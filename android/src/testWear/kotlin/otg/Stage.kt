package otg

import android.app.Activity
import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognizerIntent
import android.view.Choreographer
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.AndroidUiDispatcher
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.sp
import androidx.wear.input.RemoteInputIntentHelper
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowChoreographer
import org.robolectric.shadows.ShadowDialog
import java.time.Duration
import kotlin.coroutines.ContinuationInterceptor

/**
 * Roda o que o Compose deixou marcado no teste anterior. Entre um teste e outro o Robolectric esvazia a fila da thread
 * principal; se uma leitura de rede ou de imagem terminou bem nessa hora, o despacho dela se perde com a fila, o Compose
 * acha que ele ainda vem e nenhuma tela se atualiza mais até o fim da suíte.
 */
fun revive() {
    val main = AndroidUiDispatcher.Main[ContinuationInterceptor]
    val callback = AndroidUiDispatcher::class.java.getDeclaredField("dispatchCallback").apply { isAccessible = true }.get(main) as Choreographer.FrameCallback
    callback.doFrame(SystemClock.uptimeMillis() * 1_000_000)
}

/**
 * O app do relógio inteiro, montado na JVM em uma tela redonda do tamanho pedido, contra um servidor de mentira. Lê e
 * toca o que a tela mostra pela árvore de acessibilidade, como faria um leitor de tela.
 */
class Stage(val dp: Int, font: Float = 1.3f, val server: FakeServer = FakeServer(), language: String = "pt-rBR") : AutoCloseable {
    /** Endereços que a tela pediu para abrir no celular. */
    val phone = mutableListOf<String>()
    val link = MutableStateFlow<String?>(null)
    val model: WearModel
    private val screen = Robolectric.buildActivity(ComponentActivity::class.java)
    val activity: ComponentActivity

    init {
        // Sem um intervalo entre os quadros, o giro de carregamento prende a thread principal: ele sempre pede mais um.
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        revive()
        RuntimeEnvironment.setQualifiers("$language-w${dp}dp-h${dp}dp-round-xhdpi")
        RuntimeEnvironment.setFontScale(font)
        val vault = vault()
        vault.machines().forEach { vault.forget(it.id) }
        vault.save(server.machine())
        model = WearModel(context, Api(vault))
        model.open = { link.value = it }
        activity = screen.setup().get()
        activity.setContent { WearApp(model, link) { phone += it } }
        // Como no relógio, a tela aparece antes de a máquina responder.
        settle()
        refresh()
    }

    fun refresh() {
        runBlocking { model.refresh() }
        settle()
    }

    /** Deixa o tempo passar e a tela se arrumar. A JVM não desenha, então é o teste que pede a medida e a posição de tudo. */
    fun settle(times: Int = 8) = repeat(times) {
        // Entre um teste e outro o Robolectric esvazia a fila da thread principal, e o aviso de que o estado mudou pode ir junto.
        Snapshot.sendApplyNotifications()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
        windows().forEach { it.measureAndLayoutForTest() }
    }

    fun until(what: String, test: () -> Boolean) = wait({ what + "\nNa tela: " + texts() }) {
        settle()
        test()
    }

    private val density get() = activity.resources.displayMetrics.density

    private fun roots(view: View): List<ViewRootForTest> =
        if (view is ViewRootForTest) listOf(view) else (view as? ViewGroup)?.let { group -> (0 until group.childCount).flatMap { roots(group.getChildAt(it)) } }.orEmpty()

    private fun dialogs() = ShadowDialog.getShownDialogs().filter { it.isShowing }.mapNotNull { it.window?.decorView }.map(::roots)

    private fun windows() = roots(activity.window.decorView) + dialogs().flatten()

    /** A janela de cima: a caixa de confirmação quando há uma, senão a tela. */
    private fun nodes(): List<SemanticsNode> =
        (dialogs().lastOrNull { it.isNotEmpty() } ?: roots(activity.window.decorView)).flatMap { it.semanticsOwner.getAllSemanticsNodes(mergingEnabled = false) }

    private fun words(node: SemanticsNode): List<String> = node.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } +
        node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() + listOfNotNull(node.config.getOrNull(SemanticsProperties.StateDescription), node.config.getOrNull(SemanticsProperties.EditableText)?.text)

    /** Tudo o que está escrito ou é lido em voz alta na janela de cima, de cima para baixo. */
    fun texts(): List<String> = nodes().sortedBy { it.boundsInRoot.top }.flatMap(::words)

    private fun inside(node: SemanticsNode): Boolean {
        val size = dp * density
        return node.boundsInRoot.center.y in 0f..size
    }

    private fun find(text: String, exact: Boolean): SemanticsNode? = nodes().firstOrNull { node -> inside(node) && words(node).any { if (exact) it == text else text in it } }

    /** O item que tem este texto também tem um ícone com esta descrição. */
    fun icon(node: SemanticsNode, label: String): Boolean {
        val item = generateSequence(node) { it.parent }.first { it.config.getOrNull(SemanticsActions.OnClick) != null }
        fun has(at: SemanticsNode): Boolean = at.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().contains(label) || at.children.any(::has)
        return has(item)
    }

    fun shows(text: String) = find(text, false) != null

    /** A lista da tela. A faixa do botão principal também rola, mas o que está nela não é da lista. */
    private fun list() = nodes().filter { it.config.getOrNull(SemanticsActions.ScrollBy) != null }.maxByOrNull { it.boundsInRoot.height }

    private fun scroll(pixels: Float): Boolean {
        val list = list() ?: return false
        list.config[SemanticsActions.ScrollBy].action!!.invoke(0f, pixels)
        settle()
        return true
    }

    /** Acha o texto na tela, rolando a lista para baixo se for preciso, como a coroa faria. */
    fun see(text: String, exact: Boolean = false): SemanticsNode {
        repeat(60) {
            find(text, exact)?.let { return it }
            if (!scroll(dp * density * 0.4f)) settle()
        }
        throw AssertionError("Não achei \"$text\". Na tela: " + texts())
    }

    /** Toca no que tem o texto: no próprio item ou no botão que o contém. */
    fun tap(text: String, exact: Boolean = false) {
        see(text, exact)
        // Quem usa lê antes de tocar: o botão principal ignora o toque dado no instante em que muda de função.
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(Guard.WAIT))
        press(text, exact)
    }

    /** O toque imediato, como o segundo de quem toca duas vezes. */
    fun press(text: String, exact: Boolean = false) {
        val node = see(text, exact)
        val click = generateSequence(node) { it.parent }.firstNotNullOfOrNull { it.config.getOrNull(SemanticsActions.OnClick) }
            ?: throw AssertionError("\"$text\" não aceita toque.")
        check(generateSequence(node) { it.parent }.none { it.config.getOrNull(SemanticsProperties.Disabled) != null }) { "\"$text\" está desligado." }
        click.action!!.invoke()
        settle()
    }

    /** Devolve o que o dono disse à tela que pediu a fala. `times`: quanto a tela tem para se arrumar depois. */
    fun say(text: String, times: Int = 8) {
        val asked = shadowOf(activity).nextStartedActivityForResult ?: throw AssertionError("Ninguém pediu para ouvir.")
        val heard = Intent().putStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS, arrayListOf(text))
        shadowOf(activity).receiveResult(asked.intent, Activity.RESULT_OK, heard)
        settle(times)
    }

    /** Devolve o que o dono escreveu no teclado do sistema à tela que o abriu. A tela de voz no lugar dele não serve. */
    fun type(text: String) {
        val asked = shadowOf(activity).nextStartedActivityForResult ?: throw AssertionError("Ninguém abriu o teclado.")
        if (!RemoteInputIntentHelper.isActionRemoteInput(asked.intent)) throw AssertionError("Abriu outra coisa no lugar do teclado: " + asked.intent.action)
        val written = Intent()
        RemoteInput.addResultsToIntent(arrayOf(RemoteInput.Builder("text").build()), written, Bundle().apply { putCharSequence("text", text) })
        shadowOf(activity).receiveResult(asked.intent, Activity.RESULT_OK, written)
        settle()
    }

    /** O gesto de voltar, na janela de cima. */
    fun back() {
        val dialog = ShadowDialog.getShownDialogs().lastOrNull { it.isShowing }
        if (dialog == null) activity.onBackPressedDispatcher.onBackPressed() else (dialog as? androidx.activity.ComponentDialog)?.onBackPressedDispatcher?.onBackPressed() ?: dialog.cancel()
        settle()
    }

    /** Escreve no campo que tem o rótulo. */
    fun write(label: String, text: String) {
        val field = generateSequence(see(label)) { it.parent }.firstOrNull { it.config.getOrNull(SemanticsActions.SetText) != null }
            ?: nodes().first { it.config.getOrNull(SemanticsActions.SetText) != null && label in words(it) }
        field.config[SemanticsActions.SetText].action!!.invoke(AnnotatedString(text))
        settle()
    }

    /** Arrasta o dedo para cima a partir do meio do que tem o texto. */
    fun swipe(text: String, dp: Float) {
        val from = see(text).boundsInRoot.center
        val view = activity.window.decorView
        val start = SystemClock.uptimeMillis()
        fun touch(action: Int, step: Int) {
            val event = MotionEvent.obtain(start, start + step * 16L, action, from.x, from.y - dp * density * step / 10, 0)
            view.dispatchTouchEvent(event)
            event.recycle()
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16))
        }
        touch(MotionEvent.ACTION_DOWN, 0)
        for (step in 1..10) touch(MotionEvent.ACTION_MOVE, step)
        touch(MotionEvent.ACTION_UP, 10)
        settle()
    }

    /** Desliza da borda esquerda até a direita, o gesto de voltar do relógio. */
    fun slide() {
        val view = activity.window.decorView
        val start = SystemClock.uptimeMillis()
        fun touch(action: Int, step: Int) {
            val event = MotionEvent.obtain(start, start + step * 16L, action, dp * density * (0.04f + 0.09f * step), dp * density / 2, 0)
            view.dispatchTouchEvent(event)
            event.recycle()
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16))
        }
        touch(MotionEvent.ACTION_DOWN, 0)
        for (step in 1..10) touch(MotionEvent.ACTION_MOVE, step)
        touch(MotionEvent.ACTION_UP, 10)
        settle()
    }

    /** Gira a coroa: positivo desce a lista ou aproxima a imagem. */
    fun crown(turns: Int) = repeat(kotlin.math.abs(turns)) {
        val now = SystemClock.uptimeMillis()
        val finger = MotionEvent.PointerProperties().apply { id = 0 }
        val turn = MotionEvent.PointerCoords().apply { setAxisValue(MotionEvent.AXIS_SCROLL, if (turns > 0) -1f else 1f) }
        val event = MotionEvent.obtain(now, now, MotionEvent.ACTION_SCROLL, 1, arrayOf(finger), arrayOf(turn), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_ROTARY_ENCODER, 0)
        activity.window.decorView.dispatchGenericMotionEvent(event)
        event.recycle()
        settle(2)
    }

    /** Rola em pixels de tela: positivo desce. */
    fun drag(dp: Float) = scroll(dp * density)

    /** Sobe a lista até o texto aparecer, `dp` de cada vez. */
    fun up(text: String, dp: Float = 60f) {
        repeat(200) {
            if (shows(text)) return
            drag(-dp)
        }
        throw AssertionError("Não achei \"$text\" subindo a lista. Na tela: " + texts())
    }

    /** Espera a ação em curso terminar. */
    fun idle() = until("a ação terminar") { !model.state.value.busy }

    /** Há uma caixa de confirmação aberta por cima da tela. */
    fun asking() = dialogs().any { it.isNotEmpty() }

    /** Toca no botão de confirmar da caixa aberta. */
    fun confirm() {
        check(asking()) { "Nenhuma confirmação aberta. Na tela: " + texts() }
        tap("Confirmar", exact = true)
    }

    /** Toca no botão de desistir da caixa aberta. */
    fun dismiss() = tap("Cancelar", exact = true)

    fun enabled(text: String): Boolean = generateSequence(see(text)) { it.parent }.none { it.config.getOrNull(SemanticsProperties.Disabled) != null }

    /** A área de toque do que tem o texto, em dp. */
    fun target(text: String): Rect = area(generateSequence(see(text)) { it.parent }.first { it.config.getOrNull(SemanticsActions.OnClick) != null })

    /** Onde o texto está na tela, em dp, sem rolar até ele. */
    fun place(text: String): Rect = area(checkNotNull(find(text, false)) { "não está à vista: $text em " + texts() })

    private fun area(node: SemanticsNode): Rect {
        return node.boundsInRoot.let { Rect(it.left / density, it.top / density, it.right / density, it.bottom / density) }
    }

    /** Textos visíveis que passam da largura da tela ou ficam por cima um do outro. */
    fun broken(): List<String> {
        // Só o que está na lista: o botão principal fica parado por cima dela de propósito.
        val list = list()?.id
        fun listed(node: SemanticsNode) = generateSequence(node) { it.parent }.any { it.id == list }
        val shown = nodes().filter { inside(it) && listed(it) && it.config.getOrNull(SemanticsProperties.Text) != null }.sortedBy { it.boundsInRoot.top }
        val wide = shown.filter { it.boundsInRoot.left < 0f || it.boundsInRoot.right > dp * density + 0.5f }.map { "fora da tela: " + words(it) }
        val over = shown.zipWithNext().filter { (a, b) -> a.parent != b.parent && a.boundsInRoot.overlaps(b.boundsInRoot.deflate(1f)) && a.boundsInRoot.intersect(b.boundsInRoot).height > 2f }
            .map { (a, b) -> "um por cima do outro: " + words(a) + " e " + words(b) }
        return wide + over
    }

    /**
     * O nome das ações que não cabe no botão: cortado com reticências ou com uma palavra partida no meio. Só vale com o
     * desenho de verdade (GraphicsMode.NATIVE). A linha de apoio, menor, pode ser cortada.
     */
    fun cut(): List<String> = nodes().flatMap { node ->
        if (generateSequence(node) { it.parent }.none { it.config.getOrNull(SemanticsActions.OnClick) != null }) return@flatMap emptyList()
        val layouts = mutableListOf<TextLayoutResult>()
        node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(layouts)
        // 13 sp é a letra da linha de apoio. O nome que não cabe nem diminuindo volta à letra do tema, que é maior.
        layouts.filter { it.layoutInput.style.fontSize != 13.sp }.mapNotNull { shown ->
            val text = shown.layoutInput.text.text
            val torn = (0 until shown.lineCount - 1).any { line -> shown.getLineEnd(line).let { it in 1 until text.length && text[it - 1].isLetterOrDigit() && text[it].isLetterOrDigit() } }
            text.takeIf { torn || shown.hasVisualOverflow || (0 until shown.lineCount).any(shown::isLineEllipsized) }?.let { it + " (" + shown.layoutInput.style.fontSize + ")" }
        }
    }

    /**
     * Desmonta a tela e deixa a thread principal terminar o que ficou marcado. Sem isso o Robolectric apaga a fila com
     * um despacho do Compose pendente, e no teste seguinte nenhuma tela se atualiza mais.
     */
    /** O app sai da frente: a tela apagou ou outro app abriu. */
    fun leave() {
        screen.pause().stop()
        settle()
    }

    fun comeBack() {
        screen.start().resume()
        settle()
    }

    override fun close() = close(true)

    fun close(server: Boolean) {
        screen.pause().stop().destroy()
        repeat(10) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50)) }
        shadowOf(Looper.getMainLooper()).idle()
        if (server) this.server.close()
    }
}

/** Uma máquina de mentira com o que o relógio precisa para todas as telas. */
class Desk(private val server: FakeServer) {
    var sessions = listOf<JSONObject>()
    var pending = listOf<JSONObject>()
    var cards = listOf<JSONObject>()
    var paused = false

    /** A máquina tem quem transcreva a fala gravada. */
    var transcribes = false
    val details = HashMap<String, JSONObject>()
    val pages = HashMap<String, JSONObject>()
    var reply: (FakeServer.Call) -> mockwebserver3.MockResponse? = { null }

    init {
        server.answer = { call ->
            val path = call.path.substringBefore("?")
            reply(call) ?: when {
                path.endsWith("/v1/inventory") -> FakeServer.ok(
                    json(
                        "machine" to json("id" to "casa", "name" to "Casa"), "now" to 1_000_000,
                        "capabilities" to json("command" to json("ready" to true), "images" to json("ready" to true), "transcription" to json("ready" to transcribes)),
                        "agents" to list(
                            json(
                                "id" to "claude", "name" to "Claude Code", "available" to true, "efforts" to JSONArray(listOf("low", "high", "xhigh")),
                                "models" to list(json("id" to "default", "label" to "Padrão"), json("id" to "opus", "label" to "Opus (mais recente)"), json("id" to "haiku", "label" to "Haiku (mais recente)")),
                            ),
                            json("id" to "codex", "name" to "Codex", "available" to true),
                            json("id" to "agy", "name" to "Antigravity", "available" to false)),
                        "projects" to list(json("id" to "otg", "name" to "Project OTG", "available" to true), json("id" to "loja", "name" to "Loja", "available" to true)),
                        "sessions" to JSONArray(sessions), "pending" to JSONArray(pending),
                    ),
                )
                path.endsWith("/v1/kanban/board") -> FakeServer.ok(
                    json("controls" to json("paused" to paused), "projects" to list(json("id" to "r-otg", "name" to "OTG", "host" to "casa", "enabled" to true), json("id" to "r-loja", "name" to "Loja", "host" to "casa", "enabled" to true)), "cards" to JSONArray(cards)),
                )
                call.method == "GET" && "/v1/sessions/" in path -> details[path.substringAfterLast("/")]?.let { FakeServer.ok(it) } ?: FakeServer.status(404)
                call.method == "GET" && "/v1/kanban/cards/" in path -> pages[path.substringAfterLast("/")]?.let { FakeServer.ok(it) } ?: FakeServer.status(404)
                call.method == "POST" -> FakeServer.ok()
                else -> FakeServer.status(404)
            }
        }
    }
}
