// ktlint on every module (the formatting gate of check-android).
plugins {
    id("org.jlleitschuh.gradle.ktlint")
}

ktlint {
    version.set(catalog.findVersion("ktlint").get().requiredVersion)
    android.set(false)
    ignoreFailures.set(false)
    filter {
        exclude { it.file.path.contains("/build/") }
    }
}
