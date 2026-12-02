# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# The page calls window.audiumAndroid.update(...) (Playback.kt, PageBridge). R8 sees no caller in
# Kotlin and would remove or rename the method in release builds, and the lock screen would stay
# empty.
-keepclassmembers class io.github.mushroommedia.audium.PageBridge {
  @android.webkit.JavascriptInterface public *;
}
