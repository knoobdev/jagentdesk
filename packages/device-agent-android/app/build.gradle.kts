import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// CI passes -PagentVersion=<release semver>; versionCode follows packages/app (major*1e6 + minor*1e3 + patch).
val agentVersion = (project.findProperty("agentVersion") as String?)?.removePrefix("v") ?: "0.0.0-dev"
val agentVersionCode = agentVersion.substringBefore('-').split('.').mapNotNull { it.toIntOrNull() }
    .let { (it.getOrElse(0) { 0 } * 1_000_000 + it.getOrElse(1) { 0 } * 1_000 + it.getOrElse(2) { 0 }).coerceAtLeast(1) }

// Release signing only when CI provides a keystore (docs/device-agent-android.md § Releases).
val keystorePath: String? = System.getenv("JAGENTDESK_AGENT_KEYSTORE")?.takeIf { it.isNotBlank() && file(it).exists() }

android {
    namespace = "dev.jagentdesk.deviceagent"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.jagentdesk.deviceagent"
        minSdk = 26
        targetSdk = 35
        versionCode = agentVersionCode
        versionName = agentVersion
    }

    signingConfigs {
        if (keystorePath != null) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("JAGENTDESK_AGENT_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("JAGENTDESK_AGENT_KEY_ALIAS")
                keyPassword = System.getenv("JAGENTDESK_AGENT_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (keystorePath != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlin {
        compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
    }

    packaging {
        resources.excludes += listOf("META-INF/versions/9/OSGI-INF/MANIFEST.MF", "META-INF/*.kotlin_module", "META-INF/DEPENDENCIES")
    }

    lint {
        // Sideloaded only (docs/device-agent-android.md): Play policy checks do not apply.
        disable += listOf("ExpiredTargetSdkVersion", "QueryAllPackagesPermission", "ProtectedPermissions")
        abortOnError = false
    }
}

dependencies {
    implementation(project(":core"))
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("androidx.annotation:annotation:1.9.1")
    // QR scanning of the pairing link (Apache-2.0).
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}
