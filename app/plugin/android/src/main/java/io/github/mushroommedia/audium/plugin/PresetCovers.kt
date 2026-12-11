package io.github.mushroommedia.audium.plugin

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File

/**
 * The built-in cover designs of playlists (`cover_preset`) as images on the device, for the
 * playlist widget and its picker. The designs are SVG with filters that RemoteViews and Android's
 * own drawing cannot show, and the server keeps only their number. So the app's WebView draws
 * them with the same markup as its pages (frontend/src/lib/presetCovers.ts) and hands them over
 * whenever they changed: the designs live in one place, and the widget needs no server for them.
 */
object PresetCovers {
    fun dir(context: Context) = File(context.filesDir, "preset-covers")

    /** The version of the designs on the device; null before the app handed them over. */
    fun version(dir: File): String? = File(dir, "version").takeIf { it.isFile }?.readText()

    /** Keeps `images` (design 1 first) as the designs of `version`, in place of the ones before.
     * Written beside and then moved in, so a widget never reads half of them. */
    fun save(dir: File, version: String, images: List<ByteArray>) {
        val parent = dir.absoluteFile.parentFile ?: return
        val next = File(parent, "${dir.name}.new")
        val old = File(parent, "${dir.name}.old")
        next.deleteRecursively()
        next.mkdirs()
        images.forEachIndexed { i, bytes -> File(next, "${i + 1}.jpg").writeBytes(bytes) }
        File(next, "version").writeText(version)
        old.deleteRecursively()
        if (dir.exists()) dir.renameTo(old)
        next.renameTo(dir)
        old.deleteRecursively()
    }

    /** The image of design `n`; null if the device does not have it. */
    fun file(dir: File, n: Int): File? = if (n < 1) null else File(dir, "$n.jpg").takeIf { it.isFile }

    /** Design `n` as a picture of at most `px` wide; null if the device does not have it. */
    fun bitmap(context: Context, n: Int, px: Int): Bitmap? {
        val file = file(dir(context), n) ?: return null
        val bmp = BitmapFactory.decodeFile(file.path) ?: return null
        return if (bmp.width <= px) bmp else Bitmap.createScaledBitmap(bmp, px, bmp.height * px / bmp.width, true)
    }
}
