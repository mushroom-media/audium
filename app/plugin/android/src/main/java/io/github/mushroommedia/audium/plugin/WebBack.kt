package io.github.mushroommedia.audium.plugin

/**
 * Android's back (the gesture and the key) as the page's history.back(): one entry back, every
 * entry counts. The WebView's own goBack() skips entries the page added without a tap (Chromium's
 * history manipulation intervention). Now Playing opened by the player widget is such an entry,
 * and the page under it was marked to be skipped, so back closed the app at once instead of
 * closing Now Playing. The frontend's router handles every entry itself (detours included).
 * `canGo` and `go` are the WebView's canGoBackOrForward and goBackOrForward.
 */
class WebBack(private val canGo: (Int) -> Boolean, private val go: (Int) -> Unit) {
    /** One entry back; false with none before, then Android goes on (and closes the app). */
    fun press(): Boolean {
        if (!canGo(-1)) return false
        go(-1)
        return true
    }
}
