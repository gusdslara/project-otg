package otg

import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import otg.project.R

/** As telas do relógio de ponta a ponta, nos dois tamanhos de tela redonda e com a letra em 1,3. */
@RunWith(ParameterizedRobolectricTestRunner::class)
class ScreensTest(private val dp: Int) {
    private val server = FakeServer()
    private val desk = Desk(server)
    private val passed = json("state" to "passed", "total" to 128, "passed" to 128, "failed" to 0)
    private val working = row("s2", "working", 9, "updated" to 9, "progress" to json("percent" to 62, "done" to 5, "total" to 8, "label" to "Rodando os testes"), "tests" to passed)

    private var open: Stage? = null

    private fun stage(language: String = "pt-rBR") = Stage(dp, server = server, language = language).also { open = it }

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
        stage.until("a resposta chegar à máquina") { server.posts("/v1/decision").isNotEmpty() }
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
        stage.until("as respostas chegarem à máquina") { server.posts("/v1/decision").isNotEmpty() }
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
        stage.until("a decisão chegar à máquina") { server.posts("/v1/decision").isNotEmpty() }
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
        stage.until("a decisão chegar à máquina") { server.posts("/v1/decision").isNotEmpty() }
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
        stage.until("a fila mudar na máquina") { server.posts("/v1/queue").isNotEmpty() }
        assertEquals("remove q1", server.posts("/v1/queue").single().body.let { it.getString("action") + " " + it.getString("id") })
        stage.idle()
        stage.tap("Interromper")
        stage.until("a interrupção chegar à máquina") { server.posts("/v1/interrupt").isNotEmpty() }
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
            stage.up("Novo card", 400f)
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
        stage.until("a sessão começar na máquina") { server.posts("/v1/start").isNotEmpty() }
        assertEquals("loja codex Corrija a busca de lojas", server.posts("/v1/start").single().body.let { it.getString("project") + " " + it.getString("agent") + " " + it.getString("text") })
    }

    @Test
    fun `o agente que não pode ser usado aparece desligado com o motivo`() {
        val stage = stage()
        stage.tap("Nova sessão")
        stage.tap("Agente · tocar troca")
        stage.see("Não está instalado nesta máquina")
        assertFalse(stage.enabled("Antigravity"))
        assertTrue(stage.enabled("Codex"))
    }

    @Test
    fun `a tela do PC diz o que está pronto e o que está desligado, com o motivo`() {
        desk.reply = { call ->
            if (call.path.endsWith("/v1/inventory")) {
                FakeServer.ok(
                    json(
                        "capabilities" to json("command" to json("ready" to false, "reason" to "Configure a chave de voz nesta máquina."), "transcription" to json("ready" to true), "images" to json("ready" to true)),
                        "agents" to list(json("id" to "claude", "name" to "Claude Code", "available" to true), json("id" to "codex", "name" to "Codex", "available" to true, "capabilities" to json("ready" to false, "reason" to "Entre na conta do Codex nesta máquina."))),
                    ),
                )
            } else {
                null
            }
        }
        val stage = stage()
        stage.tap("Ajustes")
        stage.tap("Casa")
        for (said in listOf("Comando por voz: desligado", "Configure a chave de voz nesta máquina.", "Transcrição da fala: pronto", "Imagens: pronto", "Claude Code: pronto", "Codex: desligado", "Entre na conta do Codex nesta máquina.")) stage.see(said)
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
        stage.until("a máquina sair do relógio") { vault().machines().isEmpty() }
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
        stage.until("as respostas chegarem à máquina") { server.posts("/v1/decision").isNotEmpty() }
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
        stage.until("a sessão começar na máquina") { server.posts("/v1/start").isNotEmpty() }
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
        val long = "Configure Gemini ou OpenAI, ou entre no Claude Code nesta máquina, para usar comandos por voz."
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
        stage.until("a decisão chegar à máquina") { server.posts("/v1/decision").isNotEmpty() }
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
        stage.type("Redis")
        stage.see("“Redis”")
        stage.tap("Enviar")
        stage.until("a resposta chegar à máquina") { server.posts("/v1/decision").isNotEmpty() }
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
        stage.up("1 arquivo mudado", 40f)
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
        stage.until("o pedido chegar à máquina") { server.posts("/v1/message").isNotEmpty() }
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
        stage.up("Mensagem 1 ")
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
        stage.up("Mais antigas")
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
        stage.up("tela.png")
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
        stage.write("Senha", "errada")
        stage.tap("Entrar", exact = true)
        stage.until("a recusa") { stage.model.state.value.notice == "Senha incorreta." }
        stage.idle()
        assertTrue("continua no formulário, com a senha digitada", stage.enabled("Entrar"))
        stage.see("Senha")
    }

    @Test
    fun `com contas, o relógio pede o e-mail e depois o código, sem perder a senha`() {
        val stage = stage()
        val v3 = Recorded(server).accounts()
        stage.tap("Ajustes")
        stage.tap("Entrar com a senha")
        stage.until("o campo do e-mail") { stage.model.state.value.form.email }
        stage.write("E-mail", "ana@exemplo.com")
        stage.write("Senha", "certa")
        stage.tap("Entrar", exact = true)
        stage.until("o pedido do código") { stage.model.state.value.form.code }
        stage.idle()
        stage.up("Digite o código")
        assertFalse("falta o código", stage.enabled("Entrar"))
        stage.up("Código do aplicativo")
        stage.write("Código do aplicativo autenticador", "123456")
        stage.tap("Entrar", exact = true)
        stage.until("entrar") { vault().machine("casa")?.token == "token-do-aparelho" }
        assertEquals(v3.body("devices.create").getString("token"), vault().machine("casa")!!.token)
        val sent = server.posts("/v1/login").last().body
        assertEquals(listOf("ana@exemplo.com", "certa", "123456"), listOf("email", "password", "code").map(sent::getString))
    }

    @Test
    fun `o código pedido não fica preso ao voltar, e outra conta não vê as conversas da anterior`() {
        desk.sessions = listOf(row("s1", "question", 5))
        val stage = stage()
        stage.see("Conversa s1")
        Recorded(server).accounts()
        stage.tap("Ajustes")
        stage.tap("Entrar com a senha")
        stage.until("o campo do e-mail") { stage.model.state.value.form.email }
        stage.write("E-mail", "ana@exemplo.com")
        stage.write("Senha", "certa")
        stage.tap("Entrar", exact = true)
        stage.until("o pedido do código") { stage.model.state.value.form.code }
        stage.idle()
        stage.tap("Voltar")
        assertFalse(stage.model.state.value.form.code)
        // Agora o servidor só tem a senha.
        val alone = Recorded(server).alone()
        alone.routes["GET /pc/casa/v1/inventory"] = { if (it.token == "token-casa") "inventory" else "inventory.refused" }
        alone.routes["GET /v1/me"] = { "login.wrong" }
        stage.tap("Entrar com a senha")
        stage.until("a consulta") { stage.model.state.value.form == Enrollment.Asks() }
        stage.write("Senha", "certa")
        stage.tap("Entrar", exact = true)
        stage.until("a troca") { vault().machine("casa")?.token == "sessao" }
        stage.until("sem as conversas da anterior") { stage.model.state.value.sessions.isEmpty() }
    }

    @Test
    fun `em francês as telas se montam inteiras e nada sai da tela`() {
        desk.sessions = listOf(row("s1", "question", 5), working)
        desk.pending = listOf(question("p1", "s1", "Postgres", "SQLite"))
        desk.cards = listOf(card("c1", "question", 5))
        desk.pages["c1"] = json("card" to card("c1", "question", 5))
        val stage = stage("fr")
        fun look(what: String) = assertEquals(what, emptyList<String>(), stage.broken())
        look("início")
        for (name in listOf(tr(R.string.settings), "Kanban", tr(R.string.new_session), tr(R.string.new_card))) {
            stage.tap(name)
            look(name)
            while (stage.model.state.value.busy) stage.settle()
            repeat(6) { stage.drag(dp * 0.4f); look(name) }
            assertFalse(name + ": " + stage.texts(), stage.texts().any { Regex("\\b(Senha|Entrar|Falar|Voltar|Aguarde|Máquina|Nenhum)\\b").containsMatchIn(it) })
            stage.back()
            repeat(20) { stage.drag(-dp * 0.4f) }
        }
    }

    @Test
    fun `quem entra vê o formulário fechar, mesmo já tendo os PCs`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/login")) FakeServer.ok(json("token" to "sessao", "machines" to JSONArray().put(json("id" to "casa", "online" to false)))) else null }
        val stage = stage()
        stage.tap("Ajustes")
        stage.tap("Entrar com a senha")
        stage.write("Senha", "certa")
        stage.tap("Entrar", exact = true)
        stage.until("o formulário fechar") { !stage.shows("Senha") }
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
        stage.write("Senha", "errada")
        stage.tap("Entrar", exact = true)
        stage.until("a recusa") { stage.model.state.value.notice == "Senha incorreta." }
        stage.idle()
        stage.see(server.address)
        stage.tap("Voltar")
        stage.tap("Entrar com a senha")
        stage.see(server.address)
        // Sem máquina nenhum e com outro modelo, como no app aberto do zero.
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
        stage.see("Senha")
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
        assertFalse(stage.texts().any { "Ver todas as máquinas" in it })
        vault().save(server.machine().copy(limited = true))
        stage.refresh()
        stage.see("Pede entrar com a senha")
        assertEquals(emptyList<String>(), stage.broken())
        stage.tap("Ver todas as máquinas")
        stage.see("Senha")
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

    @Test
    fun `o quadro junta os cards de todos os projetos`() {
        desk.cards = listOf(card("c1", "working", 5), card("c2", "idle", 5, "number" to 8, "title" to "Tema escuro", "column" to "ideas", "project" to json("name" to "Loja", "host" to "notebook")))
        val stage = stage()
        stage.tap("Kanban")
        stage.see("#5 Tela de login")
        assertTrue(stage.texts().toString(), stage.texts().any { "OTG" in it })
        stage.see("#8 Tema escuro")
        stage.see("Loja")
    }

    @Test
    fun `a lista de conversas junta Claude, Antigravity e Codex de todos os PCs, abertas pelo OTG ou direto no PC`() {
        desk.sessions = listOf(
            row("s1", "question", 9, "updated" to 9, "title" to "Migrar o banco"), row("s2", "working", 8, "updated" to 8, "agent" to "codex", "title" to "Fila sem rede"),
            row("s3", "done", 7, "updated" to 7, "agent" to "antigravity", "external" to true, "title" to "Galeria do site"),
        )
        desk.reply = { call -> if (call.token == "token-notebook" && call.path.endsWith("/v1/inventory")) FakeServer.ok(json("sessions" to list(row("n1", "done", 5, "updated" to 5, "title" to "Relatório mensal")))) else null }
        val stage = stage()
        vault().save(server.machine("notebook"))
        stage.refresh()
        stage.tap("Conversas")
        for (said in listOf("Migrar o banco", "Claude", "Fila sem rede", "Codex", "Galeria do site", "Antigravity", "Relatório mensal")) stage.see(said)
        assertEquals(emptyList<String>(), stage.broken())
    }

    @Test
    fun `na lista de conversas, cada uma traz o andamento e os testes`() {
        desk.sessions = listOf(working, row("s3", "done", 7, "tests" to json("state" to "failed", "total" to 130, "failed" to 2)))
        val stage = stage()
        stage.tap("Conversas")
        stage.see("Conversa s2")
        assertTrue(stage.texts().toString(), stage.texts().any { "62%" in it && "testes ok" in it })
        stage.see("2 testes falharam")
    }

    @Test
    fun `dentro da conversa, o resultado dos testes aparece, com ela rodando ou parada`() {
        val failed = row("s3", "done", 7, "tests" to json("state" to "failed", "total" to 130, "failed" to 2))
        desk.sessions = listOf(working, failed)
        desk.details["s2"] = json("session" to working, "running" to true, "messages" to list(json("sequence" to 1, "role" to "user", "text" to "Corrija o login")))
        desk.details["s3"] = json("session" to failed, "messages" to list(json("sequence" to 1, "role" to "user", "text" to "Corrija a fila")))
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa abrir") { stage.model.state.value.chat?.loaded == true }
        stage.see("128 testes passaram")
        stage.link.value = Links.session("casa", "s3")
        stage.until("a outra conversa abrir") { stage.model.state.value.chat?.let { it.id == "s3" && it.loaded } == true }
        stage.up("2 de 130 falharam")
    }

    @Test
    fun `na lista de conversas, cada estado aparece com o nome e o ícone da tabela`() {
        // Quem trabalha tem o anel no lugar do ícone.
        val states = Situation.entries.filter { it != Situation.WORKING }
        desk.sessions = states.map { row("s-" + it.id, it.id, 5, "title" to "Conversa em " + it.id) }
        val stage = stage()
        stage.tap("Conversas")
        for (state in states) {
            stage.up("Nova sessão", 400f)
            val title = stage.see("Conversa em " + state.id, exact = true)
            assertTrue("${state.id}: " + stage.texts(), stage.icon(title, state.label))
        }
    }

    @Test
    fun `o texto que a IA está escrevendo aparece ao vivo e cresce a cada leitura`() {
        val session = row("s2", "working", 9)
        fun talk(draft: String) = json("session" to session, "running" to true, "draft" to draft, "messages" to list(json("sequence" to 1, "role" to "user", "text" to "Corrija o login")))
        desk.sessions = listOf(session)
        desk.details["s2"] = talk("Vou começar")
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa abrir") { stage.model.state.value.chat?.loaded == true }
        stage.see("Vou começar")
        assertFalse(stage.shows("pela senha"))
        desk.details["s2"] = talk("Vou começar pela senha")
        stage.refresh()
        stage.see("Vou começar pela senha")
    }

    @Test
    fun `na sessão nova, a pasta e o agente trocam com um toque e a sessão começa com os escolhidos`() {
        val stage = stage()
        stage.tap("Nova sessão")
        assertEquals("loja claude", stage.model.state.value.draft.let { it.project + " " + it.agent })
        stage.tap("Projeto · tocar troca")
        stage.tap("Project OTG")
        stage.tap("Agente · tocar troca")
        stage.tap("Codex")
        stage.tap("Falar", exact = true)
        stage.say("Corrija o login")
        stage.tap("Começar")
        stage.until("a sessão começar na máquina") { server.posts("/v1/start").isNotEmpty() }
        assertEquals("otg codex Corrija o login", server.posts("/v1/start").single().body.let { it.getString("project") + " " + it.getString("agent") + " " + it.getString("text") })
    }

    @Test
    fun `na sessão nova, o modelo e o esforço seguem no pedido quando escolhidos, e voltam ao padrão com outro agente`() {
        val stage = stage()
        stage.tap("Nova sessão")
        stage.tap("Modelo · tocar troca")
        stage.tap("Opus (mais recente)")
        stage.tap("Agente · tocar troca")
        stage.tap("Codex")
        assertEquals("codex  ", stage.model.state.value.draft.let { it.agent + " " + it.model + " " + it.effort })
        stage.tap("Agente · tocar troca")
        stage.tap("Claude Code")
        stage.tap("Modelo · tocar troca")
        stage.tap("Haiku (mais recente)")
        stage.tap("Esforço · tocar troca")
        stage.tap("XHigh")
        stage.see("Haiku (mais recente)")
        stage.see("XHigh")
        stage.tap("Falar", exact = true)
        stage.say("Corrija o login")
        stage.tap("Começar")
        stage.until("a sessão começar na máquina") { server.posts("/v1/start").isNotEmpty() }
        assertEquals("claude haiku xhigh", server.posts("/v1/start").single().body.let { it.getString("agent") + " " + it.getString("model") + " " + it.getString("effort") })
    }

    @Test
    fun `a sessão nova sem escolher modelo nem esforço deixa o padrão com o PC`() {
        val stage = stage()
        stage.tap("Nova sessão")
        stage.see("Padrão do agente")
        stage.tap("Falar", exact = true)
        stage.say("Corrija o login")
        stage.tap("Começar")
        stage.until("a sessão começar na máquina") { server.posts("/v1/start").isNotEmpty() }
        assertEquals(listOf("agent", "project", "text"), server.posts("/v1/start").single().body.keys().asSequence().sorted().toList())
    }

    @Test
    fun `o comando pode ser digitado direto no início, sem falar nada antes`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/command")) FakeServer.ok(json("action" to "start", "project" to "otg", "agent" to "codex", "text" to "Corrija o login")) else null }
        val stage = stage()
        stage.tap("Teclado")
        stage.type("Peça ao Codex para corrigir o login do OTG")
        stage.until("a sessão nova abrir") { stage.shows("“Corrija o login”") && stage.shows("Começar") }
        assertEquals("Peça ao Codex para corrigir o login do OTG", server.posts("/v1/command").single().body.getString("text"))
        assertTrue(server.posts("/v1/start").isEmpty())
    }

    @Test
    fun `a pergunta de escolha única também aceita a resposta falada, depois de conferida`() {
        desk.sessions = listOf(row("s1", "question", 5))
        desk.pending = listOf(question("p1", "s1", "Postgres", "SQLite"))
        val stage = stage()
        stage.link.value = Glance.NEEDS
        stage.settle()
        stage.tap("Falar", exact = true)
        stage.say("Postgres com réplica")
        stage.see("“Postgres com réplica”")
        assertTrue(server.posts("/v1/decision").isEmpty())
        stage.tap("Enviar")
        stage.until("a resposta chegar à máquina") { server.posts("/v1/decision").isNotEmpty() }
        assertEquals("Postgres com réplica", server.posts("/v1/decision").single().body.getJSONObject("answers").getString("Qual banco usar?"))
    }

    @Test
    fun `permitir uma vez e negar vão com um toque, cada um com a sua opção`() {
        desk.sessions = listOf(row("s1", "permission", 5))
        val stage = stage()
        for ((index, answer) in listOf("Permitir" to "allow", "Negar" to "deny").withIndex()) {
            desk.pending = listOf(allow("bun test").put("id", "p$index"))
            stage.refresh()
            stage.link.value = Glance.NEEDS
            stage.settle()
            stage.tap(answer.first, exact = true)
            assertFalse("sem confirmação", stage.asking())
            stage.until("a decisão chegar à máquina") { server.posts("/v1/decision").size == index + 1 }
            assertEquals("p$index " + answer.second, server.posts("/v1/decision").last().body.let { it.getString("pending") + " " + it.getString("option") })
            stage.idle()
        }
    }

    @Test
    fun `com a IA ocupada, a mensagem falada vai para a fila e aparece na conversa`() {
        val busy = json("session" to working, "running" to true, "messages" to list(json("sequence" to 1, "role" to "user", "text" to "Corrija o login")))
        desk.sessions = listOf(working)
        desk.details["s2"] = busy
        desk.reply = { call ->
            if (call.path.endsWith("/v1/message")) {
                desk.details["s2"] = JSONObject(busy.toString()).put("queue", list(json("id" to "q1", "text" to call.body.getString("text"))))
                FakeServer.ok(json("queued" to true), 202)
            } else {
                null
            }
        }
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa abrir") { stage.model.state.value.chat?.loaded == true }
        stage.tap("Falar", exact = true)
        stage.say("Depois rode o lint")
        stage.tap("Enviar")
        stage.until("a mensagem chegar à máquina") { server.posts("/v1/message").isNotEmpty() }
        assertEquals("s2 Depois rode o lint", server.posts("/v1/message").single().body.let { it.getString("session") + " " + it.getString("text") })
        stage.idle()
        stage.see("Depois rode o lint", exact = true)
        stage.see("Na fila · tocar tira")
    }

    @Test
    fun `a pergunta à parte falada não vai para a fila, e a resposta aparece na conversa`() {
        val busy = json("session" to working, "running" to true, "messages" to list(json("sequence" to 1, "role" to "user", "text" to "Corrija o login")))
        val aside = json("id" to "a1", "question" to "que arquivo é esse?", "answer" to null, "state" to "asking")
        desk.sessions = listOf(working)
        desk.details["s2"] = busy
        desk.reply = { call ->
            if (call.path.endsWith("/v1/message")) {
                desk.details["s2"] = JSONObject(busy.toString()).put("asides", list(json("id" to "a1", "question" to "que arquivo é esse?", "answer" to "É o login.ts.", "state" to "done")))
                FakeServer.ok(json("aside" to aside), 202)
            } else {
                null
            }
        }
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa abrir") { stage.model.state.value.chat?.loaded == true }
        stage.tap("Falar", exact = true)
        stage.say("Barra by the way que arquivo é esse?")
        stage.tap("Enviar")
        stage.until("a mensagem chegar à máquina") { server.posts("/v1/message").isNotEmpty() }
        stage.idle()
        stage.see("que arquivo é esse?", exact = true)
        stage.see("É o login.ts.", exact = true)
        assertFalse(stage.texts().any { "Na fila" in it })
        assertEquals(emptyList<String>(), stage.broken())
    }

    @Test
    fun `a mensagem também pode ser digitada`() {
        desk.sessions = listOf(row("s2", "done", 9))
        desk.details["s2"] = talk(1..2)
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa abrir") { stage.model.state.value.chat?.loaded == true }
        stage.tap("Teclado")
        stage.type("Rode o lint")
        stage.until("a mensagem chegar à máquina") { server.posts("/v1/message").isNotEmpty() }
        assertEquals("Rode o lint", server.posts("/v1/message").single().body.getString("text"))
    }

    @Test
    fun `o card novo também pode ser escrito no teclado`() {
        desk.cards = listOf(card("c1", "idle", 5))
        val stage = stage()
        stage.tap("Novo card")
        stage.tap("Teclado")
        stage.type("Exportar relatório em PDF")
        stage.see("“Exportar relatório em PDF”")
        assertTrue(server.posts("/v1/kanban/cards").isEmpty())
        stage.tap("Criar")
        stage.until("o card chegar ao servidor") { server.posts("/v1/kanban/cards").isNotEmpty() }
        assertEquals("Exportar relatório em PDF", server.posts("/v1/kanban/cards").single().body.getString("title"))
    }

    @Test
    fun `o comentário também pode ser escrito no teclado`() {
        val stage = stage()
        stage.card(card("c1", "working", 5))
        stage.tap("Teclado")
        stage.type("Use a cor do tema")
        stage.until("o comentário chegar ao servidor") { server.posts("/cards/c1/comment").isNotEmpty() }
        assertEquals("Use a cor do tema", server.posts("/cards/c1/comment").single().body.getString("text"))
    }

    @Test
    fun `o comando do início também pode ser escrito, na tela que confere o que foi dito`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/command")) FakeServer.ok(json("action" to "list_pending")) else null }
        val stage = stage()
        stage.tap("Falar", exact = true)
        stage.say("O que espera")
        stage.see("Confira o texto")
        stage.tap("Teclado")
        stage.type("O que espera por mim?")
        stage.until("o comando chegar à máquina") { server.posts("/v1/command").isNotEmpty() }
        assertEquals("O que espera por mim?", server.posts("/v1/command").single().body.getString("text"))
    }

    @Test
    fun `o comando falado no início abre a tela certa já preenchida, e nada começa sem confirmar`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/command")) FakeServer.ok(json("action" to "start", "project" to "otg", "agent" to "codex", "text" to "Corrija o login")) else null }
        val stage = stage()
        stage.tap("Falar", exact = true)
        stage.say("Peça ao Codex para corrigir o login do OTG")
        stage.tap("Enviar")
        stage.until("a sessão nova abrir") { stage.shows("“Corrija o login”") && stage.shows("Começar") }
        assertEquals("Peça ao Codex para corrigir o login do OTG", server.posts("/v1/command").single().body.getString("text"))
        assertEquals(Draft("casa", "otg", "codex", text = "Corrija o login"), stage.model.state.value.draft)
        assertTrue(server.posts("/v1/start").isEmpty())
    }

    @Test
    fun `sem o interpretador de voz no PC, Falar continua no início e diz o motivo`() {
        desk.reply = { call -> if (call.path.endsWith("/v1/inventory")) FakeServer.ok(json("capabilities" to json("command" to json("ready" to false, "reason" to "Configure a chave de voz nesta máquina.")))) else null }
        val stage = stage()
        stage.tap("Falar", exact = true)
        stage.see("Configure a chave de voz nesta máquina.")
        assertEquals(null, org.robolectric.Shadows.shadowOf(stage.activity).nextStartedActivityForResult)
    }

    @Test
    fun `o card novo pode ser criado só com a voz`() {
        desk.cards = listOf(card("c1", "idle", 5))
        val stage = stage()
        stage.tap("Novo card")
        stage.tap("Falar", exact = true)
        stage.say("Exportar relatório em PDF")
        stage.see("“Exportar relatório em PDF”")
        assertTrue(server.posts("/v1/kanban/cards").isEmpty())
        stage.tap("Criar")
        stage.until("o card chegar ao servidor") { server.posts("/v1/kanban/cards").isNotEmpty() }
        assertEquals("Exportar relatório em PDF r-otg", server.posts("/v1/kanban/cards").single().body.let { it.getString("title") + " " + it.getString("project") })
    }

    /** Abre o card pelo endereço dele, com esta página no servidor. */
    private fun Stage.card(card: JSONObject, vararg more: Pair<String, Any?>) {
        val id = card.getString("id")
        desk.pages[id] = json("card" to card, *more)
        link.value = Links.card(id)
        until("o card $id carregar") { model.state.value.let { it.card?.card?.id == id && it.cardId == id } }
        // A lista do quadro pode ter mostrado um resumo antes de a página chegar.
        refresh()
    }

    @Test
    fun `o comentário falado vai para o card e para a IA dele`() {
        val stage = stage()
        stage.card(card("c1", "working", 5))
        stage.tap("Comentar por voz")
        stage.say("Use a cor do tema")
        stage.tap("Enviar")
        stage.until("o comentário chegar ao servidor") { server.posts("/cards/c1/comment").isNotEmpty() }
        assertEquals("""{"text":"Use a cor do tema","toSession":true}""", server.posts("/cards/c1/comment").single().body.toString())
    }

    @Test
    fun `o card registra atividades, comentários, decisões e bloqueios, com quem e o quê`() {
        fun event(seq: Int, author: String, kind: String, text: String) = json("seq" to seq, "author" to author, "kind" to kind, "text" to text, "at" to 1_700_000_000_000)
        val stage = stage()
        stage.card(
            card("c1", "working", 5),
            "events" to list(event(1, "coder", "activity", "Li o relay"), event(2, "user", "comment", "Mantenha a API"), event(3, "coder", "decision", "Usar fila em disco"), event(4, "reviewer", "blocker", "Falta a senha do banco")),
        )
        // Do mais novo para o mais antigo.
        for (said in listOf("Atividades", "Revisor · Bloqueio · ", "Falta a senha do banco", "IA · Decisão · ", "Usar fila em disco", "Você · Comentário · ", "Mantenha a API", "Li o relay")) stage.see(said)
    }

    @Test
    fun `os prints do card aparecem em miniatura e o toque abre a imagem ampliada`() {
        val out = java.io.ByteArrayOutputStream()
        android.graphics.Bitmap.createBitmap(40, 40, android.graphics.Bitmap.Config.ARGB_8888).compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out)
        desk.reply = { call -> if ("/evidence/" in call.path) FakeServer.ok(json("data" to java.util.Base64.getEncoder().encodeToString(out.toByteArray()))) else null }
        val stage = stage()
        stage.card(card("c1", "working", 5), "events" to list(json("seq" to 1, "author" to "coder", "kind" to "evidence", "text" to "Tela pronta", "at" to 1, "images" to list(json("id" to "print-$dp", "width" to 40, "height" to 40, "caption" to "Login no celular")))))
        stage.see("Prints", exact = true)
        stage.tap("Imagem: Login no celular")
        stage.until("o print abrir") { stage.shows("Imagem ampliada: Login no celular") }
        stage.until("a imagem inteira ser pedida") { server.calls.any { it.path.endsWith("/evidence/print-$dp?size=full") } }
        assertTrue("a miniatura veio antes, reduzida", server.calls.any { it.path.endsWith("/evidence/print-$dp?size=thumb") })
    }

    @Test
    fun `na imagem aberta, a coroa aproxima e afasta`() {
        desk.sessions = listOf(row("s2", "done", 9))
        val stage = stage()
        desk.details["s2"] = talk(1..2).also { it.getJSONArray("messages").getJSONObject(1).put("attachments", list(json("id" to "img1", "kind" to "image", "name" to "tela.png", "width" to 40, "height" to 40))) }
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa abrir") { stage.model.state.value.chat?.loaded == true }
        stage.up("tela.png")
        stage.tap("tela.png")
        stage.until("o print abrir") { stage.shows("Zoom de 100%") }
        stage.crown(6)
        assertFalse("aproximou: " + stage.texts(), stage.shows("Zoom de 100%"))
        stage.crown(-20)
        assertTrue("e voltou: " + stage.texts(), stage.shows("Zoom de 100%"))
    }

    @Test
    fun `programador e revisor de um card podem ser Claude Code, Codex ou Antigravity`() {
        val names = mapOf("claude" to "Claude Code", "codex" to "Codex", "antigravity" to "Antigravity")
        val stage = stage()
        for ((coder, reviewer) in listOf("claude" to "codex", "codex" to "antigravity", "antigravity" to "claude")) {
            stage.card(card("c-$coder", "working", 5, "coder" to json("agent" to coder), "reviewer" to json("agent" to reviewer)))
            stage.see("Programa: " + names[coder])
            stage.see("Revisa: " + names[reviewer])
        }
    }

    @Test
    fun `os testes do card dizem se estão rodando, passaram ou falharam, quantos e o resumo da falha`() {
        val stage = stage()
        stage.card(card("c1", "working", 5, "tests" to json("state" to "running")))
        stage.see(TestState.RUNNING.label)
        stage.card(card("c2", "working", 5, "tests" to passed))
        stage.see("128 testes passaram")
        stage.card(card("c3", "working", 5, "tests" to json("state" to "failed", "total" to 130, "failed" to 2, "failures" to JSONArray(listOf("login com senha errada", "fila depois da queda")))))
        stage.see("2 de 130 falharam")
        stage.see("login com senha errada")
        stage.see("fila depois da queda")
        stage.card(card("c4", "working", 5, "tests" to json("state" to "failed", "failed" to 1, "summary" to "Esperava 200, veio 500")))
        stage.see("1 teste falhou")
        stage.see("Esperava 200, veio 500")
        assertEquals(emptyList<String>(), stage.broken())
    }

    @Test
    fun `da conversa abre o card dela, e do card volta para a conversa`() {
        val session = row("s2", "working", 9, "cardRef" to json("id" to "c1", "number" to 7, "title" to "Fila"))
        desk.sessions = listOf(session)
        desk.details["s2"] = json("session" to session, "running" to true, "messages" to list(json("sequence" to 1, "role" to "user", "text" to "Corrija a fila")))
        desk.pages["c1"] = json("card" to card("c1", "working", 5, "number" to 7, "title" to "Fila", "session" to json("id" to "s2", "host" to "casa")))
        val stage = stage()
        stage.link.value = Links.session("casa", "s2")
        stage.until("a conversa abrir") { stage.shows("Corrija a fila") }
        stage.tap("Abrir card")
        stage.until("o card abrir") { stage.shows("#7 Fila") && stage.shows("Pausar") }
        stage.tap("Ver conversa")
        stage.until("a conversa voltar") { stage.shows("Corrija a fila") && stage.shows("Falar") }
    }

    @Test
    fun `o endereço publicado aparece no card e abre no celular`() {
        val stage = stage()
        stage.card(card("c1", "delivered", 5, "column" to "delivered", "url" to "https://loja.exemplo.com.br/", "deployment" to json("healthy" to true)))
        stage.see("loja.exemplo.com.br")
        stage.see("No ar · abrir no celular")
        stage.tap("loja.exemplo.com.br")
        assertEquals(listOf("https://loja.exemplo.com.br/"), stage.phone)
    }

    @Test
    fun `com o kanban pausado, Retomar tudo volta na hora`() {
        desk.paused = true
        val stage = stage()
        stage.tap("Kanban")
        stage.see("Tudo pausado: nenhuma IA pega card.")
        stage.tap("Retomar tudo")
        assertFalse(stage.asking())
        stage.until("a retomada chegar ao servidor") { server.posts("/controls").isNotEmpty() }
        assertFalse(server.posts("/controls").single().body.getBoolean("paused"))
    }

    /** Toca na ação do card e devolve o que chegou ao servidor. Assumir e publicar perguntam antes. */
    private fun Stage.act(id: String, label: String, asks: Boolean): String {
        tap(label, exact = true)
        assertEquals("$label pergunta antes", asks, asking())
        if (asks) {
            assertTrue(server.posts("/cards/$id/action").isEmpty())
            confirm()
        }
        until("$label chegar ao servidor") { server.posts("/cards/$id/action").isNotEmpty() }
        idle()
        return server.posts("/cards/$id/action").single().body.getString("action")
    }

    @Test
    fun `pausar e retomar um card valem na hora`() {
        val stage = stage()
        stage.card(card("c1", "working", 5, "stage" to "coding"))
        assertEquals("pause", stage.act("c1", "Pausar", false))
        stage.card(card("c2", "paused", 5, "stage" to "coding", "flag" to "paused"))
        assertEquals("resume", stage.act("c2", "Retomar", false))
    }

    @Test
    fun `o card que falhou pode ser tentado de novo`() {
        val stage = stage()
        stage.card(card("c1", "error", 5, "stage" to "coding", "flag" to "failed"))
        assertEquals("retry", stage.act("c1", "Repetir", false))
    }

    @Test
    fun `no card que parou ou falhou a conversa vem em destaque, e concluir continua na lista`() {
        val session = row("s2", "error", 9)
        desk.sessions = listOf(session)
        desk.details["s2"] = json("session" to session, "messages" to list(json("sequence" to 1, "role" to "user", "text" to "Corrija a fila")))
        val stage = stage()
        stage.card(card("c1", "error", 5, "origin" to "session", "session" to json("id" to "s2", "host" to "casa")))
        // O botão preso à borda está à vista sem rolar.
        assertTrue(stage.texts().toString(), stage.shows("Conversa"))
        stage.see("Concluir")
        stage.tap("Conversa", exact = true)
        stage.until("a conversa abrir") { stage.shows("Corrija a fila") }
    }

    @Test
    fun `assumir e publicar um card pedem confirmação`() {
        val stage = stage()
        stage.card(card("c1", "working", 5, "stage" to "coding", "session" to json("id" to "s2", "host" to "casa")))
        assertEquals("take_over", stage.act("c1", "Assumir", true))
        stage.card(card("c2", "publish", 5, "column" to "review", "stage" to "waiting_publish"))
        assertEquals("publish", stage.act("c2", "Publicar", true))
    }

    @Test
    fun `a coroa rola a lista`() {
        desk.sessions = (1..8).map { row("s$it", "interrupted", 9) }
        desk.cards = (1..6).map { card("c$it", "error", 9) }
        val stage = stage()
        assertTrue(stage.shows("6 esperam você"))
        stage.crown(8)
        assertFalse("a lista andou: " + stage.texts(), stage.shows("6 esperam você"))
        stage.crown(-8)
        assertTrue("e voltou: " + stage.texts(), stage.shows("6 esperam você"))
    }

    @Test
    fun `deslizar para a direita volta uma tela`() {
        val stage = stage()
        stage.tap("Kanban")
        stage.see("Pausar tudo")
        stage.slide()
        stage.until("voltar ao início") { stage.shows("Falar") && !stage.shows("Pausar tudo") }
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} dp")
        fun sizes() = listOf(192, 227)
    }
}
