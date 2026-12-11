package io.github.mushroommedia.audium.plugin

/**
 * The plugin's events to the page that is loaded now (frontend/src/lib/native.ts, `onNative`).
 *
 * Not through Tauri's plugin listeners (`trigger`): those are channels of the page that asked for
 * them, and Tauri keeps them when the page goes (a reload of the WebView). Each event then went on
 * to the old page's callbacks, which the new page does not have: "Couldn't find callback id" in
 * the console, or a TypeError on `runCallback` while the new page was not set up yet. Instead each
 * event calls the receiver of whatever page is there; a page without one (still loading, or not
 * listening) gets nothing. `evaluate` is the WebView's evaluateJavascript, on its thread.
 */
class PageEvents(private val evaluate: (String) -> Unit) {
    /** `payload` is a JSON object (JSObject.toString()): JSON is a JavaScript expression. */
    fun send(event: String, payload: String) {
        require(NAME.matches(event)) { "event name $event" }
        evaluate("window.$RECEIVER?.(\"$event\", $payload)")
    }

    companion object {
        /** The page's function for the events, `(event, payload) => void`. */
        const val RECEIVER = "__AUDIUM_NATIVE__"
        private val NAME = Regex("[a-z]+")
    }
}
