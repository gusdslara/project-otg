package otg

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.util.LruCache
import androidx.core.graphics.scale
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/** Baixa as imagens de cards e conversas com a credencial do aparelho. Bloqueia: use fora da thread principal. */
class Pictures(private val api: Api) {
    /** Print de um card: responde o servidor, mesmo com o PC desligado. */
    fun evidence(id: String, full: Boolean = false): Bitmap = cached(id, "e/$id/$full") {
        api.kanban("/evidence/$id?size=" + if (full) "full" else "thumb").text("data")
    }

    /** Miniatura de uma imagem da conversa. */
    fun attachment(machine: Machine, id: String): Bitmap = cached(id, "u/${machine.id}/$id") {
        api.get(machine, "/v1/uploads/$id/content?size=thumb").text("data")
    }

    private fun cached(id: String, key: String, load: () -> String): Bitmap {
        if (!ID.matches(id)) throw Failure(400, "Imagem inválida.")
        cache[key]?.let { return it }
        return decode(load()).also { cache.put(key, it) }
    }

    companion object {
        private fun decode(data: String): Bitmap {
            val bytes = runCatching { Base64.decode(data, Base64.DEFAULT) }.getOrDefault(ByteArray(0))
            val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
            // Um print de tela cheia ocupa dezenas de MB depois de aberto: metade, um quarto… até caber no que a tela mostra.
            var shrink = 1
            while (maxOf(options.outWidth, options.outHeight) / shrink > LARGEST) shrink *= 2
            options.inSampleSize = shrink
            options.inJustDecodeBounds = false
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: throw Failure(502, "Não foi possível abrir a imagem.")
        }

        /** A imagem em JPEG com o maior lado até `side` e, em base64, até `room` caracteres, no formato das respostas do servidor. */
        fun shrink(data: String, side: Int, room: Int): JSONObject {
            val source = decode(data)
            var scale = minOf(1f, side.toFloat() / maxOf(source.width, source.height))
            while (true) {
                val small = source.scale((source.width * scale).toInt().coerceAtLeast(1), (source.height * scale).toInt().coerceAtLeast(1))
                val out = ByteArrayOutputStream()
                small.compress(Bitmap.CompressFormat.JPEG, 80, out)
                val text = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                if (text.length <= room) return json("data" to text, "mime" to "image/jpeg", "width" to small.width, "height" to small.height)
                scale *= 0.75f
            }
        }

        /** Maior lado de uma imagem aberta. */
        private const val LARGEST = 1600

        /** Em memória e pequeno: cerca de 20 miniaturas ou um print grande. O que está em uso na tela não depende dele. */
        private val cache = object : LruCache<String, Bitmap>(8 * 1024 * 1024) {
            override fun sizeOf(key: String, value: Bitmap) = value.byteCount
        }
    }
}
