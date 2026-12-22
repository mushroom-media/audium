package io.github.mushroommedia.audium.plugin

import android.content.Context
import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import java.io.File

/** Where a widget's music comes from: the audium server, or the music on this device. A widget
 * keeps the source it was placed with, whatever the app plays from now. */
enum class MusicSource(val code: String) {
    SERVER("server"),
    DEVICE("device");

    companion object {
        /** A kept code; anything unknown, and widgets placed before there were two sources: the server. */
        fun of(code: String?): MusicSource = values().firstOrNull { it.code == code } ?: SERVER
    }
}

/** Which sources a widget can be placed with, and whether it has to ask. */
object SourceChoice {
    /** The server first, then the device; only what is set up. */
    fun available(server: Boolean, device: Boolean): List<MusicSource> =
        listOfNotNull(MusicSource.SERVER.takeIf { server }, MusicSource.DEVICE.takeIf { device })

    /** The source of an album widget: the one it was placed with (`kept`); a widget without one
     * (placed before there were two sources) takes the only source that is set up, else the server. */
    fun forAlbum(kept: String?, server: Boolean, device: Boolean): MusicSource =
        if (kept != null) MusicSource.of(kept) else only(available(server, device)) ?: MusicSource.SERVER

    /** The source that is clear without asking: the only one set up. With both (or neither) there
     * is none: the user chooses (neither: the picker shows the way into the app). */
    fun only(available: List<MusicSource>): MusicSource? = available.singleOrNull()
}

/** A track of the device's library as the extract keeps it (app/src-tauri/src/local/widgets.rs). */
data class LocalTrack(val id: Long, val title: String, val artist: String, val album: String, val path: String, val cover: String?, val ms: Long)

data class LocalPlaylist(val id: Long, val name: String, val cover: String?, val preset: Int?, val tracks: List<LocalTrack>)

/** What the app keeps of its library for the widgets: they read this file, never the database. */
class LocalExtract(
    /** At least one music folder is set up. */
    val ready: Boolean,
    val trackCount: Int,
    /** The folder of the covers (`<hash>_<size>.jpg`). */
    val covers: String,
    val playlists: List<LocalPlaylist>,
    /** The albums that have a cover, in the library's order. */
    val albums: List<Album>,
) {
    fun playlist(id: Long): LocalPlaylist? = playlists.firstOrNull { it.id == id }
}

/** What a widget with the device as its source has to say instead of music. */
enum class DeviceState {
    /** No music folder: the device was never set up, or its folders were removed. */
    NOT_SET_UP,
    /** Set up, but nothing in the library. */
    EMPTY,
    READY;

    companion object {
        fun of(extract: LocalExtract?): DeviceState = when {
            extract == null || !extract.ready -> NOT_SET_UP
            extract.trackCount == 0 -> EMPTY
            else -> READY
        }

        /** The line a widget of the device shows when it has nothing to show: not an error, what
         * to do. `found`: what the widget points at (its playlist) is still there. */
        fun problem(state: DeviceState, found: Boolean): Int = when {
            state == NOT_SET_UP -> R.string.widget_device_gone
            state == EMPTY -> R.string.widget_device_empty
            found -> R.string.widget_empty
            else -> R.string.widget_playlist_gone
        }
    }
}

/** What a tap on a playlist widget of the device does: plays these tracks, or says why not. */
sealed class PlayPlan {
    class Tracks(val tracks: List<Track>) : PlayPlan()
    class Problem(val message: Int) : PlayPlan()
}

/** Extras of the app's launch intent: the source whose album a widget opens (the app plays from
 * the other one, and ids mean other albums there). */
object WidgetOpen {
    const val SOURCE = "source"
}

/**
 * The device's own music for the widgets. The app (Rust) writes `widgets.json` beside its library
 * whenever playlists, covers or folders change; a widget has to work while the app is not
 * running, so it reads that file and nothing else: no database, no network. The music files are
 * played by the playback service by path (`file://`), as the app does. Pure functions apart from
 * `read`, for tests.
 */
object LocalLibrary {
    private val json = ObjectMapper()

    /** The app's data folder is Tauri's local data folder on Android (`local/` below it, db.rs). */
    fun file(context: Context): File = File(File(context.dataDir, "local"), "widgets.json")

    private var cached: Triple<Long, Long, LocalExtract?>? = null

    /** The extract as the app last wrote it; null if there is none (the device was not set up) or
     * it cannot be read. Read again only when the file changed. */
    fun read(context: Context): LocalExtract? = read(file(context))

    @Synchronized
    fun read(file: File): LocalExtract? {
        if (!file.isFile) return null.also { cached = null }
        val stamp = Triple(file.lastModified(), file.length(), null as LocalExtract?)
        cached?.let { if (it.first == stamp.first && it.second == stamp.second) return it.third }
        val extract = try {
            parse(file.readText())
        } catch (e: Exception) {
            null
        }
        cached = Triple(stamp.first, stamp.second, extract)
        return extract
    }

