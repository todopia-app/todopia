import java.io.File
import java.util.zip.GZIPOutputStream
import org.gradle.api.DefaultTask
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.provider.Property
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.Internal
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import org.gradle.work.DisableCachingByDefault

/**
 * Keeps a minified build's R8 mapping by its id (docs/specs/2026-11-23-android-reliability-design.md §C): `mapping` (the
 * variant's `mapping.txt`) is gzipped to `archive/<pg_map_id>/mapping.txt.gz` with a `build.txt` naming the variant and
 * version. R8 stamps every frame of that build `r8-map-id-<pg_map_id>`, and the crash journal records the id, so
 * `scripts/android-crashes.sh` finds the one mapping that retraces an entry. The archive is outside `build/` (a clean
 * must not lose the mapping of a build that is on a phone) and keeps the newest [KEEP] mappings. A mapping already
 * archived (the same id: the same code) is left as it is, so a rebuild costs a header read.
 */
@DisableCachingByDefault(because = "Writes into a shared folder outside the build; cheap when the id is archived")
abstract class ArchiveMapping : DefaultTask() {
    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val mapping: RegularFileProperty

    @get:Internal
    abstract val archive: DirectoryProperty

    @get:Input
    abstract val variantName: Property<String>

    @get:Input
    abstract val version: Property<String>

    @TaskAction
    fun archiveMapping() {
        val file = mapping.get().asFile
        val id = file.useLines { lines ->
            lines.take(HEADER_LINES).firstNotNullOfOrNull { it.substringAfter(MAP_ID_PREFIX, "").trim().ifEmpty { null } }
        }
        if (id == null) {
            logger.warn("R8 mapping without a pg_map_id: not archived ($file)")
            return
        }
        val root = archive.get().asFile
        val dir = File(root, id)
        val gz = File(dir, "mapping.txt.gz")
        if (!gz.exists()) {
            dir.mkdirs()
            val tmp = File(dir, "mapping.txt.gz.tmp")
            GZIPOutputStream(tmp.outputStream().buffered()).use { out -> file.inputStream().use { it.copyTo(out) } }
            check(tmp.renameTo(gz)) { "could not move $tmp to $gz" }
            logger.lifecycle("R8 mapping $id archived: $gz")
        }
        File(dir, "build.txt").writeText("variant: ${variantName.get()}\nversion: ${version.get()}\n")
        prune(root)
    }

    /** The newest [KEEP] archived mappings stay (by when their build last wrote `build.txt`). */
    private fun prune(root: File) {
        val dirs = root.listFiles { f -> f.isDirectory && File(f, "mapping.txt.gz").exists() }.orEmpty()
        dirs.sortedByDescending { File(it, "build.txt").lastModified() }.drop(KEEP).forEach { it.deleteRecursively() }
    }

    private companion object {
        const val MAP_ID_PREFIX = "# pg_map_id:"
        const val HEADER_LINES = 20
        const val KEEP = 20
    }
}
