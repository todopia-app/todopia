plugins {
    id("todopia.android.library")
    id("todopia.android.compose")
}

android {
    namespace = "com.todopia.feature.account"
}

// The account flow needs only the HTTP client (:auth) and the design system (:ui); the app wires the local-data wipe and
// the sync engine's lost-session signal to the controller. Only the settings screen (`Settings*.kt`) reads the planner
// and runs commands, so only it uses :components (the snapshot, the schedule words) and, through it, :commands.
dependencies {
    api(project(":auth"))
    implementation(project(":components"))
    implementation(libs.activity.compose)
    implementation(libs.core.ktx)
    implementation(libs.browser)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.coroutines.android)

    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(libs.coroutines.test)
}
