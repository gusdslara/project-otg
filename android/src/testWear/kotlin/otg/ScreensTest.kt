package otg

import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner

/** As telas do relógio de ponta a ponta, nos dois tamanhos de tela redonda e com a letra em 1,3. */
@RunWith(ParameterizedRobolectricTestRunner::class)
class ScreensTest(private val dp: Int) {
    private val server = FakeServer()
    private val desk = Desk(server)
    private val passed = json("state" to "passed", "total" to 128, "passed" to 128, "failed" to 0)
    private val working = row("s2", "working", 9, "updated" to 9, "progress" to json("percent" to 62, "done" to 5, "total" to 8, "label" to "Rodando os testes"), "tests" to passed)

    private var open: Stage? = null

    private fun stage() = Stage(dp, server = server).also { open = it }

    private fun allow(summary: String) = permission("p1", "s1", summary).put(
        "options", list(json("id" to "allow", "kind" to "once", "label" to "Permitir"), json("id" to "allow_session", "kind" to "session", "label" to "Nesta conversa"), json("id" to "deny", "kind" to "deny", "label" to "Negar")),
    )

    @After
    fun close() {
        open?.close() ?: server.close()
    }

    @Test
    fun `o início mostra primeiro o que espera, o que roda com a porcentagem e o botão Falar`() {
        desk.sessions = listOf(row("s1", "question", 5), working)
        desk.pending = listOf(question("p1", "s1", "Postgres", "SQLite"))
        val stage = stage()
        assertTrue(stage.shows("1 espera você"))
        assertTrue("o botão Falar fica à mão sem rolar", stage.shows("Falar"))
        assertTrue("a área de toque do botão principal", stage.target("Falar").height >= 44f)
        assertEquals(emptyList<String>(), stage.broken())
        stage.see("62%")
        stage.see("Nova sessão")
        stage.see("Novo card")
        assertEquals(emptyList<String>(), stage.broken())
    }

    @Test
    fun `responder uma pergunta de escolha única custa dois toques`() {
        desk.sessions = listOf(row("s1", "question", 5))
        desk.pending = listOf(question("p1", "s1", "Postgres", "SQLite"))
        val stage = stage()
        stage.tap("Conversa s1")
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Postgres")
        stage.until("a resposta chegar ao PC") { server.posts("/v1/decision").isNotEmpty() }
        assertEquals("Postgres", server.posts("/v1/decision").single().body.getJSONObject("answers").getString("Qual banco usar?"))
    }

    @Test
    fun `a pergunta de várias escolhas marca as opções e envia todas`() {
        desk.sessions = listOf(row("s1", "question", 5))
        desk.pending = listOf(question("p1", "s1", "Postgres", "SQLite", "Redis").apply { getJSONArray("questions").getJSONObject(0).put("multiSelect", true) })
        val stage = stage()
        stage.link.value = Glance.NEEDS
        stage.settle()
        stage.tap("Postgres")
        stage.tap("Redis")
        stage.tap("Enviar")
        stage.until("as respostas chegarem ao PC") { server.posts("/v1/decision").isNotEmpty() }
        val sent = server.posts("/v1/decision").single().body.getJSONObject("answers").get("Qual banco usar?").toString()
        assertTrue(sent, "Postgres" in sent && "Redis" in sent && "SQLite" !in sent)
    }

    @Test
    fun `a permissão mostra o comando antes do botão e deixa permitir só nesta conversa`() {
        desk.sessions = listOf(row("s1", "permission", 5))
        desk.pending = listOf(allow("bun test"))
        val stage = stage()
        // Um pedido só: o endereço do bloco e da complicação abre direto nele.
        stage.link.value = Glance.NEEDS
        stage.settle()
        assertTrue("o comando aparece sem rolar, junto com Permitir", stage.shows("bun test") && stage.shows("Permitir"))
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Nesta conversa")
        stage.until("a decisão chegar ao PC") { server.posts("/v1/decision").isNotEmpty() }
        assertEquals("allow_session", server.posts("/v1/decision").single().body.getString("option"))
    }

    @Test
    fun `o comando de risco não oferece a conversa inteira e pede confirmação antes de permitir`() {
        desk.sessions = listOf(row("s1", "permission", 5))
        desk.pending = listOf(allow("rm -rf build"))
        val stage = stage()
        stage.link.value = Glance.NEEDS
        stage.settle()
        stage.tap("Permitir")
        assertTrue(stage.asking())
        assertTrue(server.posts("/v1/decision").isEmpty())
        stage.confirm()
        stage.until("a decisão chegar ao PC") { server.posts("/v1/decision").isNotEmpty() }
        assertEquals("allow", server.posts("/v1/decision").single().body.getString("option"))
    }

