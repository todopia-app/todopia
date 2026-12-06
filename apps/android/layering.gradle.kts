// The Android layering table (spec §4.1, ADR 0043 §1). A module depends only on modules in a strictly lower
// layer, except that modules in the same layer 2 group may not depend on each other either; features never
// depend on features. Adding a module means adding it here; the build fails on an unknown module or an edge
// that breaks the table.
val layers: Map<String, Int> = mapOf(
    ":core" to 1,
    ":proto" to 1,
    ":sync" to 2,
    ":auth" to 2,
    ":ui" to 2,
    ":model" to 3,
    ":commands" to 4,
    ":components" to 5,
    ":feature:calendar" to 6,
    ":feature:tasks" to 6,
    ":feature:editor" to 6,
    ":feature:covers" to 6,
    ":feature:search" to 6,
    ":feature:account" to 6,
    ":feature:capture" to 6,
    ":feature:appwidget" to 6,
    ":feature:reminders" to 6,
    ":app" to 7,
)

// Same-layer edges that are allowed (a lower layer in all but name).
val allowedSameLayer: Set<Pair<String, String>> = setOf(
    ":core" to ":proto",
    ":proto" to ":core",
)

// Test modules outside the layers, never depended upon (except the baseline profile plugin's edge from :app to
// :benchmark): :benchmark targets :app and may use the pure modules to drive the engine from a device (its seeding);
// :seed is the smoke account's seeder, a JVM program on the host that drives the engine with the pure modules.
val testModuleMayUse: Map<String, Set<String>> = mapOf(
    ":benchmark" to setOf(":app", ":core", ":proto", ":sync", ":auth"),
    ":seed" to setOf(":core", ":proto", ":sync", ":auth", ":model"),
)
val testModules: Set<String> = testModuleMayUse.keys

gradle.projectsEvaluated {
    val problems = mutableListOf<String>()
    rootProject.subprojects.forEach { p ->
        if (p.path in testModules) {
            p.configurations.forEach { conf ->
                conf.dependencies.withType(ProjectDependency::class.java).forEach { dep ->
                    if (dep.path !in testModuleMayUse.getValue(p.path)) {
                        problems += "${p.path} must not depend on ${dep.path} [${conf.name}]"
                    }
                }
            }
            return@forEach
        }
        val from = layers[p.path]
        if (from == null) {
            if (p.subprojects.isEmpty() || p.buildFile.exists()) problems += "${p.path} is not in layering.gradle.kts"
            return@forEach
        }
        p.configurations.forEach { conf ->
            conf.dependencies.withType(ProjectDependency::class.java).forEach { dep ->
                val to = dep.path
                if (to in testModules) {
                    if (p.path != ":app") problems += "${p.path} must not depend on the test module $to"
                    return@forEach
                }
                val toLayer = layers[to] ?: run {
                    problems += "${p.path} → $to: $to is not in layering.gradle.kts"
                    return@forEach
                }
                val ok = toLayer < from || (p.path to to) in allowedSameLayer || to == p.path
                if (!ok) problems += "${p.path} (layer $from) must not depend on $to (layer $toLayer) [${conf.name}]"
            }
        }
    }
    if (problems.isNotEmpty()) {
        throw GradleException("Layering violations:\n" + problems.distinct().joinToString("\n") { "  - $it" })
    }
}
