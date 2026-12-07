package io.github.mushroommedia.audium.plugin

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Why the server gave nothing: logged out (no token, or the server refused it) or out of reach. */
class ApiException(val loggedOut: Boolean) : IOException(if (loggedOut) "logged out" else "server not reachable")

/** The widgets' own requests to the server, with the token the app handed over (Store). Only
 * when a widget needs something: no polling. Call off the main thread. */
object Api {
    private val json = ObjectMapper()

    fun get(context: Context, path: String): JsonNode {
        val c = Store.credentials(context) ?: throw ApiException(loggedOut = true)
        return json.readTree(fetch("${c.server.trimEnd('/')}$path", c))
    }

    /** A cover, at most `px` wide; null if there is none or it cannot be read. */
    fun bitmap(context: Context, url: String?, px: Int): Bitmap? {
        if (url == null) return null
        return try {
            val bytes = fetch(url, Store.credentials(context))
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= px) sample *= 2
            val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
                ?: return null
            if (bmp.width <= px) bmp else Bitmap.createScaledBitmap(bmp, px, bmp.height * px / bmp.width, true)
        } catch (e: IOException) {
            null
        }
    }

    private fun fetch(url: String, credentials: Credentials?): ByteArray {
        val req = Auth.request(url, credentials)
        val conn = try {
            (URL(req.url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8_000
                readTimeout = 15_000
                req.headers.forEach { (k, v) -> setRequestProperty(k, v) }
            }
        } catch (e: IOException) {
            throw ApiException(loggedOut = false)
        }
        try {
            val status = try {
                conn.responseCode
            } catch (e: IOException) {
                throw ApiException(loggedOut = false)
            }
            if (status == 401) throw ApiException(loggedOut = true)
            if (status !in 200..299) throw ApiException(loggedOut = false)
            return conn.inputStream.use { it.readBytes() }
        } finally {
            conn.disconnect()
        }
    }
}
