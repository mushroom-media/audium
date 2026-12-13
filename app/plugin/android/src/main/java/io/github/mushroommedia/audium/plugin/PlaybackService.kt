package io.github.mushroommedia.audium.plugin

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceBitmapLoader
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.CacheBitmapLoader
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture

/**
 * Plays the music of the Android app. A media session service: while music plays it runs in the
 * foreground with the notification (title, cover, buttons), so Android neither freezes nor ends
 * the app; headphones, Bluetooth, the notification and the lock screen talk to the session.
 *
 * Paused, the notification stays, but Android may end the app after a while. A play button
 * then starts this service anew (MediaButtonReceiver in the manifest), and onPlaybackResumption
 * goes on with the saved queue at the same place. A stream whose connection closed during a
 * long pause is opened again by ExoPlayer at the position (byte range), with the bearer token,
 * not the media token of the URL that may have expired (Auth).
 *
 * The frontend (frontend/src/lib/native.ts, through AudiumPlugin) hands over the current track and
 * those that follow; the service plays them one after the other by itself, also while the
 * WebView sleeps or is gone.
 */
@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        val sources = dataSources()
        Equalizer.settings = Store.equalizer(this)
        val player = ExoPlayer.Builder(this, Renderers(this))
            .setMediaSourceFactory(DefaultMediaSourceFactory(sources))
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
                true, // pause for calls and other apps' audio
            )
            .setHandleAudioBecomingNoisy(true) // headphones unplugged: pause
            .setWakeMode(C.WAKE_MODE_NETWORK) // CPU and Wi-Fi stay on while it plays, also in Doze
            .build()
        player.addListener(Saver(player))
        val builder = MediaSession.Builder(this, player)
            .setCallback(Callback())
            .setBitmapLoader(CacheBitmapLoader(DataSourceBitmapLoader(DataSourceBitmapLoader.DEFAULT_EXECUTOR_SERVICE.get(), sources)))
        openApp()?.let(builder::setSessionActivity)
        session = builder.build()
        // The small icon in the status bar and the notification: audium's bars, not Media3's note.
        setMediaNotificationProvider(
            DefaultMediaNotificationProvider.Builder(this).build().apply { setSmallIcon(R.drawable.audium_notification) },
        )
    }

    /** ExoPlayer's own, with the equalizer in the audio path (Equalizer.kt). */
    private class Renderers(context: Context) : DefaultRenderersFactory(context) {
        override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink =
            DefaultAudioSink.Builder(context)
                .setEnableFloatOutput(enableFloatOutput)
                .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                .setAudioProcessors(arrayOf(EqualizerProcessor()))
                .build()
    }

    /** HTTP for streams and covers, with the bearer token for the logged-in server (Auth). */
    private fun dataSources(): DataSource.Factory {
        val http = DefaultHttpDataSource.Factory()
            .setUserAgent("audium-android")
            // No redirect from https to http: the bearer token would go along unencrypted.
            .setAllowCrossProtocolRedirects(false)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000)
        val app = applicationContext
        return ResolvingDataSource.Factory(DefaultDataSource.Factory(this, http)) { spec ->
            val req = Auth.request(spec.uri.toString(), Store.credentials(app))
            spec.withUri(android.net.Uri.parse(req.url)).withAdditionalHeaders(req.headers)
        }
    }

    /** Tapping the notification opens the app. */
    private fun openApp(): PendingIntent? {
        val intent = packageManager.getLaunchIntentForPackage(packageName) ?: return null
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    override fun onDestroy() {
        session?.run {
            save(player)
            player.release()
            release()
        }
        session = null
        running = false
        super.onDestroy()
        Widgets.updatePlayers(applicationContext) // nothing plays any more
    }

    companion object {
        /** In this process: the widgets show "playing" only while the service is there. */
        @Volatile
        var running = false
    }

    private fun save(player: Player) {
        // Logged out: nothing to resume later (AudiumPlugin.connect).
        if (Store.credentials(this) == null) return
        val tracks = (0 until player.mediaItemCount).mapNotNull { Track.of(player.getMediaItemAt(it)) }
        if (tracks.isEmpty()) return
        Store.saveQueue(this, SavedQueue().also {
            it.tracks = tracks
            it.index = player.currentMediaItemIndex
            it.positionMs = player.currentPosition
        })
    }

    /** Saves the queue whenever the track changes or playback stops, for onPlaybackResumption, and
     * redraws the player widget. */
    private inner class Saver(private val player: Player) : Player.Listener {
        override fun onEvents(p: Player, events: Player.Events) {
            if (events.containsAny(Player.EVENT_MEDIA_METADATA_CHANGED, Player.EVENT_IS_PLAYING_CHANGED)) {
                Widgets.playerChanged(this@PlaybackService, player)
            }
            if (events.containsAny(
                    Player.EVENT_MEDIA_ITEM_TRANSITION,
                    Player.EVENT_TIMELINE_CHANGED,
                    Player.EVENT_IS_PLAYING_CHANGED,
                    Player.EVENT_POSITION_DISCONTINUITY,
                )
            ) save(player)
        }
    }

    private inner class Callback : MediaSession.Callback {
        /** Items from a controller lose their URI on the way (see Track.toMediaItem). */
        override fun onAddMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
        ): ListenableFuture<MutableList<MediaItem>> =
            Futures.immediateFuture(mediaItems.map(Track::playable).toMutableList())

        override fun onSetMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
            startIndex: Int,
            startPositionMs: Long,
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> = Futures.immediateFuture(
            MediaSession.MediaItemsWithStartPosition(mediaItems.map(Track::playable), startIndex, startPositionMs)
        )

        /** Play pressed after Android had ended the app: the queue where it was. */
        override fun onPlaybackResumption(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
            val saved = Store.queue(this@PlaybackService)
                ?: return Futures.immediateFailedFuture(UnsupportedOperationException("nothing to resume"))
            val items = saved.tracks.map { Track.playable(it.toMediaItem()) }
            return Futures.immediateFuture(MediaSession.MediaItemsWithStartPosition(items, saved.index, saved.positionMs))
        }
    }

}
