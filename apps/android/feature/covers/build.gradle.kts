plugins {
    id("todopia.android.library")
    id("todopia.android.compose")
}

android {
    namespace = "com.todopia.feature.covers"
}

dependencies {
    implementation(project(":components"))
    implementation(project(":auth"))

    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(libs.coroutines.test)
}