    @Test
    fun `o comando de risco não mostra Nesta conversa`() {
        desk.sessions = listOf(row("s1", "permission", 5))
        desk.pending = listOf(allow("rm -rf build"))
        val stage = stage()
        stage.link.value = Glance.NEEDS
        stage.settle()
        stage.see("Negar")
        stage.see("Ver conversa")
        assertFalse(stage.texts().toString(), stage.texts().any { "Nesta conversa" in it })
    }

    @Test
    fun `a conversa abre na última mensagem, resume as ferramentas e deixa tirar da fila e interromper`() {
        desk.sessions = listOf(working)
        val messages = (1..6).map { json("sequence" to it * 2, "role" to if (it % 2 == 1) "user" else "assistant", "text" to "Mensagem $it " + "bem longa ".repeat(12), "at" to it) } +
            json("sequence" to 11, "role" to "tool", "text" to "", "tool" to json("title" to "bun test", "state" to "done"))
        desk.details["s2"] = json(
            "session" to working, "running" to true, "messages" to JSONArray(messages.sortedBy { it.getLong("sequence") }), "pending" to JSONArray(),
            "queue" to list(json("id" to "q1", "text" to "Depois rode o lint")),
        )
        val stage = stage()
        stage.tap("Conversa s2")
        stage.until("a conversa carregar") { stage.model.state.value.chat?.loaded == true && stage.texts().any { "Mensagem 6" in it } }
        assertTrue("abre na última mensagem", stage.shows("Mensagem 6"))
        assertFalse("as antigas ficam para cima", stage.shows("Mensagem 3"))
        assertEquals(emptyList<String>(), stage.broken())
        assertTrue(stage.shows("1 ferramenta · bun test"))
        stage.see("62% · 5 de 8 · Rodando os testes")
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Depois rode o lint")
        assertTrue(server.posts("/v1/queue").isEmpty())
        stage.confirm()
        stage.until("a fila mudar no PC") { server.posts("/v1/queue").isNotEmpty() }
        assertEquals("remove q1", server.posts("/v1/queue").single().body.let { it.getString("action") + " " + it.getString("id") })
        stage.idle()
        stage.tap("Interromper")
        stage.until("a interrupção chegar ao PC") { server.posts("/v1/interrupt").isNotEmpty() }
        assertEquals("s2", server.posts("/v1/interrupt").single().body.getString("session"))
    }

    @Test
    fun `o kanban mostra seções, andamento e testes, e pausar tudo pede confirmação`() {
        desk.cards = listOf(
            card("c1", "working", 5, "number" to 7, "title" to "Fila editável", "progress" to json("percent" to 40, "done" to 2, "total" to 5), "tests" to passed),
            card("c2", "idle", 3, "number" to 8, "title" to "Tema escuro", "column" to "ideas"),
        )
        val stage = stage()
        stage.tap("Kanban")
        stage.see(Card.column("coding"), exact = true)
        stage.see("#7 Fila editável")
        assertTrue(stage.texts().toString(), stage.texts().any { "40%" in it && "testes ok" in it })
        assertEquals(emptyList<String>(), stage.broken())
        stage.see(Card.column("ideas"), exact = true)
        stage.tap("Pausar tudo")
        assertTrue(stage.asking())
        stage.dismiss()
        stage.settle()
        assertTrue("desistir não pausa nada", server.posts("/controls").isEmpty())
        stage.tap("Pausar tudo")
        stage.confirm()
        stage.until("a pausa chegar ao servidor") { server.posts("/controls").isNotEmpty() }
        assertTrue(server.posts("/controls").single().body.getBoolean("paused"))
    }

    @Test
    fun `no quadro, cada estado tem o próprio ícone, também com andamento`() {
        val states = Situation.entries.filter { it != Situation.WORKING }
        desk.cards = states.mapIndexed { index, state -> card("c$index", state.id, 5, "number" to index + 1, "title" to "Card ${state.id}", "progress" to json("percent" to 24, "done" to 1, "total" to 4)) }
        val stage = stage()
        stage.tap("Kanban")
        for ((index, state) in states.withIndex()) {
            while (stage.drag(-400f) && !stage.shows("Novo card")) Unit
            val title = stage.see("#${index + 1} Card ${state.id}")
            assertTrue("${state.id}: " + stage.texts(), stage.icon(title, state.label))
        }
    }

