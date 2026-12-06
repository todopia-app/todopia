plugins {
    id("todopia.jvm")
}

dependencies {
    api(project(":core"))
    api(project(":proto"))
    api(project(":sync"))
    testImplementation(libs.serialization.json)
}
