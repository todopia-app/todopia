plugins {
    `kotlin-dsl`
}

dependencies {
    implementation(libs.android.gradlePlugin)
    implementation(libs.kotlin.gradlePlugin)
    implementation(libs.compose.gradlePlugin)
    implementation(libs.serialization.gradlePlugin)
    implementation(libs.ktlint.gradlePlugin)
    implementation(libs.wire.gradlePlugin)
    implementation(libs.baselineprofile.gradlePlugin)
    implementation(libs.playPublisher.gradlePlugin)
}
