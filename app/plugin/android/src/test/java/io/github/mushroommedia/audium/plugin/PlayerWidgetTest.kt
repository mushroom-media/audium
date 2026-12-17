package io.github.mushroommedia.audium.plugin

import android.view.KeyEvent
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

class PlayerWidgetTest {
    private val playing = Widgets.NowPlaying("Song", "Artist", null, playing = true)
    private val paused = Widgets.NowPlaying("Song", "Artist", null, playing = false)

    @Test
    fun withATrackLoadedTheWholeWidgetOpensNowPlayingPlayingOrPaused() {
        assertEquals(Tap.Open("nowPlaying"), PlayerTaps.of(playing)[R.id.root])
        assertEquals(Tap.Open("nowPlaying"), PlayerTaps.of(paused)[R.id.root])
    }

    @Test
    fun previousIsOnlyShownWithATrackLoaded() {
        assertTrue(PlayerTaps.showPrevious(playing))
        assertTrue(PlayerTaps.showPrevious(paused))
        assertFalse(PlayerTaps.showPrevious(null))
    }

    @Test
    fun theArtistLineIsOnlyShownWithAnArtist() {
        assertTrue(PlayerTaps.showSubtitle(playing))
        assertFalse(PlayerTaps.showSubtitle(null))
        assertFalse(PlayerTaps.showSubtitle(Widgets.NowPlaying("Song", "", null)))
    }

    @Test
    fun withNothingLoadedTheWholeWidgetOpensTheStartPage() {
        assertEquals(Tap.Open("/"), PlayerTaps.of(null)[R.id.root])
    }

    @Test
    fun theButtonsKeepTheirOwnTask() {
        for (now in listOf(playing, paused, null)) {
            val taps = PlayerTaps.of(now)
            assertEquals(Tap.Key(KeyEvent.KEYCODE_MEDIA_PREVIOUS), taps[R.id.prev])
            assertEquals(Tap.Key(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE), taps[R.id.play])
            assertEquals(Tap.Key(KeyEvent.KEYCODE_MEDIA_NEXT), taps[R.id.next])
        }
    }

    @Test
    fun coverTitleAndArtistHaveNoTapOfTheirOwnSoATapOnThemIsTheWidgets() {
        for (now in listOf(playing, null)) {
            assertEquals(setOf(R.id.root, R.id.prev, R.id.play, R.id.next), PlayerTaps.of(now).keys)
        }
    }

    /** Only the buttons take a tap themselves; everything else lies inside the root and passes
     * a tap on to it. In the small and the large layout. */
    @Test
    fun bothLayoutsLeaveEverythingButTheButtonsToTheRoot() {
        for (name in listOf("widget_player_small", "widget_player_large")) {
            val root = DocumentBuilderFactory.newInstance().newDocumentBuilder()
                .parse(File("src/main/res/layout/$name.xml")).documentElement
            assertEquals(name, "@+id/root", root.getAttribute("android:id"))
            val views = root.getElementsByTagName("*").let { list -> (0 until list.length).map { list.item(it) as Element } }
            val ids = views.map { it.getAttribute("android:id") }
            assertTrue(name, ids.containsAll(listOf("@+id/cover", "@+id/title", "@+id/subtitle")))
            val taking = views.filter { it.tagName == "ImageButton" || it.getAttribute("android:clickable") == "true" }
            assertEquals(name, listOf("@+id/prev", "@+id/play", "@+id/next"), taking.map { it.getAttribute("android:id") })
            // The cover is part of the widget's label, not a second thing for TalkBack to stop at.
            val cover = views.first { it.getAttribute("android:id") == "@+id/cover" }
            assertEquals(name, "no", cover.getAttribute("android:importantForAccessibility"))
        }
    }

    @Test
    fun talkBackNamesWhatATapOpens() {
        assertEquals(R.string.widget_open_player to "Song", PlayerTaps.label(paused))
        assertEquals(R.string.widget_open_app to null, PlayerTaps.label(null))
    }

    @Test
    fun theLabelsSayWhatATapOpensInEnglishAndGerman() {
        val en = strings("values")
        val de = strings("values-de")
        assertEquals("Open player: %1\$s", en["widget_open_player"])
        assertEquals("Open audium", en["widget_open_app"])
        assertEquals("Player öffnen: %1\$s", de["widget_open_player"])
        assertEquals("audium öffnen", de["widget_open_app"])
    }

    private fun strings(dir: String): Map<String, String> {
        val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/$dir/strings.xml"))
        val list = doc.getElementsByTagName("string")
        return (0 until list.length).map { list.item(it) as Element }.associate { it.getAttribute("name") to it.textContent }
    }
}
