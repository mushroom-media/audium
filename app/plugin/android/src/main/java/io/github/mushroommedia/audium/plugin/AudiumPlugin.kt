package io.github.mushroommedia.audium.plugin

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResult
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import android.Manifest
import app.tauri.annotation.Permission
import app.tauri.PermissionState
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.common.util.concurrent.MoreExecutors

@InvokeArg
class ConnectArgs {
    var server: String? = null
    var token: String? = null
}

@InvokeArg
class LoadArgs {
    var tracks: List<Track> = emptyList()
    var index: Int = 0
    var positionMs: Long = 0
    var play: Boolean = false
    var repeatOne: Boolean = false
}

@InvokeArg
class UpcomingArgs {
    var current: Long = 0
    var previous: Track? = null
    var tracks: List<Track> = emptyList()
    var repeatOne: Boolean = false
}

@InvokeArg
class PrefsArgs {
    var shuffle: Boolean = false
}

@InvokeArg
class EqualizerArgs {
    var on: Boolean = false
    var gains: DoubleArray = DoubleArray(0)
}

@InvokeArg
class PresetCoversArgs {
    var version: String = ""
    /** Base64 JPEGs, design 1 first. */
    var images: List<String> = emptyList()
}

@InvokeArg
class SeekArgs {
    var positionMs: Long = 0
}

@InvokeArg
class VolumeArgs {
    var volume: Float = 1f
}

/**
 * The frontend's way to the playback service (frontend/src/lib/native.ts): commands to load and
 * steer the queue, and the event "state" (sent by PageEvents) with what the player does, in the
 * words of an <audio> element (play, pause, playing, waiting, timeupdate, ended, error) plus
 * "advanced" when the service moved on to another track by itself or through the notification.
 */
@TauriPlugin(
    permissions = [
        // Reading the music folder for the device's own music (READ_MEDIA_* from Android 13,
        // before that READ_EXTERNAL_STORAGE). Images: cover.jpg next to the music.
        // Each on its own: audio is needed, images (cover.jpg) only nice to have.
        Permission(strings = [Manifest.permission.READ_MEDIA_AUDIO], alias = "audio"),
        Permission(strings = [Manifest.permission.READ_MEDIA_IMAGES], alias = "images"),
        Permission(strings = [Manifest.permission.READ_EXTERNAL_STORAGE], alias = "storage"),
        // A server in the home network, from Android 17 on (see permissionStates below).
        Permission(strings = [AudiumPlugin.ACCESS_LOCAL_NETWORK], alias = "localNetwork"),
    ],
)
class AudiumPlugin(private val activity: Activity) : Plugin(activity) {
    private val main = Handler(Looper.getMainLooper())
    private var controller: MediaController? = null
    private var connecting = false
    /** Calls waiting for the controller, each with what to do if it cannot connect. */
    private val waiting = mutableListOf<Pair<(MediaController) -> Unit, () -> Unit>>()

    /** Where a widget asked to open the app ("/albums/5", "nowPlaying"), until the frontend asks. */
    private var opening: String? = null

    /** The events to the page (PageEvents), once the WebView is there. */
    private var events: PageEvents? = null

    /** Before Android 17 every app with INTERNET reaches the home network: the permission does not
     * exist there, so it counts as granted and the frontend never asks for it. */
    override fun getPermissionStates(): Map<String, PermissionState> {
        val states = super.getPermissionStates()
        return if (localNetworkIsFree(Build.VERSION.SDK_INT)) states + ("localNetwork" to PermissionState.GRANTED) else states
    }

    override fun load(webView: WebView) {
        events = PageEvents { js -> main.post { webView.evaluateJavascript(js, null) } }
        opening = activity.intent?.getStringExtra(Widgets.OPEN)
        activity.intent?.removeExtra(Widgets.OPEN)
        (activity as? ComponentActivity)?.let {
            backThroughHistory(it, webView)
            refreshWidgetsWhenOpened(it)
        }
        withController({ }) { }
    }

