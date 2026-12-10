package io.github.mushroommedia.audium.plugin

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

class WidgetSizesTest {
    private fun cover(width: Float, height: Float) =
        WidgetSizes.pick(width, height, WidgetSizes.COVER, R.layout.widget_cover_small)

    @Test
    fun oneCellShowsOnlyTheCover() {
        // One cell: 57 dp by the old rule, up to about 100 dp on today's launchers.
        assertEquals(R.layout.widget_cover_only, cover(57f, 57f))
        assertEquals(R.layout.widget_cover_only, cover(100f, 110f))
        // Smaller than any layout (a launcher with tiny cells): still the cover.
        assertEquals(R.layout.widget_cover_only, cover(30f, 30f))
        // One cell wide and taller: the name would not fit beside it either.
        assertEquals(R.layout.widget_cover_only, cover(80f, 200f))
    }

    @Test
    fun fromTwoCellsWideTheNameIsBesideTheCoverAndFromTwoHighBelowIt() {
        assertEquals(R.layout.widget_cover_small, cover(130f, 57f))
        assertEquals(R.layout.widget_cover_small, cover(250f, 100f))
        assertEquals(R.layout.widget_cover_large, cover(130f, 130f))
        assertEquals(R.layout.widget_cover_large, cover(300f, 300f))
    }

    @Test
    fun anUnknownSizeKeepsTheLayoutAWidgetIsPlacedWith() {
        assertEquals(R.layout.widget_cover_small, cover(0f, 0f))
        assertEquals(R.layout.widget_cover_small, cover(130f, 0f))
    }

    @Test
    fun thePlayerKeepsItsTwoLayouts() {
        fun player(w: Float, h: Float) = WidgetSizes.pick(w, h, WidgetSizes.PLAYER, R.layout.widget_player_small)
        assertEquals(R.layout.widget_player_small, player(250f, 57f))
        assertEquals(R.layout.widget_player_small, player(180f, 130f))
        assertEquals(R.layout.widget_player_large, player(250f, 130f))
        assertEquals(R.layout.widget_player_small, player(0f, 0f))
    }

    @Test
    fun withTheSizeTheLayoutTakesItsValue() {
        assertEquals(Sized(1f, 2f, "x"), Sized(1f, 2f, 5).with("x"))
    }

    /** The playlist and the album widget can be made one cell small (the launcher allows down to
     * minResize), and are placed two cells wide as before. */
    @Test
    fun playlistAndAlbumWidgetsGoDownToOneCell() {
        for (name in listOf("widget_playlist", "widget_album")) {
            val provider = xml("xml/$name.xml")
            assertTrue(name, dp(provider.getAttribute("android:minResizeWidth")) <= 40)
            assertTrue(name, dp(provider.getAttribute("android:minResizeHeight")) <= 40)
            assertEquals(name, "110dp", provider.getAttribute("android:minWidth"))
            assertEquals(name, "2", provider.getAttribute("android:targetCellWidth"))
        }
        // The player stays as it is: its buttons need the room.
        assertEquals("180dp", xml("xml/widget_player.xml").getAttribute("android:minResizeWidth"))
    }

    /** One cell: the cover alone, the whole widget one tap with the root's label for TalkBack. */
    @Test
    fun theCoverAloneHasNoTextAndOneLabel() {
        val root = xml("layout/widget_cover_only.xml")
        assertEquals("@+id/root", root.getAttribute("android:id"))
        val views = root.getElementsByTagName("*").let { list -> (0 until list.length).map { list.item(it) as Element } }
        assertEquals(listOf("ImageView"), views.map { it.tagName })
        assertEquals("@+id/cover", views[0].getAttribute("android:id"))
        assertEquals("no", views[0].getAttribute("android:importantForAccessibility"))
    }

    private fun dp(value: String) = value.removeSuffix("dp").toInt()

    private fun xml(path: String): Element =
        DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/$path")).documentElement
}
