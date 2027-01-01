import groovy.json.JsonSlurper
import java.util.Properties
import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import org.gradle.api.artifacts.result.ResolvedComponentResult
import org.gradle.api.artifacts.result.ResolvedDependencyResult

plugins {
    alias(libs.plugins.android.application)
    // O AGP 9 já compila Kotlin; aqui só a versão do compilador é fixada, igual à do plugin do Compose.
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.compose)
}

// Release: chave estável fora do repo (OTG_SIGNING_PROPERTIES ou ~/dev/keystores/project-otg/release.properties),
// exigida pela atualização automática: o Android e o servidor de atualizações aceitam só a mesma assinatura.
val signingFile = file(
    System.getenv("OTG_SIGNING_PROPERTIES") ?: (System.getProperty("user.home") + "/dev/keystores/project-otg/release.properties"),
)
val signing = Properties().apply { if (signingFile.isFile) signingFile.inputStream().use { load(it) } }
val signed = signing.getProperty("storeFile") != null

// Endereços de quem publica, sempre por fora do código: variável de ambiente ou a mesma chave no arquivo da assinatura.
// Sem o servidor, o formulário de entrada abre em branco. Sem o de atualizações, o app não procura versão nova sozinho.
val defaultServer: String = System.getenv("OTG_DEFAULT_SERVER") ?: signing.getProperty("defaultServer") ?: ""
val updatesAddress: String = System.getenv("OTG_UPDATES_URL") ?: signing.getProperty("updatesUrl") ?: ""
val updates = updatesAddress.takeIf { it != "none" }.orEmpty()

/** Transforma shared/situations.json em código: um estado novo sem ícone em res/drawable para o build aqui. */
abstract class GenerateSituations : DefaultTask() {
    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val table: RegularFileProperty

    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val drawables: DirectoryProperty

    @get:OutputDirectory
    abstract val output: DirectoryProperty

    @Suppress("UNCHECKED_CAST")
    @TaskAction
    fun run() {
        val data = JsonSlurper().parse(table.get().asFile) as Map<String, Map<String, Map<String, Any>>>
        fun name(id: String) = id.replace('-', '_').uppercase()
        fun quote(value: Any?) = "\"" + value.toString().replace("\\", "\\\\").replace("\"", "\\\"").replace("$", "\\$") + "\""
        // O texto de cada idioma está nos strings.xml; estado novo sem texto não compila.
        fun text(key: String) = "R.string." + key.replace('-', '_')
        fun color(value: Any?) = "0xFF" + value.toString().removePrefix("#").uppercase() + ".toInt()"
        fun icon(id: String, value: Any?): String {
            val file = "otg_" + value.toString().replace('-', '_')
            if (!drawables.file("$file.xml").get().asFile.isFile) throw GradleException("Falta src/main/res/drawable/$file.xml: o ícone Lucide \"$value\" do estado \"$id\".")
            return "R.drawable.$file"
        }
        fun entries(rows: Map<String, Map<String, Any>>, line: (String, Map<String, Any>) -> String) =
            rows.entries.joinToString(",\n    ", "    ", ",\n    ;\n") { (id, row) -> name(id) + "(" + quote(id) + ", " + line(id, row) + ")" }
        val tones = entries(data.getValue("tones")) { _, row -> color(row["light"]) + ", " + color(row["dark"]) }
        val situations = entries(data.getValue("situations")) { id, row ->
            listOf(text("situation_$id"), text("situation_${id}_short"), "Tone." + name(row["tone"].toString()), icon(id, row["icon"]), row["needsYou"], row["rank"], row["sound"], row["spin"] == true).joinToString()
        }
        val tests = entries(data.getValue("tests")) { id, row -> listOf(text("test_state_$id"), "Tone." + name(row["tone"].toString()), icon(id, row["icon"])).joinToString() }
        output.file("otg/Situation.kt").get().asFile.apply { parentFile.mkdirs() }.writeText(
            """
            |// Gerado de shared/situations.json pelo build. Não edite.
            |package otg
            |
            |import androidx.annotation.ColorInt
            |import androidx.annotation.DrawableRes
            |import androidx.annotation.StringRes
            |import otg.project.R
            |
            |enum class Tone(val id: String, @param:ColorInt val light: Int, @param:ColorInt val dark: Int) {
            |$tones}
            |
            |/** O que está acontecendo com uma sessão ou um card. A cor nunca é o único sinal: use sempre com o ícone ou o rótulo. */
            |enum class Situation(
            |    val id: String, @param:StringRes private val labelText: Int, @param:StringRes private val shortText: Int, val tone: Tone, @param:DrawableRes val icon: Int,
            |    val needsYou: Boolean, val rank: Int, val sound: Boolean, val spin: Boolean,
            |) {
            |$situations
            |    val label: String get() = tr(labelText)
            |    val short: String get() = tr(shortText)
            |
            |    companion object {
            |        fun of(id: String): Situation? = entries.firstOrNull { it.id == id }
            |    }
            |}
            |
            |enum class TestState(val id: String, @param:StringRes private val labelText: Int, val tone: Tone, @param:DrawableRes val icon: Int) {
            |$tests
            |    val label: String get() = tr(labelText)
            |
            |    companion object {
            |        fun of(id: String): TestState? = entries.firstOrNull { it.id == id }
            |    }
            |}
            |
            """.trimMargin(),
        )
    }
}

