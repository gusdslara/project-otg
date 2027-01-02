package otg

import android.content.Context
import android.net.ConnectivityManager
import org.json.JSONObject
import java.io.EOFException
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Paths
import java.nio.file.StandardCopyOption
import java.util.zip.GZIPInputStream

/** Lê um .tar com o que a caixa usa: pastas, arquivos, links e nomes compridos (GNU e pax). O Java do Android só abre .zip. */
class Tar(private val input: InputStream) {
    class Item(val name: String, val kind: Char, val mode: Int, val size: Long, val link: String)

    private val block = ByteArray(512)
    private var left = 0L

    fun next(): Item? {
        skip(left)
        var name = ""
        var link = ""
        while (true) {
            fill(block)
            if (block.all { it == 0.toByte() }) return null
            val size = number(124, 12)
            val kind = (block[156].toInt().toChar()).let { if (it == '\u0000') '0' else it }
            val padded = (size + 511) / 512 * 512
            when (kind) {
                'L' -> name = long(size, padded)
                'K' -> link = long(size, padded)
                'x' -> for ((key, value) in pax(String(body(size, padded), Charsets.UTF_8))) if (key == "path") name = value else if (key == "linkpath") link = value
                'g' -> body(size, padded)
                else -> {
                    val prefix = text(345, 155)
                    if (name.isEmpty()) name = if (prefix.isNotEmpty() && text(257, 5) == "ustar" && block[262] == 0.toByte()) prefix + "/" + text(0, 100) else text(0, 100)
                    if (link.isEmpty()) link = text(157, 100)
                    left = padded
                    return Item(name, kind, number(100, 8).toInt() and 0xFFF, size, link)
                }
            }
        }
    }

    /** O conteúdo do item de agora, uma vez. */
    fun copy(size: Long, write: (ByteArray, Int) -> Unit) {
        val buffer = ByteArray(1 shl 16)
        var rest = size
        while (rest > 0) {
            val count = input.read(buffer, 0, minOf(rest, buffer.size.toLong()).toInt())
            if (count < 0) throw EOFException()
            write(buffer, count)
            rest -= count
            left -= count
        }
    }

    private fun body(size: Long, padded: Long): ByteArray {
        if (size > 1 shl 20) throw IOException("cabeçalho")
        val all = ByteArray(padded.toInt())
        fill(all)
        return all.copyOf(size.toInt())
    }

    private fun long(size: Long, padded: Long) = String(body(size, padded), Charsets.UTF_8).trimEnd('\u0000')

    private fun pax(text: String): List<Pair<String, String>> {
        val bytes = text.toByteArray()
        val found = mutableListOf<Pair<String, String>>()
        var at = 0
        while (at < bytes.size) {
            val space = (at until bytes.size).first { bytes[it] == ' '.code.toByte() }
            val length = String(bytes, at, space - at).toInt()
            val line = String(bytes, space + 1, length - (space - at) - 2, Charsets.UTF_8)
            found += line.substringBefore('=') to line.substringAfter('=')
            at += length
        }
        return found
    }

    private fun text(at: Int, size: Int): String {
        var end = at
        while (end < at + size && block[end] != 0.toByte()) end++
        return String(block, at, end - at, Charsets.UTF_8)
    }

    private fun number(at: Int, size: Int) = text(at, size).trim().ifEmpty { "0" }.toLong(8)

    private fun fill(target: ByteArray) {
        var at = 0
        while (at < target.size) {
            val count = input.read(target, at, target.size - at)
            if (count < 0) throw EOFException()
            at += count
        }
    }

    private fun skip(bytes: Long) {
        var rest = bytes
        val buffer = ByteArray(1 shl 16)
        while (rest > 0) {
            val count = input.read(buffer, 0, minOf(rest, buffer.size.toLong()).toInt())
            if (count < 0) throw EOFException()
            rest -= count
        }
        left = 0
    }
}

/**
 * A caixa: o Linux do servidor dentro da pasta do app. `caixa` é o sistema, que pode ser posto de novo; `casa` é a pasta da pessoa, com
 * contas, projetos e o próprio OTG, e só sai quando o app é desinstalado.
 */
