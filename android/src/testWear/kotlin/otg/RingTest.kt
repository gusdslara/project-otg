package otg

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import otg.project.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.GraphicsMode
import java.time.Duration

/** O anel desenhado de verdade: quanto dele está cheio, contado nos pontos da imagem. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RingTest {
    private var percent by mutableStateOf<Int?>(25)

    @Before
    fun start() = revive()

    /** Fração dos pontos do anel que está na cor cheia. */
    private fun filled(activity: ComponentActivity): Float {
        repeat(40) {
            Snapshot.sendApplyNotifications()
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
        }
        val view = activity.window.decorView
        val image = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(image))
        var full = 0
        var track = 0
        for (x in 0 until image.width) for (y in 110 until image.height) {
            val color = image.getPixel(x, y)
            val green = color shr 8 and 255
            val blue = color and 255
            val red = color shr 16 and 255
            val light = maxOf(red, green, blue)
            if (color ushr 24 < 200 || light < 30) continue
            if (light > 170) full++ else track++
        }
        return full.toFloat() / (full + track)
    }

    /** Esvazia a fila da thread principal: com um despacho pendente, a tela do teste seguinte não se atualiza mais. */
    private fun close(screen: org.robolectric.android.controller.ActivityController<*>) {
        screen.pause().stop().destroy()
        repeat(10) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50)) }
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    fun `o anel acompanha o andamento sem reabrir a tela`() {
        val screen = Robolectric.buildActivity(ComponentActivity::class.java)
        val activity = screen.setup().get()
        activity.window.decorView.setBackgroundColor(android.graphics.Color.BLACK)
        activity.setContent { Ring(percent, Tone.BUSY, Modifier.padding(top = 120.dp).size(120.dp), 10.dp) }
        assertEquals(0.25f, filled(activity), 0.08f)
        percent = 80
        assertEquals("o anel vai junto com o número", 0.8f, filled(activity), 0.08f)
        percent = 40
        assertEquals(0.4f, filled(activity), 0.08f)
        close(screen)
    }

    @Test
    fun `na conversa parada, o anel tem a cor do estado e não a de quem trabalha`() {
        val screen = Robolectric.buildActivity(ComponentActivity::class.java)
        val activity = screen.setup().get()
        activity.window.decorView.setBackgroundColor(android.graphics.Color.BLACK)
        var situation by mutableStateOf("working")
        activity.setContent { PaceLine(Session.of(row("s1", situation, 1))!!, Pace(80), Modifier.padding(top = 120.dp)) }
        fun blue(): Int {
            filled(activity)
            val view = activity.window.decorView
            val image = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
            return (0 until image.width).sumOf { x -> (0 until image.height).count { y -> image.getPixel(x, y).let { (it and 255) - (it shr 16 and 255) > 100 && it ushr 24 > 200 } } }
        }
        assertTrue("trabalhando, é azul", blue() > 20)
        situation = "done"
        assertEquals(0, blue())
        close(screen)
    }

    @Test
    fun `cada estado é desenhado com a cor que a tabela única manda`() {
        val table = org.json.JSONObject(java.io.File("../shared/situations.json").readText())
        val screen = Robolectric.buildActivity(ComponentActivity::class.java)
        val activity = screen.setup().get()
        var situation by mutableStateOf(Situation.QUESTION)
        activity.setContent { Box(Modifier.size(200.dp).background(Color.Black), Alignment.Center) { Sign(situation, Modifier.size(100.dp)) } }
        for (state in Situation.entries) {
            situation = state
            filled(activity)
            val view = activity.window.decorView
            val image = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
            val tone = table.getJSONObject("situations").getJSONObject(state.id).getString("tone")
            val color = android.graphics.Color.parseColor(table.getJSONObject("tones").getJSONObject(tone).getString("dark"))
            val painted = (0 until image.width).sumOf { x -> (0 until image.height).count { y -> image.getPixel(x, y) == color } }
            assertTrue("${state.id}: $painted pontos em ${Integer.toHexString(color)}", painted > 50)
        }
        close(screen)
    }

    @Test
    fun `o botão desligado não deixa ver o que passa atrás dele`() {
        val screen = Robolectric.buildActivity(ComponentActivity::class.java)
        val activity = screen.setup().get()
        // Um fundo vermelho no lugar da lista: nenhum ponto do meio do botão pode puxar para o vermelho.
        activity.setContent { Box(Modifier.size(200.dp).background(Color.Red), Alignment.Center) { Edge("Aguarde…", R.drawable.otg_mic, false) {} } }
        filled(activity)
        val view = activity.window.decorView
        val image = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
        val density = activity.resources.displayMetrics.density
        val line = (60..140).map { image.getPixel((it * density).toInt(), (84 * density).toInt()) }
        assertTrue(line.joinToString { Integer.toHexString(it) }, line.none { (it shr 16 and 255) - (it shr 8 and 255) > 30 })
        close(screen)
    }
}
