package otg

import android.app.PendingIntent
import android.content.Intent
import android.graphics.drawable.Icon
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.DimensionBuilders.dp
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.protolayout.ModifiersBuilders.Clickable
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders
import androidx.wear.protolayout.material3.ColorScheme
import androidx.wear.protolayout.material3.Typography
import androidx.wear.protolayout.material3.icon
import androidx.wear.protolayout.material3.materialScope
import androidx.wear.protolayout.material3.primaryLayout
import androidx.wear.protolayout.material3.text
import androidx.wear.protolayout.material3.textEdgeButton
import androidx.wear.protolayout.types.argb
import androidx.wear.protolayout.types.layoutString
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders
import androidx.wear.tiles.TileService
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.MonochromaticImage
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.RangedValueComplicationData
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceService
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import otg.project.R
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** O que o bloco e a complicação dizem. Sai da mesma contagem que a tela Início grava, para os três concordarem. */
object Glance {
    /** Uma linha do bloco: o texto e o tom da cor; sem tom, é texto comum. A que diz o estado leva o ícone dele: a cor não basta. */
    data class Row(val text: String, val tone: Tone? = null, val strong: Boolean = false, val sign: Situation? = null)

    /** Antes da primeira leitura não há o que afirmar: o título é só o nome do app. */
    fun title(counts: Counts, at: Long, small: Boolean = false) = when {
        at == 0L -> "Project OTG"
        // Na tela pequena com a letra grande cabem poucas letras: fica o número e o verbo.
        small && counts.needs > 0 -> trn(R.plurals.waiting, counts.needs)
        else -> title(counts)
    }

    fun title(counts: Counts) = when (counts.needs) {
        0 -> if (counts.running == 0) tr(R.string.all_quiet) else tr(R.string.nothing_waits)
        else -> trn(R.plurals.wait_for_you, counts.needs)
    }

    /**
     * Primeiro o mais urgente, com o estado na cor dele; depois o trabalho que anda, com a porcentagem. No máximo três
     * linhas, para nada ficar atrás do botão; a que avisa que o número é velho nunca sai.
     */
    fun rows(counts: Counts, at: Long, now: Long = System.currentTimeMillis()): List<Row> {
        val urgent = counts.urgent?.takeIf { counts.needs > 0 }
        val active = counts.active?.takeIf { counts.running > 0 }
        val old = stale(at, now)?.let { Row(it) }
        val rows = listOfNotNull(
            urgent?.let { Row(it.situation.short, it.situation.tone, strong = true, it.situation) },
            urgent?.let { Row(it.title) },
            active?.let { Row(listOfNotNull(it.percent?.let { percent -> "$percent%" }, it.title).joinToString(" · "), Tone.BUSY.takeIf { urgent == null }, strong = urgent == null, Situation.WORKING.takeIf { urgent == null }) },
            active?.takeIf { urgent == null }?.let { listOf(it.tasks, it.text.takeIf { text -> text != active.situation.label }.orEmpty()).filter(String::isNotBlank).joinToString(" · ") }
                ?.takeIf { it.isNotEmpty() }?.let { Row(it) },
            Row(trn(R.plurals.running_count, counts.running)).takeIf { counts.running > 0 && active == null },
        )
        return rows.take(if (old == null) ROWS else ROWS - 1) + listOfNotNull(old)
    }

    private const val ROWS = 3

    /** Um número velho não pode parecer atual. */
    fun stale(at: Long, now: Long = System.currentTimeMillis()): String? = when {
        at == 0L -> tr(R.string.open_to_update)
        now - at < 20 * 60_000 -> null
        now - at < 24 * 3_600_000 -> tr(R.string.seen_at, SimpleDateFormat("HH:mm", Locale.ROOT).format(Date(at)))
        else -> tr(R.string.no_news)
    }

    /** O botão do bloco e para onde ele leva: responder a quem perguntou, abrir o que espera por outro motivo, falar quando nada espera. */
    fun door(counts: Counts, small: Boolean = false): Pair<String, String> = when {
        counts.needs == 0 -> tr(R.string.speak) to SPEAK
        small || counts.urgent?.situation.let { it != Situation.QUESTION && it != Situation.PERMISSION } -> tr(R.string.open) to NEEDS
        else -> tr(R.string.answer) to NEEDS
    }

