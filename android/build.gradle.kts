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

android {
    namespace = "otg.project"
    compileSdk { version = release(37) { minorApiLevel = 2 } }

    defaultConfig {
        applicationId = "otg.project"
        minSdk = 30
        targetSdk = 35
        versionCode = 5
        versionName = "0.2.0"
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
