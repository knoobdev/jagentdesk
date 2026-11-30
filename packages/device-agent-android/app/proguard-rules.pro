# BouncyCastle lightweight API is reached directly; keep the curve/AEAD classes R8 might strip by reflection.
-keep class org.bouncycastle.math.ec.rfc7748.** { *; }
-keep class org.bouncycastle.math.ec.rfc8032.** { *; }
-dontwarn org.bouncycastle.**
-dontwarn okhttp3.internal.platform.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**
-keep class dev.jagentdesk.deviceagent.** { *; }
