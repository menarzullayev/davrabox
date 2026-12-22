# R8 rules for the SamMeet shell (release build only; see app/build.gradle).
#
# Capacitor ships consumer rules that keep every class annotated @CapacitorPlugin and its @PluginMethod / permission
# callbacks (they are called by name from JavaScript). The rules below keep our own plugins whole as well, so a plugin
# method is never renamed or removed even if an annotation is missed, and keep the activity and service named in the
# manifest. CI (android.yml) checks that the minified APK still contains these classes.

-keep class uz.davrabox.app.** extends com.getcapacitor.Plugin { *; }
-keep class uz.davrabox.app.MainActivity { *; }
-keep class uz.davrabox.app.CallForegroundService { *; }

# The bridge between the page and Java: methods annotated @JavascriptInterface are called from the WebView by name.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
-keepattributes *Annotation*

# Readable stack traces in crash reports; the CI artifact keeps mapping.txt to map the rest back.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