    /** Poucos caracteres: quantos esperam ou, sem ninguém esperando, o andamento do que roda. */
    fun short(counts: Counts): Pair<String, String> = when {
        counts.needs > 0 -> "${counts.needs}" to trn(R.plurals.number_waiting, counts.needs)
        counts.running > 0 -> (counts.active?.percent?.let { "$it%" } ?: "${counts.running}") to tr(R.string.number_running)
        else -> "0" to trn(R.plurals.number_waiting, 0)
    }

    fun long(counts: Counts): String {
        val urgent = counts.urgent?.takeIf { counts.needs > 0 }
        val active = counts.active?.takeIf { counts.running > 0 }
        return when {
            urgent != null -> urgent.situation.short + ": " + urgent.title
            active != null -> listOfNotNull(active.percent?.let { "$it%" }, active.title).joinToString(" · ")
            else -> counts.text
        }
    }

    /** A linha de cima da complicação longa: as tarefas do card que anda ou, sem elas, a contagem. */
    fun above(counts: Counts): String = counts.active?.takeIf { counts.needs == 0 && counts.running > 0 }?.tasks?.ifEmpty { null } ?: counts.text

    /** O estado que o número da complicação descreve: o mais urgente, o que roda ou, com tudo parado, nenhum. */
    fun sign(counts: Counts): Situation? = if (counts.needs > 0) counts.urgent?.situation else Situation.WORKING.takeIf { counts.running > 0 }

    /** O andamento do que roda, de 0 a 100; zero quando nada roda ou ainda não há tarefas. */
    fun percent(counts: Counts): Int = counts.active?.takeIf { counts.running > 0 }?.percent ?: 0

    const val NEEDS = "otg://needs"
    const val SPEAK = "otg://speak"
}

/** Bloco: o que espera o dono e o andamento do que roda, com a porta certa para cada caso. */
class OtgTile : TileService() {
    override fun onTileRequest(request: RequestBuilders.TileRequest): ListenableFuture<TileBuilders.Tile> {
        val (counts, at) = Peer.glance(this)
        // Na tela pequena ou com a letra grande, os textos do bloco encurtam e cada linha ocupa uma só.
        val small = request.deviceConfiguration.screenWidthDp < 210 || request.deviceConfiguration.fontScale > 1.15f
        val (label, link) = Glance.door(counts, small)
        val layout = materialScope(this, request.deviceConfiguration, allowDynamicTheme = false, defaultColorScheme = COLORS) {
            primaryLayout(
                titleSlot = { text(Glance.title(counts, at, small).layoutString, color = if (counts.needs > 0) Tone.WARN.dark.argb else colorScheme.onSurfaceVariant) },
                mainSlot = {
                    val column = LayoutElementBuilders.Column.Builder().setWidth(expand())
                    for (row in Glance.rows(counts, at)) {
                        val text = text(
                            row.text.layoutString, typography = if (row.strong) Typography.TITLE_MEDIUM else Typography.BODY_MEDIUM,
                            color = row.tone?.dark?.argb ?: if (row.strong) colorScheme.onSurface else colorScheme.onSurfaceVariant, maxLines = if (small || row.strong) 1 else 2,
                        )
                        // O ícone do estado vai na frente do texto, na mesma cor. Pelo nome: a forma nova, com ProtoLayoutScope, saiu sem ícone no Wear OS 5.
                        @Suppress("DEPRECATION")
                        val sign = row.sign?.let { icon(it.id, dp(18f), dp(18f), it.tone.dark.argb) }
                        column.addContent(
                            if (sign == null) text else LayoutElementBuilders.Row.Builder().setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
                                .addContent(sign).addContent(LayoutElementBuilders.Spacer.Builder().setWidth(dp(5f)).build()).addContent(text).build(),
                        )
                    }
                    column.build()
                },
                bottomSlot = { textEdgeButton(onClick = open(link)) { text(label.layoutString) } },
                onClick = open(Links.HOME),
            )
        }
        return Futures.immediateFuture(
            TileBuilders.Tile.Builder().setResourcesVersion(ICONS).setFreshnessIntervalMillis(15 * 60_000L)
                .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout)).build(),
        )
    }

    override fun onTileResourcesRequest(request: RequestBuilders.ResourcesRequest): ListenableFuture<ResourceBuilders.Resources> {
        val icons = ResourceBuilders.Resources.Builder().setVersion(ICONS)
        for (situation in Situation.entries) {
            val image = ResourceBuilders.AndroidImageResourceByResId.Builder().setResourceId(situation.icon).build()
            icons.addIdToImageMapping(situation.id, ResourceBuilders.ImageResource.Builder().setAndroidResourceByResId(image).build())
        }
        return Futures.immediateFuture(icons.build())
    }

    private fun open(link: String) = Clickable.Builder().setId(link).setOnClick(
        ActionBuilders.LaunchAction.Builder().setAndroidActivity(
            ActionBuilders.AndroidActivity.Builder().setPackageName(packageName).setClassName(OtgActivity::class.java.name)
                .addKeyToExtraMapping("link", ActionBuilders.stringExtra(link)).build(),
        ).build(),
    ).build()

    private companion object {
        /** Troque quando os ícones mudarem: o relógio guarda os de cada versão. */
        const val ICONS = "2"

        /** As cores do app, para o bloco não parecer de outro. */
        val COLORS = ColorScheme(
            primary = Palette.PRIMARY.argb, onPrimary = Palette.ON_PRIMARY.argb, primaryContainer = Palette.PRIMARY_CONTAINER.argb, onPrimaryContainer = Palette.ON_PRIMARY_CONTAINER.argb,
            surfaceContainer = Palette.SURFACE.argb, onSurface = Palette.ON_SURFACE.argb, onSurfaceVariant = Palette.ON_SURFACE_VARIANT.argb, onBackground = Palette.ON_SURFACE.argb,
        )
    }
}

