import com.android.build.api.variant.BuildConfigField
import com.android.build.api.variant.HostTestBuilder
import com.github.triplet.gradle.androidpublisher.ReleaseStatus
import com.github.triplet.gradle.androidpublisher.ResolutionStrategy
import java.util.Properties

plugins {
    id("todopia.android.application")
    id("todopia.android.compose")
    id("todopia.android.baselineprofile")
    id("todopia.android.mappings")
    id("todopia.android.play")
}

val versionCodeProp = providers.gradleProperty("tp.versionCode").get().toInt()
val versionNameProp = providers.gradleProperty("tp.versionName").get()

// The upload key (docs/android/release-checklist.md): keystore.properties (gitignored) or TP_ANDROID_* variables.
// Without either, the release build is unsigned.
val keystoreProps =
    Properties().apply {
        val f = rootProject.file("keystore.properties")
        if (f.exists()) f.inputStream().use { load(it) }
    }

fun signingValue(key: String, env: String): String? =
    keystoreProps.getProperty(key) ?: providers.environmentVariable(env).orNull

android {
    namespace = "com.todopia.app"

    defaultConfig {
        // The Play listing's id (com.todopia.app was taken on Play, 2026-12-02); the code keeps the namespace com.todopia.app.
        applicationId = "app.todopia"
        versionCode = versionCodeProp
        versionName = versionNameProp
    }

    buildFeatures {
        buildConfig = true
    }

    val storeFilePath = signingValue("storeFile", "TP_ANDROID_STORE_FILE")
    if (storeFilePath != null) {
        signingConfigs {
            create("upload") {
                storeFile = file(storeFilePath)
                storePassword = signingValue("storePassword", "TP_ANDROID_STORE_PASSWORD")
                keyAlias = signingValue("keyAlias", "TP_ANDROID_KEY_ALIAS")
                keyPassword = signingValue("keyPassword", "TP_ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            // The emulator's view of the host's dev server (Makefile: TP_HTTP_ADDR 127.0.0.1:8180);
            // `-Ptp.devServerUrl=…` points a debug build elsewhere.
            val devUrl = providers.gradleProperty("tp.devServerUrl").getOrElse("http://10.0.2.2:8180")
            buildConfigField("String", "SERVER_URL", "\"$devUrl\"")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            buildConfigField("String", "SERVER_URL", "\"https://todopia.app\"")
            if (storeFilePath != null) signingConfig = signingConfigs.getByName("upload")
        }
        // The device smoke suite's build (make android-smoke, docs/specs/2026-11-23-android-reliability-design.md §A):
        // the release build (R8, the same rules) beside the owner's app (its own id, so never his data), signed with
        // the debug key (the instrumented test APK must share the signature), talking to the local dev server over
        // plain HTTP (src/smoke/AndroidManifest.xml); `-Ptp.smokeServerUrl=…` (a phone: `adb reverse`, localhost).
        create("smoke") {
            initWith(getByName("release"))
            applicationIdSuffix = ".smoke"
            versionNameSuffix = "-smoke"
            matchingFallbacks += "release"
            signingConfig = signingConfigs.getByName("debug")
            val smokeUrl = providers.gradleProperty("tp.smokeServerUrl").getOrElse("http://10.0.2.2:8191")
            buildConfigField("String", "SERVER_URL", "\"$smokeUrl\"")
            // The test APK is shrunk against the app's mapping (AGP's minified-app testing); its own rules only.
            testProguardFiles("proguard-smoke-test.pro")
        }
    }

    // The instrumented tests (src/androidTest: the smoke scenarios) run against the minified smoke build.
    testBuildType = "smoke"

    packaging {
        resources.excludes += setOf("META-INF/*.version", "META-INF/*.kotlin_module", "kotlin/**", "DebugProbesKt.bin")
    }
}

// Google Play publishing (apps/android/AGENTS.md, "Publishing to Google Play"): the Play
// Developer API through a service account. Its JSON key is play-service-account.json (gitignored) or the file
// TP_PLAY_SERVICE_ACCOUNT names; without either, nothing changes for a build, and a publish task fails asking for
// credentials. Only `release` publishes (smoke, benchmark and profile builds never do); the default track is the
// closed test (`alpha`, "Closed testing - Alpha"), never production; release notes are src/main/play/release-notes/.
// The upload goes through scripts/android-play-upload.sh (make play-upload TRACK=…), which runs the release gates first.
val playServiceAccount =
    providers
        .environmentVariable("TP_PLAY_SERVICE_ACCOUNT")
        .map { file(it) }
        .orElse(provider { rootProject.file("play-service-account.json").takeIf { it.exists() } })

play {
    enabled.set(false)
    playServiceAccount.orNull?.let { serviceAccountCredentials.set(it) }
    track.set("alpha")
    releaseStatus.set(ReleaseStatus.COMPLETED)
    defaultToAppBundles.set(true)
    // A versionCode Play already has fails the upload (bump tp.versionCode), never renumbered behind our back.
    resolutionStrategy.set(ResolutionStrategy.FAIL)
}

android {
    playConfigs {
        register("release") {
            enabled.set(true)
        }
    }
}

// `benchmarkRelease` (macrobenchmarks, profile on) and `nonMinifiedRelease` (profile generation) are the baseline
// profile plugin's build types: local only; `release` never gets any of this. They copy `release` and are made too
// late for AGP to find their source set's manifest, so their variants name it and talk to the dev server.
androidComponents {
    // `testBuildType = "smoke"` is for the instrumented tests only: the unit tests stay on debug, as before.
    beforeVariants { variant ->
        variant.hostTests[HostTestBuilder.UNIT_TEST_TYPE]?.enable = variant.buildType == "debug"
    }
    onVariants { variant ->
        val type = variant.buildType
        if (type == "benchmarkRelease" || type == "nonMinifiedRelease") {
            variant.sources.manifests.addStaticManifestFile("src/$type/AndroidManifest.xml")
            val devUrl = providers.gradleProperty("tp.devServerUrl").getOrElse("http://10.0.2.2:8190")
            variant.buildConfigFields?.put("SERVER_URL", BuildConfigField("String", "\"$devUrl\"", null))
        }
    }
}

// The smoke suite runs in the minified app's process: the smoke variant keeps what its tests reference (build-logic
// SmokeKeepRules.kt; R8's tracereferences, nothing by hand).
keepWhatInstrumentedTestsUse("smoke")

// The generated profile lands in src/main/generated/baselineProfiles (committed) and ships in every build.
baselineProfile {
    mergeIntoMain = true
}

dependencies {
    implementation(project(":core"))
    implementation(project(":sync"))
    implementation(project(":auth"))
    implementation(project(":model"))
    implementation(project(":commands"))
    implementation(project(":ui"))
    implementation(project(":components"))
    implementation(project(":feature:calendar"))
    implementation(project(":feature:tasks"))
    implementation(project(":feature:editor"))
    implementation(project(":feature:covers"))
    implementation(project(":feature:search"))
    implementation(project(":feature:account"))
    implementation(project(":feature:capture"))
    implementation(project(":feature:appwidget"))
    implementation(project(":feature:reminders"))
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.lifecycle.process)
    implementation(libs.coroutines.android)
    implementation(libs.okhttp)
    implementation(libs.core.ktx)
    implementation(libs.profileinstaller)
    implementation(libs.sqlite.framework)
    baselineProfile(project(":benchmark"))

    testImplementation(libs.androidx.test.ext.junit)

    // The device smoke suite (src/androidTest), in the app's process against the `smoke` build.
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
}