    /** Whenever the app comes to the front the playlist widgets are drawn again, which reads the
     * playlists' covers from the server (Widgets.updatePlaylists): a changed cover shows up. */
    private fun refreshWidgetsWhenOpened(owner: ComponentActivity) {
        owner.lifecycle.addObserver(LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_START) {
                val app = owner.applicationContext
                Widgets.updatePlaylists(app, Widgets.ids(app, PlaylistWidget::class.java))
            }
        })
    }

    /** Back walks the page's history entry by entry (WebBack). Added after the WebView's own
     * handler, so it comes first; with no entry before, it lets that one close the app. */
    private fun backThroughHistory(owner: ComponentActivity, webView: WebView) {
        val back = WebBack(webView::canGoBackOrForward, webView::goBackOrForward)
        owner.onBackPressedDispatcher.addCallback(owner, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (back.press()) return
                isEnabled = false
                owner.onBackPressedDispatcher.onBackPressed()
                isEnabled = true
            }
        })
    }

    /** A widget tapped while the app runs: the frontend goes there at once. */
    override fun onNewIntent(intent: Intent) {
        val path = intent.getStringExtra(Widgets.OPEN) ?: return
        intent.removeExtra(Widgets.OPEN)
        events?.send("open", JSObject().apply { put("path", path) }.toString())
    }

    /** The name this phone has for itself: its Bluetooth name, else the device name of the system
     * settings (the same until the user changes one). Both are readable without a permission.
     * No key set: no name, and the app then names the device by its system. */
    @Command
    fun deviceName(invoke: Invoke) {
        val resolver = activity.applicationContext.contentResolver
        val name = listOf("bluetooth_name", "device_name").firstNotNullOfOrNull { key ->
            runCatching { Settings.Secure.getString(resolver, key) ?: Settings.Global.getString(resolver, key) }
                .getOrNull()?.trim()?.takeIf { it.isNotEmpty() }
        }
        invoke.resolve(JSObject().apply { if (name != null) put("name", name) })
    }

    /** Where a widget opened the app, once (the frontend asks at its start). */
    @Command
    fun takeOpen(invoke: Invoke) {
        val path = opening
        opening = null
        invoke.resolve(JSObject().apply { put("path", path) })
    }

    /** The system's folder dialog: any folder of the internal storage or a memory card, as the path
     * the scan reads (FolderPath). Answers {path} (absent when the dialog was closed), or fails
     * with "unsupported:<reason>" for a place without a path (a cloud drive, say). No access is
     * kept: the app reads the files by path, with READ_MEDIA_AUDIO. */
    @Command
    fun pickFolder(invoke: Invoke) {
        startActivityForResult(invoke, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "pickedFolder")
    }

    @ActivityCallback
    fun pickedFolder(invoke: Invoke, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) return invoke.resolve(JSObject())
        when (val folder = FolderPath.fromTreeUri(uri.toString())) {
            is FolderPath.Result.Path -> invoke.resolve(JSObject().apply { put("path", folder.path) })
            is FolderPath.Result.Unsupported -> invoke.reject("unsupported:${folder.reason}")
        }
    }

    @Command
    fun setPrefs(invoke: Invoke) {
        Store.setShuffle(activity.applicationContext, invoke.parseArgs(PrefsArgs::class.java).shuffle)
        invoke.resolve()
    }

    /** The version of the built-in cover designs the widgets have (PresetCovers); null: none yet. */
    @Command
    fun presetCoversVersion(invoke: Invoke) {
        val version = PresetCovers.version(PresetCovers.dir(activity.applicationContext))
        invoke.resolve(JSObject().apply { put("version", version) })
    }

    /** The built-in cover designs as the app draws them, for the playlist widgets and their
     * picker; the widgets show them at once. */
    @Command
    fun setPresetCovers(invoke: Invoke) {
        val args = invoke.parseArgs(PresetCoversArgs::class.java)
        val app = activity.applicationContext
        Thread {
            try {
                PresetCovers.save(PresetCovers.dir(app), args.version, args.images.map { Base64.decode(it, Base64.DEFAULT) })
            } catch (e: Exception) {
                return@Thread invoke.reject("the cover designs could not be kept: ${e.message}")
            }
            main.post { Widgets.updatePlaylists(app, Widgets.ids(app, PlaylistWidget::class.java)) }
            invoke.resolve()
        }.start()
    }

    /** The device's library changed (the app keeps an extract of it for the widgets, widgets.rs):
     * the widgets of the device are drawn again from it. */
    @Command
    fun localChanged(invoke: Invoke) {
        val app = activity.applicationContext
        main.post { Widgets.localChanged(app) }
        invoke.resolve()
    }

    /** The equalizer (Equalizer.kt): heard at once in what plays, and kept for the next start. */
    @Command
    fun setEqualizer(invoke: Invoke) {
        val args = invoke.parseArgs(EqualizerArgs::class.java)
        val eq = Equalizer.Settings(args.on, args.gains)
        Equalizer.settings = eq
        Store.setEqualizer(activity.applicationContext, eq)
        invoke.resolve()
    }

    /** Runs `fn` on the main thread once the controller is connected to the service (`failed`
     * if it cannot connect, so no call waits for ever). */
    private fun withController(failed: () -> Unit, fn: (MediaController) -> Unit) {
        main.post {
            controller?.let { return@post fn(it) }
            waiting.add(fn to failed)
            if (connecting) return@post
            connecting = true
            val token = SessionToken(activity, ComponentName(activity, PlaybackService::class.java))
            val future = MediaController.Builder(activity, token).buildAsync()
            future.addListener({
                connecting = false
                val c = try {
                    future.get()
                } catch (e: Exception) {
                    val failed = waiting.toList()
                    waiting.clear()
                    failed.forEach { it.second() }
                    return@addListener
                }
                controller = c
                c.addListener(Events(c))
                val ready = waiting.toList()
                waiting.clear()
                ready.forEach { it.first(c) }
            }, MoreExecutors.directExecutor())
        }
    }

    private fun run(invoke: Invoke, fn: (MediaController) -> Unit) = withController({ invoke.reject("playback service not available") }) {
        try {
            fn(it)
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message)
        }
    }

    @Command
    fun connect(invoke: Invoke) {
        val args = invoke.parseArgs(ConnectArgs::class.java)
        val app = activity.applicationContext
        if (!args.token.isNullOrEmpty()) {
            Store.setCredentials(app, args.server, args.token)
            return invoke.resolve()
        }
        // Logged out: the token goes first (PlaybackService saves no queue without one), then the
        // music and the saved queue, which another user of the device should not get.
        Store.setCredentials(app, null, null)
        run(invoke) {
            it.clearMediaItems()
            it.stop()
            Store.forgetQueue(app)
        }
    }

    @Command
    fun load(invoke: Invoke) {
        val args = invoke.parseArgs(LoadArgs::class.java)
        run(invoke) { c ->
            c.repeatMode = if (args.repeatOne) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
            c.setMediaItems(args.tracks.map(Track::toMediaItem), args.index, args.positionMs)
            c.prepare()
            c.playWhenReady = args.play
        }
    }

    /** What follows the current track (after the queue changed or the track did): replaces what
     * the service had after it, and keeps just the one track before it (PreviousSlot), which the
     * "previous" of a Bluetooth button or the notification goes back to. Not if the service
     * plays another track by now: the frontend sends again once it has followed. */
    @Command
    fun setUpcoming(invoke: Invoke) {
        val args = invoke.parseArgs(UpcomingArgs::class.java)
        run(invoke) { c ->
            if (c.mediaItemCount == 0 || c.currentMediaItem?.mediaId != args.current.toString()) return@run
            c.repeatMode = if (args.repeatOne) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
            val cur = c.currentMediaItemIndex
            c.replaceMediaItems(cur + 1, c.mediaItemCount, args.tracks.map(Track::toMediaItem))
            val before = (0 until cur).map { c.getMediaItemAt(it).mediaId }
            val edit = PreviousSlot.plan(before, args.previous?.id?.toString())
            val item = args.previous?.toMediaItem()
            when (edit.slot) {
                PreviousSlot.Slot.INSERT -> c.addMediaItem(0, item!!)
                PreviousSlot.Slot.REPLACE -> c.replaceMediaItems(cur - 1, cur, listOf(item!!))
                else -> Unit
            }
            if (edit.drop > 0) c.removeMediaItems(0, edit.drop)
        }
    }

    @Command
    fun play(invoke: Invoke) = run(invoke) { c ->
        // After an error or the end the player is idle: prepare loads the stream again at its position.
        if (c.playbackState == Player.STATE_IDLE) c.prepare()
        if (c.playbackState == Player.STATE_ENDED) c.seekToDefaultPosition()
        c.play()
    }

    @Command
    fun pause(invoke: Invoke) = run(invoke) { it.pause() }

    @Command
    fun seek(invoke: Invoke) {
        val args = invoke.parseArgs(SeekArgs::class.java)
        run(invoke) { it.seekTo(args.positionMs) }
    }

    @Command
    fun setVolume(invoke: Invoke) {
        val args = invoke.parseArgs(VolumeArgs::class.java)
        run(invoke) { it.volume = args.volume.coerceIn(0f, 1f) }
    }

    @Command
    fun stop(invoke: Invoke) = run(invoke) {
        it.stop()
        it.clearMediaItems()
    }

    /** What plays now, e.g. after the WebView was gone while the service played on. */
    @Command
    fun state(invoke: Invoke) = withController({ invoke.reject("playback service not available") }) { c ->
        val out = snapshot(c)
        out.put("ids", org.json.JSONArray((0 until c.mediaItemCount).map { c.getMediaItemAt(it).mediaId.toLongOrNull() ?: 0L }))
        invoke.resolve(out)
    }

    private fun snapshot(c: MediaController): JSObject = JSObject().apply {
        put("id", c.currentMediaItem?.mediaId?.toLongOrNull())
        put("index", c.currentMediaItemIndex)
        put("positionMs", c.currentPosition)
        put("durationMs", c.duration.takeIf { it != C.TIME_UNSET } ?: 0L)
        put("playing", c.playWhenReady)
    }

    private fun emit(c: MediaController, type: String, extra: JSObject.() -> Unit = {}) {
        events?.send("state", snapshot(c).apply { put("type", type) }.apply(extra).toString())
    }

    /** The controller's events, as the frontend's player knows them from <audio>. */
    private inner class Events(private val c: MediaController) : Player.Listener {
        private val tick = object : Runnable {
            override fun run() {
                emit(c, "timeupdate")
                if (c.isPlaying) main.postDelayed(this, TICK_MS)
            }
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) =
            emit(c, if (playWhenReady) "play" else "pause")

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            main.removeCallbacks(tick)
            if (isPlaying) {
                emit(c, "playing")
                main.post(tick)
            } else {
                emit(c, "timeupdate")
            }
        }

        override fun onPlaybackStateChanged(state: Int) {
            when (state) {
                Player.STATE_BUFFERING -> if (c.playWhenReady) emit(c, "waiting")
                Player.STATE_READY -> emit(c, "durationchange")
                Player.STATE_ENDED -> emit(c, "ended")
            }
        }

        override fun onMediaItemTransition(item: MediaItem?, reason: Int) {
            if (item == null || reason == Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED) return
            emit(c, "advanced") { put("auto", reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO || reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT) }
        }

        override fun onPlayerError(error: PlaybackException) = emit(c, "error") {
            put(
                "error",
                when (error.errorCode) {
                    // The server answered, but not with the stream (404 gone, 401 not allowed).
                    PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND -> "source"
                    in 2000..2999 -> "network"
                    else -> "decode"
                },
            )
        }
    }

    companion object {
        private const val TICK_MS = 500L

        /** Manifest.permission.ACCESS_LOCAL_NETWORK, which the SDK this is compiled with lacks. */
        const val ACCESS_LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"
        private const val ANDROID_17 = 37

        fun localNetworkIsFree(sdk: Int) = sdk < ANDROID_17
    }
}
