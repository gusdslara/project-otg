package otg

import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer
import otg.project.R

/** Algo que espera o dono: um pedido da IA, uma conversa parada ou um card. */
sealed interface Need {
    val situation: Situation
    val at: Long
    val brief: Brief

    data class Asked(val ask: Ask) : Need {
        override val situation get() = ask.situation
        override val at get() = ask.session?.situationAt ?: 0
        override val brief get() = Brief(situation, ask.session?.title ?: ask.machine.name, ask.pending.body, null, Links.session(ask.machine.id, ask.pending.session))
    }

    data class Stuck(val talk: Talk) : Need {
        override val situation get() = talk.session.situation
        override val at get() = talk.session.situationAt
        override val brief get() = Tally.brief(talk, emptyList())
    }

    data class Held(val card: Card) : Need {
        override val situation get() = card.situation
        override val at get() = card.situationAt
        override val brief get() = Tally.brief(card)
    }
}

/** Trabalho em andamento: um card ou uma conversa sem card. `tasks`: as tarefas da IA por escrito, quando o percentual é o do card. */
data class Work(val title: String, val text: String, val percent: Int?, val tasks: String, val tests: Tests?, val at: Long, val card: Card?, val talk: Talk?)

/** Projeto onde dá para começar uma sessão, na máquina em que ele abre melhor agora. */
data class Folder(val machine: Machine, val project: ProjectFolder, val last: Long)

/** O que a tela inicial mostra, com a mesma conta ([Tally]) que os avisos, o bloco e a complicação usam. */
object Overview {
    /** Do mais urgente para o menos. A conversa de um card conta uma vez só: pelo pedido aberto, senão pelo card. */
    fun needs(state: WearState, now: Long = System.currentTimeMillis()): List<Need> {
        val asking = state.asks.map { it.machine.id to it.pending.session }.toSet()
        val stuck = Tally.stuck(state.sessions, asking, state.cards, now)
        return (state.asks.map(Need::Asked) + stuck.map(Need::Stuck) + Tally.held(state.cards, asking).map(Need::Held)).sortedWith(compareBy<Need> { it.situation.rank }.thenByDescending { it.at })
    }

    fun works(state: WearState): List<Work> {
        val list = Tally.moving(state.cards).map { card -> Work(card.name, card.headline, card.progress?.percent, Tally.tasks(card, state.sessions, state.cards), card.tests, card.situationAt, card, state.talk(card.sessionHost, card.session)) } +
            Tally.talking(state.sessions, state.cards).map {
                val pace = Tally.pace(it, state.cards)
                Work(it.session.title, it.session.headline, pace.percent, pace.tasks, it.session.tests, it.session.updated, null, it)
            }
        return list.sortedByDescending { it.at }
    }

    fun counts(state: WearState, now: Long = System.currentTimeMillis()): Counts = Tally.counts(
        state.asks.map { Asked(it.machine.id, it.pending.session, Need.Asked(it).brief, it.session?.situationAt ?: 0) }, state.sessions, state.cards, now,
    )

    /** Onde começar: as pastas usadas por último vêm primeiro. */
    fun folders(state: WearState): List<Folder> = places(state).groupBy { it.first }.values.map { same -> same.first().second.copy(last = same.maxOf { it.second.last }) }.sortedWith(order)

    /** Todos os lugares de todos os projetos: o mesmo repositório em cada máquina que o tem. */
    fun everywhere(state: WearState): List<Folder> = places(state).map { it.second }

    fun folder(state: WearState, pc: String, project: String): Folder? = everywhere(state).firstOrNull { it.machine.id == pc && it.project.id == project }

    private val order = compareBy<Folder> { it.project.root }.thenByDescending { it.project.ability.ready }.thenByDescending { it.last }.thenBy { it.project.name.lowercase() }

