plugins {
    id("todopia.android.library")
    id("todopia.android.compose")
}

android {
    namespace = "com.todopia.feature.reminders"
}

dependencies {
    implementation(project(":components"))
    implementation(libs.core.ktx)
    implementation(libs.coroutines.android)

    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(libs.coroutines.test)
}
