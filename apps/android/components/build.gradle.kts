plugins {
    id("todopia.android.library")
    id("todopia.android.compose")
}

android {
    namespace = "com.todopia.appponents"
}

dependencies {
    api(project(":ui"))
    api(project(":commands"))

    testImplementation(libs.androidx.test.ext.junit)
}
