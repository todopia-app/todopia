import java.time.Duration
import org.gradle.api.Project
import org.gradle.api.tasks.testing.Test
import org.gradle.kotlin.dsl.withType

/** Many times longer than any test task takes (the longest ran ≈ 45 s of suites on 2026-11-23). */
private val TEST_TASK_TIMEOUT: Duration = Duration.ofMinutes(10)

/**
 * Every module's unit tests (JVM and Robolectric): the repository root for the shared corpora (spec §7), and two
 * guards that end a runaway test instead of letting it burn the battery (2026-11-23: a `:sync:test` worker left by a
 * killed run spent 8 h in full GCs on every core):
 * - `ExitOnOutOfMemoryError`: a test that swallows an OutOfMemoryError (Kotlin's `runCatching` catches it) keeps a full
 *   heap thrashing, and the JVM then handles neither SIGTERM nor an attach (both need the heap), so Gradle's stop never
 *   lands; the first OutOfMemoryError ends the worker instead;
 * - a task timeout for a test that hangs or spins: Gradle stops the worker with SIGTERM, which a JVM with heap left
 *   handles.
 */
internal fun Project.configureUnitTests() {
    tasks.withType<Test>().configureEach {
        systemProperty("tp.repoRoot", rootProject.projectDir.resolve("../..").canonicalPath)
        jvmArgs("-XX:+ExitOnOutOfMemoryError")
        timeout.set(TEST_TASK_TIMEOUT)
    }
}
