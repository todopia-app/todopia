// The application module (built-in Kotlin, AGP 9).
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.dsl.KotlinAndroidProjectExtension

plugins {
    id("com.android.application")
    id("todopia.ktlint")
}

extensions.configure<com.android.build.api.dsl.ApplicationExtension> {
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
    testOptions {
        unitTests.isIncludeAndroidResources = true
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

dependencies {
    "testImplementation"(catalog.lib("kotlin-test-junit"))
    "testImplementation"(catalog.lib("junit"))
    "testImplementation"(catalog.lib("robolectric"))
}

configureUnitTests()
