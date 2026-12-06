plugins {
    id("todopia.jvm")
}

dependencies {
    api(project(":core"))
    api(project(":proto"))
    api(libs.sqlite)
    api(libs.coroutines.core)
    implementation(libs.okhttp)
    testImplementation(libs.sqlite.bundled)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
}

// kotlinx-coroutines-test's virtual time (runCurrent, advanceTimeBy, StandardTestDispatcher) is still marked
// experimental.
tasks.named<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>("compileTestKotlin") {
    compilerOptions.optIn.add("kotlinx.coroutines.ExperimentalCoroutinesApi")
}
