package otg

import android.Manifest
import android.app.Activity
import android.app.RemoteInput
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.os.SystemClock
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.scrollable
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.modifiers.TextAutoSizeLayoutScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.TransformingLazyColumn
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnState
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
import androidx.wear.compose.material3.LocalContentColor
import androidx.wear.compose.material3.LocalTextStyle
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
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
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
internal class Rows(private val scope: TransformingLazyColumnScope, private val spec: TransformationSpec, val compact: Boolean, val tight: Boolean) {
    fun row(key: Any? = null, content: @Composable TransformingLazyColumnItemScope.(Modifier, SurfaceTransformation) -> Unit) =
        scope.item(key) { content(Modifier.fillMaxWidth().transformedHeight(this, spec), SurfaceTransformation(spec)) }

    /** Sem a altura reduzida dos botões: aplicada a um texto alto, ela deixava o item seguinte por cima dele. */
    fun plain(key: Any? = null, content: @Composable (Modifier) -> Unit) = scope.item(key) { content(Modifier.fillMaxWidth()) }

    /** Na tela pequena o cabeçalho comum ocupava um terço dela e empurrava o primeiro item para trás do botão principal. */
    fun title(text: String) = if (compact) {
        // A lista corta o item em cápsula: com menos margem, a primeira letra de um título largo perdia a ponta.
        plain { modifier -> Text(text, modifier.padding(horizontal = 18.dp).padding(top = 2.dp).semantics { heading() }, textAlign = TextAlign.Center, maxLines = 2, style = MaterialTheme.typography.titleSmall) }
    } else {
        row { modifier, shape -> ListHeader(modifier, transformation = shape) { Text(text, textAlign = TextAlign.Center, maxLines = 2) } }
    }

    fun note(text: String, key: Any? = null, color: @Composable () -> Color = { MaterialTheme.colorScheme.onSurfaceVariant }) = plain(key) { modifier ->
        Text(text, modifier.padding(horizontal = 8.dp, vertical = 4.dp), color(), textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
    }

    fun button(
        label: String, @DrawableRes icon: Int? = null, second: String? = null, enabled: Boolean = true, key: Any? = null,
        colors: @Composable () -> ButtonColors = { ButtonDefaults.filledTonalButtonColors() }, click: () -> Unit,
    ) = entry(label, second, key, enabled, colors, icon?.let { { Icon(painterResource(it), null, Modifier.size(ButtonDefaults.IconSize)) } }, action = true, click = click)

    /** Botão de lista com um sinal próprio na frente: ícone de estado ou anel de andamento. `action`: o texto é o nome de uma ação, e não um título que alguém escreveu. */
    fun entry(
        label: String, second: String?, key: Any? = null, enabled: Boolean = true, colors: @Composable () -> ButtonColors = { ButtonDefaults.filledTonalButtonColors() },
        lead: (@Composable BoxScope.() -> Unit)?, lines: Int = 2, action: Boolean = false, click: () -> Unit,
    ) = row(key) { modifier, shape ->
        Button(
            click, modifier, enabled = enabled, colors = colors(), transformation = shape, icon = lead,
            secondaryLabel = second?.takeIf { it.isNotBlank() }?.let { { Text(it, maxLines = if (compact) 1 else 2, overflow = TextOverflow.Ellipsis) } },
        ) {
            if (action) {
                // Em outro idioma, ou com a letra grande, a ação pode ser mais comprida: a letra diminui antes de o texto ser cortado.
                val style = LocalTextStyle.current
                BasicText(label, style = style.copy(color = LocalContentColor.current), maxLines = lines, overflow = TextOverflow.Ellipsis, autoSize = Whole(style.fontSize))
            } else {
                Text(label, maxLines = lines, overflow = TextOverflow.Ellipsis)
            }
        }
    }

    fun loading() = plain { modifier -> Box(modifier.heightIn(min = 48.dp), Alignment.Center) { CircularProgressIndicator(Modifier.size(28.dp)) } }
}

/** A maior letra, de `most` a 10 sp, em que o texto cabe inteiro e sem partir uma palavra no meio. Se nem na menor couber, fica `most`, com reticências. */
private data class Whole(private val most: TextUnit) : TextAutoSize {
    override fun TextAutoSizeLayoutScope.getFontSize(constraints: Constraints, text: AnnotatedString): TextUnit {
        val sizes = generateSequence(most.value) { it - 0.5f }.takeWhile { it >= 10f }.map { it.sp }
        return sizes.firstOrNull { fits(performLayout(constraints, text, it), text.text) } ?: most
    }

