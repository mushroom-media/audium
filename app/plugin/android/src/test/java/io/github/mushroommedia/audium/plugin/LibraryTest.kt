package io.github.mushroommedia.audium.plugin

import com.fasterxml.jackson.databind.ObjectMapper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LibraryTest {
    private val json = ObjectMapper()
    private val server = "https://music.example.org/audium/"

    @Test
    fun streamsAreTheOriginalWhenAndroidPlaysItElseOpus() {
        assertEquals("https://music.example.org/audium/api/v1/tracks/5/stream?format=raw", Library.streamUrl(server, 5, "flac"))
        assertEquals("https://music.example.org/audium/api/v1/tracks/5/stream?format=opus&bitrate=192", Library.streamUrl(server, 5, "wmav2"))
        assertEquals("https://music.example.org/audium/api/v1/tracks/5/stream?format=opus&bitrate=192", Library.streamUrl(server, 5, null))
    }

    @Test
    fun theChoicesAreThePlaylistsTheSavedMixesAndTheOtherMixes() {
        val playlists = json.readTree(
            """[
              {"kind":"normal","id":1,"name":"Sommer","cover":"c1"},
              {"kind":"subscription","key":"rule:workout","auto_id":7,"available":true,"name":"Workout","cover":null},
              {"kind":"subscription","key":"rule:gone","auto_id":null,"available":false,"name":"Weg"}
            ]"""
        )
        val autos = json.readTree(
            """[
              {"id":7,"name":"Workout","track_count":20,"cover":"w"},
              {"id":8,"name":"90er Rock","track_count":31,"cover":"r"},
              {"id":9,"name":"Leer","track_count":0,"cover":null}
            ]"""
        )
        val choices = Library.choices(playlists, autos)
        assertEquals(
            listOf(Choice("playlist", 1, "Sommer", "c1"), Choice("subscription", 7, "Workout", null), Choice("auto", 8, "90er Rock", "r")),
            choices,
        )
        assertEquals("/api/v1/playlists/1/items?limit=1000", choices[0].itemsPath())
        assertEquals("/api/v1/autoplaylists/7/items?limit=1000", choices[1].itemsPath())
    }

    @Test
    fun aPlaylistSaysByYouForOwnByNameForSharedAndAudiumForItsOwn() {
        val playlists = json.readTree(
            """[
              {"kind":"manual","id":1,"name":"Sommer","cover":null,"role":"owner","owner":{"id":1,"username":"admin","display_name":""}},
              {"kind":"smart","id":2,"name":"Neu","cover":null,"role":"viewer","owner":{"id":2,"username":"sam","display_name":""}},
              {"kind":"manual","id":3,"name":"Geteilt","cover":null,"role":"editor","owner":{"id":3,"username":"jo","display_name":"Jo"}},
              {"kind":"subscription","key":"rule:workout","auto_id":7,"available":true,"name":"Workout","cover":"w"}
            ]"""
        )
        val autos = json.readTree("""[{"id":8,"name":"90er Rock","track_count":31,"cover":"r"}]""")
        assertEquals(
            listOf(Owner.You, Owner.Other("sam"), Owner.Other("Jo"), Owner.Audium, Owner.Audium),
            Library.choices(playlists, autos).map { it.by },
        )
    }

    @Test
    fun thePickerShowsTheSavedPlaylistsFirstThenTheOthersEachUnderItsHeading() {
        val own = Choice("playlist", 1, "Sommer", "c1", Owner.Other("Jo"))
        val shared = Choice("playlist", 2, "Party", null, Owner.Other("Sam"))
        val saved = Choice("subscription", 7, "Workout", "w")
        val rock = Choice("auto", 8, "90er Rock", "r")
        val jazz = Choice("auto", 9, "Jazz", null)
        // Mixed up on purpose: the sections decide, the order within one stays the server's.
        val rows = Library.rows(listOf(rock, own, saved, jazz, shared))
        assertEquals(
            listOf(
                PickerRow.Header(Section.SAVED), PickerRow.Item(own), PickerRow.Item(saved), PickerRow.Item(shared),
                PickerRow.Header(Section.MORE), PickerRow.Item(rock), PickerRow.Item(jazz),
            ),
            rows,
        )
    }

    @Test
    fun aPlaylistKeepsItsBuiltInCoverDesign() {
        val playlists = json.readTree(
            """[
              {"kind":"manual","id":1,"name":"Sommer","cover":"c1","cover_preset":3},
              {"kind":"manual","id":2,"name":"Party","cover":null,"cover_preset":null},
              {"kind":"manual","id":3,"name":"Alt","cover":null},
              {"kind":"subscription","key":"rule:workout","auto_id":7,"available":true,"name":"Workout","cover":"w"}
            ]"""
        )
        assertEquals(listOf(3, null, null, null), Library.choices(playlists, json.readTree("[]")).map { it.preset })
    }

    /** As the app (PlaylistCover.svelte): the design first, else the image, else the placeholder. */
    @Test
    fun theCoverIsTheDesignElseTheImageElseNone() {
        val design = Choice("playlist", 1, "Sommer", "c1", Owner.Other("Jo"), preset = 3)
        assertEquals(CoverSource.Preset(3), Library.coverOf(server, design, 256))
        assertEquals(CoverSource.Preset(3), Library.coverOf(null, design, 256))
        assertEquals(
            CoverSource.Image("https://music.example.org/audium/api/v1/covers/c1/256"),
            Library.coverOf(server, Choice("playlist", 1, "Sommer", "c1"), 256),
        )
        assertEquals(CoverSource.None, Library.coverOf(server, Choice("auto", 8, "Leer", null), 256))
        assertEquals(CoverSource.None, Library.coverOf(null, Choice("playlist", 1, "Sommer", "c1"), 256))
    }

    /** A widget keeps its playlist with the design; one placed before there were designs has none. */
    @Test
    fun aKeptChoiceComesBackWithItsDesign() {
        val choice = Choice("playlist", 1, "Sommer", "c1", preset = 3)
        assertEquals(choice, Library.decodeChoice(Library.encodeChoice(choice)))
        val plain = Choice("auto", 8, "90er Rock", null)
        assertEquals(plain, Library.decodeChoice(Library.encodeChoice(plain)))
        assertEquals(
            Choice("playlist", 1, "Sommer", "c1"),
            Library.decodeChoice("""{"kind":"playlist","id":1,"name":"Sommer","cover":"c1"}"""),
        )
        assertNull(Library.decodeChoice("kaputt"))
    }

    @Test
    fun aSectionWithoutPlaylistsHasNoHeading() {
        val own = Choice("playlist", 1, "Sommer", null, Owner.Other("Jo"))
        val rock = Choice("auto", 8, "90er Rock", "r")
        assertEquals(listOf(PickerRow.Header(Section.SAVED), PickerRow.Item(own)), Library.rows(listOf(own)))
        assertEquals(listOf(PickerRow.Header(Section.MORE), PickerRow.Item(rock)), Library.rows(listOf(rock)))
        assertEquals(emptyList<PickerRow>(), Library.rows(emptyList()))
    }

    @Test
    fun savedMixesCountAsSavedAndTheServersAsMore() {
        assertEquals(Section.SAVED, Choice("playlist", 1, "A", null).section)
        assertEquals(Section.SAVED, Choice("subscription", 1, "A", null).section)
        assertEquals(Section.MORE, Choice("auto", 1, "A", null).section)
    }

    @Test
    fun theTracksLeaveOutWhatIsMissing() {
        val items = json.readTree(
            """{"items":[
              {"available":true,"track":{"id":3,"title":"A","artist":"X","album":"Y","duration_ms":1000,"codec":"mp3","cover":"h"}},
              {"available":false,"track":{"id":4,"title":"B","artist":"X","album":"Y","duration_ms":1000,"codec":"mp3","cover":null}},
              {"reason":null,"track":null,"missing":{"title":"Nicht da"}},
              {"reason":"x","track":{"id":5,"title":"C","artist":"Z","album":"W","duration_ms":2000,"codec":"ape","cover":null}}
            ],"total":4}"""
        )
        val tracks = Library.tracks(server, items)
        assertEquals(listOf(3L, 5L), tracks.map { it.id })
        assertEquals("https://music.example.org/audium/api/v1/covers/h/600", tracks[0].art)
        assertNull(tracks[1].art)
        assertTrue(tracks[1].url.endsWith("format=opus&bitrate=192"))
    }

    @Test
    fun theAlbumOfTheDayStaysAllDayAndChangesTheNext() {
        val day = 20_794L // 2026-12-07
        assertEquals(Library.dailyOffset(day, 500), Library.dailyOffset(day, 500))
        assertNotEquals(Library.dailyOffset(day, 500), Library.dailyOffset(day + 1, 500))
        for (d in 0L until 400) assertTrue(Library.dailyOffset(day + d, 37) in 0 until 37)
        assertEquals(0, Library.dailyOffset(day, 0))
        // No library size makes every day the same album.
        for (total in listOf(7919, 2 * 7919, 1000, 1)) {
            val offsets = (0L until 30).map { Library.dailyOffset(day + it, total) }.toSet()
            assertTrue(total == 1 || offsets.size > 10)
        }
    }

    @Test
    fun todayCountsDaysInTheLocalTimeZone() {
        val tz = java.util.TimeZone.getDefault()
        try {
            java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone("Europe/Berlin"))
            assertEquals(20_794L, Library.today(1796682600000L)) // 2026-12-07T22:30Z = 23:30 Berlin
            assertEquals(20_795L, Library.today(1796686200000L)) // 2026-12-07T23:30Z = 00:30 Berlin
        } finally {
            java.util.TimeZone.setDefault(tz)
        }
    }

    @Test
    fun onlyAnAlbumWithACoverIsTheAlbumOfTheDay() {
        val page = json.readTree(
            """{"items":[{"id":1,"title":"Ohne","artist":"A","cover":null},{"id":2,"title":"Mit","artist":"B","cover":"abc"}]}"""
        )
        assertEquals(Album(2, "Mit", "B", "abc"), Library.firstWithCover(page))
        assertNull(Library.firstWithCover(json.readTree("""{"items":[{"id":1,"title":"Ohne","cover":null}]}""")))
    }

    @Test
    fun aKeptPlaylistTakesTheCoverTheServerHasNow() {
        val kept = Choice("playlist", 1, "Sommer", "alt", Owner.You)
        // A new image.
        val image = Library.refreshed(kept, listOf(Choice("playlist", 1, "Sommer", "neu", Owner.You)))
        assertEquals("neu", image.cover)
        assertEquals(Library.encodeChoice(image), Library.encodeChoice(Choice("playlist", 1, "Sommer", "neu", Owner.You)))
        // A design instead of the image, and the other way round.
        val design = Library.refreshed(kept, listOf(Choice("playlist", 1, "Sommer", "alt", Owner.You, preset = 7)))
        assertEquals(7, design.preset)
        assertEquals(CoverSource.Preset(7), Library.coverOf("https://s", design, 256))
        assertNull(Library.refreshed(design, listOf(Choice("playlist", 1, "Sommer", "alt", Owner.You))).preset)
        // The name follows, the kind and the source stay.
        assertEquals("Winter", Library.refreshed(kept, listOf(Choice("playlist", 1, "Winter", "alt"))).name)
        assertEquals(kept.source, Library.refreshed(kept, listOf(Choice("playlist", 1, "Sommer", "neu"))).source)
    }

    @Test
    fun aPlaylistTheServerDoesNotListStaysAsKept() {
        val kept = Choice("playlist", 1, "Sommer", "alt")
        assertEquals(kept, Library.refreshed(kept, emptyList()))
        // Same id, other kind: another playlist.
        assertEquals(kept, Library.refreshed(kept, listOf(Choice("auto", 1, "Mix", "x"))))
    }
}

class ApiTest {
    @Test
    fun statusesBecomeWhatTheWidgetSays() {
        assertNull(Problem.of(200))
        assertEquals(Problem.LOGGED_OUT, Problem.of(401))
        assertEquals(Problem.GONE, Problem.of(404))
        assertEquals(Problem.OFFLINE, Problem.of(502))
        assertEquals(Problem.OFFLINE, Problem.of(403))
    }

    @Test
    fun anAnswerThatIsNotJsonIsOutOfReachNotACrash() {
        val e = try {
            Api.parse("<html>Hotel Wi-Fi login</html>".toByteArray())
            null
        } catch (e: ApiException) {
            e
        }
        assertEquals(Problem.OFFLINE, e?.problem)
        assertEquals(3, Api.parse("""{"a":3}""".toByteArray()).path("a").asInt())
    }
}
