package io.github.mushroommedia.audium.plugin

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebBackTest {
    /** A WebView's history: its entries and the one in view. */
    private class History(var entries: List<String>, var at: Int) {
        fun canGo(steps: Int) = at + steps in entries.indices
        fun go(steps: Int) {
            at += steps
        }
        val back = WebBack(::canGo, ::go)
    }

    @Test
    fun nowPlayingOpenedByTheWidgetAtAColdStartClosesFirstThenTheAppGoes() {
        // The start page, and Now Playing over it: both added without a tap, which the WebView's
        // own goBack() skips (so it closed the app at once).
        val h = History(listOf("/", "/ nowPlaying"), at = 1)
        assertTrue(h.back.press())
        assertEquals("/", h.entries[h.at])
        assertFalse("nothing before: back goes on to Android, which closes the app", h.back.press())
        assertEquals(0, h.at)
    }

    @Test
    fun withTheAppOpenBackClosesNowPlayingAndShowsTheLastPage() {
        val h = History(listOf("/", "/albums/5", "/artists/2", "/artists/2 nowPlaying"), at = 3)
        assertTrue(h.back.press())
        assertEquals("/artists/2", h.entries[h.at])
        assertTrue(h.back.press())
        assertEquals("/albums/5", h.entries[h.at])
    }
}
