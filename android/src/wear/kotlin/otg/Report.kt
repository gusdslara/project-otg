package otg

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import otg.project.R

/** O plano da IA: cada tarefa com o estado em ícone e por escrito, acompanhando a conversa. */
@Composable
internal fun PlanScreen(state: WearState, nav: NavHostController) {
    val todos = state.chat?.todos.orEmpty()
    // Logo depois de o app voltar, a conversa ainda está chegando.
    if (state.chat?.loaded == false) return Screen { loading() }
    if (todos.isEmpty()) return LaunchedEffect(Unit) { nav.popBackStack() }
    Screen {
        title(tr(R.string.plan_count, todos.count { it.done }, todos.size))
        for ((index, todo) in todos.withIndex()) plain("t$index") { modifier -> Task(todo, modifier) }
    }
}

@Composable
private fun Task(todo: Todo, modifier: Modifier) {
    val (icon, tone, said) = when {
        todo.done -> Triple(R.drawable.otg_circle_check, Tone.OK, tr(R.string.todo_done))
        todo.doing -> Triple(R.drawable.otg_loader_circle, Tone.BUSY, tr(R.string.todo_doing))
        else -> Triple(R.drawable.otg_circle_dashed, Tone.MUTED, tr(R.string.todo_missing))
    }
    Row(modifier.padding(horizontal = 10.dp, vertical = 3.dp).semantics(true) { stateDescription = said }) {
        Icon(painterResource(icon), null, Modifier.padding(top = 2.dp).size(18.dp), tone.color())
        Column(Modifier.padding(start = 8.dp)) {
            Text(todo.text, color = if (todo.done) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface, fontWeight = if (todo.doing) FontWeight.Medium else null, style = MaterialTheme.typography.bodyMedium)
            if (todo.doing) Text(said, Modifier.clearAndSetSemantics { }, tone.color(), style = MaterialTheme.typography.labelSmall)
        }
    }
}

/** Os arquivos que a IA mudou: nome, linhas a mais e a menos e um trecho curto de cada um. */
@Composable
internal fun ChangesScreen(state: WearState, nav: NavHostController, phone: (String) -> Unit) {
    val changes = state.changes ?: return LaunchedEffect(Unit) { nav.popBackStack() }
    Screen {
        title(changes.text)
        for ((index, change) in changes.items.withIndex()) plain("f$index") { modifier -> FileChange(change, modifier) }
        val hidden = changes.files - changes.items.size
        if (hidden > 0) note(trn(R.plurals.more_files, hidden))
        state.chat?.let { chat -> button(tr(R.string.see_all_on_phone), R.drawable.otg_phone) { phone(Links.session(chat.machine.id, chat.id)) } }
    }
}

@Composable
private fun FileChange(change: Edited, modifier: Modifier) = Column(modifier.padding(bottom = 6.dp), Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) {
    Text(change.name, Modifier.padding(horizontal = 10.dp), textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
    if (change.folder.isNotEmpty()) {
        Text(change.folder, Modifier.padding(horizontal = 14.dp), MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
    }
    Row(Modifier.clearAndSetSemantics { contentDescription = trn(R.plurals.lines_added, change.added) + ", " + trn(R.plurals.lines_removed, change.removed) }, Arrangement.spacedBy(10.dp)) {
        Text("+${change.added}", color = Tone.OK.color(), style = MaterialTheme.typography.labelLarge)
        Text("−${change.removed}", color = Tone.DANGER.color(), style = MaterialTheme.typography.labelLarge)
    }
    if (change.patch.isNotBlank()) Snippet(change.patch)
    if (change.more) Text(tr(R.string.last_change), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelSmall)
}

private val HUNK = Regex("@@ -\\S+ \\+(\\d+)\\S* @@.*")

/** As linhas do trecho, com o sinal na frente e a cor junto. O recuo comum sai: na tela estreita ele só empurrava o texto. */
@Composable
private fun Snippet(patch: String) = Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(vertical = 6.dp)) {
    val lines = patch.lines()
    val indent = lines.filter { !it.startsWith("@@") && it.drop(1).isNotBlank() }.minOfOrNull { line -> line.drop(1).takeWhile { it == ' ' || it == '\t' }.length } ?: 0
    for (line in lines) {
        val start = HUNK.matchEntire(line)
        if (start != null) {
            Text(tr(R.string.line, start.groupValues[1]), Modifier.padding(horizontal = 10.dp, vertical = 2.dp), MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
            continue
        }
        val tone = if (line.startsWith("+")) Tone.OK else if (line.startsWith("-")) Tone.DANGER else null
        Row(Modifier.fillMaxWidth().background(tone?.color()?.copy(alpha = 0.16f) ?: MaterialTheme.colorScheme.surfaceContainer).padding(horizontal = 10.dp, vertical = 1.dp)) {
            val color = tone?.color() ?: MaterialTheme.colorScheme.onSurfaceVariant
            Text(if (line.startsWith("+")) "+" else if (line.startsWith("-")) "−" else " ", color = color, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
            Text(line.drop(1).drop(indent).ifBlank { " " }, Modifier.padding(start = 4.dp), if (tone == null) color else MaterialTheme.colorScheme.onSurface, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
        }
    }
}
