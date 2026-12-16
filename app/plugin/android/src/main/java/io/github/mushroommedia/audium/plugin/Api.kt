package io.github.mushroommedia.audium.plugin

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Why the server gave nothing. */
enum class Problem {
    /** No token, or the server refused it: log in again in the app. */
    LOGGED_OUT,
    /** The server is not there, or its answer was cut off or not its own (a hotel Wi-Fi page). */
    OFFLINE,
    /** What the widget points at is gone (a deleted playlist). */
    GONE;

    companion object {
        /** The problem an HTTP status means; null for success. */
        fun of(status: Int): Problem? = when {
            status in 200..299 -> null
            status == 401 -> LOGGED_OUT
            status == 404 -> GONE
            else -> OFFLINE
        }
    }
}

class ApiException(val problem: Problem) : IOException(problem.name)

/** The widgets' own requests to the server, with the token the app handed over (Store). Only
 * when a widget needs something: no polling. Call off the main thread. Every failure, also an
 * answer that is not JSON, is an ApiException: a widget shows it, the app never crashes on it. */
object Api {
    private val json = ObjectMapper()

    fun get(context: Context, path: String): JsonNode {
        val c = Store.credentials(context) ?: throw ApiException(Problem.LOGGED_OUT)
        return parse(fetch("${c.server.trimEnd('/')}$path", c))
    }

    /** The answer as JSON; one that is not (a login page of a Wi-Fi) counts as out of reach. */
    fun parse(bytes: ByteArray): JsonNode = try {
        json.readTree(bytes) ?: throw ApiException(Problem.OFFLINE)
    } catch (e: IOException) {
        throw e as? ApiException ?: ApiException(Problem.OFFLINE)
    }

    /** A cover, at most `px` wide; null if there is none or it cannot be read. A downloaded one
     * (`file://`) is read from its file, so it needs no connection. */
    fun bitmap(context: Context, url: String?, px: Int): Bitmap? {
        return try {
            val bytes = when (val source = ArtSource.of(url)) {
                is ArtSource.Download -> source.file.readBytes()
                is ArtSource.Server -> fetch(source.url, Store.credentials(context))
                ArtSource.Placeholder -> return null
            }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= px) sample *= 2
            val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
                ?: return null
            if (bmp.width <= px) bmp else Bitmap.createScaledBitmap(bmp, px, bmp.height * px / bmp.width, true)
        } catch (e: Exception) {
            null
        }
    }

    private fun fetch(url: String, credentials: Credentials?): ByteArray {
        val req = Auth.request(url, credentials)
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(req.url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8_000
                readTimeout = 15_000
                req.headers.forEach { (k, v) -> setRequestProperty(k, v) }
            }
            Problem.of(conn.responseCode)?.let { throw ApiException(it) }
            return conn.inputStream.use { it.readBytes() }
        } catch (e: ApiException) {
            throw e
        } catch (e: Exception) {
            // No connection, cut off while reading, a broken address: out of reach.
            throw ApiException(Problem.OFFLINE)
        } finally {
            conn?.disconnect()
        }
    }
}