val generateSituations = tasks.register<GenerateSituations>("generateSituations") {
    table = layout.projectDirectory.file("../shared/situations.json")
    drawables = layout.projectDirectory.dir("src/main/res/drawable")
}

/** Junta em assets/licencas.txt o aviso de cada biblioteca do APK. Uma que não esteja em licencas/bibliotecas.txt para o build aqui. */
abstract class GenerateNotices : DefaultTask() {
    @get:Input
    abstract val libraries: SetProperty<String>

    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val known: RegularFileProperty

    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val apache: RegularFileProperty

    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val ours: RegularFileProperty

    @get:OutputDirectory
    abstract val output: DirectoryProperty

    @TaskAction
    fun run() {
        val rows = known.get().asFile.readLines().filter { it.isNotBlank() && !it.startsWith("#") }.map { it.split("\t") }
        val lines = libraries.get().sorted().groupBy { library ->
            rows.filter { library.startsWith(it[0]) }.maxByOrNull { it[0].length }
                ?: throw GradleException("Falta a licença de \"$library\" em android/licencas/bibliotecas.txt.")
        }.map { (row, parts) -> "## ${row[2]}\n\n${row[1]}\n\n" + parts.joinToString("\n") + "\n" }
        output.file("licencas.txt").get().asFile.apply { parentFile.mkdirs() }.writeText(
            "# Bibliotecas deste app\n\n" + lines.joinToString("\n") + "\n" + ours.get().asFile.readText() + "\n# Apache License 2.0\n\n" + apache.get().asFile.readText(),
        )
    }
}

/** Põe em assets/frases a tradução do que o servidor manda pronto em português: a mesma que o console usa. */
abstract class CopyPhrases : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val tables: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val output: DirectoryProperty

    @TaskAction
    fun run() = tables.forEach { it.copyTo(output.file("frases/" + it.parentFile.name + ".json").get().asFile, overwrite = true) }
}

androidComponents.onVariants { variant ->
    variant.sources.kotlin?.addGeneratedSourceDirectory(generateSituations, GenerateSituations::output)
    val notices = tasks.register<GenerateNotices>("generate" + variant.name.replaceFirstChar(Char::uppercase) + "Notices") {
        libraries = variant.runtimeConfiguration.incoming.resolutionResult.rootComponent.map { root ->
            val seen = mutableSetOf<String>()
            fun walk(part: ResolvedComponentResult) {
                for (link in part.dependencies) {
                    val next = (link as? ResolvedDependencyResult)?.selected ?: continue
                    val id = next.id
                    if (id is ModuleComponentIdentifier && !seen.add(id.displayName)) continue
                    if (next !== root) walk(next)
                }
            }
            walk(root)
            seen
        }
        known = layout.projectDirectory.file("licencas/bibliotecas.txt")
        apache = layout.projectDirectory.file("licencas/Apache-2.0.txt")
        ours = layout.projectDirectory.file("../THIRD-PARTY-NOTICES.md")
    }
    variant.sources.assets?.addGeneratedSourceDirectory(notices, GenerateNotices::output)
    val phrases = tasks.register<CopyPhrases>("copy" + variant.name.replaceFirstChar(Char::uppercase) + "Phrases") {
        tables.from(listOf("en", "es", "fr").map { layout.projectDirectory.file("../shared/i18n/$it/frases.json") })
    }
    variant.sources.assets?.addGeneratedSourceDirectory(phrases, CopyPhrases::output)
}

