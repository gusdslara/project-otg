// gl-updater: atualização automática e avisos (push por polling) a partir do servidor que o app declara em BASE_URL.
// Módulo trazido de fora e adaptado: aqui o pacote é otg.updater. Ao trazer uma versão nova dele, troque o pacote e os nomes de meta-data de novo.
// Só Java + APIs do framework (sem AndroidX), então serve para apps Compose, Views, NativeActivity, Tauri e Wear OS.
plugins {
    id("com.android.library")
}

android {
    namespace = "otg.updater"
    compileSdk = 34 // código usa APIs até 34; 34 funciona do AGP 8.1 ao 9.x
    defaultConfig {
        minSdk = 21
        consumerProguardFiles("consumer-rules.pro")
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
    testOptions { unitTests.isReturnDefaultValues = true }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