    @Test
    fun `o card mostra andamento, testes, critérios e atividades, e a ação certa pede confirmação`() {
        val ready = card(
            "c1", "working", 5, "number" to 7, "title" to "Reconexão", "column" to "ready", "version" to 4, "progress" to json("percent" to 73, "done" to 1, "total" to 2), "tests" to passed,
            "acceptance" to list(json("text" to "Nenhuma mensagem some", "done" to true), json("text" to "Reconecta em 2 s", "done" to false)),
            "coder" to json("agent" to "claude", "model" to "opus", "effort" to "high"),
        )
        desk.cards = listOf(ready)
        desk.pages["c1"] = json("card" to ready, "events" to list(json("seq" to 1, "author" to "coder", "kind" to "plan", "text" to "Vou confirmar cada entrega.", "at" to 1_700_000_000_000, "important" to true)))
        val stage = stage()
        stage.link.value = Links.card("c1")
        stage.until("o card carregar") { stage.model.state.value.card?.events?.isNotEmpty() == true }
        assertTrue(stage.shows("73% concluído"))
        assertTrue("a ação do momento fica à mão", stage.shows("Review"))
        assertEquals(emptyList<String>(), stage.broken())
        stage.see("128 testes")
        stage.see("Critérios · 1 de 2")
        stage.see("Reconecta em 2 s")
        stage.see("Programa: ")
        stage.see("IA · Plano · ")
        stage.see("Vou confirmar cada entrega.")
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Review")
        assertTrue(stage.asking())
        assertTrue(server.posts("/cards/c1/move").isEmpty())
        stage.confirm()
        stage.until("o card ir para review") { server.posts("/cards/c1/move").isNotEmpty() }
        assertEquals("review 4", server.posts("/cards/c1/move").single().body.let { it.getString("column") + " " + it.getInt("version") })
    }

    @Test
    fun `a sessão nova já vem com a pasta e o agente usados por último e começa com o que foi dito`() {
        desk.sessions = listOf(row("s9", "done", 1, "updated" to 50, "agent" to "codex", "project" to "loja"), row("s8", "done", 1, "updated" to 20))
        val stage = stage()
        stage.tap("Nova sessão")
        assertTrue(stage.shows("Loja") && stage.texts().any { it == "Codex" })
        assertEquals(emptyList<String>(), stage.broken())
        // O ditado do sistema devolve o texto; aqui ele chega pelo mesmo caminho do resultado.
        stage.model.compose(stage.model.state.value.draft.copy(text = "Corrija a busca de lojas"))
        stage.settle()
        stage.tap("Começar")
        stage.until("a sessão começar no PC") { server.posts("/v1/start").isNotEmpty() }
        assertEquals("loja codex Corrija a busca de lojas", server.posts("/v1/start").single().body.let { it.getString("project") + " " + it.getString("agent") + " " + it.getString("text") })
    }

    @Test
    fun `o agente que não pode ser usado aparece desligado com o motivo`() {
        val stage = stage()
        stage.tap("Nova sessão")
        stage.tap("Agente · tocar troca")
        stage.see("Não está instalado neste PC")
        assertFalse(stage.enabled("Antigravity"))
        assertTrue(stage.enabled("Codex"))
    }

    @Test
    fun `o card novo nasce em Ideias no projeto mexido por último`() {
        desk.cards = listOf(card("c1", "idle", 5))
        val stage = stage()
        stage.tap("Novo card")
        assertTrue(stage.shows("OTG"))
        stage.model.compose(stage.model.state.value.draft.copy(text = "Exportar relatório em PDF"))
        stage.settle()
        stage.tap("Criar")
        stage.until("o card chegar ao servidor") { server.posts("/v1/kanban/cards").isNotEmpty() }
        assertEquals("Exportar relatório em PDF r-otg ideas", server.posts("/v1/kanban/cards").single().body.let { it.getString("title") + " " + it.getString("project") + " " + it.getString("column") })
    }

    @Test
    fun `remover um PC pede confirmação e os avisos imediatos têm uma chave`() {
        val stage = stage()
        stage.tap("Ajustes")
        assertTrue(Peer.immediate(context))
        stage.tap("Avisos imediatos")
        assertFalse(Peer.immediate(context))
        stage.tap("Casa")
        stage.see("Claude Code: pronto")
        stage.see("Antigravity: desligado")
        stage.tap("Remover")
        assertTrue(stage.asking())
        assertEquals(1, vault().machines().size)
        stage.confirm()
        stage.until("o PC sair do relógio") { vault().machines().isEmpty() }
    }

    private fun many(vararg options: String) = question("p1", "s1", *options).apply { getJSONArray("questions").getJSONObject(0).put("multiSelect", true) }

    @Test
    fun `em várias escolhas, a resposta falada soma às marcadas e pode ser desmarcada`() {
        desk.sessions = listOf(row("s1", "question", 5))
        desk.pending = listOf(many("Postgres", "SQLite"))
        val stage = stage()
        stage.link.value = Glance.NEEDS
        stage.settle()
        stage.tap("Postgres")
        stage.tap("Outra resposta")
        stage.say("Redis para o cache")
        stage.tap("Enviar")
        stage.see("“Redis para o cache”")
        stage.tap("Outra resposta")
        stage.say("Kafka")
        stage.tap("Enviar")
        stage.tap("“Kafka”")
        stage.tap("Enviar")
        stage.until("as respostas chegarem ao PC") { server.posts("/v1/decision").isNotEmpty() }
        val sent = server.posts("/v1/decision").single().body.getJSONObject("answers").getJSONArray("Qual banco usar?")
        assertEquals(listOf("Postgres", "Redis para o cache"), (0 until sent.length()).map { sent.getString(it) })
    }

