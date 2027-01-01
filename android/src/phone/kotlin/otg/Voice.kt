package otg

import android.content.Context
import otg.project.R

/**
 * Ditado pedido pelo console. Um de cada vez, com o microfone solto assim que ninguém mais espera por ele. Todo pedido
 * termina em `final`, `error` ou `unavailable`: sem isso o botão da página ficaria preso em "ouvindo".
 *
 * `microphone` consegue a permissão e responde se ela existe; `send` entrega à página. Use na thread principal.
 */
class Voice(context: Context, private val microphone: ((Boolean) -> Unit) -> Unit, private val send: (id: String, state: Dictation.State, text: String, more: More) -> Unit) {
    /** O que a página precisa para seguir o texto: veja DictationEvent em webapp/src/lib/native.ts. */
    class More(val settled: Int, val ended: Dictation.Ended?, val why: String)

    private var id: String? = null
    private var heard = ""

    /** O microfone já abriu; antes disso a pessoa ainda está respondendo ao pedido de permissão. */
    private var open = false

    private val dictation: Dictation = Dictation(context, ::told)

    private fun told(state: Dictation.State, text: String) {
        if (state == Dictation.State.PARTIAL) heard = text
        report(state, text)
    }

    fun start(next: String) {
        close()
        id = next
        heard = ""
        microphone { granted ->
            if (id != next) return@microphone
            open = granted
            if (granted) dictation.start() else report(Dictation.State.ERROR, tr(R.string.no_microphone))
        }
    }

    /** Para de ouvir e entrega o que foi dito. */
    fun stop(which: String) {
        if (which != id) return
        if (open) dictation.stop() else close()
    }

    /** O app saiu da frente ou a página mudou: solta o microfone já, sem perder o que foi ouvido. */
    fun close() {
        if (id == null) return
        // Com a escuta aberta, a página fica sabendo que ela acabou porque o app saiu da frente, e pode retomar na volta.
        dictation.leave()
        if (id != null) report(Dictation.State.FINAL, heard)
    }

    private fun report(state: Dictation.State, text: String) {
        val current = id ?: return
        if (state != Dictation.State.LISTENING && state != Dictation.State.PARTIAL) {
            id = null
            open = false
        }
        send(current, state, text, More(dictation.settled, dictation.ended, dictation.why))
    }
}
