plugins {
    id("com.android.application") version "8.10.1"
}
android {
    namespace = "com.mediagod.signingcheck"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.mediagod.signingcheck"
        minSdk = 21
        targetSdk = 32
        versionCode = 1
        versionName = "1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