    @Test
    fun `o segundo toque de quem tocou duas vezes não cai na função nova do botão`() {
        val stage = stage()
        stage.tap("Nova sessão")
        stage.tap("Falar")
        stage.say("Corrija a busca", times = 3)
        assertTrue("o que foi dito fica à vista para conferir, sem rolar: " + stage.texts(), stage.shows("“Corrija a busca”") && stage.see("“Corrija a busca”").boundsInRoot.bottom < stage.see("Começar").boundsInRoot.top)
        stage.press("Começar")
        stage.settle()
        assertTrue("um toque no mesmo instante da troca não começa nada", server.posts("/v1/start").isEmpty())
        stage.tap("Começar")
        stage.until("a sessão começar no PC") { server.posts("/v1/start").isNotEmpty() }
    }

    @Test
    fun `depois de falar, a lista rolada volta ao texto dito`() {
        val stage = stage()
        stage.tap("Nova sessão")
        repeat(3) { stage.drag(400f) }
        assertFalse("a lista foi rolada: " + stage.texts(), stage.shows("Nova sessão"))
        stage.tap("Falar", exact = true)
        stage.say("Corrija a busca")
        assertTrue(stage.texts().toString(), stage.shows("Nova sessão") && stage.shows("“Corrija a busca”"))
    }

    @Test
    fun `um aviso comprido fica na tela o tempo de ser lido`() {
        val stage = stage()
        val long = "Configure Gemini ou OpenAI, ou entre no Claude Code neste PC, para usar comandos por voz."
        stage.model.say(long)
        stage.settle()
        Thread.sleep(3300) // o aviso conta no relógio de verdade, não no do Robolectric
        stage.settle()
        assertTrue("3 s depois ainda está lá", stage.shows(long))
        stage.until("o aviso sair sozinho") { !stage.shows(long) }
    }

    @Test
    fun `nas quatro combinações de tela e letra, a primeira linha de quem espera fica inteira acima do botão`() {
        val names = listOf("Migrar o cadastro de lojas", "Escolher o formato dos relatórios", "Corrigir a reconexão do relay")
        // A letra do teste é bem mais estreita que a do relógio: a quebra faz o nome ocupar as duas linhas, como lá.
        desk.sessions = names.mapIndexed { index, name -> row("s$index", "permission", 9L - index, "title" to "$name\ne das filiais") }
        desk.pending = names.mapIndexed { index, _ -> permission("p$index", "s$index", "bun run migrate --database teste") }
        for (font in listOf(1f, 1.3f)) {
            val stage = Stage(dp, font, server).also { open = it }
            val first = stage.target(names[0])
            // Os 6 dp logo acima do botão são a sombra que apaga a lista.
            assertTrue("letra $font: a linha termina em ${first.bottom} e o botão começa em ${stage.target("Falar").top}", first.bottom + 6f <= stage.target("Falar").top)
            assertTrue("letra $font: a lista abre no começo", stage.place("3 esperam você").top >= 17f * font + 11f)
            assertTrue("a área de toque", first.height >= 44f)
            assertEquals(emptyList<String>(), stage.broken())
            if (font == 1f) stage.close(server = false)
        }
    }

    @Test
    fun `o botão principal fica inteiro dentro da curva da tela, com a letra normal e com a grande`() {
        for (font in listOf(1f, 1.3f)) {
            val stage = Stage(dp, font, server).also { open = it }
            val button = stage.target("Falar")
            // É uma pílula: a parte reta de baixo começa meia altura depois da ponta. O canto dela é o que a curva corta primeiro.
            val reach = kotlin.math.hypot(button.width / 2 - button.height / 2, button.bottom - dp / 2f)
            assertTrue("letra $font: o canto de baixo do botão fica a $reach dp do centro, e a tela acaba a ${dp / 2f}", reach <= dp / 2f)
            if (font == 1f) stage.close(server = false)
        }
    }

    @Test
    fun `com a letra grande, o estado do card fica inteiro acima do botão`() {
        desk.cards = listOf(card("c1", "working", 5, "title" to "Fila de mensagens editável", "progress" to json("percent" to 60, "done" to 2, "total" to 4)))
        val stage = stage()
        stage.tap("Kanban")
        stage.tap("#5 Fila de")
        stage.until("o card abrir") { stage.shows("60%") && stage.shows("Pausar") }
        val state = stage.place(Situation.WORKING.label)
        assertTrue("o estado termina em ${state.bottom} e o botão começa em ${stage.place("Pausar").top}", state.bottom <= stage.target("Pausar").top)
        // A letra do teste é mais estreita que a do relógio, onde o nome ocupa duas linhas: na menor tela só cabe se vier depois do estado.
        if (dp == 192) assertTrue("o estado vem antes do nome", state.bottom <= stage.place("#5 Fila de").top)
    }

