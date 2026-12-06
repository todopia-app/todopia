plugins {
    id("todopia.android.library")
    id("todopia.android.compose")
}

android {
    namespace = "com.todopia.ui"
}

dependencies {
    api(project(":core"))
    implementation(libs.core.ktx)
    implementation(libs.compose.ui.text.google.fonts)
    implementation(libs.activity.compose)

    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(libs.coroutines.test)
}
