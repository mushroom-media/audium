package io.github.mushroommedia.audium.plugin

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

class PlaylistPickerTest {
    @Test
    fun loggedOutItSaysToLogInAndOpensTheApp() {
        assertEquals(PickerState(R.string.widget_logged_out, PickerState.Action.OPEN_APP), PickerState.of(Problem.LOGGED_OUT))
    }

    @Test
    fun outOfReachItSaysSoAndTriesAgain() {
        for (p in listOf(Problem.OFFLINE, Problem.GONE)) {
            assertEquals(PickerState(R.string.picker_offline, PickerState.Action.RETRY), PickerState.of(p))
        }
    }

    @Test
    fun loadingHasNoButtonAndAnEmptyListLeadsToTheApp() {
        assertNull(PickerState.LOADING.action)
        assertEquals(PickerState.Action.OPEN_APP, PickerState.EMPTY.action)
        assertEquals(R.string.picker_empty, PickerState.EMPTY.message)
    }

    /** Every text of the widgets and the picker in English and German (except audium's name). */
    @Test
    fun everyTextIsInEnglishAndGerman() {
        val en = strings("values")
        val de = strings("values-de")
        assertEquals(en.keys - "picker_audium", de.keys)
        assertEquals("Saved playlists", en["picker_saved"])
        assertEquals("Gespeicherte Playlists", de["picker_saved"])
        assertEquals("More playlists", en["picker_more"])
        assertEquals("Weitere Playlists", de["picker_more"])
    }

    /** Tap targets of 48 dp and more: the rows, the close button and the button of a problem. */
    @Test
    fun tapTargetsAreAtLeast48dp() {
        val row = xml("layout/widget_picker_row.xml")
        assertTrue(dp(row.getAttribute("android:minHeight")) >= 48)
        val picker = views(xml("layout/widget_picker.xml"))
        val close = picker.first { it.getAttribute("android:id") == "@+id/close" }
        assertTrue(dp(close.getAttribute("android:layout_width")) >= 48 && dp(close.getAttribute("android:layout_height")) >= 48)
        val action = picker.first { it.getAttribute("android:id") == "@+id/action" }
        assertTrue(dp(action.getAttribute("android:minHeight")) >= 48 && dp(action.getAttribute("android:minWidth")) >= 48)
    }

    /** TalkBack: the section headings are headings; a row is one label (name and owner), its
     * cover and texts are not read once more. */
    @Test
    fun talkBackReadsHeadingsAndOneLabelPerRow() {
        assertEquals("true", xml("layout/widget_picker_header.xml").getAttribute("android:accessibilityHeading"))
        val row = views(xml("layout/widget_picker_row.xml"))
        assertEquals("no", row.first { it.getAttribute("android:id") == "@+id/cover" }.getAttribute("android:importantForAccessibility"))
        assertEquals("noHideDescendants", row.first { it.tagName == "LinearLayout" }.getAttribute("android:importantForAccessibility"))
        assertEquals("%1\$s, %2\$s", strings("values")["picker_row"])
        assertEquals("%1\$s, %2\$s", strings("values-de")["picker_row"])
        assertEquals("by you", strings("values")["picker_by_you"])
        assertEquals("von dir", strings("values-de")["picker_by_you"])
        assertEquals("by %1\$s", strings("values")["picker_by"])
        assertEquals("von %1\$s", strings("values-de")["picker_by"])
    }

    private fun dp(value: String) = value.removeSuffix("dp").toInt()

    private fun views(root: Element) = root.getElementsByTagName("*").let { list -> (0 until list.length).map { list.item(it) as Element } }

    private fun xml(path: String): Element =
        DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/$path")).documentElement

    private fun strings(dir: String): Map<String, String> {
        val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/$dir/strings.xml"))
        val list = doc.getElementsByTagName("string")
        return (0 until list.length).map { list.item(it) as Element }.associate { it.getAttribute("name") to it.textContent }
    }
}
