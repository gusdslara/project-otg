package otg

import android.app.Application
import android.content.Context
import androidx.annotation.PluralsRes
import androidx.annotation.StringRes
import otg.project.R

/** Guarda o contexto que dá os textos: as regras, o serviço e os avisos também falam com o dono, e não têm tela. */
class OtgApp : Application() {
    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(base)
        app = this
    }

    companion object {
        lateinit var app: Context
            private set
    }
}

/** O texto no idioma do aparelho. Lido a cada uso: o dono pode trocar o idioma com o app aberto. */
fun tr(@StringRes id: Int, vararg values: Any): String = if (values.isEmpty()) OtgApp.app.getString(id) else OtgApp.app.getString(id, *values)

/** O texto que muda com a quantidade. Sem `values`, ele recebe só a quantidade. */
fun trn(@PluralsRes id: Int, count: Int, vararg values: Any): String {
    val resources = OtgApp.app.resources
    // O Android conta o zero em português como singular ("0 conversa"); aqui se lê "0 conversas".
    val quantity = if (count == 0 && resources.configuration.locales[0].language == "pt") 2 else count
    return resources.getQuantityString(id, quantity, *if (values.isEmpty()) arrayOf<Any>(count) else values)
}

/**
 * O que o servidor e as máquinas mandam pronto em português, no idioma do aparelho. O que a pessoa encontra ao entrar, parear ou
 * esperar aprovação tem texto próprio do app; o resto vem das traduções do console (Phrases).
 */
fun said(text: String): String = SAID[text]?.let { tr(it) } ?: Phrases.here()?.hear(text) ?: text

private val SAID = mapOf(
    "Senha inválida." to R.string.said_wrong_password,
    "E-mail ou senha não conferem." to R.string.said_wrong_pair,
    "Entre com o seu e-mail e a sua senha." to R.string.said_need_email,
    // Escrito para quem não tinha onde pôr o código. Aqui tem: falta só dizer de quem é a senha.
    "Atualize o aplicativo para entrar com segundo fator." to R.string.said_need_email,
    "Digite o código do aplicativo autenticador." to R.string.need_second_code,
    "O código não confere ou já foi usado. Espere o próximo e tente de novo." to R.string.said_wrong_code,
    "Espere um administrador aprovar este aparelho." to R.string.said_waiting,
    "Sessão expirada. Entre de novo." to R.string.expired,
    "Dispositivo não pareado." to R.string.said_unpaired,
    "Entre com a senha do console." to R.string.said_sign_in,
    "Ative a conta do administrador para começar a usar." to R.string.said_setup,
    "Muitas tentativas. Espere um pouco antes de tentar de novo." to R.string.said_wait,
    "Código inválido, expirado ou já utilizado." to R.string.said_bad_code,
    "Muitas tentativas de pareamento. Aguarde um minuto." to R.string.said_wait_pairing,
    "Seu acesso não permite isto. Peça a um administrador." to R.string.said_no_permission,
    "Esta máquina roda um OTG que ainda não tem isto. Atualize o OTG dela." to R.string.said_outdated,
)