    @Test
    fun `o título largo fica longe das pontas arredondadas`() {
        val stage = stage()
        vault().save(vault().machines().single().copy(name = "DesktopDaCasaDaPraiaDoSulDeMinas"))
        stage.refresh()
        stage.tap("Ajustes")
        stage.tap("DesktopDaCasaDaPraiaDoSulDeMinas")
        stage.see("Remover")
        repeat(3) { stage.drag(-400f) }
        val title = stage.place("DesktopDaCasaDaPraiaDoSulDeMinas")
        assertTrue("$title em $dp", title.left >= 26f && title.right <= dp - 26f)
    }

    @Test
    fun `permitir sempre diz que vale para outras conversas e só vai depois da confirmação`() {
        desk.sessions = listOf(row("s1", "permission", 5))
        desk.pending = listOf(allow("bun test").apply { getJSONArray("options").put(json("id" to "allow_always", "kind" to "always", "label" to "Permitir sempre")) })
        val stage = stage()
        stage.link.value = Glance.NEEDS
        stage.settle()
        stage.tap("Permitir sempre")
        assertTrue(stage.asking())
        assertTrue(stage.texts().toString(), stage.texts().any { "outras conversas" in it && "bun test" in it })
        assertTrue(server.posts("/v1/decision").isEmpty())
        stage.confirm()
        stage.until("a decisão chegar ao PC") { server.posts("/v1/decision").isNotEmpty() }
        assertEquals("allow_always", server.posts("/v1/decision").single().body.getString("option"))
    }