class OtgComplication : ComplicationDataSourceService() {
    override fun onComplicationRequest(request: ComplicationRequest, listener: ComplicationRequestListener) {
        listener.onComplicationData(data(request.complicationType, Peer.glance(this).first))
    }

    override fun getPreviewData(type: ComplicationType): ComplicationData? =
        data(type, Counts(1, 2, Brief(Situation.QUESTION, tr(R.string.sample_title), "", null, ""), Brief(Situation.WORKING, tr(R.string.sample_work), "", 62, "")))

    private fun data(type: ComplicationType, counts: Counts): ComplicationData? {
        val (value, unit) = Glance.short(counts)
        val about = PlainComplicationText.Builder(Glance.title(counts) + ". " + Glance.long(counts)).build()
        val text = PlainComplicationText.Builder(value).build()
        val title = PlainComplicationText.Builder(unit).build()
        val icon = MonochromaticImage.Builder(Icon.createWithResource(this, Glance.sign(counts)?.icon ?: R.drawable.otg_notification)).build()
        val tap = PendingIntent.getActivity(
            this, 0, Intent(this, OtgActivity::class.java).putExtra("link", if (counts.needs > 0) Glance.NEEDS else Links.HOME),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return when (type) {
            ComplicationType.SHORT_TEXT -> ShortTextComplicationData.Builder(text, about).setTitle(title).setMonochromaticImage(icon).setTapAction(tap).build()
            ComplicationType.RANGED_VALUE -> RangedValueComplicationData.Builder(Glance.percent(counts).toFloat(), 0f, 100f, about).setText(text).setTitle(title)
                .setMonochromaticImage(icon).setTapAction(tap).build()
            ComplicationType.LONG_TEXT -> LongTextComplicationData.Builder(PlainComplicationText.Builder(Glance.long(counts)).build(), about)
                .setTitle(PlainComplicationText.Builder(Glance.above(counts)).build()).setMonochromaticImage(icon).setTapAction(tap).build()
            else -> null
        }
    }
}
