package otg

import android.app.Activity
import android.app.RemoteInput
import android.graphics.Bitmap
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.TransformingLazyColumn
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.foundation.lazy.rememberTransformingLazyColumnState
import androidx.wear.compose.material3.AlertDialog
import androidx.wear.compose.material3.AlertDialogDefaults
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonColors
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ProgressIndicatorDefaults
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.SurfaceTransformation
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.lazy.TransformationSpec
import androidx.wear.compose.material3.lazy.rememberTransformationSpec
import androidx.wear.compose.material3.lazy.transformedHeight
import androidx.wear.input.RemoteInputIntentHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import otg.project.R

/** As cores que o app e o bloco têm em comum. */
internal object Palette {
    const val PRIMARY = 0xFF80E2B9
    const val ON_PRIMARY = 0xFF061A14
    const val PRIMARY_CONTAINER = 0xFF12352A
    const val ON_PRIMARY_CONTAINER = 0xFFC7EBDA
    const val SURFACE = 0xFF17221F
    const val ON_SURFACE = 0xFFEAF0EE
    const val ON_SURFACE_VARIANT = 0xFFB4C4C1
}

internal val Colors = ColorScheme(
    primary = Color(Palette.PRIMARY), onPrimary = Color(Palette.ON_PRIMARY), primaryContainer = Color(Palette.PRIMARY_CONTAINER), onPrimaryContainer = Color(Palette.ON_PRIMARY_CONTAINER),
    secondary = Color(0xFF9CC4B5), onSecondary = Color(0xFF061A14), secondaryContainer = Color(0xFF1C2828), onSecondaryContainer = Color(Palette.ON_SURFACE),
    tertiary = Color(0xFFF7BC50), onTertiary = Color(0xFF241800), tertiaryContainer = Color(0xFF332711), onTertiaryContainer = Color(0xFFFBE3B4),
    surfaceContainerLow = Color(0xFF0D1616), surfaceContainer = Color(Palette.SURFACE), surfaceContainerHigh = Color(0xFF1C2828),
    onSurface = Color(Palette.ON_SURFACE), onSurfaceVariant = Color(Palette.ON_SURFACE_VARIANT), outline = Color(0xFF6B7F7D), outlineVariant = Color(0xFF3B4B4B),
    background = Color.Black, onBackground = Color(Palette.ON_SURFACE),
    error = Color(0xFFFF9A93), onError = Color(0xFF2A0A09), errorContainer = Color(0xFF4A1B18), onErrorContainer = Color(0xFFFFD9D6),
)

/** A tela do relógio é sempre escura: vale a cor escura da tabela de estados. */
internal fun Tone.color() = Color(dark)

/** Tela pequena ou letra grande: cada item mostra menos linhas, para caber mais de um por tela. */
internal val LocalCompact = staticCompositionLocalOf { false }

/** Itens de uma lista. Botões e cartões acompanham a curva da tela redonda; texto solto mantém a altura inteira. */
internal class Rows(private val scope: TransformingLazyColumnScope, private val spec: TransformationSpec, val compact: Boolean) {
    fun row(key: Any? = null, content: @Composable TransformingLazyColumnItemScope.(Modifier, SurfaceTransformation) -> Unit) =
        scope.item(key) { content(Modifier.fillMaxWidth().transformedHeight(this, spec), SurfaceTransformation(spec)) }

    /** Sem a altura reduzida dos botões: aplicada a um texto alto, ela deixava o item seguinte por cima dele. */
    fun plain(key: Any? = null, content: @Composable (Modifier) -> Unit) = scope.item(key) { content(Modifier.fillMaxWidth()) }

    fun title(text: String) = row { modifier, shape -> ListHeader(modifier, transformation = shape) { Text(text, textAlign = TextAlign.Center, maxLines = 2) } }

