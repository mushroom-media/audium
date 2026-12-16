package io.github.mushroommedia.audium.plugin

import java.io.File
import java.net.URI

/** Where a cover comes from. The app hands over a file of its downloads (`file://`, offline) or
 * the server's address; nothing at all means the placeholder. */
sealed class ArtSource {
    data class Download(val file: File) : ArtSource()
    data class Server(val url: String) : ArtSource()
    object Placeholder : ArtSource()

    companion object {
        /** The source for the address of a track's cover: a download first, then the server, else
         * the placeholder. */
        fun of(url: String?): ArtSource {
            if (url.isNullOrBlank()) return Placeholder
            if (url.startsWith("file:", ignoreCase = true)) {
                val path = try {
                    URI(url).path
                } catch (e: Exception) {
                    null
                }
                return if (path.isNullOrEmpty()) Placeholder else Download(File(path))
            }
            return if (url.startsWith("http://", ignoreCase = true) || url.startsWith("https://", ignoreCase = true)) Server(url) else Placeholder
        }
    }
}

/** What a widget knows of the last cover it asked for. A cover that could not be loaded (offline)
 * is not kept for good: after `retryMs` the next draw tries again, so it appears once the
 * connection is back. A load that is under way is not started twice. */
class ArtMemory<T : Any>(private val retryMs: Long = 30_000) {
    enum class Step { USE, LOAD, WAIT }

    private var url: String? = null
    private var cover: T? = null
    private var failedAt: Long = NONE
    private var loading = false

    /** USE: draw `cover()` (may be null: the placeholder, until the retry). LOAD: start loading. WAIT: a load is under way. */
    @Synchronized
    fun step(url: String, now: Long): Step {
        if (this.url != url) {
            this.url = url
            cover = null
            failedAt = NONE
            loading = false
        }
        return when {
            cover != null -> Step.USE
            loading -> Step.WAIT
            failedAt != NONE && now - failedAt < retryMs -> Step.USE
            else -> Step.LOAD.also { loading = true }
        }
    }

    /** The result of a load; null counts as a failure. Ignored for a cover of another track. */
    @Synchronized
    fun loaded(url: String, result: T?, now: Long) {
        if (this.url != url) return
        loading = false
        cover = result
        failedAt = if (result == null) now else NONE
    }

    @Synchronized
    fun cover(url: String): T? = if (this.url == url) cover else null

    @Synchronized
    fun forget() {
        url = null
        cover = null
        failedAt = NONE
        loading = false
    }

    private companion object {
        const val NONE = Long.MIN_VALUE
    }
}