    /**
     * O projeto é o repositório, com o nome dele, esteja em quantas máquinas estiver. Sem repositório, valem como a mesma as pastas de
     * mesmo nome em máquinas diferentes. A que responde vem antes da que está fora do ar.
     */
    private fun places(state: WearState): List<Pair<String, Folder>> {
        val all = state.machines.flatMap { machine ->
            val seen = mutableMapOf<String, Int>()
            state.pcs[machine.id]?.projects.orEmpty().map { project ->
                val key = if (project.repo.isNotEmpty()) "repo " + project.repo.lowercase() else (if (project.root) "root " else "name ") + project.name.lowercase().let { it + " " + seen.merge(it, 1, Int::plus) }
                key to Folder(machine, project, state.sessions.filter { it.machine.id == machine.id && it.session.project == project.id }.maxOfOrNull { it.session.updated } ?: 0)
            }
        }
        val names = shortNames(all.map { it.second.project.repo })
        return all.map { (key, folder) -> key to folder.copy(project = folder.project.copy(name = names[folder.project.repo.lowercase()] ?: folder.project.name)) }
            .sortedWith(compareBy<Pair<String, Folder>> { it.second.machine.name in state.errors }.thenBy(order) { it.second })
    }

    /** O nome do repositório; com dois donos de repositórios de mesmo nome, dono/nome. */
    private fun shortNames(repos: List<String>): Map<String, String> {
        val each = repos.filter { it.isNotEmpty() }.distinctBy { it.lowercase() }
        val times = each.groupingBy { it.substringAfterLast('/').lowercase() }.eachCount()
        return each.associate { it.lowercase() to if (times[it.substringAfterLast('/').lowercase()] == 1) it.substringAfterLast('/') else it }
    }

    /** O agente usado por último nesta pasta, senão nesta máquina, senão o primeiro que funciona. */
    fun agent(state: WearState, pc: String, project: String): String {
        val ready = state.pcs[pc]?.agents.orEmpty().filter { it.ability.ready }.map { it.id }
        val used = state.sessions.filter { it.machine.id == pc && it.session.agent in ready }.sortedByDescending { it.session.updated }
        return (used.firstOrNull { it.session.project == project } ?: used.firstOrNull())?.session?.agent ?: ready.firstOrNull().orEmpty()
    }

    /** Completa o que falta em uma sessão nova com os padrões. */
    fun session(state: WearState, draft: Draft): Draft {
        val folders = folders(state)
        val folder = folder(state, draft.pc, draft.project) ?: folders.firstOrNull { it.project.ability.ready } ?: return draft
        val ready = state.pcs[folder.machine.id]?.agents.orEmpty().filter { it.ability.ready }.map { it.id }
        val next = draft.copy(pc = folder.machine.id, project = folder.project.id, agent = draft.agent.takeIf { it in ready } ?: agent(state, folder.machine.id, folder.project.id))
        // O modelo e o esforço são de um agente: com outro, ou no outra máquina, voltam ao padrão.
        return if (next.agent == draft.agent && next.pc == draft.pc) next else next.copy(model = "", effort = "")
    }

    /** Repositórios do quadro, cada um uma vez e o do card mexido por último primeiro. Em duas máquinas, vale a que tem a automação ligada. */
    fun repos(state: WearState): List<Repo> {
        val last = state.cards.groupBy { it.project }.mapValues { (_, cards) -> cards.maxOf { it.situationAt } }
        val names = shortNames(state.repos.map { it.repo })
        return state.repos.groupBy { it.repo.lowercase().ifEmpty { it.id } }.values
            .map { same -> same.sortedByDescending { it.enabled }.first().let { it.copy(name = names[it.repo.lowercase()] ?: it.name) } to same.maxOf { last[it.name] ?: 0L } }
            .sortedWith(compareByDescending<Pair<Repo, Long>> { it.second }.thenBy { it.first.name }).map { it.first }
    }

    fun card(state: WearState, draft: Draft): Draft = if (state.repos.any { it.id == draft.repo }) draft else draft.copy(repo = repos(state).firstOrNull()?.id.orEmpty())

    /** Por que o comando por voz não funciona agora, ou null quando funciona em alguma máquina. */
    fun voiceOff(state: WearState): String? {
        val able = state.machines.filter { it.name !in state.errors }.mapNotNull { state.pcs[it.id]?.command }
        return when {
            able.isEmpty() -> tr(R.string.no_machine)
            able.any { it.ready } -> null
            else -> able.first().reason.ifEmpty { tr(R.string.voice_not_set) }
        }
    }
}

sealed interface Destination {
    data object Needs : Destination

    data object Talks : Destination