    @Test
    fun `a complicação tocada com o app parado lê os PCs antes de escolher para onde ir`() {
        val stage = stage()
        val watch = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.IO).launch { stage.model.watch() }
        val read = server.calls.size
        stage.until("uma leitura com o app aberto") { server.calls.size > read && stage.model.state.value.fresh }
        kotlinx.coroutines.runBlocking { watch.cancelAndJoin() }
        // Com o app fechado, chega um pedido. O que ele guardava dizia que ninguém esperava.
        desk.sessions = listOf(row("s1", "permission", 5))
        desk.pending = listOf(allow("bun test"))
        stage.link.value = Glance.NEEDS
        stage.settle()
        assertFalse(stage.texts().toString(), stage.shows("Esperam você"))
        stage.refresh()
        assertTrue("abre direto no pedido: " + stage.texts(), stage.shows("bun test") && stage.shows("Permitir"))
    }

    @Test
    fun `em várias escolhas também dá para escrever a resposta`() {
        desk.sessions = listOf(row("s1", "question", 5))
        desk.pending = listOf(many("Postgres", "SQLite"))
        val stage = stage()
        stage.link.value = Glance.NEEDS
        stage.settle()
        stage.tap("Teclado")
        stage.say("Redis")
        stage.see("“Redis”")
        stage.tap("Enviar")
        stage.until("a resposta chegar ao PC") { server.posts("/v1/decision").isNotEmpty() }
        assertEquals("""["Redis"]""", server.posts("/v1/decision").single().body.getJSONObject("answers").get("Qual banco usar?").toString())
    }

    @Test
    fun `o plano e as mudanças de arquivo abrem em telas próprias`() {
        val patch = "@@ -12,3 +12,4 @@\n     const a = 1\n-    const b = 2\n+    const b = 3\n+    const c = 4"
        val tool = json("sequence" to 2, "role" to "tool", "text" to "", "tool" to json("title" to "relay.ts", "state" to "done", "diff" to list(json("path" to "src/relay.ts", "added" to 2, "removed" to 1, "patch" to patch))))
        desk.sessions = listOf(row("s2", "done", 9))
        desk.details["s2"] = json(
            "session" to row("s2", "done", 9), "messages" to list(json("sequence" to 1, "role" to "user", "text" to "corrija"), tool, json("sequence" to 3, "role" to "assistant", "text" to "Pronto")),
            "todos" to list(json("text" to "Reproduzir a queda", "state" to "completed"), json("text" to "Confirmar entregas", "state" to "in_progress"), json("text" to "Medir em rede móvel", "state" to "pending")),
        )
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa abrir") { stage.shows("Pronto") }
        stage.see("1 de 3 · Confirmar entregas")
        stage.tap("Plano", exact = true)
        stage.see("Plano · 1 de 3")
        for (said in listOf("Feita", "Fazendo agora", "Falta")) stage.see(said)
        assertEquals(emptyList<String>(), stage.broken())
        stage.back()
        stage.until("voltar à conversa") { stage.shows("Falar") }
        while (!stage.shows("1 arquivo mudado")) stage.drag(-40f)
        assertTrue("a área de toque", stage.target("1 arquivo mudado").height >= 44f)
        stage.tap("1 arquivo mudado")
        stage.see("relay.ts", exact = true)
        stage.see("src", exact = true)
        stage.see("2 linhas a mais, 1 a menos")
        stage.see("Linha 12")
        stage.see("const b = 3", exact = true)
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Ver tudo no celular")
        assertEquals(listOf(Links.session("casa", "s2")), stage.phone)
    }

    private fun talk(range: IntRange, before: Long? = null, situation: String = "done") = json(
        "session" to row("s2", situation, 9), "running" to false, "before" to before, "pending" to JSONArray(), "queue" to JSONArray(),
        "messages" to JSONArray(range.map { json("sequence" to it, "role" to if (it % 2 == 1) "user" else "assistant", "text" to "Mensagem $it " + "bem longa\n\n".repeat(12), "at" to it) }),
    )

    @Test
    fun `Continuar manda a IA seguir de onde parou`() {
        desk.sessions = listOf(row("s2", "interrupted", 9))
        desk.details["s2"] = talk(1..2, situation = "interrupted")
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa abrir") { stage.model.state.value.chat?.loaded == true }
        stage.tap("Continuar")
        stage.until("o pedido chegar ao PC") { server.posts("/v1/message").isNotEmpty() }
        assertEquals("s2 Continue de onde parou.", server.posts("/v1/message").single().body.let { it.getString("session") + " " + it.getString("text") })
    }

    @Test
    fun `a mensagem enviada aparece, a resposta não puxa quem está lendo e o botão leva até ela`() {
        desk.sessions = listOf(row("s2", "done", 9))
        desk.details["s2"] = talk(1..4)
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("abrir no fim") { stage.shows("Mensagem 4") }
        desk.details["s2"] = talk(1..5)
        stage.refresh()
        assertTrue("a que o dono mandou: " + stage.texts(), stage.shows("Mensagem 5"))
        // Lendo lá em cima, a resposta que chega não mexe na tela: só avisa.
        while (!stage.shows("Mensagem 1 ")) stage.drag(-60f)
        desk.details["s2"] = talk(1..6)
        stage.refresh()
        assertTrue(stage.shows("Mensagem 1 "))
        assertFalse(stage.shows("Mensagem 6"))
        stage.tap("Nova", exact = true)
        stage.until("chegar na resposta") { stage.shows("Mensagem 6") && stage.shows("Falar") }
    }

    @Test
    fun `Mais antigas traz um bloco grande e deixa a leitura na que vem logo antes`() {
        desk.sessions = listOf(row("s2", "done", 9))
        desk.reply = { call -> if ("before=" in call.path) FakeServer.ok(talk(1..19)) else null }
        desk.details["s2"] = talk(1..24)
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("abrir no fim") { stage.shows("Mensagem 24") }
        while (!stage.shows("Mais antigas")) stage.drag(-60f)
        stage.tap("Mais antigas")
        stage.until("as antigas chegarem") { stage.model.state.value.chat?.lines?.size == 24 }
        assertTrue(stage.texts().toString(), stage.shows("Mensagem 19"))
    }

    @Test
    fun `voltar de um print deixa a leitura onde estava`() {
        val print = json("id" to "img1", "kind" to "image", "name" to "tela.png", "width" to 40, "height" to 40)
        val out = java.io.ByteArrayOutputStream()
        android.graphics.Bitmap.createBitmap(40, 40, android.graphics.Bitmap.Config.ARGB_8888).compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out)
        desk.reply = { call -> if ("/uploads/" in call.path) FakeServer.ok(json("data" to java.util.Base64.getEncoder().encodeToString(out.toByteArray()))) else null }
        desk.sessions = listOf(row("s2", "done", 9))
        desk.details["s2"] = talk(1..4).also { it.getJSONArray("messages").getJSONObject(1).put("attachments", JSONArray().put(print)) }
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("abrir no fim") { stage.shows("Mensagem 4") }
        while (!stage.shows("tela.png")) stage.drag(-60f)
        stage.tap("tela.png")
        stage.until("o print abrir") { stage.shows("Imagem ampliada") }
        stage.activity.onBackPressedDispatcher.onBackPressed()
        stage.until("voltar à conversa") { !stage.shows("Imagem ampliada") && stage.shows("Falar") }
        assertTrue("a leitura foi para outro lugar: " + stage.texts(), stage.shows("tela.png"))
        assertFalse(stage.shows("Mensagem 4"))
    }

    @Test
    fun `avisos bloqueados aparecem no início e nos ajustes, com o caminho para liberar`() {
        AlertCenter.configure(context, enabled = true, live = false)
        org.robolectric.Shadows.shadowOf(manager).setNotificationsEnabled(false)
        try {
            val stage = stage()
            val asked = mutableListOf<Boolean>()
            stage.model.permit = { asked += it }
            stage.tap("Avisos bloqueados")
            stage.tap("Tocar para permitir")
            assertEquals(listOf(true), asked)
            org.robolectric.Shadows.shadowOf(manager).setNotificationsEnabled(true)
            stage.refresh()
            assertFalse(stage.model.state.value.blocked)
            // Ligar os avisos imediatos também pede a permissão, sem insistir.
            stage.model.immediate(true)
            assertEquals(listOf(true, false), asked)
        } finally {
            org.robolectric.Shadows.shadowOf(manager).setNotificationsEnabled(true)
            AlertCenter.configure(context, enabled = false, live = false)
        }
    }

    @Test
    fun `PCs que não respondem ocupam uma linha, depois do que espera o dono`() {
        desk.sessions = listOf(row("s1", "question", 5))
        desk.pending = listOf(question("p1", "s1", "Sim", "Não"))
        val stage = stage()
        for (id in listOf("longe", "outro")) vault().save(Machine(id, "PC $id", "http://localhost:9", token = "t"))
        stage.refresh()
        assertTrue("o pedido continua na primeira tela", stage.shows("Conversa s1"))
        stage.see("PC longe, PC outro: Sem conexão com o servidor.")
        assertEquals(emptyList<String>(), stage.broken())
        vault().forget("longe")
        vault().forget("outro")
    }

    @Test
    fun `entrar de novo começa no servidor do dono e a senha errada não apaga o formulário`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/login")) FakeServer.status(401, "Senha incorreta.") else null }
        val stage = stage()
        stage.tap("Ajustes")
        stage.tap("Entrar com a senha")
        stage.see(server.address)
        stage.write("Senha do console", "errada")
        stage.tap("Entrar", exact = true)
        stage.until("a recusa") { stage.model.state.value.notice == "Senha incorreta." }
        stage.idle()
        assertTrue("continua no formulário, com a senha digitada", stage.enabled("Entrar"))
        stage.see("Senha do console")
    }

    @Test
    fun `quem entra vê o formulário fechar, mesmo já tendo os PCs`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/login")) FakeServer.ok(json("token" to "sessao", "machines" to JSONArray().put(json("id" to "casa", "online" to false)))) else null }
        val stage = stage()
        stage.tap("Ajustes")
        stage.tap("Entrar com a senha")
        stage.write("Senha do console", "certa")
        stage.tap("Entrar", exact = true)
        stage.until("o formulário fechar") { !stage.shows("Senha do console") }
        stage.see("Entrar com a senha")
    }

    @Test
    fun `arrastar a partir do botão principal também rola a lista`() {
        desk.sessions = (1..8).map { row("s$it", "interrupted", 9) }
        desk.cards = (1..6).map { card("c$it", "error", 9) }
        val stage = stage()
        assertTrue(stage.shows("6 esperam você"))
        stage.swipe("Falar", 90f)
        assertFalse("a lista andou: " + stage.texts(), stage.shows("6 esperam você"))
        assertTrue("e o botão não foi apertado", org.robolectric.Shadows.shadowOf(stage.activity).nextStartedActivity == null)
    }

    @Test
    fun `card que não abre diz o motivo e deixa tentar de novo`() {
        val stage = stage()
        stage.link.value = Links.card("c9")
        stage.until("o motivo") { stage.shows("Erro 404") }
        desk.pages["c9"] = json("card" to card("c9", "idle", 5))
        stage.tap("Tentar de novo")
        stage.until("o card") { stage.shows("Tela de login") }
    }

    @Test
    fun `o servidor digitado sobrevive à senha errada, ao voltar e ao app reaberto`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/login")) FakeServer.status(401, "Senha incorreta.") else null }
        val stage = stage()
        stage.model.server = "https://velho.test"
        stage.tap("Ajustes")
        stage.tap("Entrar com a senha")
        stage.see("https://velho.test")
        stage.write("Servidor", server.address)
        assertEquals("guardado antes de qualquer resposta", server.address, vault().server)
        stage.write("Senha do console", "errada")
        stage.tap("Entrar", exact = true)
        stage.until("a recusa") { stage.model.state.value.notice == "Senha incorreta." }
        stage.idle()
        stage.see(server.address)
        stage.tap("Voltar")
        stage.tap("Entrar com a senha")
        stage.see(server.address)
        // Sem PC nenhum e com outro modelo, como no app aberto do zero.
        vault().forget("casa")
        assertEquals(server.address, WearModel(context, Api(vault())).server)
    }

    @Test
    fun `sessão expirada leva direto ao formulário da senha`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/login")) null else FakeServer.status(401, "Sessão expirada. Entre de novo.") }
        val stage = stage()
        stage.see("Sessão expirada. Entre de novo.")
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Entrar de novo")
        stage.see("Senha do console")
        assertEquals(emptyList<String>(), stage.broken())
        assertTrue("nada foi mandado ao celular", stage.phone.isEmpty())
        stage.tap("Voltar")
        stage.see("Entrar de novo")
    }

    @Test
    fun `com a credencial do celular, entrar de novo abre o celular`() {
        val stage = stage()
        stage.model.state.value = WearState(loaded = true, machines = listOf(casa.copy(viaPhone = true)), errors = mapOf("Casa" to Api.EXPIRED), refused = listOf(casa.copy(viaPhone = true)))
        stage.settle()
        stage.tap("Entrar de novo")
        assertEquals(listOf("otg://login"), stage.phone)
    }

    @Test
    fun `pareado com código, o quadro avisa que o de todos os PCs pede a senha`() {
        val stage = stage()
        stage.tap("Kanban")
        stage.settle()
        assertFalse(stage.texts().any { "Ver todos os PCs" in it })
        vault().save(server.machine().copy(limited = true))
        stage.refresh()
        stage.see("Pede entrar com a senha")
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Ver todos os PCs")
        stage.see("Senha do console")
    }

    @Test
    fun `na conversa de um card, o número é o do card e as tarefas vão por escrito`() {
        val session = row("s2", "working", 9, "updated" to 9, "progress" to json("percent" to 63, "done" to 5, "total" to 8, "label" to "Testes"), "cardRef" to json("id" to "c1", "number" to 7, "title" to "Fila"))
        desk.sessions = listOf(session)
        desk.cards = listOf(card("c1", "working", 5, "number" to 7, "title" to "Fila", "progress" to json("percent" to 40), "session" to json("id" to "s2", "host" to "casa")))
        desk.details["s2"] = json("session" to session, "running" to true, "messages" to list(json("sequence" to 1, "role" to "user", "text" to "oi")))
        val stage = stage()
        stage.see("40% · 5 de 8 tarefas")
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa carregar") { stage.model.state.value.chat?.loaded == true }
        stage.see("40% do card · 5 de 8 tarefas · Testes")
        assertFalse(stage.texts().toString(), stage.texts().any { "63%" in it })
        assertEquals(emptyList<String>(), stage.broken())
    }

    @Test
    fun `o card diz de quando são os testes antigos e que o custo não foi informado`() {
        val old = card("c1", "working", 5, "tests" to json("state" to "failed", "failed" to 2, "total" to 9, "previous" to true), "costUsd" to null, "coder" to json("agent" to "codex"))
        desk.cards = listOf(old)
        desk.pages["c1"] = json("card" to old)
        val stage = stage()
        stage.link.value = Links.card("c1")
        stage.until("o card carregar") { stage.shows("Tela de login") }
        stage.see("Tentativa anterior: 2 de 9 falharam")
        stage.see("Custo: não informado")
        assertEquals(emptyList<String>(), stage.broken())
    }

    private fun asked(situation: String) = card("c1", situation, 5, "origin" to "session", "column" to "ready")

    @Test
    fun `concluir com pedido aberto avisa antes e só então força`() {
        desk.cards = listOf(asked("question"))
        desk.pages["c1"] = json("card" to asked("question"))
        val stage = stage()
        stage.link.value = Links.card("c1")
        stage.until("o card carregar") { stage.model.state.value.card != null }
        stage.tap("Concluir")
        stage.see("Concluir mesmo assim?")
        assertTrue(server.posts("/cards/c1/action").isEmpty())
        stage.confirm()
        stage.until("o card ser concluído") { server.posts("/cards/c1/action").isNotEmpty() }
        assertEquals("""{"action":"conclude","force":true}""", server.posts("/cards/c1/action").single().body.toString())
    }

    @Test
    fun `pergunta que chegou depois de a tela ser lida volta como confirmação`() {
        desk.cards = listOf(asked("done"))
        desk.pages["c1"] = json("card" to asked("done"))
        desk.reply = { call -> if (call.path.endsWith("/action") && !call.body.has("force")) FakeServer.status(409, "A conversa ainda espera a resposta de uma pergunta.", "force" to true) else null }
        val stage = stage()
        stage.link.value = Links.card("c1")
        stage.until("o card carregar") { stage.model.state.value.card != null }
        desk.pages["c1"] = json("card" to asked("question"))
        stage.tap("Concluir")
        if (stage.asking()) stage.confirm()
        stage.until("a segunda confirmação") { server.posts("/cards/c1/action").size == 1 && stage.asking() && stage.shows("Concluir mesmo assim?") }
        stage.idle()
        stage.confirm()
        stage.until("o card ser concluído") { server.posts("/cards/c1/action").size == 2 }
        assertTrue(server.posts("/cards/c1/action").last().body.getBoolean("force"))
        stage.idle()
        assertFalse("a pergunta não volta", stage.asking())
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} dp")
        fun sizes() = listOf(192, 227)
    }
}
