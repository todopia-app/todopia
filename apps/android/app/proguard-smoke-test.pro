# The smoke suite's test APK (src/androidTest), shrunk by R8 against the minified smoke app's mapping. Rules for the
# test APK only: the app keeps exactly the release rules.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable
-keep class com.todopia.app.smoke.** { *; }
# Error Prone's annotations (from the test libraries) name javax.lang.model, which Android does not have.
-dontwarn javax.lang.model.element.Modifier
