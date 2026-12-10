package io.github.mushroommedia.audium.plugin

import com.fasterxml.jackson.databind.JsonNode
import java.util.TimeZone

/** Something to play from a widget: a playlist of the user's, a saved auto-playlist or mix
 * ("subscription"), or an auto-playlist or mix of the server ("auto"). `owner`: whose playlist it
 * is; null for audium's own (auto-playlists and mixes). */
data class Choice(val kind: String, val id: Long, val name: String, val cover: String?, val owner: String? = null) {
    /** Saved: the user's playlists (own and shared) and the auto-playlists they saved. */
    val section: Section get() = if (kind == "auto") Section.MORE else Section.SAVED

    /** The server's address of its tracks (the first 1000: a widget plays no longer list). */
    fun itemsPath(): String = if (kind == "playlist") "/api/v1/playlists/$id/items?limit=1000" else "/api/v1/autoplaylists/$id/items?limit=1000"
}

/** The two parts of the playlist widget's picker, in this order. */
enum class Section { SAVED, MORE }

/** A line of the picker: a section's heading or a playlist. */
sealed class PickerRow {
    data class Header(val section: Section) : PickerRow()
    data class Item(val choice: Choice) : PickerRow()
}

/** An album as the album widget shows it. */
data class Album(val id: Long, val title: String, val artist: String, val cover: String)

/** What the widgets read from the server's answers (REST API, frontend/src/lib/api.ts). Pure
 * functions, for tests. */
object Library {
    /** Codecs ExoPlayer plays from the original file; others come converted (as in playback.ts). */
    private val PLAYABLE = setOf("mp3", "flac", "vorbis", "opus", "aac", "alac", "pcm")

    /** The stream of a track: the original file when Android can play it, else Opus. */
    fun streamUrl(server: String, id: Long, codec: String?): String {
        val base = "${server.trimEnd('/')}/api/v1/tracks/$id/stream"
        return if (codec in PLAYABLE) "$base?format=raw" else "$base?format=opus&bitrate=192"
    }

    /** `size`: 256 or 600, the sizes the server has. */
    fun coverUrl(server: String, hash: String?, size: Int): String? =
        hash?.let { "${server.trimEnd('/')}/api/v1/covers/$it/$size" }

    /** The choices for the playlist widget: the user's playlists (own and shared) with the saved
     * auto-playlists among them, then the server's auto-playlists and mixes that are not saved. */
    fun choices(playlists: JsonNode, autos: JsonNode): List<Choice> {
        val out = mutableListOf<Choice>()
        val saved = mutableSetOf<Long>()
        for (p in playlists) {
            if (p.path("kind").asText() == "subscription") {
                if (!p.path("available").asBoolean(false)) continue
                val id = p.path("auto_id").asLong(0)
                if (id == 0L) continue
                saved.add(id)
                out.add(Choice("subscription", id, p.path("name").asText(), p.text("cover")))
            } else {
                val owner = p.path("owner").let { it.text("display_name") ?: it.text("username") }
                out.add(Choice("playlist", p.path("id").asLong(), p.path("name").asText(), p.text("cover"), owner))
            }
        }
        for (a in autos) {
            val id = a.path("id").asLong()
            if (id in saved || a.path("track_count").asInt(0) == 0) continue
            out.add(Choice("auto", id, a.path("name").asText(), a.text("cover")))
        }
        return out
    }

    /** The picker's lines: the saved playlists under their heading first, then the others under
     * theirs, each in the server's order (as in the app). A section without playlists has no
     * heading either. */
    fun rows(choices: List<Choice>): List<PickerRow> = Section.values().flatMap { section ->
        val items = choices.filter { it.section == section }
        if (items.isEmpty()) emptyList() else listOf(PickerRow.Header(section)) + items.map { PickerRow.Item(it) }
    }

    /** The tracks of a playlist's or auto-playlist's items, without missing ones. */
    fun tracks(server: String, items: JsonNode): List<Track> = items.path("items").mapNotNull { item ->
        if (item.has("available") && !item.path("available").asBoolean(true)) return@mapNotNull null
        val t = item.path("track")
        if (!t.isObject) return@mapNotNull null
        Track().apply {
            id = t.path("id").asLong()
            url = streamUrl(server, id, t.text("codec"))
            title = t.path("title").asText()
            artist = t.path("artist").asText()
            album = t.path("album").asText()
            art = coverUrl(server, t.text("cover"), 600)
            durationMs = t.path("duration_ms").asLong(0)
        }
    }

    /** Today as days since 1970 in the device's time zone (java.time needs Android 8). */
    fun today(now: Long = System.currentTimeMillis()): Long = Math.floorDiv(now + TimeZone.getDefault().getOffset(now), 86_400_000L)

    /** Which album of `total` is the album of `day`: the same all day, another the next. A hash
     * of the day (splitmix64), not a fixed step, so no library size makes the days repeat. */
    fun dailyOffset(day: Long, total: Int): Int {
        if (total <= 0) return 0
        var z = day + -0x61c8864680b583ebL
        z = (z xor (z ushr 30)) * -0x40a7b892e31b1a47L
        z = (z xor (z ushr 27)) * -0x6b2fb644ecceee15L
        z = z xor (z ushr 31)
        return Math.floorMod(z, total.toLong()).toInt()
    }

    /** The first album with a cover in a page of albums. */
    fun firstWithCover(page: JsonNode): Album? = page.path("items").firstNotNullOfOrNull { a ->
        val cover = a.text("cover") ?: return@firstNotNullOfOrNull null
        Album(a.path("id").asLong(), a.path("title").asText(), a.path("artist").asText(), cover)
    }

    private fun JsonNode.text(field: String): String? = path(field).takeIf { it.isTextual }?.asText()?.takeIf { it.isNotEmpty() }
}
