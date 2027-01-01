package otg

import android.os.SystemClock

/**
 * Conta o silêncio seguido, só enquanto o microfone ouve ([listening]). Voz é uma palavra reconhecida ou um som que passa do
 * barulho da sala, que ele aprende sozinho: voz baixa também conta, e uma pausa para pensar não chega perto do limite.
 */
class Quiet {
    private var before = 0L
    private var since: Long? = null
    private val levels = ArrayDeque<Float>()
    private val loud = ArrayDeque<Boolean>()

    /** Milissegundos ouvindo desde a última voz. O tempo com o microfone fechado não conta: ninguém estava escutando. */
    val millis: Long get() = before + (since?.let { now() - it } ?: 0)

    fun listening(open: Boolean) {
        before = millis
        since = if (open) now() else null
    }

    fun voice() {
        before = 0
        if (since != null) since = now()
    }

    fun reset() {
        listening(false)
        before = 0
        levels.clear()
        loud.clear()
    }

    /** O volume de um instante, em dB de qualquer referência: só a distância até o barulho da sala importa. */
    fun sound(db: Float) {
        levels.addLast(db)
        if (levels.size > MEMORY) levels.removeFirst()
        val floor = levels.sorted()[levels.size / 10]
        loud.addLast(db > floor + ABOVE)
        if (loud.size > 3) loud.removeFirst()
        // Dois de três: uma sílaba basta, um estalo não.
        if (loud.count { it } >= 2) voice()
    }

    companion object {
        /**
         * Quanto silêncio seguido encerra um ditado sozinho. Um minuto e meio: parar para ler ou procurar um nome leva até um minuto, e
         * um microfone aberto um pouco a mais custa menos do que uma frase perdida. O console tem o mesmo valor em webapp/src/lib/silence.ts.
         */
        const val SILENCE = 90_000L

        /** O aviso vem antes, com tempo de dizer qualquer coisa. */
        const val WARNING = 15_000L

        private const val MEMORY = 300
        private const val ABOVE = 5f

        private fun now() = SystemClock.elapsedRealtime()
    }
}
