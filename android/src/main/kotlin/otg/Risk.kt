package otg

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

    /** Motivo para exigir a leitura na conversa, ou null quando dá para aprovar daqui. */
    fun reason(pending: Pending): String? {
        if (!pending.permission) return null
        if (pending.allowOnce == null) return "Este pedido precisa ser visto na conversa."
        if (pending.summary.isBlank()) return "Abra para ver o que será feito."
        if (pending.summary.length > LONG || pending.summary.lineSequence().count() > 3 || pending.detail.length > DETAIL_LIMIT) {
            return "Comando longo: abra para ler antes de permitir."
        }
        return if (isDangerous(pending.title + "\n" + pending.tool + "\n" + pending.summary + "\n" + pending.detail)) {
            "Ação de risco: abra para ler antes de permitir."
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
