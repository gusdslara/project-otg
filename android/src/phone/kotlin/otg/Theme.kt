package otg

import androidx.annotation.DrawableRes
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp

// As mesmas cores do console web (webapp/src/index.css), para a passagem entre nativo e web não aparecer.
private val Dark = darkColorScheme(
    primary = Color(0xFF80E2B9), onPrimary = Color(0xFF061A14), primaryContainer = Color(0xFF12352A), onPrimaryContainer = Color(0xFFEAF0EE),
    secondary = Color(0xFF80E2B9), onSecondary = Color(0xFF061A14), secondaryContainer = Color(0xFF1C2828), onSecondaryContainer = Color(0xFFEAF0EE),
    background = Color(0xFF081010), onBackground = Color(0xFFEAF0EE), surface = Color(0xFF081010), onSurface = Color(0xFFEAF0EE),
    surfaceVariant = Color(0xFF1C2828), onSurfaceVariant = Color(0xFF97A9A6), surfaceContainer = Color(0xFF131D1D), surfaceContainerHigh = Color(0xFF131D1D),
    surfaceContainerHighest = Color(0xFF1C2828), surfaceContainerLow = Color(0xFF0D1616), outline = Color(0xFF6B7F7D), outlineVariant = Color(0xFF263333),
    error = Color(0xFFFF7E76), onError = Color(0xFF2A0A09), errorContainer = Color(0xFF3A1614), onErrorContainer = Color(0xFFFFD9D6),
    tertiary = Color(0xFFF7BC50), onTertiary = Color(0xFF241800), tertiaryContainer = Color(0xFF332711), onTertiaryContainer = Color(0xFFFBE3B4),
)
private val Light = lightColorScheme(
    primary = Color(0xFF00704E), onPrimary = Color(0xFFFCFCFC), primaryContainer = Color(0xFFC7EBDA), onPrimaryContainer = Color(0xFF112021),
    secondary = Color(0xFF00704E), onSecondary = Color(0xFFFCFCFC), secondaryContainer = Color(0xFFE6EDEA), onSecondaryContainer = Color(0xFF112021),
    background = Color(0xFFF4F8F6), onBackground = Color(0xFF112021), surface = Color(0xFFF4F8F6), onSurface = Color(0xFF112021),
    surfaceVariant = Color(0xFFE6EDEA), onSurfaceVariant = Color(0xFF4E5E5F), surfaceContainer = Color.White, surfaceContainerHigh = Color.White,
    surfaceContainerHighest = Color(0xFFE6EDEA), surfaceContainerLow = Color(0xFFECF1EF), outline = Color(0xFF74827E), outlineVariant = Color(0xFFD5DDDA),
    error = Color(0xFFB71824), onError = Color.White, errorContainer = Color(0xFFFBE3E3), onErrorContainer = Color(0xFF5A0B12),
    tertiary = Color(0xFF915200), onTertiary = Color.White, tertiaryContainer = Color(0xFFFBEBCF), onTertiaryContainer = Color(0xFF4A2A00),
)

@Composable
fun OtgTheme(content: @Composable () -> Unit) = MaterialTheme(if (isSystemInDarkTheme()) Dark else Light, content = content)

@Composable
fun Glyph(@DrawableRes icon: Int, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant, size: Int = 20) =
    Icon(painterResource(icon), null, Modifier.size(size.dp), tint)