    fun note(text: String, key: Any? = null, color: @Composable () -> Color = { MaterialTheme.colorScheme.onSurfaceVariant }) = plain(key) { modifier ->
        Text(text, modifier.padding(horizontal = 8.dp, vertical = 4.dp), color(), textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
    }

    fun button(
        label: String, @DrawableRes icon: Int? = null, second: String? = null, enabled: Boolean = true, key: Any? = null,
        colors: @Composable () -> ButtonColors = { ButtonDefaults.filledTonalButtonColors() }, click: () -> Unit,
    ) = entry(label, second, key, enabled, colors, icon?.let { { Icon(painterResource(it), null, Modifier.size(ButtonDefaults.IconSize)) } }, click)

    /** Botão de lista com um sinal próprio na frente: ícone de estado ou anel de andamento. */
    fun entry(
        label: String, second: String?, key: Any? = null, enabled: Boolean = true, colors: @Composable () -> ButtonColors = { ButtonDefaults.filledTonalButtonColors() },
        lead: (@Composable BoxScope.() -> Unit)?, click: () -> Unit,
    ) = row(key) { modifier, shape ->
        Button(
            click, modifier, enabled = enabled, colors = colors(), transformation = shape, icon = lead,
            secondaryLabel = second?.takeIf { it.isNotBlank() }?.let { { Text(it, maxLines = if (compact) 1 else 2, overflow = TextOverflow.Ellipsis) } },
        ) { Text(label, maxLines = 2, overflow = TextOverflow.Ellipsis) }
    }

    fun loading() = plain { modifier -> Box(modifier.heightIn(min = 48.dp), Alignment.Center) { CircularProgressIndicator(Modifier.size(28.dp)) } }
}

/**
 * Uma tela de lista. A coroa rola sempre; `edge` é a ação principal, que fica parada na borda de baixo enquanto a
 * lista rola por trás: no relógio ela precisa estar à mão sem rolar até o fim.
 */
@Composable
internal fun Screen(edge: (@Composable () -> Unit)? = null, first: Int = 0, firstKey: Any? = null, content: Rows.() -> Unit) {
    val state = rememberTransformingLazyColumnState()
    val spec = rememberTransformationSpec()
    val compact = LocalCompact.current
    // Abre em um item do meio da lista (a última mensagem), uma vez por conteúdo.
    LaunchedEffect(firstKey) { if (firstKey != null && first > 0) state.scrollToItem(first) }
    ScreenScaffold(scrollState = state) { padding ->
        val side = padding.calculateStartPadding(LocalLayoutDirection.current)
        TransformingLazyColumn(
            contentPadding = if (edge == null) padding else PaddingValues(side, padding.calculateTopPadding(), side, edgeRoom(compact) + 6.dp),
            state = state, verticalArrangement = Arrangement.spacedBy(4.dp),
        ) { Rows(this, spec, compact).content() }
        if (edge != null) {
            Box(Modifier.fillMaxSize(), Alignment.BottomCenter) {
                // A lista some aos poucos atrás do botão, em vez de aparecer cortada.
                Box(Modifier.fillMaxWidth().height(edgeRoom(compact) + 14.dp).background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black, Color.Black))))
                edge()
            }
        }
    }
}

/** A altura que a ação principal ocupa, com a folga que a curva da tela pede embaixo. */
private fun edgeRoom(compact: Boolean) = EDGE_HEIGHT + 15.dp

private val EDGE_HEIGHT = 44.dp

/**
 * A ação principal da tela. É um botão em pílula e não o EdgeButton: naquele, com a letra grande, só cabiam cinco letras
 * ("Per…"). Este é estreito o bastante para a curva de baixo não cortar os cantos e largo o bastante para "Responder".
 */
