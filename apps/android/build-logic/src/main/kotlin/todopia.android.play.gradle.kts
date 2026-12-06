// Gradle Play Publisher (the Play Developer API) on :app: uploads to Play's testing tracks. Its `play {}` settings and
// the service account key live in app/build.gradle.kts; apps/android/AGENTS.md, "Publishing to Google Play".
plugins {
    id("com.github.triplet.play")
}
