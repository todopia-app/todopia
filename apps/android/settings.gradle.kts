pluginManagement {
    includeBuild("build-logic")
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "todopia-android"

include(
    ":core",
    ":proto",
    ":sync",
    ":auth",
    ":ui",
    ":model",
    ":commands",
    ":components",
    ":feature:calendar",
    ":feature:tasks",
    ":feature:editor",
    ":feature:covers",
    ":feature:search",
    ":feature:account",
    ":feature:capture",
    ":feature:appwidget",
    ":feature:reminders",
    ":app",
    ":benchmark",
    ":seed",
)
