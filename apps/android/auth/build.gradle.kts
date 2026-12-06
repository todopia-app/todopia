plugins {
    id("todopia.jvm")
    id("todopia.serialization")
}

dependencies {
    api(project(":core"))
    api(libs.coroutines.core)
    api(libs.okhttp)
    implementation(libs.serialization.json)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
}
