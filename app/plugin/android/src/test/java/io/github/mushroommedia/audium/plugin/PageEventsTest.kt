package io.github.mushroommedia.audium.plugin

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class PageEventsTest {
    private val scripts = mutableListOf<String>()
    private val events = PageEvents { scripts.add(it) }

    @Test
    fun anEventCallsTheReceiverOfThePageThereNowAndNothingWithoutOne() {
        events.send("state", """{"type":"playing","positionMs":1500}""")
        // `?.`: a page that is still loading, or does not listen, has no receiver and gets nothing
        // (no TypeError, no callback of a page that is gone).
        assertEquals(listOf("""window.__AUDIUM_NATIVE__?.("state", {"type":"playing","positionMs":1500})"""), scripts)
    }

    @Test
    fun eventsGoInTheOrderTheyAreSent() {
        events.send("state", """{"type":"pause"}""")
        events.send("open", """{"path":"nowPlaying"}""")
        assertEquals(
            listOf(
                """window.__AUDIUM_NATIVE__?.("state", {"type":"pause"})""",
                """window.__AUDIUM_NATIVE__?.("open", {"path":"nowPlaying"})""",
            ),
            scripts,
        )
    }

    @Test
    fun anEventNameIsAPlainWordNeverScript() {
        assertThrows(IllegalArgumentException::class.java) { events.send("state\", alert(1), \"", "{}") }
        assertEquals(emptyList<String>(), scripts)
    }
}
