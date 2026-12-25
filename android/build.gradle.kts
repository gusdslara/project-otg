import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    // O AGP 9 já compila Kotlin; aqui só a versão do compilador é fixada, igual à do plugin do Compose.
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.compose)
}

// Release: chave estável fora do repo (OTG_SIGNING_PROPERTIES ou ~/dev/keystores/project-otg/release.properties),
// exigida pela atualização automática (apps.gustavolara.pro aceita só a mesma assinatura).
val signingFile = file(
    System.getenv("OTG_SIGNING_PROPERTIES") ?: (System.getProperty("user.home") + "/dev/keystores/project-otg/release.properties"),
)
val signing = Properties().apply { if (signingFile.isFile) signingFile.inputStream().use { load(it) } }
val signed = signing.getProperty("storeFile") != null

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
            listOf(quote(row["label"]), quote(row["short"]), "Tone." + name(row["tone"].toString()), icon(id, row["icon"]), row["needsYou"], row["rank"], row["sound"], row["spin"] == true).joinToString()
        }
        val tests = entries(data.getValue("tests")) { id, row -> listOf(quote(row["label"]), "Tone." + name(row["tone"].toString()), icon(id, row["icon"])).joinToString() }
        output.file("otg/Situation.kt").get().asFile.apply { parentFile.mkdirs() }.writeText(
            """
            |// Gerado de shared/situations.json pelo build. Não edite.
            |package otg
            |
            |import androidx.annotation.ColorInt
            |import androidx.annotation.DrawableRes
            |import otg.project.R
            |
            |enum class Tone(val id: String, @param:ColorInt val light: Int, @param:ColorInt val dark: Int) {
            |$tones}
            |
            |/** O que está acontecendo com uma sessão ou um card. A cor nunca é o único sinal: use sempre com o ícone ou o rótulo. */
            |enum class Situation(
            |    val id: String, val label: String, val short: String, val tone: Tone, @param:DrawableRes val icon: Int,
            |    val needsYou: Boolean, val rank: Int, val sound: Boolean, val spin: Boolean,
            |) {
            |$situations
            |    companion object {
            |        fun of(id: String): Situation? = entries.firstOrNull { it.id == id }
            |    }
            |}
            |
            |enum class TestState(val id: String, val label: String, val tone: Tone, @param:DrawableRes val icon: Int) {
            |$tests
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
androidComponents.onVariants { variant -> variant.sources.kotlin?.addGeneratedSourceDirectory(generateSituations, GenerateSituations::output) }

android {
    namespace = "otg.project"
    compileSdk { version = release(37) { minorApiLevel = 2 } }

    defaultConfig {
        applicationId = "otg.project"
        minSdk = 30
        targetSdk = 35
        versionCode = 7
        versionName = "0.3.1"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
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
    }
    testOptions {
        unitTests.isIncludeAndroidResources = true
    }
    packaging {
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}", "/META-INF/versions/9/OSGI-INF/MANIFEST.MF")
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
