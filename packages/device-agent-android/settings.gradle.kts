pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "jagentdesk-device-agent-android"

// core: protocol, crypto, sessions, files, shell — plain Kotlin/JVM, unit-tested without a device.
// app: the APK (Android platform layer: accessibility, capture, UI, foreground service).
include(":core", ":app")
