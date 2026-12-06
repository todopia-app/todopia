// The AndroidX baseline profile plugin: a consumer on :app, a producer on :benchmark (it reads which Android plugin
// the module applies, so apply this convention after `todopia.android.application` / `todopia.android.test`).
plugins {
    id("androidx.baselineprofile")
}
