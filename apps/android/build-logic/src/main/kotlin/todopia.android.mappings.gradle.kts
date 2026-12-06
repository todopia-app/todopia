// Every minified variant of the app archives its R8 mapping by mapping id after it is packaged (reliability spec §C):
// `apps/android/mappings/<pg_map_id>/mapping.txt.gz` (gitignored), read by scripts/android-crashes.sh. Apply after
// `todopia.android.application`.
import com.android.build.api.artifact.SingleArtifact
import com.android.build.api.variant.ApplicationAndroidComponentsExtension

val mappingArchive = rootProject.layout.projectDirectory.dir("mappings")

extensions.configure<ApplicationAndroidComponentsExtension> {
    onVariants { variant ->
        if (!variant.isMinifyEnabled) return@onVariants
        val name = variant.name.replaceFirstChar { it.uppercase() }
        val output = variant.outputs.first()
        val archive = tasks.register<ArchiveMapping>("archive${name}Mapping") {
            mapping.set(variant.artifacts.get(SingleArtifact.OBFUSCATION_MAPPING_FILE))
            this.archive.set(mappingArchive)
            variantName.set(variant.name)
            version.set(output.versionName.orElse("").zip(output.versionCode.orElse(0)) { n, c -> "$n ($c)" })
        }
        // After the APK (assemble, install) or the bundle is made: whatever reaches a phone has its mapping kept.
        tasks.matching { it.name == "package$name" || it.name == "bundle$name" }.configureEach { finalizedBy(archive) }
    }
}
