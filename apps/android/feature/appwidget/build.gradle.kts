plugins {
    id("todopia.android.library")
    id("todopia.android.compose")
}

android {
    namespace = "com.todopia.feature.appwidget"
}

dependencies {
    implementation(project(":ui"))
    implementation(project(":model"))
    implementation(libs.core.ktx)
    implementation(libs.core.remoteviews)
    implementation(libs.coroutines.android)
    implementation(libs.activity.compose)

    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(libs.coroutines.test)
}
