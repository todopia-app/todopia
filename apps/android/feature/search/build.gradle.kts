plugins {
    id("todopia.android.library")
    id("todopia.android.compose")
}

android {
    namespace = "com.todopia.feature.search"
}

dependencies {
    implementation(project(":components"))
    implementation(libs.activity.compose)

    testImplementation(libs.androidx.test.ext.junit)
}
