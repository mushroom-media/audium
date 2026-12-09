package io.github.mushroommedia.audium.plugin

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SavedQueueTest {
    private fun track(id: Long) = Track().apply {
        this.id = id
        url = "https://s/api/v1/tracks/$id/stream?format=raw"
        title = "Titel $id"
        artist = "Künstler"
        album = "Album"
        art = null
        durationMs = 180_000
    }

    @Test
    fun aQueueComesBackAsItWasSaved() {
        val q = SavedQueue().apply {
            tracks = listOf(track(1), track(2))
            index = 1
            positionMs = 61_500
        }
        val back = SavedQueue.decode(SavedQueue.encode(q))!!
        assertEquals(listOf(1L, 2L), back.tracks.map { it.id })
        assertEquals("Titel 2", back.tracks[1].title)
        assertEquals(1, back.index)
        assertEquals(61_500L, back.positionMs)
    }

    @Test
    fun nothingUsableIsNull() {
        assertNull(SavedQueue.decode(null))
        assertNull(SavedQueue.decode(""))
        assertNull(SavedQueue.decode("{broken"))
        assertNull(SavedQueue.decode("""{"tracks":[],"index":0}"""))
    }

    @Test
    fun anIndexOrPositionOutOfRangeIsHeldIn() {
        val text = SavedQueue.encode(SavedQueue().apply { tracks = listOf(track(1)); index = 7; positionMs = -5 })
        val back = SavedQueue.decode(text)!!
        assertEquals(0, back.index)
        assertEquals(0L, back.positionMs)
    }

    @Test
    fun fieldsOfALaterVersionAreIgnored() {
        val back = SavedQueue.decode("""{"tracks":[{"id":3,"url":"u","new":1}],"index":0,"positionMs":0,"extra":true}""")!!
        assertEquals(3L, back.tracks[0].id)
    }
}
