package io.github.mushroommedia.audium.plugin

import android.net.Uri
import android.os.Bundle
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata

/** A track as the frontend hands it over (frontend/src/lib/native.ts) and as the queue is saved
 * for later (Store). `url` is the stream URL the frontend chose (format, bitrate); `art` the cover. */
class Track {
    var id: Long = 0
    var url: String = ""
    var title: String = ""
    var artist: String = ""
    var album: String = ""
    var art: String? = null
    var durationMs: Long = 0

    fun toMediaItem(): MediaItem {
        val extras = Bundle().apply { putLong(DURATION, durationMs) }
        val meta = MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(album)
            .setArtworkUri(art?.let(Uri::parse))
            .setDurationMs(durationMs.takeIf { it > 0 })
            .setExtras(extras)
            .build()
        return MediaItem.Builder()
            .setMediaId(id.toString())
            .setUri(url)
            .setMediaMetadata(meta)
            // The URI does not cross from the controller to the session (PlaybackService.onAddMediaItems).
            .setRequestMetadata(MediaItem.RequestMetadata.Builder().setMediaUri(Uri.parse(url)).build())
            .build()
    }

    companion object {
        private const val DURATION = "audium.durationMs"

        fun of(item: MediaItem): Track? {
            val id = item.mediaId.toLongOrNull() ?: return null
            val url = (item.requestMetadata.mediaUri ?: item.localConfiguration?.uri)?.toString() ?: return null
            val meta = item.mediaMetadata
            return Track().also {
                it.id = id
                it.url = url
                it.title = meta.title?.toString() ?: ""
                it.artist = meta.artist?.toString() ?: ""
                it.album = meta.albumTitle?.toString() ?: ""
                it.art = meta.artworkUri?.toString()
                it.durationMs = meta.durationMs ?: meta.extras?.getLong(DURATION) ?: 0
            }
        }

        /** An item the session got from a controller: with its URI again, so the player can load it. */
        fun playable(item: MediaItem): MediaItem {
            val uri = item.requestMetadata.mediaUri ?: return item
            return item.buildUpon().setUri(uri).build()
        }
    }
}
