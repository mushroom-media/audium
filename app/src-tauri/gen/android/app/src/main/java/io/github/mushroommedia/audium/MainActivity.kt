package io.github.mushroommedia.audium

import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    makeRoomForKeyboard()
    askForLocalNetwork()
  }

  // The page's player talks to the lock screen and the notification through this bridge
  // (Playback.kt, frontend/src/lib/nativeMedia.ts). Here, because wry calls it before the page
  // loads: the bridge has to be there when the page starts.
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    this.webView = webView
    webView.addJavascriptInterface(PageBridge(this), "audiumAndroid")
    Playback.attach(webView)
  }

  // wry pauses the WebView whenever the app leaves the screen (screen off, another app), and with
  // it the music. While music plays the WebView is woken right away; the foreground service of
  // Playback keeps the app alive meanwhile.
  override fun onPause() {
    super.onPause()
    if (Playback.keepsPageAwake) webView?.onResume()
  }

  override fun onDestroy() {
    if (isFinishing) Playback.end()
    super.onDestroy()
  }

  private var webView: WebView? = null

  // Edge to edge, Android no longer shrinks the window for the on-screen keyboard: it would cover
  // the lower part of the page (the password field on the login screen). The page is made shorter
  // by the keyboard's height instead, and the WebView scrolls the focused field into view. The
  // insets are passed on, so the page still gets env(safe-area-inset-*) for the system bars.
  private fun makeRoomForKeyboard() {
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      view.updatePadding(bottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
      insets
    }
  }

  // Asked for at the start, because the login screen needs the home network right away.
  private fun askForLocalNetwork() {
    val granted = ContextCompat.checkSelfPermission(this, LocalNetwork.PERMISSION) == PackageManager.PERMISSION_GRANTED
    if (!LocalNetwork.mustAsk(Build.VERSION.SDK_INT, granted)) return
    ActivityCompat.requestPermissions(this, arrayOf(LocalNetwork.PERMISSION), LOCAL_NETWORK_REQUEST)
  }

  private companion object {
    const val LOCAL_NETWORK_REQUEST = 1
  }
}
