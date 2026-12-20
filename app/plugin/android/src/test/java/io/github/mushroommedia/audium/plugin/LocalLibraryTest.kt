package io.github.mushroommedia.audium.plugin

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.w3c.dom.Element

/** The widgets of the device: they read the extract the app keeps (widgets.rs) and nothing else. */
class LocalLibraryTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val extractText = """
        {"version":1,"ready":true,"tracks":3,"covers":"/data/user/0/app/local/covers",
         "playlists":[
           {"id":4,"name":"Sommer","cover":"c1","preset":null,"tracks":[
             {"id":10,"title":"Morgen","artist":"Anna","album":"Erstes","path":"/storage/emulated/0/Music/A B/1 #1.mp3","cover":"c1","ms":180000},
             {"id":11,"title":"Abend","artist":"Anna","album":"Erstes","path":"/storage/1234-ABCD/Musik/2.flac","cover":null,"ms":0}]},
           {"id":5,"name":"Leer","cover":null,"preset":7,"tracks":[]}],
         "albums":[{"id":1,"title":"Erstes","artist":"Anna","cover":"c1"},{"id":2,"title":"Drittes","artist":"Cem","cover":"c3"}]}
    """.trimIndent()

    private fun extract() = LocalLibrary.parse(extractText)!!

    @Test
    fun theExtractIsReadAsTheAppWritesIt() {
        val e = extract()
        assertTrue(e.ready)
        assertEquals(3, e.trackCount)
        assertEquals("/data/user/0/app/local/covers", e.covers)
        assertEquals(listOf("Sommer", "Leer"), e.playlists.map { it.name })
        val sommer = e.playlist(4)!!
        assertEquals("c1", sommer.cover)
        assertNull(sommer.preset)
        assertEquals(LocalTrack(10, "Morgen", "Anna", "Erstes", "/storage/emulated/0/Music/A B/1 #1.mp3", "c1", 180000), sommer.tracks[0])
        assertNull(sommer.tracks[1].cover)
        assertEquals(7, e.playlist(5)!!.preset)
        assertNull(e.playlist(99))
        assertEquals(listOf(Album(1, "Erstes", "Anna", "c1"), Album(2, "Drittes", "Cem", "c3")), e.albums)
    }

    @Test
    fun anExtractThatIsBrokenOrOfAnotherFormatIsNone() {
        assertNull(LocalLibrary.parse(""))
        assertNull(LocalLibrary.parse("{not json"))
        assertNull(LocalLibrary.parse("[1,2]"))
        assertNull(LocalLibrary.parse("""{"version":2,"ready":true}"""))
        assertNull(LocalLibrary.parse("""{"ready":true}"""))
        // What is missing is empty, not an error.
        val bare = LocalLibrary.parse("""{"version":1}""")!!
        assertFalse(bare.ready)
        assertEquals(DeviceState.NOT_SET_UP, DeviceState.of(bare))
    }

    @Test
    fun theFileIsReadAgainOnlyWhenItChanged() {
        val file = folder.newFile("widgets.json")
        assertNull(LocalLibrary.read(file))
        file.writeText(extractText)
        assertEquals(2, LocalLibrary.read(file)!!.playlists.size)
        // Changed: not the old answer.
        file.writeText("""{"version":1,"ready":true,"tracks":1}""")
        assertEquals(0, LocalLibrary.read(file)!!.playlists.size)
        file.writeText("broken")
        assertNull(LocalLibrary.read(file))
        file.delete()
        assertNull(LocalLibrary.read(file))
    }

    @Test
    fun theDeviceIsNotSetUpEmptyOrReady() {
        assertEquals(DeviceState.NOT_SET_UP, DeviceState.of(null))
        assertEquals(DeviceState.NOT_SET_UP, DeviceState.of(LocalLibrary.parse("""{"version":1,"ready":false,"tracks":0}""")))
        assertEquals(DeviceState.EMPTY, DeviceState.of(LocalLibrary.parse("""{"version":1,"ready":true,"tracks":0}""")))
        assertEquals(DeviceState.READY, DeviceState.of(extract()))
    }

    @Test
    fun whatAWidgetSaysWhenThereIsNothingToShow() {
        assertEquals(R.string.widget_device_gone, DeviceState.problem(DeviceState.NOT_SET_UP, found = true))
        assertEquals(R.string.widget_device_empty, DeviceState.problem(DeviceState.EMPTY, found = false))
        assertEquals(R.string.widget_playlist_gone, DeviceState.problem(DeviceState.READY, found = false))
        assertEquals(R.string.widget_empty, DeviceState.problem(DeviceState.READY, found = true))
    }

    @Test
    fun aFileAddressKeepsSpacesHashesAndUmlautsPartOfTheName() {
        assertEquals("file:///storage/emulated/0/Music/A%20B/1%20%231.mp3", LocalLibrary.fileUrl("/storage/emulated/0/Music/A B/1 #1.mp3"))
        assertEquals("file:///storage/1234-ABCD/M%C3%BCller/a.flac", LocalLibrary.fileUrl("/storage/1234-ABCD/Müller/a.flac"))
        assertEquals("file:///a-b_c.d~e/f", LocalLibrary.fileUrl("/a-b_c.d~e/f"))
        // The address names the same file again (Art.kt reads the path out of it).
        assertEquals(File("/storage/emulated/0/Music/A B/1 #1.mp3"), (ArtSource.of(LocalLibrary.fileUrl("/storage/emulated/0/Music/A B/1 #1.mp3")) as ArtSource.Download).file)
    }

    @Test
    fun aCoverIsAFileOfTheSizeTheLibraryMade() {
        val dir = "/data/user/0/app/local/covers"
        assertEquals("file:///data/user/0/app/local/covers/c1_64.jpg", LocalLibrary.coverUrl(dir, "c1", 48))
        assertEquals("file:///data/user/0/app/local/covers/c1_256.jpg", LocalLibrary.coverUrl(dir, "c1", 256))
        assertEquals("file:///data/user/0/app/local/covers/c1_256.jpg", LocalLibrary.coverUrl("$dir/", "c1", 100))
        assertEquals("file:///data/user/0/app/local/covers/c1_600.jpg", LocalLibrary.coverUrl(dir, "c1", 400))
        assertNull(LocalLibrary.coverUrl(dir, null, 256))
        assertNull(LocalLibrary.coverUrl(dir, "", 256))
        assertNull(LocalLibrary.coverUrl("", "c1", 256))
    }

    @Test
    fun thePickerListsTheDevicesPlaylistsAsPlaylistsOfTheDevice() {
        val choices = LocalLibrary.choices(extract())
        assertEquals(
            listOf(
                Choice("local", 4, "Sommer", "c1", Owner.Device, null, MusicSource.DEVICE),
                Choice("local", 5, "Leer", null, Owner.Device, 7, MusicSource.DEVICE),
            ),
            choices,
        )
        assertTrue(choices.all { it.section == Section.SAVED })
    }

    @Test
    fun aChoiceKeepsItsSourceAndOneKeptBeforeThereWereTwoIsTheServers() {
        val device = Choice("local", 4, "Sommer", "c1", Owner.Device, 3, MusicSource.DEVICE)
        assertEquals(device.copy(by = Owner.Audium), Library.decodeChoice(Library.encodeChoice(device)))
        val server = Choice("playlist", 1, "Party", "p")
        assertEquals(MusicSource.SERVER, Library.decodeChoice(Library.encodeChoice(server))!!.source)
        assertEquals(MusicSource.SERVER, Library.decodeChoice("""{"kind":"playlist","id":1,"name":"Alt","cover":"x"}""")!!.source)
        assertEquals(MusicSource.SERVER, MusicSource.of("unknown"))
        assertEquals(MusicSource.SERVER, MusicSource.of(null))
        assertEquals(MusicSource.DEVICE, MusicSource.of("device"))
    }

    @Test
    fun aDevicePlaylistsCoverIsItsDesignOrAFileNeverARequest() {
        val dir = "/data/user/0/app/local/covers"
        val device = Choice("local", 4, "Sommer", "c1", Owner.Device, null, MusicSource.DEVICE)
        assertEquals(CoverSource.Image("file:///data/user/0/app/local/covers/c1_256.jpg"), Library.coverOf(null, device, 256, dir))
        // A server's address does not matter for the device's own.
        assertEquals(CoverSource.Image("file:///data/user/0/app/local/covers/c1_256.jpg"), Library.coverOf("https://music.example.org", device, 256, dir))
        assertEquals(CoverSource.Preset(7), Library.coverOf(null, device.copy(preset = 7), 256, dir))
        assertEquals(CoverSource.None, Library.coverOf("https://music.example.org", device, 256, null))
        assertEquals(CoverSource.None, Library.coverOf(null, device.copy(cover = null), 256, dir))
        // The server's stays as it was.
        assertEquals(CoverSource.Image("https://music.example.org/api/v1/covers/p/256"), Library.coverOf("https://music.example.org", Choice("playlist", 1, "P", "p"), 256, dir))
    }

    @Test
    fun theTracksToPlayAreFilesOnlyWhereTheFileIsThere() {
        val e = extract()
        val all = LocalLibrary.tracks(e, e.playlist(4)!!) { true }
        assertEquals(listOf(10L, 11L), all.map { it.id })
        assertEquals("file:///storage/emulated/0/Music/A%20B/1%20%231.mp3", all[0].url)
        assertEquals(listOf("Morgen", "Anna", "Erstes", 180000L), listOf(all[0].title, all[0].artist, all[0].album, all[0].durationMs))
        assertEquals("file:///data/user/0/app/local/covers/c1_600.jpg", all[0].art)
        assertNull(all[1].art)
        // A memory card that is out takes its tracks along.
        val card = LocalLibrary.tracks(e, e.playlist(4)!!) { !it.startsWith("/storage/1234") }
        assertEquals(listOf(10L), card.map { it.id })
    }

    @Test
    fun aTapOnADevicePlaylistPlaysItOrSaysWhyNot() {
        val e = extract()
        val there = { _: String -> true }
        assertEquals(listOf(10L, 11L), (LocalLibrary.plan(e, 4, there) as PlayPlan.Tracks).tracks.map { it.id })
        fun problem(plan: PlayPlan) = (plan as PlayPlan.Problem).message
        // The app never wrote an extract, or its folders are gone.
        assertEquals(R.string.widget_device_gone, problem(LocalLibrary.plan(null, 4, there)))
        assertEquals(R.string.widget_device_gone, problem(LocalLibrary.plan(LocalLibrary.parse("""{"version":1,"ready":false}"""), 4, there)))
        // Folders, but no music.
        assertEquals(R.string.widget_device_empty, problem(LocalLibrary.plan(LocalLibrary.parse("""{"version":1,"ready":true,"tracks":0}"""), 4, there)))
        // The playlist was deleted; one with no tracks; one whose files are not there.
        assertEquals(R.string.widget_playlist_gone, problem(LocalLibrary.plan(e, 99, there)))
        assertEquals(R.string.widget_empty, problem(LocalLibrary.plan(e, 5, there)))
        assertEquals(R.string.widget_device_files, problem(LocalLibrary.plan(e, 4) { false }))
    }

    @Test
    fun theAlbumOfTheDayIsTheSameAllDayAndAnotherTheNext() {
        val albums = (1L..50L).map { Album(it, "Album $it", "Artist", "c$it") }
        val e = LocalExtract(true, 100, "/covers", emptyList(), albums)
        val today = LocalLibrary.albumOfDay(e, 20_000)!!
        assertEquals(today, LocalLibrary.albumOfDay(e, 20_000))
        assertTrue((20_001L..20_030L).any { LocalLibrary.albumOfDay(e, it) != today })
        // The same place as the server's choice for a library of this size.
        assertEquals(albums[Library.dailyOffset(20_000, 50)], today)
        assertNull(LocalLibrary.albumOfDay(LocalExtract(true, 0, "/covers", emptyList(), emptyList()), 20_000))
    }

    @Test
    fun anAlbumShownEarlierTodayStaysWhileItIsInTheLibrary() {
        val albums = (1L..50L).map { Album(it, "Album $it", "Artist", "c$it") }
        val e = LocalExtract(true, 100, "/covers", emptyList(), albums)
        val other = albums.first { it != LocalLibrary.albumOfDay(e, 20_000) }
        assertEquals(other, LocalLibrary.albumOfDay(e, 20_000, keep = other.id))
        // It left the library meanwhile: today's by the day again.
        assertEquals(LocalLibrary.albumOfDay(e, 20_000), LocalLibrary.albumOfDay(e, 20_000, keep = 9_999))
    }

    @Test
    fun aWidgetIsAskedForItsSourceOnlyWhenBothAreSetUp() {
        assertEquals(emptyList<MusicSource>(), SourceChoice.available(server = false, device = false))
        assertEquals(listOf(MusicSource.SERVER), SourceChoice.available(server = true, device = false))
        assertEquals(listOf(MusicSource.DEVICE), SourceChoice.available(server = false, device = true))
        assertEquals(listOf(MusicSource.SERVER, MusicSource.DEVICE), SourceChoice.available(server = true, device = true))
        assertNull(SourceChoice.only(SourceChoice.available(server = true, device = true)))
        assertNull(SourceChoice.only(SourceChoice.available(server = false, device = false)))
        assertEquals(MusicSource.DEVICE, SourceChoice.only(SourceChoice.available(server = false, device = true)))
    }

    @Test
    fun anAlbumWidgetKeepsItsSourceAndOneWithoutTakesTheOnlyOneThereIs() {
        // Kept: whatever is set up now.
        assertEquals(MusicSource.DEVICE, SourceChoice.forAlbum("device", server = true, device = false))
        assertEquals(MusicSource.SERVER, SourceChoice.forAlbum("server", server = false, device = true))
        // Placed before there were two sources.
        assertEquals(MusicSource.DEVICE, SourceChoice.forAlbum(null, server = false, device = true))
        assertEquals(MusicSource.SERVER, SourceChoice.forAlbum(null, server = true, device = true))
        assertEquals(MusicSource.SERVER, SourceChoice.forAlbum(null, server = false, device = false))
    }

    @Test
    fun loggingOutOfTheServerKeepsWhatBelongsToTheDevice() {
        val device = Library.encodeChoice(Choice("local", 4, "Sommer", "c1", Owner.Device, null, MusicSource.DEVICE))
        val server = Library.encodeChoice(Choice("playlist", 1, "Party", "p"))
        val kept = mapOf(
            "player" to "{}", "album" to "{}", "album.day" to 5L, "album.device.day" to 5L, "album.device.id" to 3L,
            "playlist.1" to server, "playlist.2" to device, "playlist.3" to "broken", "albumsrc.7" to "device",
        )
        assertEquals(setOf("player", "album", "album.day", "playlist.1", "playlist.3"), Library.forgottenAtLogout(kept).toSet())
        assertEquals(emptyList<String>(), Library.forgottenAtLogout(emptyMap()))
    }

    @Test
    fun theSourceIsAListWithOneLinePerSourceThatIsSetUp() {
        assertEquals(
            listOf(PickerRow.Source(MusicSource.SERVER), PickerRow.Source(MusicSource.DEVICE)),
            Library.sourceRows(listOf(MusicSource.SERVER, MusicSource.DEVICE)),
        )
    }

    @Test
    fun theConfigurationOpensForAnAlbumWidgetOnlyToChooseTheSource() {
        assertTrue(PickerFlow.isAlbum(AlbumWidget::class.java.name))
        assertFalse(PickerFlow.isAlbum(PlaylistWidget::class.java.name))
        assertFalse(PickerFlow.isAlbum(null))
        assertEquals(WidgetOpen.SOURCE, "source")
    }

    @Test
    fun theDevicesPickerSaysWhatIsMissing() {
        assertEquals(PickerState(R.string.widget_device_gone, PickerState.Action.OPEN_APP), PickerState.ofDevice(DeviceState.NOT_SET_UP))
        assertEquals(PickerState(R.string.picker_empty_device, PickerState.Action.OPEN_APP), PickerState.ofDevice(DeviceState.EMPTY))
        assertEquals(PickerState(R.string.picker_empty_device, PickerState.Action.OPEN_APP), PickerState.ofDevice(DeviceState.READY))
    }

    /** The album widget is configured (and can be again): that is where its source is chosen. */
    @Test
    fun theAlbumWidgetHasAConfigurationScreenAndCanBeReconfigured() {
        val provider = xml("xml/widget_album.xml")
        assertEquals("io.github.mushroommedia.audium.plugin.PlaylistPicker", provider.getAttribute("android:configure"))
        assertEquals("reconfigurable", provider.getAttribute("android:widgetFeatures"))
        val manifest = xml("../AndroidManifest.xml")
        val activity = (0 until manifest.getElementsByTagName("activity").length).map { manifest.getElementsByTagName("activity").item(it) as Element }
        assertNotNull(activity.firstOrNull { it.getAttribute("android:name").endsWith(".PlaylistPicker") })
    }

    /** Texts of the device's widgets and of the source choice, in both languages, with what they say. */
    @Test
    fun theNewTextsAreInEnglishAndGerman() {
        val en = strings("values")
        val de = strings("values-de")
        for (key in listOf(
            "widget_device_gone", "widget_device_empty", "widget_device_files", "widget_choose_again", "widget_pick_source",
            "source_device", "source_device_hint", "source_server", "source_server_hint", "picker_empty_device",
        )) {
            assertTrue(key, en[key].orEmpty().isNotBlank() && de[key].orEmpty().isNotBlank())
        }
        assertEquals("This device", en["source_device"])
        assertEquals("Dieses Gerät", de["source_device"])
        assertEquals("Welche Musik?", de["widget_pick_source"])
    }

    private fun xml(path: String): Element =
        DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/$path")).documentElement

    private fun strings(dir: String): Map<String, String> {
        val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/$dir/strings.xml"))
        val list = doc.getElementsByTagName("string")
        return (0 until list.length).map { list.item(it) as Element }.associate { it.getAttribute("name") to it.textContent }
    }
}
