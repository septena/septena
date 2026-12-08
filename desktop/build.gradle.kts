import org.jetbrains.compose.desktop.application.dsl.TargetFormat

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
    mainClass.set("app.septena.desktop.SpikeSmokeKt")
}

tasks.withType<Test>().configureEach {
    testLogging {
        events("failed")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
        showExceptions = true
        showCauses = true
        showStackTraces = true
    }
}

// The app version the backend sees (X-Septena-Client-Version): the repo's one VERSION file
// (docs/VERSIONING.md), read at build time. The release cut changes it, never this build.
val septenaVersion = file("../VERSION").readText().trim()

// Deb and RPM need a numeric version; the repo VERSION may carry a suffix (docs/VERSIONING.md).
val packageNumericVersion = Regex("""^\d+(\.\d+){0,2}""").find(septenaVersion)?.value
    ?: error("VERSION '$septenaVersion' does not start with a numeric version")

// Linux packaging facts, shared by Compose's nativeDistributions and the jpackage tasks below.
val linuxPackageName = "septena"
val linuxDescription = "Septena, the task app"
val linuxMenuGroup = "Office"
val linuxAppCategory = "Office"
// Name only: the repo has a no-email-address rule, and dpkg accepts a Maintainer without an address.
val linuxMaintainer = "Septena"
val linuxLicense = "MIT" // the repo LICENSE
// The window class AWT reports to the window manager. LinuxWindowClass sets it, and packaging/linux/resources
// Septena.desktop names it as StartupWMClass. Change all three together.
val linuxWmClass = "Septena"
// The app icon, reused from the Apple asset catalog: one source of truth, no second copy of the artwork.
val appIconPng = file("../Septena/App/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png")
val copyDesktopIcon = tasks.register<Copy>("copyDesktopIcon") {
    from(appIconPng)
    into(layout.buildDirectory.dir("generated-resources/icon"))
    rename { "app-icon.png" }
}
sourceSets["main"].resources.srcDir(copyDesktopIcon)
val isLinuxHost = System.getProperty("os.name").startsWith("Linux", ignoreCase = true)

compose.desktop.application {
    mainClass = "app.septena.desktop.MainKt"
    jvmArgs += listOf("-Dseptena.version=$septenaVersion", "-Dseptena.wmclass=$linuxWmClass")
    // LinuxWindowClass reaches into the X11 toolkit to set WM_CLASS (the JDK has no public API for it).
    if (isLinuxHost) jvmArgs += "--add-opens=java.desktop/sun.awt.X11=ALL-UNNAMED"
    nativeDistributions {
        targetFormats(TargetFormat.Deb, TargetFormat.Rpm)
        packageName = "Septena"
        packageVersion = packageNumericVersion
        description = linuxDescription
        vendor = "Septena"
        licenseFile.set(file("../LICENSE"))
        includeAllModules = true
        linux {
            packageName = linuxPackageName
            iconFile.set(appIconPng)
            debMaintainer = linuxMaintainer
            menuGroup = linuxMenuGroup
            appCategory = linuxAppCategory
            rpmLicenseType = linuxLicense
        }
    }
}

// The .deb and .rpm. Compose's packageDeb and packageRpm cannot set package dependencies or override the
// .desktop file (it clears its jpackage resource directory on every run), so these two tasks call the
// toolchain's jpackage on the image createDistributable builds. Both need the OS packaging tools
// (fakeroot and dpkg for .deb, rpmbuild for .rpm). Run them on Linux only.
//   deb Depends: libsecret-tools (secret-tool), xdg-utils (xdg-open)
//   rpm Requires: libsecret (secret-tool on Fedora), xdg-utils
fun linuxPackageTask(taskName: String, type: String, packageDeps: String, extra: List<String>) =
    tasks.register<Exec>(taskName) {
        group = "distribution"
        description = "Builds the Linux .$type with jpackage, with the .desktop entry and package dependencies."
        onlyIf { isLinuxHost }
        dependsOn("createDistributable")
        val image = layout.buildDirectory.dir("compose/binaries/main/app/Septena")
        val dest = layout.buildDirectory.dir("linux-packages")
        val resources = layout.projectDirectory.dir("packaging/linux/resources")
        val jpackage = javaToolchains.launcherFor { languageVersion.set(JavaLanguageVersion.of(17)) }
            .map { it.metadata.installationPath.file("bin/jpackage").asFile.absolutePath }
        inputs.dir(resources)
        outputs.files(dest.map { d -> d.asFileTree.matching { include("*.$type") } })
        doFirst {
            // Both package tasks share the folder: remove only this type's old package, or the .rpm task deletes the .deb.
            dest.get().asFile.let { dir -> dir.mkdirs(); dir.listFiles { f -> f.name.endsWith(".$type") }?.forEach { it.delete() } }
            executable = jpackage.get()
            args(
                listOf(
                    "--type", type,
                    "--app-image", image.get().asFile.absolutePath,
                    "--name", "Septena",
                    "--linux-package-name", linuxPackageName,
                    "--app-version", packageNumericVersion,
                    "--description", linuxDescription,
                    "--vendor", "Septena",
                    "--linux-menu-group", linuxMenuGroup,
                    "--linux-app-category", linuxAppCategory,
                    "--linux-shortcut",
                    "--linux-package-deps", packageDeps,
                    "--resource-dir", resources.asFile.absolutePath,
                    "--dest", dest.get().asFile.absolutePath,
                ) + extra,
            )
        }
    }

linuxPackageTask("packageLinuxDeb", "deb", "libsecret-tools, xdg-utils", listOf("--linux-deb-maintainer", linuxMaintainer))
linuxPackageTask("packageLinuxRpm", "rpm", "libsecret, xdg-utils", listOf("--linux-rpm-license-type", linuxLicense))
