// The macrobenchmarks and the baseline profile generator (spec §12.1, §4.2). Runs on a connected device or emulator
// against the app's local-only `benchmarkRelease` (profile on, R8) and `nonMinifiedRelease` (profile generation) builds.
plugins {
    id("todopia.android.test")
    id("todopia.android.baselineprofile")
}

android {
    namespace = "com.todopia.benchmark"
    targetProjectPath = ":app"

    defaultConfig {
        // A benchmark never runs on a device the owner uses: it signs in to the dev server's demo account.
        testInstrumentationRunnerArguments["androidx.benchmark.suppressErrors"] = "EMULATOR"
    }
}

baselineProfile {
    useConnectedDevices = true
}

dependencies {
    // The seeding test (SeedTasks) drives the real sync engine from the device.
    implementation(project(":core"))
    implementation(project(":proto"))
    implementation(project(":sync"))
    implementation(project(":auth"))
    implementation(libs.coroutines.android)
    implementation(libs.sqlite.framework)
    implementation(libs.wire.runtime)
    implementation(libs.androidx.test.ext.junit)
    implementation(libs.androidx.test.runner)
    implementation(libs.uiautomator)
    implementation(libs.benchmark.macro)
}
