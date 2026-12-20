package io.github.mushroommedia.audium.plugin

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import java.util.TimeZone

/** Something to play from a widget: a playlist of the user's, a saved auto-playlist or mix
 * ("subscription"), or an auto-playlist or mix of the server ("auto"), or a playlist of the
 * device ("local", `source` DEVICE: it plays from the files, with no server). `by`: whose playlist it
 * is: you, someone else (the name), or audium itself (auto-playlists and mixes), as in the app
 * (owner.ts). `preset`: the playlist's built-in cover
 * design (`cover_preset`, 1-25), which the app draws instead of `cover`. */
data class Choice(
    val kind: String,
    val id: Long,
    val name: String,
    val cover: String?,
    val by: Owner = Owner.Audium,
    val preset: Int? = null,
    val source: MusicSource = MusicSource.SERVER,
) {
    /** Saved: the user's playlists (own and shared) and the auto-playlists they saved. */
    val section: Section get() = if (kind == "auto") Section.MORE else Section.SAVED

    /** The server's address of its tracks (the first 1000: a widget plays no longer list). */
    fun itemsPath(): String = if (kind == "playlist") "/api/v1/playlists/$id/items?limit=1000" else "/api/v1/autoplaylists/$id/items?limit=1000"
}

/** Whose a playlist is. `Other.name` is the owner's display name, else the username. */
sealed class Owner {
    object You : Owner()
    object Audium : Owner()
    /** Music on this device: its playlists have no owner to name. */
    object Device : Owner()
    data class Other(val name: String) : Owner()
}

/** The two parts of the playlist widget's picker, in this order. */
enum class Section { SAVED, MORE }

/** A line of the picker: a section's heading, a playlist, or (when the device and the server are
 * both set up) a source to choose. */
sealed class PickerRow {
    data class Header(val section: Section) : PickerRow()
    data class Source(val source: MusicSource) : PickerRow()
    data class Item(val choice: Choice) : PickerRow()
}

/** Where a playlist's cover comes from: a built-in design (PresetCovers), an image of the server,
 * or none (the placeholder). */
sealed class CoverSource {
    data class Preset(val number: Int) : CoverSource()
    data class Image(val url: String) : CoverSource()
    object None : CoverSource()
}

/** An album as the album widget shows it. */
data class Album(val id: Long, val title: String, val artist: String, val cover: String)

/** What the widgets read from the server's answers (REST API, frontend/src/lib/api.ts). Pure
 * functions, for tests. */
object Library {
    private val json = ObjectMapper()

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

    /** A playlist's cover as the app shows it (PlaylistCover.svelte): its design first, which
     * needs no server, else its image, else none. One of the device is a file of the library's
     * covers (`covers`: their folder), never a request. */
    fun coverOf(server: String?, choice: Choice, size: Int, covers: String? = null): CoverSource {
        choice.preset?.let { return CoverSource.Preset(it) }
        if (choice.source == MusicSource.DEVICE) {
            return covers?.let { LocalLibrary.coverUrl(it, choice.cover, size) }?.let { CoverSource.Image(it) } ?: CoverSource.None
        }
        val url = server?.let { coverUrl(it, choice.cover, size) } ?: return CoverSource.None
        return CoverSource.Image(url)
    }

    /** A widget's playlist as it is kept on the device (Widgets.saveChoice). */
    fun encodeChoice(choice: Choice): String = json.writeValueAsString(mapOf(
        "kind" to choice.kind, "id" to choice.id, "name" to choice.name, "cover" to choice.cover, "preset" to choice.preset,
        "source" to choice.source.code,
    ))

    /** A kept playlist again; null if it cannot be read. Kept before there were designs: none. */
    fun decodeChoice(kept: String): Choice? = try {
        val n = json.readTree(kept)
        Choice(n.path("kind").asText(), n.path("id").asLong(), n.path("name").asText(), n.text("cover"), preset = n.preset("preset"), source = MusicSource.of(n.text("source")))
    } catch (e: Exception) {
        null
    }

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
                val by = if (p.path("role").asText() == "owner") Owner.You else p.path("owner").let { it.text("display_name") ?: it.text("username") }?.let { Owner.Other(it) } ?: Owner.Audium
                out.add(Choice("playlist", p.path("id").asLong(), p.path("name").asText(), p.text("cover"), by, p.preset("cover_preset")))
            }
        }
        for (a in autos) {
            val id = a.path("id").asLong()
            if (id in saved || a.path("track_count").asInt(0) == 0) continue
            out.add(Choice("auto", id, a.path("name").asText(), a.text("cover")))
        }
        return out
    }

    /** What a widget forgets when the app logs out of the server: the last track, the server's
     * album, the playlists chosen from the server. What belongs to the device stays (its playlists,
     * the source of an album widget). `entries`: the widgets' kept values by key. */
    fun forgottenAtLogout(entries: Map<String, Any?>): List<String> = entries.filter { (key, value) ->
        when {
            key == "player" || key == "album" || key == "album.day" -> true
            key.startsWith("playlist.") -> (value as? String)?.let(::decodeChoice)?.source != MusicSource.DEVICE
            else -> false
        }
    }.keys.toList()

    /** The picker's lines: the saved playlists under their heading first, then the others under
     * theirs, each in the server's order (as in the app). A section without playlists has no
     * heading either. */
    fun rows(choices: List<Choice>): List<PickerRow> = Section.values().flatMap { section ->
        val items = choices.filter { it.section == section }
        if (items.isEmpty()) emptyList() else listOf(PickerRow.Header(section)) + items.map { PickerRow.Item(it) }
    }

    /** The line of a source in the picker: first the server, then the device. */
    fun sourceRows(available: List<MusicSource>): List<PickerRow> = available.map { PickerRow.Source(it) }

    /** A kept playlist with the name, cover and design it has now (`now`: the server's choices), so
     * a changed cover reaches the widget. Not in the list: as kept. */
    fun refreshed(kept: Choice, now: List<Choice>): Choice {
        val n = now.firstOrNull { it.kind == kept.kind && it.id == kept.id } ?: return kept
        return kept.copy(name = n.name, cover = n.cover, preset = n.preset)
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

    private fun JsonNode.preset(field: String): Int? = path(field).takeIf { it.isInt && it.asInt() > 0 }?.asInt()

    private fun JsonNode.text(field: String): String? = path(field).takeIf { it.isTextual }?.asText()?.takeIf { it.isNotEmpty() }
}
