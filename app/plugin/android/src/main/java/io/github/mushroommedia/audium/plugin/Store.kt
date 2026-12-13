package io.github.mushroommedia.audium.plugin

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.fasterxml.jackson.databind.DeserializationFeature
import com.fasterxml.jackson.databind.ObjectMapper
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** The queue as it was last: what plays after Android ended the app (PlaybackService.onPlaybackResumption). */
class SavedQueue {
    var tracks: List<Track> = emptyList()
    var index: Int = 0
    var positionMs: Long = 0

    companion object {
        private val json = ObjectMapper().configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)

        fun encode(q: SavedQueue): String = json.writeValueAsString(q)

        /** null for nothing usable (empty, broken, from an older version that no longer parses). */
        fun decode(text: String?): SavedQueue? {
            if (text.isNullOrEmpty()) return null
            val q = try {
                json.readValue(text, SavedQueue::class.java)
            } catch (e: Exception) {
                return null
            }
            if (q.tracks.isEmpty()) return null
            q.index = q.index.coerceIn(0, q.tracks.size - 1)
            q.positionMs = q.positionMs.coerceAtLeast(0)
            return q
        }
    }
}

/** What the app keeps natively, outside the WebView: the queue, and the server and token (the token
 * encrypted with a key in the Android Keystore, which never leaves the device). */
object Store {
    private const val PREFS = "audium.native"
    private const val QUEUE = "queue"
    private const val SERVER = "server"
    private const val TOKEN = "token"
    private const val SHUFFLE = "shuffle"
    private const val EQUALIZER = "equalizer"
    private const val KEY_ALIAS = "audium.credentials"

    @Volatile private var cached: Credentials? = null
    @Volatile private var loaded = false

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun saveQueue(context: Context, q: SavedQueue) {
        prefs(context).edit().putString(QUEUE, SavedQueue.encode(q)).apply()
    }

    fun queue(context: Context): SavedQueue? = SavedQueue.decode(prefs(context).getString(QUEUE, null))

    /** Shuffle as the app has it: a playlist widget plays shuffled then too. */
    fun setShuffle(context: Context, on: Boolean) {
        prefs(context).edit().putBoolean(SHUFFLE, on).apply()
    }

    fun shuffle(context: Context): Boolean = prefs(context).getBoolean(SHUFFLE, false)

    /** The equalizer, for a service started without the app (headphones, a widget). */
    fun setEqualizer(context: Context, eq: Equalizer.Settings) {
        prefs(context).edit().putString(EQUALIZER, eq.encode()).apply()
    }

    fun equalizer(context: Context): Equalizer.Settings = Equalizer.Settings.decode(prefs(context).getString(EQUALIZER, null))

    fun forgetQueue(context: Context) {
        prefs(context).edit().remove(QUEUE).apply()
    }

    /** Logged in (`token` set) or out (null: the token goes, and with it the saved queue). */
    fun setCredentials(context: Context, server: String?, token: String?) {
        val before = credentials(context)
        val edit = prefs(context).edit()
        if (server.isNullOrEmpty() || token.isNullOrEmpty()) {
            edit.remove(SERVER).remove(TOKEN).remove(QUEUE)
            cached = null
        } else {
            edit.putString(SERVER, server).putString(TOKEN, encrypt(token))
            cached = Credentials(server, token)
        }
        loaded = true
        edit.apply()
        // The app hands them over at every start: the widgets only care when they change.
        if (cached != before) Widgets.credentialsChanged(context, loggedOut = cached == null)
    }

    fun credentials(context: Context): Credentials? {
        if (loaded) return cached
        val p = prefs(context)
        val server = p.getString(SERVER, null)
        val token = p.getString(TOKEN, null)?.let(::decrypt)
        cached = if (server != null && token != null) Credentials(server, token) else null
        loaded = true
        return cached
    }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build()
        )
        return gen.generateKey()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val out = cipher.iv + cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(out, Base64.NO_WRAP)
    }

    /** null if it cannot be read (e.g. the key is gone after a restore to another device). */
    private fun decrypt(stored: String): String? = try {
        val data = Base64.decode(stored, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, 12))
        String(cipher.doFinal(data, 12, data.size - 12), Charsets.UTF_8)
    } catch (e: Exception) {
        null
    }
}
