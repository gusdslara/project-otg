package otg

import android.app.PendingIntent
import android.content.Intent
import android.graphics.drawable.Icon
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.protolayout.ModifiersBuilders.Clickable
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders
import androidx.wear.protolayout.material3.Typography
import androidx.wear.protolayout.material3.materialScope
import androidx.wear.protolayout.material3.primaryLayout
import androidx.wear.protolayout.material3.text
import androidx.wear.protolayout.material3.textEdgeButton
import androidx.wear.protolayout.types.layoutString
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders
import androidx.wear.tiles.TileService
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.MonochromaticImage
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceService
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import otg.project.R

/** Bloco: quantos esperam e quantos rodam, com a porta certa para cada caso. */
class OtgTile : TileService() {
    override fun onTileRequest(request: RequestBuilders.TileRequest): ListenableFuture<TileBuilders.Tile> {
        val (counts, at) = Peer.glance(this)
        val layout = materialScope(this, request.deviceConfiguration) {
            primaryLayout(
                titleSlot = { text("Project OTG".layoutString) },
                mainSlot = {
                    LayoutElementBuilders.Column.Builder().setWidth(expand())
                        .addContent(text((if (counts.needs == 1) "1 espera" else "${counts.needs} esperam").layoutString, typography = Typography.TITLE_LARGE))
                        .addContent(text("${counts.running} rodando".layoutString, typography = Typography.BODY_LARGE, color = colorScheme.onSurfaceVariant))
                        .addContent(text(age(at).layoutString, typography = Typography.BODY_SMALL, color = colorScheme.onSurfaceVariant)).build()
                },
                bottomSlot = { textEdgeButton(onClick = open(if (counts.needs > 0) "otg://needs" else Links.HOME)) { text((if (counts.needs > 0) "Responder" else "Abrir").layoutString) } },
                onClick = open(Links.HOME),
            )
        }
        return Futures.immediateFuture(
            TileBuilders.Tile.Builder().setResourcesVersion("1").setFreshnessIntervalMillis(15 * 60_000L)
                .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout)).build(),
        )
    }

    override fun onTileResourcesRequest(request: RequestBuilders.ResourcesRequest): ListenableFuture<ResourceBuilders.Resources> =
        Futures.immediateFuture(ResourceBuilders.Resources.Builder().setVersion("1").build())

    private fun open(link: String) = Clickable.Builder().setId(link).setOnClick(
        ActionBuilders.LaunchAction.Builder().setAndroidActivity(
            ActionBuilders.AndroidActivity.Builder().setPackageName(packageName).setClassName(OtgActivity::class.java.name)
                .addKeyToExtraMapping("link", ActionBuilders.stringExtra(link)).build(),
        ).build(),
    ).build()

    companion object {
        /** Um número velho não pode parecer atual. */
        fun age(at: Long, now: Long = System.currentTimeMillis()): String = when {
            at == 0L -> "Abra para atualizar"
            now - at < 20 * 60_000 -> "Atualizado"
            now - at < 24 * 3_600_000 -> "Visto às " + java.text.SimpleDateFormat("HH:mm", java.util.Locale.ROOT).format(java.util.Date(at))
            else -> "Sem notícias desde ontem"
        }
    }
}

class OtgComplication : ComplicationDataSourceService() {
    override fun onComplicationRequest(request: ComplicationRequest, listener: ComplicationRequestListener) {
        listener.onComplicationData(data(request.complicationType, Peer.glance(this).first))
    }

    override fun getPreviewData(type: ComplicationType): ComplicationData? = data(type, Counts(2, 3))

    private fun data(type: ComplicationType, counts: Counts): ComplicationData? {
        val about = PlainComplicationText.Builder(counts.text).build()
        val icon = MonochromaticImage.Builder(Icon.createWithResource(this, R.drawable.otg_notification)).build()
        val tap = PendingIntent.getActivity(
            this, 0, Intent(this, OtgActivity::class.java).putExtra("link", if (counts.needs > 0) "otg://needs" else Links.HOME),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return when (type) {
            ComplicationType.SHORT_TEXT -> ShortTextComplicationData.Builder(PlainComplicationText.Builder("${counts.needs}/${counts.running}").build(), about)
                .setMonochromaticImage(icon).setTapAction(tap).build()
            ComplicationType.LONG_TEXT -> LongTextComplicationData.Builder(about, about).setMonochromaticImage(icon).setTapAction(tap).build()
            else -> null
        }
    }
}
