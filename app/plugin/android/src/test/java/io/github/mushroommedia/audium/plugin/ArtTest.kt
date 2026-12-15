package io.github.mushroommedia.audium.plugin

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ArtTest {
    @Test
    fun aDownloadedCoverIsReadFromItsFileNotFromTheServer() {
        assertEquals(ArtSource.Download(File("/data/user/0/app/files/covers/ab 1.jpg")), ArtSource.of("file:///data/user/0/app/files/covers/ab%201.jpg"))
    }

    @Test
    fun theServersAddressIsFetchedOverTheNetwork() {
        assertEquals(ArtSource.Server("https://a.example/api/v1/covers/x/600"), ArtSource.of("https://a.example/api/v1/covers/x/600"))
        assertEquals(ArtSource.Server("http://192.168.0.2:8091/c"), ArtSource.of("http://192.168.0.2:8091/c"))
    }

    @Test
    fun noAddressOrOneNobodyCanReadIsThePlaceholder() {
        for (url in listOf(null, "", "  ", "file:", "content://x/y", "asset://localhost/x", "data:image/png;base64,AA")) {
            assertEquals(url, ArtSource.Placeholder, ArtSource.of(url))
        }
    }

    @Test
    fun aBrokenFileAddressIsThePlaceholder() {
        assertEquals(ArtSource.Placeholder, ArtSource.of("file:///a b/%zz"))
    }

    @Test
    fun aLoadedCoverIsUsedAndNotLoadedAgain() {
        val m = ArtMemory<String>()
        assertEquals(ArtMemory.Step.LOAD, m.step("u", 0))
        assertEquals(ArtMemory.Step.WAIT, m.step("u", 1))
        m.loaded("u", "bmp", 2)
        assertEquals(ArtMemory.Step.USE, m.step("u", 1_000_000))
        assertEquals("bmp", m.cover("u"))
    }

    @Test
    fun aFailedLoadIsNotKeptForGoodButTriedAgainLater() {
        val m = ArtMemory<String>(retryMs = 30_000)
        assertEquals(ArtMemory.Step.LOAD, m.step("u", 0))
        m.loaded("u", null, 100) // offline
        assertEquals(ArtMemory.Step.USE, m.step("u", 5_000))
        assertNull(m.cover("u"))
        // The connection is back: the next draw after the pause loads it.
        assertEquals(ArtMemory.Step.LOAD, m.step("u", 30_100))
        m.loaded("u", "bmp", 30_200)
        assertEquals("bmp", m.cover("u"))
        assertEquals(ArtMemory.Step.USE, m.step("u", 30_300))
    }

    @Test
    fun anotherTrackStartsFreshAndALateAnswerForTheOldOneIsIgnored() {
        val m = ArtMemory<String>()
        assertEquals(ArtMemory.Step.LOAD, m.step("old", 0))
        assertEquals(ArtMemory.Step.LOAD, m.step("new", 1))
        m.loaded("old", "stale", 2)
        assertNull(m.cover("new"))
        assertEquals(ArtMemory.Step.WAIT, m.step("new", 3))
    }

    @Test
    fun forgettingStartsOver() {
        val m = ArtMemory<String>()
        m.step("u", 0)
        m.loaded("u", "bmp", 1)
        m.forget()
        assertNull(m.cover("u"))
        assertEquals(ArtMemory.Step.LOAD, m.step("u", 2))
    }
}
