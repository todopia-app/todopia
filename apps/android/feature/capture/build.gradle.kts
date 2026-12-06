// Capture is Views-only: its start path must not load Compose (spec §10). It needs nothing above AndroidX core, so
// it does not depend on :components (which carries Compose); the app wires it to the store through `Capture.install`.
// :core (pure Kotlin) is here for the fault seam only (`Faults`, reliability spec §B), never on the window's path.
plugins {
    id("todopia.android.library")
}

android {
    namespace = "com.todopia.feature.capture"
}

dependencies {
    implementation(project(":core"))
    implementation(libs.core.ktx)
}