    private fun fits(shown: TextLayoutResult, text: String) = !shown.hasVisualOverflow && (0 until shown.lineCount).none { line ->
        val end = shown.getLineEnd(line)
        shown.isLineEllipsized(line) || end in 1 until text.length && text[end - 1].isLetterOrDigit() && text[end].isLetterOrDigit()
    }
}

/**
 * Uma tela de lista. A coroa rola sempre; `edge` é a ação principal, que fica parada na borda de baixo enquanto a
 * lista rola por trás: no relógio ela precisa estar à mão sem rolar até o fim.
 */
@Composable
internal fun Screen(edge: (@Composable () -> Unit)? = null, follow: Follow? = null, top: String = "", content: Rows.() -> Unit) = key(follow?.id) { Frame(edge, follow, top, content) }

@Composable
private fun Frame(edge: (@Composable () -> Unit)?, follow: Follow?, top: String, content: Rows.() -> Unit) {
    val state = rememberTransformingLazyColumnState()
    val spec = rememberTransformationSpec()
    val compact = LocalCompact.current
    val setup = LocalConfiguration.current
    val small = setup.screenWidthDp < 210
    val tight = small && setup.fontScale > 1.15f
    val news = follow?.let { track(it, state) }
    // Com um `top` novo, como o texto que acabou de ser dito, a lista volta ao começo, onde ele está para conferir.
    LaunchedEffect(top) { if (top.isNotEmpty()) state.scrollToItem(0) }
    val guard = remember { Guard() }
    ScreenScaffold(scrollState = state) { padding ->
        val side = padding.calculateStartPadding(LocalLayoutDirection.current)
        // A hora fica por cima da lista: com a letra grande ela desce mais do que a margem comum do topo.
        val clock = with(LocalDensity.current) { 17.sp.toDp() } + 12.dp
        TransformingLazyColumn(
            contentPadding = PaddingValues(side, maxOf(padding.calculateTopPadding(), clock), side, if (edge == null) padding.calculateBottomPadding() else edgeRoom(small) + 6.dp),
            state = state, verticalArrangement = Arrangement.spacedBy(4.dp),
        ) { Rows(this, spec, compact, tight).content() }
        if (edge != null || news != null) {
            // O dedo que começa a rolar em cima do botão também rola a lista.
            Box(Modifier.fillMaxSize(), Alignment.BottomCenter) {
                Box(Modifier.fillMaxWidth().scrollable(state, Orientation.Vertical, reverseDirection = true), Alignment.BottomCenter) {
                    // A lista some aos poucos atrás do botão, em vez de aparecer cortada.
                    Box(Modifier.fillMaxWidth().height(edgeRoom(small) + if (compact) 6.dp else 14.dp).background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black, Color.Black))))
                    CompositionLocalProvider(LocalGuard provides guard) {
                        if (news != null) Edge(if (compact) tr(R.string.fresh) else tr(R.string.see_fresh), R.drawable.otg_arrow_down, colors = primary(), click = news) else edge?.invoke()
                    }
                }
            }
        }
    }
}

/**
 * Uma lista que cresce pelo fim, como uma conversa: abre no mais novo e acompanha o que chega sem tirar o dono do que
 * está lendo. `first` é a posição do primeiro item de `keys`; `mine`: o último foi o próprio dono que mandou.
 */
internal class Follow(val id: String, val first: Int, val keys: List<Long>, val mine: Boolean)

/** Devolve o que fazer para ver a novidade que chegou fora da tela; nulo quando não há. */
@Composable
private fun track(follow: Follow, state: TransformingLazyColumnState): (() -> Unit)? {
    val scope = rememberCoroutineScope()
    // Guardado: voltar de um print não pode levar a leitura para o fim.
    var oldest by rememberSaveable { mutableLongStateOf(NONE) }
    var newest by rememberSaveable { mutableLongStateOf(NONE) }
    var fresh by rememberSaveable { mutableStateOf(false) }
    val keys = follow.keys
    LaunchedEffect(keys.firstOrNull(), keys.lastOrNull()) {
        if (keys.isEmpty()) return@LaunchedEffect
        val end = follow.first + keys.lastIndex
        val known = keys.indexOf(newest)
        val top = keys.indexOf(oldest)
        val before = newest
        oldest = keys.first()
        newest = keys.last()
        when {
            before == NONE || known < 0 -> state.scrollToItem(end)
            newest != before -> {
                if (follow.mine || state.seen() >= follow.first + known) state.scrollToItem(end) else fresh = true
            }
            // Vieram mais antigas: a leitura segue da que fica logo acima da primeira que já estava aqui.
            top > 0 -> state.scrollToItem(follow.first + top - 1)
        }
    }
    val end = follow.first + keys.lastIndex
    LaunchedEffect(fresh, end) {
        if (fresh) snapshotFlow { state.seen() >= end }.first { it }
        fresh = false
    }
    return if (fresh) ({ scope.launch { state.animateScrollToItem(end) } }) else null
}

