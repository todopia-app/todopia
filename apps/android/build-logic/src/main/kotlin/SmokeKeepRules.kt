import com.android.build.api.artifact.ScopedArtifact
import com.android.build.api.variant.ApplicationAndroidComponentsExtension
import com.android.build.api.variant.ScopedArtifacts
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import javax.inject.Inject
import org.gradle.api.DefaultTask
import org.gradle.api.Project
import org.gradle.api.file.ConfigurableFileCollection
import org.gradle.api.file.Directory
import org.gradle.api.file.RegularFile
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.provider.ListProperty
import org.gradle.api.tasks.CacheableTask
import org.gradle.api.tasks.Classpath
import org.gradle.api.tasks.CompileClasspath
import org.gradle.api.tasks.InputFiles
import org.gradle.api.tasks.OutputFile
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import org.gradle.kotlin.dsl.getByType
import org.gradle.kotlin.dsl.register
import org.gradle.process.ExecOperations

/**
 * The keep rules a minified build needs so that its instrumented tests can run in its process (the device smoke suite,
 * docs/specs/2026-11-23-android-reliability-design.md §A).
 *
 * The test APK carries only what the app does not: the tests and the test libraries (Compose's test rule, the AndroidX
 * runner). Everything they share with the app (Compose, the lifecycle, androidx.tracing, the coroutines) is loaded from
 * the app, which R8 shrank for its own use; a member only the tests call is gone (the first run failed on
 * `androidx.tracing.Trace`). R8's `tracereferences` lists exactly what the test APK's classes reference in the app's
 * classes, as keep rules that still allow obfuscation (the test APK is rewritten with the app's mapping), and only the
 * `smoke` variant takes them: the app's own code and everything the tests do not touch are shrunk as in `release`.
 */
@CacheableTask
abstract class SmokeTestKeepRules : DefaultTask() {
    /** R8 (`com.android.tools.r8.tracereferences.TraceReferences`), from AGP's `builder` artifact. */
    @get:Classpath
    abstract val r8: ConfigurableFileCollection

    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val testJars: ListProperty<RegularFile>

    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val testDirs: ListProperty<Directory>

    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val appJars: ListProperty<RegularFile>

    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val appDirs: ListProperty<Directory>

    @get:CompileClasspath
    abstract val bootClasspath: ConfigurableFileCollection

    @get:OutputFile
    abstract val output: RegularFileProperty

    @get:Inject
    abstract val exec: ExecOperations

    @TaskAction
    fun trace() {
        val work = File(temporaryDir, "inputs").apply {
            deleteRecursively()
            mkdirs()
        }
        val sources = testJars.get().map { it.asFile } +
            testDirs.get().mapIndexed { i, d -> jar(d.asFile, File(work, "test$i.jar")) }
        val targets = appJars.get().map { it.asFile } +
            appDirs.get().mapIndexed { i, d -> jar(d.asFile, File(work, "app$i.jar")) }
        val args = buildList {
            add("--keep-rules")
            bootClasspath.files.forEach { addAll(listOf("--lib", it.path)) }
            sources.filter(File::exists).forEach { addAll(listOf("--source", it.path)) }
            targets.filter(File::exists).forEach { addAll(listOf("--target", it.path)) }
            // A test library may name a class neither side has (javax.lang.model from Error Prone's annotations).
            addAll(listOf("--map-diagnostics", "error", "none"))
            addAll(listOf("--output", output.get().asFile.path))
        }
        val argFile = File(work, "args.txt").apply { writeText(args.joinToString("\n")) }
        exec.javaexec {
            classpath(r8)
            mainClass.set("com.android.tools.r8.tracereferences.TraceReferences")
            args("@${argFile.path}")
        }
        // A kept part of a Kotlin multifile facade (`CollectionsKt__IterablesKt`) is package-private: R8 must not move
        // the facade or the other parts out of its package, or the app fails to load the facade (IllegalAccessError).
        val out = output.get().asFile
        val facades = MULTIFILE_PART.findAll(out.readText()).map { it.groupValues[1] }.toSortedSet()
        out.appendText(facades.joinToString("") { "-keepnames class $it, ${it}__*\n" })
    }

    private companion object {
        val MULTIFILE_PART = Regex("""class ([\w.$]+?)__\w+""")
    }

    private fun jar(dir: File, out: File): File {
        ZipOutputStream(out.outputStream().buffered()).use { zip ->
            dir.walkTopDown().filter { it.isFile && it.name.endsWith(".class") }.forEach { f ->
                zip.putNextEntry(ZipEntry(f.relativeTo(dir).invariantSeparatorsPath))
                f.inputStream().use { it.copyTo(zip) }
                zip.closeEntry()
            }
        }
        return out
    }
}

/** Gives this application's [buildType] variant the keep rules its instrumented tests need ([SmokeTestKeepRules]). */
fun Project.keepWhatInstrumentedTestsUse(buildType: String) {
    val r8 = configurations.create("smokeTraceReferences") {
        isCanBeConsumed = false
        isTransitive = false
    }
    val agp = catalog.findVersion("agp").get().requiredVersion
    dependencies.add(r8.name, "com.android.tools.build:builder:$agp")
    val components = extensions.getByType<ApplicationAndroidComponentsExtension>()
    components.onVariants(components.selector().withBuildType(buildType)) { variant ->
        val name = variant.name.replaceFirstChar(Char::titlecase)
        val task = tasks.register<SmokeTestKeepRules>("trace${name}TestReferences") {
            this.r8.from(r8)
            bootClasspath.from(components.sdkComponents.bootClasspath)
            output.set(layout.buildDirectory.file("intermediates/smoke_test_keep_rules/${variant.name}/keep.pro"))
        }
        variant.androidTest?.artifacts?.forScope(ScopedArtifacts.Scope.ALL)
            ?.use(task)?.toGet(ScopedArtifact.CLASSES, SmokeTestKeepRules::testJars, SmokeTestKeepRules::testDirs)
        variant.artifacts.forScope(ScopedArtifacts.Scope.ALL)
            .use(task).toGet(ScopedArtifact.CLASSES, SmokeTestKeepRules::appJars, SmokeTestKeepRules::appDirs)
        variant.proguardFiles.add(task.flatMap { it.output })
    }
}
