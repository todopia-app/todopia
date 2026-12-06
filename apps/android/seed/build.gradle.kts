// The smoke account's seeder (make android-smoke, docs/specs/2026-11-23-android-reliability-design.md §A): a JVM
// program on the host that tops the account up to a dataset shaped like the owner's through the real sync engine.
plugins {
    id("todopia.jvm")
    application
}

application {
    mainClass.set("com.todopia.seed.SmokeSeedKt")
}

dependencies {
    implementation(project(":core"))
    implementation(project(":proto"))
    implementation(project(":sync"))
    implementation(project(":auth"))
    implementation(project(":model"))
    implementation(libs.sqlite.bundled)
    implementation(libs.coroutines.core)
    implementation(libs.okhttp)
}
