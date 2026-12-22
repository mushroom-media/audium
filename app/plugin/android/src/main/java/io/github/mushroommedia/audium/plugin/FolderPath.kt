package io.github.mushroommedia.audium.plugin

import java.net.URI
import java.net.URLDecoder

/**
 * The system's folder dialog (ACTION_OPEN_DOCUMENT_TREE) answers with a tree URI, not a path. The
 * app's scan and its player read files by path (ticket "Android: Musikordner frei wählen"), so the
 * folders of the internal storage and of memory cards are turned into their path; everything else
 * (a cloud drive, the Downloads provider, a folder shown by another app) has no path and is refused
 * with a reason the frontend explains (folderError in localSource.ts). Pure, so it is tested
 * without a device.
 */
object FolderPath {
    /** The provider of the device's own storage and its cards. */
    const val STORAGE_AUTHORITY = "com.android.externalstorage.documents"

    /** The internal storage as a file path, for every user of the phone. */
    const val PRIMARY = "/storage/emulated/0"

    sealed class Result {
        data class Path(val path: String) : Result()

        /** `reason`: "provider" (not the device's storage), "volume" (no path for this storage). */
        data class Unsupported(val reason: String) : Result()
    }

    private val VOLUME_ID = Regex("^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$")

    fun fromTreeUri(uri: String): Result {
        val parsed = try {
            URI(uri)
        } catch (e: Exception) {
            return Result.Unsupported("provider")
        }
        if (parsed.scheme != "content" || parsed.authority != STORAGE_AUTHORITY) return Result.Unsupported("provider")
        // /tree/<document id>, the id's colon and slashes percent-encoded: primary:Music%2FRock.
        val segments = parsed.rawPath.split('/').filter { it.isNotEmpty() }
        if (segments.size < 2 || segments[0] != "tree") return Result.Unsupported("provider")
        val id = URLDecoder.decode(segments[1].replace("+", "%2B"), "UTF-8")
        val colon = id.indexOf(':')
        if (colon <= 0) return Result.Unsupported("volume")
        val volume = id.substring(0, colon)
        val relative = id.substring(colon + 1).trim('/')
        if (relative.split('/').any { it == ".." || it == "." }) return Result.Unsupported("volume")
        val root = when {
            volume == "primary" -> PRIMARY
            // Other storages: the memory card and USB drives are named by their volume id (1234-ABCD);
            // "home" and the like are not a place on a disk.
            VOLUME_ID.matches(volume) && volume != "home" -> "/storage/$volume"
            else -> return Result.Unsupported("volume")
        }
        return Result.Path(if (relative.isEmpty()) root else "$root/$relative")
    }
}
