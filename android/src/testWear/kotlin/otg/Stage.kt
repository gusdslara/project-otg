package otg

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowDialog
import java.time.Duration

/**
 * O app do relógio inteiro, montado na JVM em uma tela redonda do tamanho pedido, contra um servidor de mentira. Lê e
 * toca o que a tela mostra pela árvore de acessibilidade, como faria um leitor de tela.
 */
class Stage(val dp: Int, font: Float = 1.3f, val server: FakeServer = FakeServer()) : AutoCloseable {
    /** Endereços que a tela pediu para abrir no celular. */
    val phone = mutableListOf<String>()
    val link = MutableStateFlow<String?>(null)
    val model: WearModel
    private val screen = Robolectric.buildActivity(ComponentActivity::class.java)
    private val activity: ComponentActivity

    init {
        RuntimeEnvironment.setQualifiers("w${dp}dp-h${dp}dp-round-xhdpi")
        RuntimeEnvironment.setFontScale(font)
        val vault = vault()
        vault.machines().forEach { vault.forget(it.id) }
        vault.save(server.machine())
        model = WearModel(context, Api(vault))
        model.open = { link.value = it }
        activity = screen.setup().get()
        activity.setContent { WearApp(model, link) { phone += it } }
        refresh()
    }

    fun refresh() {
        runBlocking { model.refresh() }
        settle()
    }

    /** Deixa o tempo passar e a tela se arrumar. A JVM não desenha, então é o teste que pede a medida e a posição de tudo. */
    fun settle() = repeat(8) {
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
        node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() + listOfNotNull(node.config.getOrNull(SemanticsProperties.StateDescription))

    /** Tudo o que está escrito ou é lido em voz alta na janela de cima, de cima para baixo. */
    fun texts(): List<String> = nodes().sortedBy { it.boundsInRoot.top }.flatMap(::words)

    private fun inside(node: SemanticsNode): Boolean {
        val size = dp * density
        return node.boundsInRoot.center.y in 0f..size
    }

    private fun find(text: String, exact: Boolean): SemanticsNode? = nodes().firstOrNull { node -> inside(node) && words(node).any { if (exact) it == text else text in it } }

    fun shows(text: String) = find(text, false) != null

    private fun scroll(pixels: Float): Boolean {
        val list = nodes().firstOrNull { it.config.getOrNull(SemanticsActions.ScrollBy) != null } ?: return false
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
        val node = see(text, exact)
        val click = generateSequence(node) { it.parent }.firstNotNullOfOrNull { it.config.getOrNull(SemanticsActions.OnClick) }
            ?: throw AssertionError("\"$text\" não aceita toque.")
        check(generateSequence(node) { it.parent }.none { it.config.getOrNull(SemanticsProperties.Disabled) != null }) { "\"$text\" está desligado." }
        click.action!!.invoke()
        settle()
    }

    /** Espera a ação em curso terminar. */
    fun idle() = until("a ação terminar") { !model.state.value.busy }

    /** Há uma caixa de confirmação aberta por cima da tela. */
    fun asking() = dialogs().any { it.isNotEmpty() }

    /** Toca no botão de confirmar da caixa aberta. */
    fun confirm() {
        check(asking()) { "Nenhuma confirmação aberta. Na tela: " + texts() }
        tap("Confirm", exact = true)
    }

    /** Toca no botão de desistir da caixa aberta. */
    fun dismiss() = tap("Dismiss", exact = true)

    fun enabled(text: String): Boolean = generateSequence(see(text)) { it.parent }.none { it.config.getOrNull(SemanticsProperties.Disabled) != null }

    /** A área de toque do que tem o texto, em dp. */
    fun target(text: String): Rect {
        val node = generateSequence(see(text)) { it.parent }.first { it.config.getOrNull(SemanticsActions.OnClick) != null }
        return node.boundsInRoot.let { Rect(it.left / density, it.top / density, it.right / density, it.bottom / density) }
    }

    /** Textos visíveis que passam da largura da tela ou ficam por cima um do outro. */
    fun broken(): List<String> {
        // Só o que está na lista: o botão principal fica parado por cima dela de propósito.
        fun listed(node: SemanticsNode) = generateSequence(node) { it.parent }.any { it.config.getOrNull(SemanticsActions.ScrollBy) != null }
        val shown = nodes().filter { inside(it) && listed(it) && it.config.getOrNull(SemanticsProperties.Text) != null }.sortedBy { it.boundsInRoot.top }
        val wide = shown.filter { it.boundsInRoot.left < 0f || it.boundsInRoot.right > dp * density + 0.5f }.map { "fora da tela: " + words(it) }
        val over = shown.zipWithNext().filter { (a, b) -> a.parent != b.parent && a.boundsInRoot.overlaps(b.boundsInRoot.deflate(1f)) && a.boundsInRoot.intersect(b.boundsInRoot).height > 2f }
            .map { (a, b) -> "um por cima do outro: " + words(a) + " e " + words(b) }
        return wide + over
    }

    /**
     * Desmonta a tela e deixa a thread principal terminar o que ficou marcado. Sem isso o Robolectric apaga a fila com
     * um despacho do Compose pendente, e no teste seguinte nenhuma tela se atualiza mais.
     */
    override fun close() {
        screen.pause().stop().destroy()
        repeat(10) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50)) }
        shadowOf(Looper.getMainLooper()).idle()
        server.close()
    }
}

/** Um PC de mentira com o que o relógio precisa para todas as telas. */
class Desk(private val server: FakeServer) {
    var sessions = listOf<JSONObject>()
    var pending = listOf<JSONObject>()
    var cards = listOf<JSONObject>()
    var paused = false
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
                        "capabilities" to json("command" to json("ready" to true), "images" to json("ready" to true)),
                        "agents" to list(json("id" to "claude", "name" to "Claude Code", "available" to true), json("id" to "codex", "name" to "Codex", "available" to true),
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
