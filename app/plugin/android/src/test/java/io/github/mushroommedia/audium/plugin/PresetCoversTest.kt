package io.github.mushroommedia.audium.plugin

import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class PresetCoversTest {
    private val root: File = Files.createTempDirectory("preset-covers").toFile()
    private val dir = File(root, "preset-covers")

    @After
    fun cleanUp() {
        root.deleteRecursively()
    }

    @Test
    fun nothingIsThereBeforeTheAppHandedTheDesignsOver() {
        assertNull(PresetCovers.version(dir))
        assertNull(PresetCovers.file(dir, 1))
    }

    @Test
    fun theDesignsAreKeptOneFilePerNumberWithTheirVersion() {
        PresetCovers.save(dir, "v1", listOf(byteArrayOf(1), byteArrayOf(2, 2)))
        assertEquals("v1", PresetCovers.version(dir))
        assertArrayEquals(byteArrayOf(1), PresetCovers.file(dir, 1)!!.readBytes())
        assertArrayEquals(byteArrayOf(2, 2), PresetCovers.file(dir, 2)!!.readBytes())
        assertNull(PresetCovers.file(dir, 0))
        assertNull(PresetCovers.file(dir, 3))
        assertNull(PresetCovers.file(dir, -1))
    }

    /** New designs replace the old ones whole: none of the old version is left. */
    @Test
    fun aNewVersionReplacesTheOldOne() {
        PresetCovers.save(dir, "v1", listOf(byteArrayOf(1), byteArrayOf(2)))
        PresetCovers.save(dir, "v2", listOf(byteArrayOf(9)))
        assertEquals("v2", PresetCovers.version(dir))
        assertArrayEquals(byteArrayOf(9), PresetCovers.file(dir, 1)!!.readBytes())
        assertNull(PresetCovers.file(dir, 2))
        assertEquals(listOf("preset-covers"), root.list()!!.toList())
        assertFalse(File(dir, "version").readText().isEmpty())
    }
}
