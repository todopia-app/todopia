// An instrumented test module that targets :app (macrobenchmarks, the baseline profile generator): AGP's
// `com.android.test`, outside the layers (layering.gradle.kts).
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.dsl.KotlinAndroidProjectExtension

plugins {
    id("com.android.test")
    id("todopia.ktlint")
}

extensions.configure<com.android.build.api.dsl.TestExtension> {
    compileSdk = Sdk.COMPILE
    compileSdkMinor = Sdk.COMPILE_MINOR
    defaultConfig {
        minSdk = Sdk.MIN
        targetSdk = Sdk.TARGET
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint {
        warningsAsErrors = true
        abortOnError = true
    }
}

extensions.configure<KotlinAndroidProjectExtension> {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
        allWarningsAsErrors.set(true)
    }
}