android {
    namespace = "otg.project"
    compileSdk { version = release(37) { minorApiLevel = 2 } }

    defaultConfig {
        applicationId = "otg.project"
        minSdk = 30
        targetSdk = 35
        versionCode = 2200
        versionName = "0.22.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        fun quoted(value: String) = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
        buildConfigField("String", "DEFAULT_SERVER", quoted(defaultServer))
        buildConfigField("boolean", "UPDATES", updates.isNotEmpty().toString())
        manifestPlaceholders["updates"] = updates
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    signingConfigs {
        getByName("debug") {
            storeFile = file("build/debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
        if (signed) {
            create("release") {
                storeFile = file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName(if (signed) "release" else "debug")
        }
    }
    flavorDimensions += "device"
    productFlavors {
        create("phone") { dimension = "device" }
        create("wear") { dimension = "device" }
        // O servidor no próprio aparelho. As telas são as do telefone; a caixa e o proot vêm de build/servidor, montados por servidor.sh.
        create("server") {
            dimension = "device"
            applicationId = "otg.project.server"
            ndk { abiFilters += System.getenv("OTG_SERVER_ABI") ?: "arm64-v8a" }
        }
    }
    sourceSets.named("server") {
        kotlin.directories += "src/phone/kotlin"
        res.directories += "src/phone/res"
        assets.directories += setOf("src/phone/assets", "build/servidor/assets")
        jniLibs.directories += "build/servidor/jniLibs"
    }
    // Lida direto de dentro do APK, sem uma segunda cópia no aparelho.
    androidResources { noCompress += "bin" }
    testOptions {
        unitTests.isIncludeAndroidResources = true
    }
    packaging {
        // O proot é um programa, e o Android só deixa rodar o que o instalador pôs na pasta de bibliotecas.
        if (System.getenv("OTG_SERVER_ABI") != null) jniLibs.useLegacyPackaging = true
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}", "/META-INF/versions/9/OSGI-INF/MANIFEST.MF")
    }
}

// Quem já instalou só recebe versão nova se o app souber onde procurar: publicar sem o endereço deixaria todos parados nela.
if (signed && updatesAddress.isEmpty()) {
    tasks.matching { it.name.matches(Regex("pre\\w+ReleaseBuild")) }.configureEach {
        doFirst { throw GradleException("Falta OTG_UPDATES_URL (ou updatesUrl no arquivo da assinatura). Use \"none\" para publicar sem atualização automática.") }
    }
}

dependencies {
    implementation(project(":gl-updater"))
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.foundation)
    implementation(libs.activity.compose)
    implementation(libs.core.ktx)
    implementation(libs.lifecycle.runtime)
    implementation(libs.okhttp)
    implementation(libs.coroutines.android)
    implementation(libs.play.wearable)
    // Vem só de carona (play-services, complicações) e antiga demais para o pedido de permissão da activity.
    constraints { implementation(libs.fragment) }

    "phoneImplementation"(libs.compose.material3)
    "phoneImplementation"(libs.webkit)
    "serverImplementation"(libs.compose.material3)
    "serverImplementation"(libs.webkit)

    "wearImplementation"(libs.wear.compose.material3)
    "wearImplementation"(libs.wear.compose.foundation)
    "wearImplementation"(libs.wear.compose.navigation)
    "wearImplementation"(libs.wear.input)
    "wearImplementation"(libs.wear.remote)
    "wearImplementation"(libs.wear.tiles)
    "wearImplementation"(libs.wear.protolayout)
    "wearImplementation"(libs.wear.protolayout.material3)
    "wearImplementation"(libs.wear.complications)
    "wearImplementation"(libs.guava)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.test.core)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.mockwebserver)
    androidTestImplementation(libs.junit)
    androidTestImplementation(libs.test.core)
    androidTestImplementation(libs.test.runner)
    androidTestImplementation(libs.test.ext)
    androidTestImplementation(libs.mockwebserver)
}
