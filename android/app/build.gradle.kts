import java.net.URI
import java.security.MessageDigest
import java.util.zip.ZipInputStream

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// The shared core's native libraries (ADR 0025, C1 #247), from the release
// that core/release/release.json pins, checked against its SHA-256. Nothing is
// built from Rust here. The libraries land in src/main/jniLibs (gitignored).
val fetchCoreJniLibs = tasks.register("fetchCoreJniLibs") {
    val manifest = rootProject.file("../core/release/release.json")
    val outDir = file("src/main/jniLibs")
    inputs.file(manifest)
    outputs.dir(outDir)
    doLast {
        @Suppress("UNCHECKED_CAST")
        val release = groovy.json.JsonSlurper().parse(manifest) as Map<String, Any?>
        @Suppress("UNCHECKED_CAST")
        val asset = (release["assets"] as List<Map<String, Any?>>)
            .first { (it["name"] as String).startsWith("septena-core-android-jnilibs-") }
        val bytes = URI(asset["url"] as String).toURL().readBytes()
        val sum = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        check(sum == asset["sha256"]) { "core jniLibs checksum mismatch: $sum" }
        outDir.deleteRecursively()
        ZipInputStream(bytes.inputStream()).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                if (entry.isDirectory || !entry.name.endsWith(".so")) continue
                val target = File(outDir, entry.name.substringAfter("jniLibs/"))
                check(target.canonicalPath.startsWith(outDir.canonicalPath)) { "bad zip entry ${entry.name}" }
                target.parentFile.mkdirs()
                target.outputStream().use { zip.copyTo(it) }
            }
        }
    }
}
tasks.named("preBuild") { dependsOn(fetchCoreJniLibs) }

// versionName=X.Y.Z and versionCode=N, printed by the vendored factory tool.
// It refuses a shallow clone: CI checks out with fetch-depth: 0.
val factoryVersion: Map<String, String> = run {
    val repoRoot = rootProject.projectDir.parentFile
    val process = ProcessBuilder("node", File(repoRoot, "vendor/factory/version.mjs").path, "--gradle")
        .directory(repoRoot)
        .redirectErrorStream(true)
        .start()
    val output = process.inputStream.bufferedReader().readText()
    check(process.waitFor() == 0) { "vendor/factory/version.mjs --gradle failed: $output" }
    output.lines().filter { "=" in it }.associate { it.substringBefore("=") to it.substringAfter("=").trim() }
}

android {
    namespace = "app.septena.android"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.septena.android"
        minSdk = 29
        targetSdk = 36
        // One version on every platform: the VERSION file and the git commit
        // count, from the house tool (vendor/factory/version.mjs --gradle).
        versionCode = factoryVersion.getValue("versionCode").toInt()
        versionName = factoryVersion.getValue("versionName")
        // The public RevenueCat Google Play SDK key (`goog_...`, #176), from the
        // RevenueCat app "Septena (Play Store)". Public like the Apple key in
        // Config/Base.xcconfig. The Gradle property overrides it; an empty
        // value turns Play Billing off (the plan sheet then sells through web
        // checkout, #43, or shows the notice).
        val revenueCatGoogleKey = (findProperty("septenaRevenueCatGoogleKey") as String?) ?: "goog_hsQbgWKfeABrUoQRvYJVOxPqSXo"
        buildConfigField("String", "REVENUECAT_GOOGLE_API_KEY", "\"$revenueCatGoogleKey\"")
    }

    // Signing keys:
    // - Tester key (scripts/android-tester-keystore.sh): signs everyday CI debug
    //   and release APKs so tester phones can update in place.
    // - Centaur Labs release / Play upload keys (scripts/android-release-keystore.sh):
    //   passed by android-release.yml via -PseptenaReleaseStoreFile,
    //   -PseptenaReleaseKeyAlias (default "septena-release"), and
    //   ORG_GRADLE_PROJECT_septenaReleaseStorePassword (never on a command line).
    //   When present, release builds use this key; otherwise they fall back to
    //   the tester key (then debug) so android.yml and local builds stay unchanged.
    val testerStoreFile = findProperty("septenaTesterStoreFile") as String?
    // The house Play release (factory play-release.yml) passes the Play upload
    // key in UPLOAD_STORE_FILE and UPLOAD_STORE_PASSWORD.
    val uploadStoreFile = providers.environmentVariable("UPLOAD_STORE_FILE").orNull
    val releaseStoreFile = uploadStoreFile ?: findProperty("septenaReleaseStoreFile") as String?
    val releaseStorePassword = if (uploadStoreFile != null) {
        providers.environmentVariable("UPLOAD_STORE_PASSWORD").get()
    } else {
        findProperty("septenaReleaseStorePassword") as String?
    }
    val releaseKeyAlias = if (uploadStoreFile != null) {
        "septena-play-upload"
    } else {
        (findProperty("septenaReleaseKeyAlias") as String?) ?: "septena-release"
    }
    signingConfigs {
        if (testerStoreFile != null) {
            create("tester") {
                storeFile = file(testerStoreFile)
                storeType = "pkcs12"
                storePassword = findProperty("septenaTesterStorePassword") as String?
                keyAlias = "septena-tester"
                keyPassword = findProperty("septenaTesterStorePassword") as String?
            }
        }
        if (releaseStoreFile != null) {
            create("releaseDist") {
                storeFile = file(releaseStoreFile)
                storeType = "pkcs12"
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = (findProperty("septenaReleaseKeyPassword") as String?) ?: releaseStorePassword
            }
        }
    }

    buildTypes {
        debug {
            signingConfig = signingConfigs.findByName("tester") ?: signingConfigs.getByName("debug")
        }
        release {
            // R8 shrinking + ART-friendly optimization makes cold boot and Compose
            // scroll noticeably faster than debug. Uses the Centaur Labs release/upload
            // key when provided (android-release.yml), otherwise the tester key so
            // adb install -r updates an installed device build in place.
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.findByName("releaseDist")
                ?: signingConfigs.findByName("tester")
                ?: signingConfigs.getByName("debug")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }

    // Store native .so libraries uncompressed and page-aligned in APKs and AABs
    // (required for Android 15+ 16 KB page-size devices on Google Play).
    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }

    // Keep all bundled widget/tile/shortcut locale strings in every Play split
    // so switching language in-app or on-device never drops localized labels.
    bundle {
        language {
            enableSplit = false
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // JNA with its Android dispatch library, for the shared core's bindings.
    implementation("net.java.dev.jna:jna:${libs.versions.jna.get()}@aar")
    implementation(project(":core"))
    implementation(project(":store"))
    implementation(project(":transport"))
    implementation(project(":ui"))
    implementation(libs.sqldelight.android.driver)

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.play.services.code.scanner)
    implementation(libs.play.review.ktx)
    implementation(libs.revenuecat.purchases)
    implementation(libs.appsearch)
    implementation(libs.appsearch.platform.storage)

    testImplementation(libs.junit)
}
