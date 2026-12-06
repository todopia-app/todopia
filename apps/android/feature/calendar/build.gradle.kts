plugins {
    id("todopia.android.library")
    id("todopia.android.compose")
}

android {
    namespace = "com.todopia.feature.calendar"
}

dependencies {
    implementation(project(":components"))

    testImplementation(libs.androidx.test.ext.junit)
}
