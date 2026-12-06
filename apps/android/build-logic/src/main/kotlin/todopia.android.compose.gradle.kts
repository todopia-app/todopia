// Compose on an Android module: foundation only, no Material (spec §4.2).
plugins {
    id("org.jetbrains.kotlin.plugin.compose")
}

extensions.configure<com.android.build.api.dsl.CommonExtension> {
    buildFeatures.compose = true
}

dependencies {
    val bom = platform(catalog.lib("compose-bom"))
    "implementation"(bom)
    "implementation"(catalog.lib("compose-runtime"))
    "implementation"(catalog.lib("compose-foundation"))
    "implementation"(catalog.lib("compose-ui"))
    "implementation"(catalog.lib("compose-animation"))
    "implementation"(catalog.lib("compose-ui-tooling-preview"))
    "debugImplementation"(catalog.lib("compose-ui-tooling"))
    "testImplementation"(bom)
    "testImplementation"(catalog.lib("compose-ui-test-junit4"))
    "debugImplementation"(catalog.lib("compose-ui-test-manifest"))
}