class Box(private val context: Context) {
    val root = File(context.filesDir, "caixa")
    val home = File(context.filesDir, "casa")
    private val temporary = File(context.cacheDir, "proot")
    private val memory = File(context.cacheDir, "shm")
    private val programs = File(context.applicationInfo.nativeLibraryDir)
    private val stamp = File(root, ".otg-caixa")
    private val version = context.packageManager.getPackageInfo(context.packageName, 0).longVersionCode.toString()

    val made get() = stamp.isFile

    /** O OTG já foi preparado dentro dela. */
    val settled get() = File(home, ".config/project-otg/host.json").isFile

    /** O endereço do painel, que só muda de porta quando outro app já usa a de sempre. */
    val address: String get() = "http://localhost:" + runCatching { JSONObject(File(home, ".local/share/project-otg/painel/relay.json").readText()).getInt("port") }.getOrDefault(8787)

    /** A versão do OTG em uso e a que o app trouxe. */
    val installed get() = runCatching { File(home, ".local/share/otg/versoes").resolve(Files.readSymbolicLink(Paths.get(home.path, ".local/share/otg/atual")).fileName.toString()).resolve("VERSAO").readText().trim() }.getOrNull()
    val carried get() = runCatching { File(root, "usr/lib/project-otg/VERSAO").readText().trim() }.getOrNull()

    /**
     * Abre o sistema que veio no app. Quem já o tem só recebe a parte do OTG de um app mais novo: o que foi instalado com o apt fica.
     * Interrompido no meio, começa de novo.
     */
    fun prepare(progress: (Int) -> Unit) {
        home.mkdirs()
        temporary.mkdirs()
        memory.mkdirs()
        if (made && stamp.readText() == version) return
        val fresh = !made
        val target = if (fresh) File(context.filesDir, "caixa.nova").also { it.deleteRecursively() } else root
        if (fresh && context.filesDir.usableSpace < NEEDED) throw IOException(tr(otg.project.R.string.server_no_space))
        context.assets.openFd(ASSET).use { file ->
            val whole = file.length.coerceAtLeast(1)
            var read = 0L
            val counted = object : java.io.FilterInputStream(file.createInputStream()) {
                override fun read(bytes: ByteArray, at: Int, size: Int) = super.read(bytes, at, size).also { if (it > 0) { read += it; progress((read * 100 / whole).toInt().coerceAtMost(100)) } }
            }
            GZIPInputStream(counted, 1 shl 16).use { unpack(it, target) { name -> fresh || OURS.any { name == it || name.startsWith("$it/") } } }
        }
        for (name in listOf("dev", "proc", "sys", "tmp", "home/otg")) File(target, name).mkdirs()
        File(target, "etc/hosts").writeText("127.0.0.1 localhost\n::1 localhost\n")
        File(target, "etc/hostname").writeText("celular\n")
        File(target, ".otg-caixa").writeText(version)
        if (fresh) {
            for (name in listOf(".bashrc", ".profile")) File(target, "etc/skel/$name").takeIf { it.isFile && !File(home, name).exists() }?.copyTo(File(home, name))
            root.deleteRecursively()
            if (!target.renameTo(root)) throw IOException("rename")
        }
    }

    /** O Linux pergunta os nomes a um endereço escrito num arquivo; o Android sabe qual é o da rede de agora. */
    fun network() {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        val servers = manager.getLinkProperties(manager.activeNetwork)?.dnsServers.orEmpty().mapNotNull { it.hostAddress?.substringBefore('%') }
        runCatching { File(root, "etc/resolv.conf").writeText((servers + FALLBACK).distinct().take(3).joinToString("") { "nameserver $it\n" }) }
    }

