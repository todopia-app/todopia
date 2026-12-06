# Wire's generated adapters are reached through companion fields; keep their names stable.
-keep class todopia.sync.v1.** { *; }
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# Retraceable stacks (docs/specs/2026-11-23-android-reliability-design.md §C): keep the line numbers. The SourceFile
# attribute is deliberately not kept (and not renamed to "SourceFile"): R8 then names every frame's file
# `r8-map-id-<pg_map_id>`, so a crash's own frames say which archived mapping (apps/android/mappings/<id>/) retraces it,
# and no source file name ships.
-keepattributes LineNumberTable