    /** The extract from its text; null for anything that is not one (broken, a newer format). */
    fun parse(text: String): LocalExtract? {
        val n = try {
            json.readTree(text)
        } catch (e: Exception) {
            return null
        }
        if (n == null || !n.isObject || n.path("version").asInt(0) != 1) return null
        return LocalExtract(
            ready = n.path("ready").asBoolean(false),
            trackCount = n.path("tracks").asInt(0),
            covers = n.path("covers").asText(""),
            playlists = n.path("playlists").map { p ->
                LocalPlaylist(
                    p.path("id").asLong(), p.path("name").asText(), p.text("cover"), p.path("preset").takeIf { it.isInt && it.asInt() > 0 }?.asInt(),
                    p.path("tracks").map { t ->
                        LocalTrack(
                            t.path("id").asLong(), t.path("title").asText(), t.path("artist").asText(), t.path("album").asText(),
                            t.path("path").asText(), t.text("cover"), t.path("ms").asLong(0),
                        )
                    },
                )
            },
            albums = n.path("albums").map { a -> Album(a.path("id").asLong(), a.path("title").asText(), a.path("artist").asText(), a.path("cover").asText()) },
        )
    }

    /** `file://` address of a path: every part percent-encoded (as the app builds it, localSource.ts),
     * so a space or a `#` in a folder name stays part of the name. */
    fun fileUrl(path: String): String = "file://" + path.split("/").joinToString("/") { encode(it) }

    private fun encode(part: String): String {
        val out = StringBuilder()
        for (b in part.toByteArray(Charsets.UTF_8)) {
            val c = b.toInt() and 0xff
            if (c < 0x80 && (c.toChar().isLetterOrDigit() || c.toChar() in "-._~")) out.append(c.toChar()) else out.append('%').append("%02X".format(c))
        }
        return out.toString()
    }

    /** A cover as a file address, at the size the library made it in (64, 256 or 600) that is at
     * least `size`. */
    fun coverUrl(covers: String, hash: String?, size: Int): String? {
        if (hash.isNullOrEmpty() || covers.isEmpty()) return null
        val made = if (size <= 64) 64 else if (size <= 256) 256 else 600
        return fileUrl("${covers.trimEnd('/', '\\').replace('\\', '/')}/${hash}_$made.jpg")
    }

    /** The picker's list: every playlist of the device, in the app's order. */
    fun choices(extract: LocalExtract): List<Choice> =
        extract.playlists.map { Choice("local", it.id, it.name, it.cover, Owner.Device, it.preset, MusicSource.DEVICE) }

    /** The playlist's tracks to play, with the files that are there now (`exists`: a memory card
     * taken out leaves none of its tracks). */
    fun tracks(extract: LocalExtract, playlist: LocalPlaylist, exists: (String) -> Boolean): List<Track> =
        playlist.tracks.filter { exists(it.path) }.map { t ->
            Track().apply {
                id = t.id
                url = fileUrl(t.path)
                title = t.title
                artist = t.artist
                album = t.album
                art = coverUrl(extract.covers, t.cover, 600)
                durationMs = t.ms
            }
        }

    /** What a tap on a device playlist's widget plays, from `extract` (null: the app never wrote
     * one); `exists`: whether a file is there. */
    fun plan(extract: LocalExtract?, playlistId: Long, exists: (String) -> Boolean): PlayPlan {
        val state = DeviceState.of(extract)
        if (state != DeviceState.READY || extract == null) return PlayPlan.Problem(DeviceState.problem(state, found = true))
        val playlist = extract.playlist(playlistId) ?: return PlayPlan.Problem(DeviceState.problem(state, found = false))
        if (playlist.tracks.isEmpty()) return PlayPlan.Problem(R.string.widget_empty)
        val tracks = tracks(extract, playlist, exists)
        return if (tracks.isEmpty()) PlayPlan.Problem(R.string.widget_device_files) else PlayPlan.Tracks(tracks)
    }

    /** The album of `day`, the same all day: a place given by the day among the albums with a cover.
     * `keep`: the album shown earlier that day, if it is still there (a library that grows
     * meanwhile does not change it). */
    fun albumOfDay(extract: LocalExtract, day: Long, keep: Long? = null): Album? {
        if (extract.albums.isEmpty()) return null
        keep?.let { id -> extract.albums.firstOrNull { it.id == id }?.let { return it } }
        return extract.albums[Library.dailyOffset(day, extract.albums.size)]
    }

    private fun JsonNode.text(field: String): String? = path(field).takeIf { it.isTextual }?.asText()?.takeIf { it.isNotEmpty() }
}