    /** Um programa dentro da caixa, com o usuário dela. O Android não deixa um app virar root, e nada aqui precisa disso. */
    fun run(vararg command: String): Process {
        network()
        val line = listOf(
            File(programs, "libproot.so").path, "--kill-on-exit", "--link2symlink", "--sysvipc", "--change-id=1000:1000", "-r", root.path,
            "-b", "/dev", "-b", "/proc", "-b", "/sys", "-b", memory.path + ":/dev/shm", "-b", home.path + ":/home/otg", "-w", "/home/otg",
        ) + stand() + listOf("/usr/bin/env", "-i", "HOME=/home/otg", "USER=otg", "LOGNAME=otg", "LANG=C.UTF-8", "TERM=xterm-256color", "TMPDIR=/tmp", "PATH=/home/otg/.local/bin:/usr/local/bin:/usr/bin:/bin", "OTG_CAIXA=android", "OTG_NOME=" + Peer.deviceName) + command
        return ProcessBuilder(line).redirectErrorStream(true).apply {
            environment().apply {
                clear()
                put("PROOT_TMP_DIR", temporary.path)
                put("PROOT_LOADER", File(programs, "libproot-loader.so").path)
            }
        }.start().also { it.outputStream.close() }
    }

    /** O Android esconde de um app estes arquivos do sistema. Sem eles, programas de Linux comuns não abrem. */
    private fun stand(): List<String> {
        val folder = File(context.cacheDir, "proc").apply { mkdirs() }
        return STAND.flatMap { (name, text) ->
            if (File("/proc/$name").let { file -> runCatching { file.inputStream().use { it.read() } >= 0 }.getOrDefault(false) }) emptyList()
            else listOf("-b", File(folder, name).apply { writeText(text) }.path + ":/proc/$name")
        }
    }

    companion object {
        const val ASSET = "caixa.bin"
        private const val NEEDED = 2_500_000_000L
        private val FALLBACK = listOf("1.1.1.1", "8.8.8.8")
        private val OURS = listOf("usr/lib/project-otg", "usr/bin/otg", "usr/local/bin/otg-caixa")
        private val STAND = mapOf(
            "loadavg" to "0.00 0.00 0.00 1/1 1\n", "uptime" to "1000.00 1000.00\n", "version" to "Linux version 6.1.0 (otg@celular)\n", "vmstat" to "nr_free_pages 0\n",
            // Uma linha por núcleo: é daqui que o Linux conta quantos há.
            "stat" to (listOf("cpu ") + List(Runtime.getRuntime().availableProcessors()) { "cpu$it" }).joinToString("") { "$it 0 0 0 0 0 0 0 0 0 0\n" } + "intr 0\nctxt 0\nbtime 0\nprocesses 1\nprocs_running 1\nprocs_blocked 0\n",
        )

        fun unpack(input: InputStream, target: File, wanted: (String) -> Boolean = { true }) {
            val tar = Tar(input)
            val base = target.toPath().normalize()
            while (true) {
                val item = tar.next() ?: break
                val name = item.name.removePrefix("./").trimEnd('/')
                // O que é do aparelho entra por cima ao abrir.
                if (name.isEmpty() || name == "dev" || name.startsWith("dev/") || !wanted(name)) continue
                val path = base.resolve(name).normalize()
                if (!path.startsWith(base)) throw IOException(name)
                if (item.kind == '5') {
                    Files.createDirectories(path)
                    continue
                }
                Files.createDirectories(path.parent)
                when (item.kind) {
                    '2' -> { Files.deleteIfExists(path); Files.createSymbolicLink(path, Paths.get(item.link)) }
                    // O Android não deixa um app fazer link direto: vira uma cópia.
                    '1' -> Files.copy(base.resolve(item.link.removePrefix("./")), path, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.COPY_ATTRIBUTES)
                    '0', '7' -> {
                        // Por um nome novo: o programa de agora pode estar em uso.
                        val new = path.resolveSibling(path.fileName.toString() + ".novo~")
                        Files.newOutputStream(new).use { out -> tar.copy(item.size) { bytes, count -> out.write(bytes, 0, count) } }
                        new.toFile().setExecutable(item.mode and 0b001_000_000 != 0, false)
                        Files.move(new, path, StandardCopyOption.REPLACE_EXISTING)
                    }
                }
            }
        }
    }
}