@Composable
internal fun Edge(label: String, @DrawableRes icon: Int, enabled: Boolean = true, colors: ButtonColors = ButtonDefaults.buttonColors(), click: () -> Unit) {
    val compact = LocalCompact.current
    // O ícone só entra quando sobra lugar: o texto diz mais do que ele.
    val room = label.length <= if (compact) 5 else 7
    Button(
        click, Modifier.padding(bottom = edgeRoom(compact) - EDGE_HEIGHT).fillMaxWidth(if (compact) 0.64f else 0.58f).height(EDGE_HEIGHT), enabled = enabled, colors = colors,
        contentPadding = PaddingValues(horizontal = 10.dp),
    ) {
        Row(Modifier.fillMaxWidth(), Arrangement.Center, Alignment.CenterVertically) {
            if (room) Icon(painterResource(icon), null, Modifier.padding(end = 6.dp).size(18.dp))
            Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
internal fun primary() = ButtonDefaults.buttonColors()

@Composable
internal fun danger() = ButtonDefaults.buttonColors(
    containerColor = MaterialTheme.colorScheme.errorContainer, contentColor = MaterialTheme.colorScheme.onErrorContainer,
    secondaryContentColor = MaterialTheme.colorScheme.onErrorContainer, iconColor = MaterialTheme.colorScheme.error,
)

/** Fundo com a cor do estado, para o que espera o dono saltar aos olhos; o ícone e o texto dizem qual é. */
@Composable
internal fun toned(tone: Tone) = ButtonDefaults.buttonColors(
    containerColor = tone.color().copy(alpha = 0.22f).compositeOver(MaterialTheme.colorScheme.surfaceContainerLow), contentColor = MaterialTheme.colorScheme.onSurface,
    secondaryContentColor = MaterialTheme.colorScheme.onSurface, iconColor = tone.color(),
)

@Composable
internal fun Sign(situation: Situation, modifier: Modifier = Modifier.size(ButtonDefaults.IconSize)) =
    Icon(painterResource(situation.icon), situation.label, modifier, situation.tone.color())

/** Anel de andamento: cheio até a porcentagem ou, sem ela, girando. */
@Composable
internal fun Ring(percent: Int?, tone: Tone, modifier: Modifier = Modifier.size(ButtonDefaults.IconSize), stroke: Dp = 3.dp) {
    val colors = ProgressIndicatorDefaults.colors(indicatorColor = tone.color(), trackColor = tone.color().copy(alpha = 0.25f))
    if (percent == null) {
        CircularProgressIndicator(modifier, colors, stroke)
    } else {
        CircularProgressIndicator({ percent / 100f }, modifier, colors = colors, strokeWidth = stroke)
    }
}

/** Ícone e texto na mesma linha, na cor pedida. */
@Composable
internal fun Tag(@DrawableRes icon: Int, text: String, color: Color, modifier: Modifier = Modifier) = Row(modifier, Arrangement.Center, Alignment.CenterVertically) {
    Icon(painterResource(icon), null, Modifier.size(16.dp), color)
    Text(text, Modifier.padding(start = 5.dp), color, style = MaterialTheme.typography.labelMedium)
}

internal class Confirm(val title: String, val text: String = "", val run: () -> Unit)

/** Pergunta antes de fazer o que não tem volta fácil. */
@Composable
internal fun Confirmation(ask: Confirm?, close: () -> Unit) {
    // O texto continua na tela enquanto a caixa se fecha.
    val last = remember { arrayOfNulls<Confirm>(1) }
    if (ask != null) last[0] = ask
    val shown = last[0]
    AlertDialog(
        visible = ask != null, onDismissRequest = close,
        confirmButton = {
            AlertDialogDefaults.ConfirmButton({
                close()
                shown?.run?.invoke()
            })
        },
        title = { Text(shown?.title.orEmpty(), textAlign = TextAlign.Center) },
        text = shown?.text?.takeIf { it.isNotEmpty() }?.let { { Text(it, textAlign = TextAlign.Center) } },
    )
}

internal class Input(val speak: () -> Unit, val type: () -> Unit)

/** Fala ou teclado do sistema. Falar abre direto o reconhecimento de voz; em aparelho sem ele, abre a entrada de texto. */
@Composable
internal fun rememberInput(label: String, done: (String) -> Unit): Input {
    val result by rememberUpdatedState(done)
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { answer ->
        if (answer.resultCode != Activity.RESULT_OK) return@rememberLauncherForActivityResult
        val text = answer.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
            ?: RemoteInput.getResultsFromIntent(answer.data)?.getCharSequence("text")?.toString()
        text?.trim()?.takeIf { it.isNotEmpty() }?.let(result)
    }
    return remember(label) {
        val type = {
            val intent = RemoteInputIntentHelper.createActionRemoteInputIntent()
            RemoteInputIntentHelper.putRemoteInputsExtra(intent, listOf(RemoteInput.Builder("text").setLabel(label).build()))
            runCatching { launcher.launch(intent) }
            Unit
        }
        Input({ runCatching { launcher.launch(Dictation.intent().putExtra(RecognizerIntent.EXTRA_PROMPT, label)) }.onFailure { type() } }, type)
    }
}

@Composable
internal fun Notice(text: String?, seen: () -> Unit) {
    if (text == null) return
    LaunchedEffect(text) {
        delay(2600)
        seen()
    }
    Box(Modifier.fillMaxWidth().padding(horizontal = 26.dp).padding(top = 30.dp), Alignment.TopCenter) {
        Text(
            text, Modifier.clip(RoundedCornerShape(18.dp)).background(MaterialTheme.colorScheme.primaryContainer).padding(horizontal = 14.dp, vertical = 8.dp)
                .semantics { liveRegion = LiveRegionMode.Polite },
            MaterialTheme.colorScheme.onPrimaryContainer, textAlign = TextAlign.Center, maxLines = 4, style = MaterialTheme.typography.bodyMedium,
        )
    }
}

/** Miniatura de uma imagem; o toque amplia. `load` bloqueia e roda fora da thread principal. */
@Composable
internal fun Thumb(picture: Picture, modifier: Modifier, load: () -> Bitmap, click: () -> Unit) {
    val image by produceState<Result<Bitmap>?>(null, picture.id) { value = withContext(Dispatchers.IO) { runCatching(load) } }
    val bitmap = image?.getOrNull()
    Box(
        modifier.aspectRatio(1.5f).clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .clickable(onClickLabel = "Ampliar", role = Role.Image, onClick = click).semantics { contentDescription = "Imagem: " + picture.caption.ifEmpty { "sem legenda" } },
        Alignment.Center,
    ) {
        when {
            bitmap != null -> Image(bitmap.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            image == null -> CircularProgressIndicator(Modifier.size(20.dp))
            else -> Icon(painterResource(R.drawable.otg_image), null, Modifier.size(22.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** Até duas miniaturas por linha. */
@Composable
internal fun Thumbs(pictures: List<Picture>, modifier: Modifier, load: (Picture) -> Bitmap, open: (Picture) -> Unit) = Column(modifier, Arrangement.spacedBy(4.dp)) {
    for (pair in pictures.chunked(2)) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp)) {
            for (picture in pair) Thumb(picture, Modifier.weight(1f), { load(picture) }) { open(picture) }
            if (pair.size == 1) Box(Modifier.weight(1f))
        }
    }
}

internal fun age(at: Long, now: Long = System.currentTimeMillis()): String {
    val minutes = (now - at) / 60_000
    return when {
        at <= 0 -> ""
        minutes < 1 -> "agora"
        minutes < 60 -> "há $minutes min"
        minutes < 48 * 60 -> "há ${minutes / 60} h"
        else -> "há ${minutes / 1440} d"
    }
}

/** Nome curto do agente para uma linha apertada. */
internal fun short(agent: String) = agentName(agent).removeSuffix(" Code")

/** Os testes em duas palavras, para o fim de uma linha. */
internal fun seal(tests: Tests?): String? = when (tests?.state) {
    null -> null
    TestState.RUNNING -> "testando"
    TestState.PASSED -> "testes ok"
    TestState.FAILED -> tests.failed?.takeIf { it > 0 }?.let { if (it == 1) "1 teste falhou" else "$it testes falharam" } ?: "testes falharam"
}