    data class Conversation(val machine: Machine, val session: String, val draft: String = "") : Destination

    data class NewSession(val draft: Draft) : Destination

    data class NewCard(val draft: Draft) : Destination

    data class OfCard(val id: String) : Destination

    data class Unknown(val reason: String) : Destination
}

/** Traduz o que o interpretador da máquina entendeu para uma tela do relógio, já preenchida. Quem confirma é o dono, nela. */
object Command {
    /** Os nomes que o relógio conhece: sem eles, quem interpreta não sabe de quem é um nome dito pela metade ou mal ouvido. */
    fun names(state: WearState): JSONObject {
        fun list(all: List<String>) = JSONArray(all.filter { it.isNotBlank() }.distinct().take(40))
        return json(
            "projects" to list(Overview.folders(state).map { it.project.name } + Overview.repos(state).map { it.name }),
            "sessions" to list(state.sessions.sortedByDescending { it.session.updated }.map { it.session.title }),
            "cards" to list(state.cards.filter { it.column != "delivered" }.sortedByDescending { it.situationAt }.map { it.name }),
        )
    }

    /** A máquina que interpreta: um ligado que saiba fazer isso. */
    fun reader(state: WearState): Machine? = state.machines.filter { it.name !in state.errors }.let { on -> on.firstOrNull { state.pcs[it.id]?.command?.ready == true } ?: on.firstOrNull() }

    fun resolve(result: JSONObject, state: WearState): Destination {
        val text = result.text("text")
        return when (result.text("action")) {
            "list_pending", "decision" -> Destination.Needs
            "open_project" -> Destination.Talks
            "start" -> {
                val folder = named(Overview.everywhere(state).filter { matches(it.machine.name + " " + it.machine.id, result.text("machine")) }, result.text("project")) { listOf(it.project.name, it.project.id) }.firstOrNull()
                Destination.NewSession(Overview.session(state, Draft(folder?.machine?.id.orEmpty(), folder?.project?.id.orEmpty(), result.text("agent"), text = text)))
            }
            "card_create" -> Destination.NewCard(Overview.card(state, Draft(repo = named(Overview.repos(state), result.text("project")) { listOf(it.name) }.firstOrNull()?.id.orEmpty(), text = text)))
            "card_start", "card_move" -> state.cards.filter { matches(it.name, result.text("session")) && matches(it.project, result.text("project")) }
                .minByOrNull { it.situation.rank }?.let { Destination.OfCard(it.id) } ?: Destination.Unknown(tr(R.string.card_not_found))
            "open_session", "message", "interrupt", "resume" -> {
                val found = state.sessions.filter { row ->
                    matches(row.machine.name + " " + row.machine.id, result.text("machine")) && matches(row.project + " " + row.session.project, result.text("project")) &&
                        matches(row.session.agent, result.text("agent")) && matches(row.session.title, result.text("session"))
                }.sortedWith(compareByDescending<Talk> { it.session.active }.thenByDescending { it.session.updated })
                // O nome inteiro ganha de quem só o contém; sem nome, a que está em andamento.
                val target = named(found, result.text("session")) { listOf(it.session.title) }.firstOrNull() ?: found.firstOrNull() ?: return Destination.Unknown(tr(R.string.talk_not_found))
                Destination.Conversation(target.machine, target.session.id, if (result.text("action") == "message") text else "")
            }
            "unknown" -> Destination.Unknown(tr(R.string.not_understood))
            else -> Destination.Unknown(tr(R.string.do_on_phone))
        }
    }

    private fun matches(value: String, wanted: String) = wanted.isBlank() || normal(wanted) in normal(value)

    /** Quem tem esse nome, o nome inteiro na frente de quem só o contém; sem nome, ninguém, e vale o padrão. */
    private fun <T> named(all: List<T>, wanted: String, names: (T) -> List<String>): List<T> = if (wanted.isBlank()) emptyList() else
        all.filter { item -> names(item).any { matches(it, wanted) } }.sortedByDescending { item -> names(item).any { normal(it) == normal(wanted) } }

    private fun normal(value: String) = Normalizer.normalize(value.lowercase().trim(), Normalizer.Form.NFD).replace(Regex("\\p{M}"), "")
}
