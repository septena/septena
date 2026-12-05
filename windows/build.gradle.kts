plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.jetbrains.compose)
    alias(libs.plugins.sqldelight) apply false
}

kotlin {
    jvmToolchain(17)
    // Compile the same portable task-list UI as Android without applying its SDK plugin.
    sourceSets["main"].kotlin.srcDir("../android/ui/src/commonMain/kotlin")
    // Single-flight sync and the live-socket loop: the same SyncController, SyncLiveCoordinator and
    // SyncPollPolicy as Android (#802). These files must stay free of Android imports.
    sourceSets["main"].kotlin.srcDir("../android/app/src/main/kotlin/app/septena/android/sync")
}

val sharedCore = project(":core")
val coreNatives = sharedCore.layout.buildDirectory.file("core-natives/septena-core-jvm-natives.jar")

dependencies {
    implementation(sharedCore)
    implementation(project(":store"))
    implementation(project(":transport"))
    implementation(libs.sqldelight.jvm.driver)
    implementation(libs.jna)
    implementation(libs.jna.platform)
    testImplementation(libs.junit)
    implementation(libs.kotlinx.coroutines.core)
    implementation(compose.desktop.currentOs)
    implementation(compose.material3)
    runtimeOnly(files(coreNatives).builtBy(":core:fetchCoreJvmNatives"))
}

tasks.register<JavaExec>("smokeTest") {
    dependsOn(tasks.named("testClasses"))
    classpath = sourceSets["test"].runtimeClasspath
    mainClass.set("app.septena.windows.SpikeSmokeKt")
}

// The app version the backend sees (X-Septena-Client-Version): the repo's one VERSION file
// (docs/VERSIONING.md), read at build time. The release cut changes it, never this build.
val septenaVersion = file("../VERSION").readText().trim()

compose.desktop.application {
    mainClass = "app.septena.windows.MainKt"
    jvmArgs += listOf("-Dseptena.version=$septenaVersion")
    nativeDistributions {
        packageName = "SeptenaSpike"
        packageVersion = "0.1.0"
        includeAllModules = true
    }
}