/** O último item à vista. O que está atrás do botão principal não conta: ninguém o leu. */
private fun TransformingLazyColumnState.seen() = with(layoutInfo) { visibleItems.lastOrNull { it.offset < viewportSize.height - afterContentPadding }?.index ?: 0 }

private const val NONE = -1L

/**
 * O botão principal troca de função no mesmo lugar ("Falar" vira "Começar"). O segundo toque de quem tocou duas vezes
 * cairia na função nova, então ela só vale depois de um instante.
 */
internal class Guard {
    private var last: Any? = null
    private var since = 0L

    fun see(what: Any) {
        if (last != null && last != what) since = SystemClock.uptimeMillis()
        last = what
    }

    val ready get() = SystemClock.uptimeMillis() - since >= WAIT

    companion object {
        const val WAIT = 800L
    }
}

private val LocalGuard = staticCompositionLocalOf { Guard() }

/**
 * A altura que a ação principal ocupa, com a folga que a curva da tela pede embaixo. Quem decide é o tamanho da tela, não o
 * da letra: na tela grande com a letra grande, a folga e a largura da pequena deixavam a curva cortar os cantos do botão.
 */
private fun edgeRoom(small: Boolean) = EDGE_HEIGHT + if (small) 10.dp else 15.dp

private val EDGE_HEIGHT = 44.dp

/**
 * A ação principal da tela. É um botão em pílula e não o EdgeButton: naquele, com a letra grande, só cabiam cinco letras
 * ("Per…"). Este é estreito o bastante para a curva de baixo não cortar os cantos e largo o bastante para "Responder".
 * `about` diz sobre o que é a ação, quando o mesmo texto pode passar a valer para outra coisa.
 */
@Composable
internal fun Edge(label: String, @DrawableRes icon: Int, enabled: Boolean = true, colors: ButtonColors = ButtonDefaults.buttonColors(), about: String = "", click: () -> Unit) {
    val compact = LocalCompact.current
    val small = LocalConfiguration.current.screenWidthDp < 210
    val guard = LocalGuard.current
    SideEffect { guard.see(label + about) }
    // O ícone só entra quando sobra lugar: o texto diz mais do que ele.
    val room = label.length <= if (compact) 5 else 7
    Button(
        // Desligado, o botão é translúcido: sem o fundo preto a linha da lista atrás dele se misturava ao texto.
        { if (guard.ready) click() }, Modifier.padding(bottom = edgeRoom(small) - EDGE_HEIGHT).fillMaxWidth(if (small) 0.64f else 0.58f).height(EDGE_HEIGHT).background(Color.Black, CircleShape), enabled = enabled, colors = colors,
        contentPadding = PaddingValues(horizontal = 10.dp),
    ) {
        Row(Modifier.fillMaxWidth(), Arrangement.Center, Alignment.CenterVertically) {
            if (room) Icon(painterResource(icon), null, Modifier.padding(end = 6.dp).size(18.dp))
            // Em outro idioma a ação pode ser mais comprida: a letra diminui antes de o texto ser cortado.
            val style = LocalTextStyle.current
            BasicText(
                label, style = style.copy(color = LocalContentColor.current), maxLines = 1, overflow = TextOverflow.Ellipsis,
                autoSize = TextAutoSize.StepBased(minFontSize = 10.sp, maxFontSize = style.fontSize, stepSize = 0.5.sp),
            )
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
    // O anel guarda a primeira função que recebe: ela precisa ler o valor atual, senão ele para no número com que abriu.
    val current by rememberUpdatedState(percent)
    if (percent == null) {
        CircularProgressIndicator(modifier, colors, stroke)
    } else {
        CircularProgressIndicator({ (current ?: 0) / 100f }, modifier, colors = colors, strokeWidth = stroke)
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
            }) { Icon(painterResource(R.drawable.otg_check), tr(R.string.confirm), Modifier.size(28.dp)) }
        },
        dismissButton = { AlertDialogDefaults.DismissButton(close) { Icon(painterResource(R.drawable.otg_x), tr(R.string.cancel), Modifier.size(28.dp)) } },
        title = { Text(shown?.title.orEmpty(), textAlign = TextAlign.Center) },
        text = shown?.text?.takeIf { it.isNotEmpty() }?.let { { Text(it, textAlign = TextAlign.Center) } },
    )
}

internal class Input(val speak: () -> Unit, val type: () -> Unit)

/**
 * Fala ou teclado do sistema. Falar usa primeiro o reconhecimento do relógio: o serviço dele, com a tela daqui, ou a tela de
 * voz do sistema, quando só ela existe. Se nenhum resolver, grava e a máquina transcreve ([Speech]). O que foi dito aparece para
 * conferir antes de seguir; `review` desligado: a tela que pediu já mostra o texto e tem o próprio botão de enviar.
 */
