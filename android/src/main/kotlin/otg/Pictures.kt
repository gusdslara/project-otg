package otg

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.util.LruCache
import androidx.core.graphics.scale
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import otg.project.R

/** Baixa as imagens de cards e conversas com a credencial do aparelho. Bloqueia: use fora da thread principal. */
class Pictures(private val api: Api) {
    /** Print de um card: responde o servidor, mesmo com a máquina desligada. */
    fun evidence(id: String, full: Boolean = false): Bitmap = cached(id, "e/$id/$full") {
        api.kanban("/evidence/$id?size=" + if (full) "full" else "thumb").text("data")
    }

    /** Imagem da conversa: a miniatura ou a que foi anexada. Pelo celular, ele junta as partes e manda do tamanho da tela. */
    fun attachment(machine: Machine, id: String, full: Boolean = false): Bitmap = cached(id, "u/${machine.id}/$id/$full") {
        if (full && !machine.viaPhone) original(api, machine, id) else api.get(machine, "/v1/uploads/$id/content?size=" + if (full) "full" else "thumb").text("data")
    }

    private fun cached(id: String, key: String, load: () -> Any): Bitmap {
        if (!ID.matches(id)) throw Failure(400, tr(R.string.bad_image))
        cache[key]?.let { return it }
        return decode(load()).also { cache.put(key, it) }
    }

    companion object {
        /** O anexo inteiro. A máquina manda em partes, porque uma foto não cabe em uma resposta. */
        fun original(api: Api, machine: Machine, id: String): ByteArray {
            val out = ByteArrayOutputStream()
            var part = 0
            do {
                val reply = api.get(machine, "/v1/uploads/$id/content?part=$part")
                if (reply.optInt("parts", 1) > PARTS) throw Failure(413, tr(R.string.image_too_big))
                out.write(Base64.decode(reply.text("data"), Base64.DEFAULT))
            } while (++part < reply.optInt("parts", 1))
            return out.toByteArray()
        }

        /** `data`: os bytes da imagem ou eles em base64. */
        private fun decode(data: Any): Bitmap {
            val bytes = data as? ByteArray ?: runCatching { Base64.decode(data.toString(), Base64.DEFAULT) }.getOrDefault(ByteArray(0))
            val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
            // Um print de tela cheia ocupa dezenas de MB depois de aberto: metade, um quarto… até caber no que a tela mostra.
            var shrink = 1
            while (maxOf(options.outWidth, options.outHeight) / shrink > LARGEST) shrink *= 2
            options.inSampleSize = shrink
            options.inJustDecodeBounds = false
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: throw Failure(502, tr(R.string.image_failed))
        }

        /** A imagem em JPEG com o maior lado até `side` e, em base64, até `room` caracteres, no formato das respostas do servidor. */
        fun shrink(data: Any, side: Int, room: Int): JSONObject {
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

        fun clear() = cache.evictAll()

        /** Maior lado de uma imagem aberta. */
        private const val LARGEST = 1600

        /** Maior anexo que se baixa inteiro, em partes de 1 MB. */
        private const val PARTS = 12

        /** Em memória e pequeno: cerca de 20 miniaturas ou um print grande. O que está em uso na tela não depende dele. */
        private val cache = object : LruCache<String, Bitmap>(8 * 1024 * 1024) {
            override fun sizeOf(key: String, value: Bitmap) = value.byteCount
        }
    }
}
