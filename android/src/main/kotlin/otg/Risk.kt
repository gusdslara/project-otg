package otg

import androidx.annotation.StringRes
import otg.project.R

/**
 * Decide o que pode ser aprovado de fora da conversa. Na dúvida, exige abrir para ler: o texto da notificação e o do
 * relógio são cortados, e aprovar sem ver o comando inteiro é o erro caro. Negar é sempre permitido.
 */
object Risk {
    const val LONG = 200
    private const val DETAIL_LIMIT = 1200

    private val dangerous = listOf(
        "\\bpush\\b", "\\bmerge\\b", "\\brebase\\b", "\\breset\\s+--hard", "\\bclean\\s+-\\w*[fdx]", "--force\\b", "--no-verify\\b", "\\bbranch\\s+-d\\b",
        "\\bdeploy(er|ment)?\\b", "\\bpublish\\b", "\\bpublicar\\b", "\\brelease\\b", "\\bvercel\\b", "\\bnetlify\\b", "\\bwrangler\\b", "\\bfirebase\\b",
        "\\bkubectl\\b", "\\bhelm\\b", "\\bterraform\\b", "\\bansible", "\\bdocker\\b", "\\bpodman\\b", "\\bsystemctl\\b", "\\bservice\\s",
        "\\brm\\b", "\\brmdir\\b", "\\bunlink\\b", "\\bshred\\b", "\\btrash\\b", "\\bdelete\\b", "\\bremove\\b", "\\bexclu", "\\bapagar\\b", "\\bdrop\\b", "\\btruncate\\b", "\\bprune\\b",
        "\\bsudo\\b", "\\bsu\\b", "\\bdoas\\b", "\\bchmod\\b", "\\bchown\\b", "\\bdd\\b", "\\bmkfs", "\\bkill(all)?\\b", "\\bpkill\\b", "\\breboot\\b", "\\bshutdown\\b",
        "\\bssh\\b", "\\bscp\\b", "\\brsync\\b", "\\bsftp\\b", "\\bcrontab\\b", "\\bgh\\s+(pr|release|repo|secret|workflow)\\b", "\\bpsql\\b", "\\bmysql\\b",
        // Conteúdo que só se conhece ao executar.
        "\\beval\\b", "\\bbase64\\b", "\\bxargs\\b", "\\$\\(", "`", "\\|\\s*(ba|z|da)?sh\\b", "\\b(ba|z|da)?sh\\s+-\\w*c\\b", "\\b(python3?|node|perl|ruby|php)\\s+-\\w*[cer]\\b",
        "\\.env\\b", "\\bsecrets?\\b", "\\bkeystore\\b", "\\bid_(rsa|ed25519)\\b", "[>]\\s*/(etc|usr|bin|boot|dev/sd)",
    ).map { Regex(it, RegexOption.IGNORE_CASE) }

    /** Por que ler antes. `text` serve ao aviso; no relógio, `here` quando o pedido inteiro está na tela e `phone` quando só o celular mostra tudo. */
    enum class Cause(@param:StringRes val text: Int, @param:StringRes val here: Int, @param:StringRes val phone: Int) {
        UNSEEN(R.string.risk_unseen, R.string.risk_unseen, R.string.risk_unseen_phone),
        BLANK(R.string.risk_blank, R.string.risk_blank, R.string.risk_blank_phone),
        LONG(R.string.risk_long, R.string.risk_long_here, R.string.risk_long_phone),
        DANGER(R.string.risk_danger, R.string.risk_danger_here, R.string.risk_danger_phone),
    }

    /** Motivo para exigir a leitura na conversa, ou null quando dá para aprovar daqui. */
    fun reason(pending: Pending): String? = cause(pending)?.let { tr(it.text) }

    fun cause(pending: Pending): Cause? {
        if (!pending.permission) return null
        if (pending.allowOnce == null) return Cause.UNSEEN
        if (pending.summary.isBlank()) return Cause.BLANK
        if (pending.summary.length > LONG || pending.summary.lineSequence().count() > 3 || pending.detail.length > DETAIL_LIMIT) {
            return Cause.LONG
        }
        return if (isDangerous(pending.title + "\n" + pending.tool + "\n" + pending.summary + "\n" + pending.detail)) {
            Cause.DANGER
        } else {
            null
        }
    }

    fun isDangerous(text: String): Boolean {
        // r\m, "r"m e g'it' são o mesmo comando para o shell.
        val plain = text.replace("\\n", "\n").replace(Regex("[\\\\'\"]"), "")
        return dangerous.any { it.containsMatchIn(text) || it.containsMatchIn(plain) }
    }
}
