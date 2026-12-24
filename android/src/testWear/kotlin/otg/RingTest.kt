package otg

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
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
        screen.pause().stop().destroy()
    }
}