@Composable
internal fun rememberInput(model: WearModel, label: String, review: Boolean = true, done: (String) -> Unit): Input {
    val result by rememberUpdatedState(done)
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var heard by remember { mutableStateOf<Heard?>(null) }
    // Guardado: com a tela de voz do sistema na frente, o app pode ser encerrado antes de a resposta chegar.
    var spoken by rememberSaveable { mutableStateOf(false) }
    val speech = remember {
        Speech(context.applicationContext, scope, model) { next ->
            if (next is Heard.Done && !review) {
                heard = null
                result(next.text)
            } else {
                heard = next
            }
        }
    }
    val close = {
        speech.cancel()
        heard = null
    }
    DisposableEffect(Unit) { onDispose(speech::cancel) }
    val microphone = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) speech.start() else heard = Heard.Failed(tr(R.string.no_microphone), { heard = null }, tr(R.string.close), R.drawable.otg_x)
    }
    val listen = { if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) speech.start() else microphone.launch(Manifest.permission.RECORD_AUDIO) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { answer ->
        val text = answer.data?.takeIf { answer.resultCode == Activity.RESULT_OK }?.let { data ->
            data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() ?: RemoteInput.getResultsFromIntent(data)?.getCharSequence("text")?.toString()
        }?.trim().orEmpty()
        when {
            text.isNotEmpty() && spoken && review -> heard = Heard.Done(text)
            text.isNotEmpty() -> result(text)
            // A tela de voz do sistema fechou sem texto: pode não ter entendido português ou nem ter respondido.
            spoken && model.transcriber() != null -> heard = Heard.Offer {
                model.speechByPc(true)
                listen()
            }
        }
    }
    val type = {
        val intent = RemoteInputIntentHelper.createActionRemoteInputIntent()
        RemoteInputIntentHelper.putRemoteInputsExtra(intent, listOf(RemoteInput.Builder("text").setLabel(label).build()))
        spoken = false
        close()
        runCatching { launcher.launch(intent) }
        Unit
    }
    val speak = {
        if (Dictation.available(context) || model.state.value.byPc && model.transcriber() != null) {
            listen()
        } else {
            spoken = true
            runCatching { launcher.launch(Dictation.intent().putExtra(RecognizerIntent.EXTRA_PROMPT, label)) }.onFailure { if (model.transcriber() != null) listen() else type() }
            Unit
        }
    }
    SpeechScreen(
        heard, speech,
        send = { text ->
            close()
            result(text)
        },
        // O mesmo caminho do primeiro "Falar": direto no microfone, o texto que veio da tela de voz do sistema seria regravado sem a permissão pedida.
        again = speak, type, close,
    )
    return Input(speak, type)
}

@Composable
internal fun Notice(text: String?, seen: () -> Unit) {
    if (text == null) return
    LaunchedEffect(text) {
        // Um aviso comprido, como o que diz o que configurar na máquina, precisa de mais tempo de leitura.
        delay(2600L + 45L * (text.length - 40).coerceIn(0, 100))
        seen()
    }
    Box(Modifier.fillMaxWidth().padding(horizontal = 26.dp).padding(top = 30.dp), Alignment.TopCenter) {
        Text(
            text, Modifier.clip(RoundedCornerShape(18.dp)).background(MaterialTheme.colorScheme.primaryContainer).padding(horizontal = 14.dp, vertical = 8.dp)
                .semantics { liveRegion = LiveRegionMode.Polite },
            MaterialTheme.colorScheme.onPrimaryContainer, textAlign = TextAlign.Center, maxLines = 7, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium,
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
            .clickable(onClickLabel = tr(R.string.enlarge), role = Role.Image, onClick = click).semantics { contentDescription = tr(R.string.picture, picture.caption.ifEmpty { tr(R.string.no_caption) }) },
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
        minutes < 1 -> tr(R.string.age_now)
        minutes < 60 -> tr(R.string.age_minutes, minutes)
        minutes < 48 * 60 -> tr(R.string.age_hours, minutes / 60)
        else -> tr(R.string.age_days, minutes / 1440)
    }
}

/** Nome curto do agente para uma linha apertada. */
internal fun short(agent: String) = agentName(agent).removeSuffix(" Code")

/** Os testes em duas palavras, para o fim de uma linha. */
internal fun seal(tests: Tests?): String? = when (tests?.state) {
    null -> null
    TestState.RUNNING -> tr(R.string.seal_running)
    TestState.PASSED -> tr(R.string.seal_passed)
    TestState.FAILED -> tests.failed?.takeIf { it > 0 }?.let { trn(R.plurals.tests_failed, it) } ?: tr(R.string.seal_failed)
}?.let { if (tests?.previous == true) tr(R.string.seal_before, it) else it }
