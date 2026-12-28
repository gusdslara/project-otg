package otg

import otg.project.R

/** Uma conversa em uma máquina. As telas e os avisos guardam a conversa cada um do seu jeito; a conta só precisa disto. */
interface Seat {
    val pc: String
    val session: Session
}

/** Um pedido aberto: de qual conversa é e a linha que o descreve. */
data class Asked(val pc: String, val session: String, val brief: Brief, val at: Long)

/** A conta do que espera o dono e do que anda. É uma só para a tela inicial, o bloco, a complicação e os avisos dizerem o mesmo. */
object Tally {
    /** Uma conversa que parou há mais tempo que isto já foi vista; ela continua na lista. Vale igual no console web. */
    const val WINDOW = 72 * 3_600_000L

    /** O card que acompanha uma conversa, quando o quadro o conhece. */
    fun card(cards: List<Card>, seat: Seat): Card? = cards.firstOrNull { card ->
        card.id == seat.session.card || card.id == seat.session.cardRef?.id || card.sessionHost == seat.pc && card.session == seat.session.id
    }

    /** Conversas paradas à espera do dono, sem pedido aberto nem card que já conte por elas. */
    fun <S : Seat> stuck(seats: List<S>, asking: Set<Pair<String, String>>, cards: List<Card>, now: Long): List<S> = seats.filter {
        it.session.situation.needsYou && (it.session.waiting || now - it.session.situationAt <= WINDOW) && (it.pc to it.session.id) !in asking && card(cards, it) == null
    }

    /** Cards à espera do dono. O que espera por um pedido já aberto na conversa conta pelo pedido. */
    fun held(cards: List<Card>, asking: Set<Pair<String, String>>): List<Card> = cards.filter { it.situation.needsYou && (it.sessionHost to it.session) !in asking }

    /**
     * O andamento de uma conversa. Ligada a um card, vale o percentual dele, para a mesma conversa não ter um número em cada
     * tela; as tarefas da IA vão por escrito.
     */
    fun pace(seat: Seat, cards: List<Card>): Pace {
        val session = seat.session
        val card = card(cards, seat)
        // Card do motor que ainda não chegou aqui: melhor nenhum número do que o errado.
        if (card == null && session.card.isEmpty()) return Pace(session.progress?.percent)
        return Pace(card?.progress?.percent, session.progress?.takeIf { it.total > 0 }?.let { trn(R.plurals.tasks_of, it.total, it.done, it.total) }.orEmpty(), true)
    }

    fun moving(cards: List<Card>): List<Card> = cards.filter { it.situation == Situation.WORKING }

    /** Conversas trabalhando que não são de um card que também trabalha: esse conta uma vez só. */
    fun <S : Seat> talking(seats: List<S>, cards: List<Card>): List<S> {
        val moving = moving(cards)
        return seats.filter { it.session.running && card(cards, it) !in moving }
    }

    fun counts(asks: List<Asked>, seats: List<Seat>, cards: List<Card>, now: Long): Counts {
        val asking = asks.map { it.pc to it.session }.toSet()
        val needs = asks.map { it.brief to it.at } + stuck(seats, asking, cards, now).map { brief(it, cards) to it.session.situationAt } + held(cards, asking).map { brief(it) to it.situationAt }
        val works = moving(cards).map { brief(it).copy(tasks = tasks(it, seats, cards)) to it.situationAt } + talking(seats, cards).map { brief(it, cards) to it.session.updated }
        val urgent = needs.sortedWith(compareBy<Pair<Brief, Long>> { it.first.situation.rank }.thenByDescending { it.second }).firstOrNull()
        return Counts(needs.size, works.size, urgent?.first, works.maxByOrNull { it.second }?.first)
    }

    fun brief(card: Card) = Brief(card.situation, card.name, card.headline, card.progress?.percent, Links.of(card))

    fun brief(seat: Seat, cards: List<Card>): Brief = with(seat.session) {
        val pace = pace(seat, cards)
        Brief(situation, title, headline, pace.percent.takeIf { running }, Links.session(seat.pc, id), pace.tasks.takeIf { running }.orEmpty())
    }

    /** As tarefas da conversa que trabalha neste card. */
    fun tasks(card: Card, seats: List<Seat>, cards: List<Card>): String = seats.firstOrNull { it.session.running && card(cards, it) == card }?.let { pace(it, cards).tasks }.orEmpty()
}

/** `tasks`: "5 de 8 tarefas", só quando a conversa é de um card (`ofCard`). */
data class Pace(val percent: Int?, val tasks: String = "", val ofCard: Boolean = false)
