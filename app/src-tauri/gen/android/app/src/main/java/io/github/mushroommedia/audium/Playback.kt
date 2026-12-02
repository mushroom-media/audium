package io.github.mushroommedia.audium

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.ContextCompat
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

// Playback in the background, the lock screen and the notification. The music plays in the page's
// WebView, as in a browser (frontend/src/lib/player.svelte.ts); this side only shows it and keeps
// the app alive: a MediaSession (lock screen, headset, Bluetooth), a notification with buttons and a
// foreground service of the type "media playback", without which Android stops the app in the
// background. What plays comes from the page through [PageBridge]; the buttons go back to it as
// MediaSession actions (frontend/src/lib/nativeMedia.ts).

/** The page's way in: window.audiumAndroid.update(json). Called on a binder thread. */
class PageBridge(context: Context) {
  private val app = context.applicationContext
  private val main = Handler(Looper.getMainLooper())

  @JavascriptInterface
  fun update(message: String) {
    val parsed = PlayerMessage.parse(message) ?: return
    main.post { Playback.onMessage(app, parsed) }
  }
}

object Playback {
  private const val NOTIFICATION_ID = 1
  private const val CHANNEL_ID = "playback"

  private var state = NowPlaying()
  private var session: MediaSession? = null
  private var page = WeakReference<WebView>(null)
  private var artwork: Pair<String, Bitmap?>? = null
  private val loader = Executors.newSingleThreadExecutor()

  /** The page has to keep running in the background while music plays (MainActivity.onPause). */
  val keepsPageAwake: Boolean get() = state.keepsPageAwake

  fun attach(webView: WebView) {
    page = WeakReference(webView)
  }

  fun onMessage(context: Context, message: PlayerMessage) {
    state = state.apply(message, SystemClock.elapsedRealtime())
    if (message is PlayerMessage.Metadata) loadArtwork(context, state.artwork)
    show(context)
  }

  /** A button of the notification, the lock screen or a headset, for the page's player. */
  fun send(action: MediaAction, seekToMs: Long? = null) {
    val webView = page.get() ?: return
    if (action.wakesPage) webView.onResume()
    webView.evaluateJavascript(action.script(seekToMs), null)
  }

  /** The app is closed for good: no notification may stay behind. */
  fun end() {
    state = NowPlaying()
    // A service still on its way stops itself after its start (state is empty now).
    PlaybackService.running?.stop()
    session?.release()
    session = null
  }

  private fun show(context: Context) {
    val session = session(context)
    session.setMetadata(metadata())
    session.setPlaybackState(playbackState())
    session.isActive = state.showsNotification
    val running = PlaybackService.running
    when (ServiceStep.next(state.showsNotification, running != null)) {
      ServiceStep.START -> startService(context)
      ServiceStep.UPDATE -> running?.refresh()
      ServiceStep.STOP -> running?.stop()
      ServiceStep.NOTHING -> Unit
    }
  }

  /** Whether the service should stay after its start (it may have been asked for a moment ago). */
  val showsNotification: Boolean get() = state.showsNotification

  private fun startService(context: Context) {
    try {
      ContextCompat.startForegroundService(context, Intent(context, PlaybackService::class.java))
    } catch (e: IllegalStateException) {
      // Android 12+ refuses it while the app is in the background and the service is not running
      // (ForegroundServiceStartNotAllowedException). The MediaSession above is up to date anyway;
      // the notification follows with the next message while the app is allowed to start it.
    }
  }

  private fun session(context: Context): MediaSession = session ?: MediaSession(context, "audium").also {
    it.setCallback(object : MediaSession.Callback() {
      override fun onPlay() = send(MediaAction.PLAY)
      override fun onPause() = send(MediaAction.PAUSE)
      override fun onSkipToNext() = send(MediaAction.NEXT)
      override fun onSkipToPrevious() = send(MediaAction.PREVIOUS)
      override fun onSeekTo(pos: Long) = send(MediaAction.SEEK_TO, pos)
      override fun onStop() = send(MediaAction.PAUSE)
    })
    it.setSessionActivity(openApp(context))
    session = it
  }

  private fun metadata(): MediaMetadata = MediaMetadata.Builder()
    .putString(MediaMetadata.METADATA_KEY_TITLE, state.title)
    .putString(MediaMetadata.METADATA_KEY_ARTIST, state.artist)
    .putString(MediaMetadata.METADATA_KEY_ALBUM, state.album)
    .putLong(MediaMetadata.METADATA_KEY_DURATION, state.durationMs)
    .apply { currentArtwork()?.let { putBitmap(MediaMetadata.METADATA_KEY_ART, it) } }
    .build()

  private fun playbackState(): PlaybackState {
    val playing = state.state == PlayState.PLAYING
    return PlaybackState.Builder()
      .setActions(
        PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
          PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or
          PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP,
      )
      .setState(
        if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
        state.positionMs,
        if (playing) 1f else 0f,
        state.positionAt,
      )
      .build()
  }

  private fun currentArtwork(): Bitmap? = artwork?.takeIf { it.first == state.artwork }?.second

  /** The cover comes from the server (a URL with a media token); loaded off the main thread. */
  private fun loadArtwork(context: Context, url: String?) {
    if (url == null || artwork?.first == url) return
    artwork = url to null
    loader.execute {
      val bitmap = try {
        (URL(url).openConnection() as HttpURLConnection).run {
          connectTimeout = 10_000
          readTimeout = 10_000
          try {
            inputStream.use { BitmapFactory.decodeStream(it) }
          } finally {
            disconnect()
          }
        }
      } catch (e: Exception) {
        null // no cover is fine: the notification shows the title
      }
      Handler(Looper.getMainLooper()).post {
        if (artwork?.first == url) {
          artwork = url to bitmap
          show(context)
        }
      }
    }
  }

  internal fun notification(context: Context): Notification {
    ensureChannel(context)
    val playing = state.state == PlayState.PLAYING
    val toggle = if (playing) {
      Notification.Action.Builder(Icon.createWithResource(context, android.R.drawable.ic_media_pause), context.getString(R.string.media_pause), button(context, MediaAction.PAUSE)).build()
    } else {
      Notification.Action.Builder(Icon.createWithResource(context, android.R.drawable.ic_media_play), context.getString(R.string.media_play), button(context, MediaAction.PLAY)).build()
    }
    return Notification.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_notification)
      .setContentTitle(state.title)
      .setContentText(listOf(state.artist, state.album).filter { it.isNotEmpty() }.joinToString(" · "))
      .setLargeIcon(currentArtwork())
      .setContentIntent(openApp(context))
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(playing)
      .setShowWhen(false)
      .addAction(Notification.Action.Builder(Icon.createWithResource(context, android.R.drawable.ic_media_previous), context.getString(R.string.media_previous), button(context, MediaAction.PREVIOUS)).build())
      .addAction(toggle)
      .addAction(Notification.Action.Builder(Icon.createWithResource(context, android.R.drawable.ic_media_next), context.getString(R.string.media_next), button(context, MediaAction.NEXT)).build())
      .setStyle(Notification.MediaStyle().setMediaSession(session(context).sessionToken).setShowActionsInCompactView(0, 1, 2))
      .build()
  }

  private fun button(context: Context, action: MediaAction): PendingIntent = PendingIntent.getService(
    context,
    action.ordinal,
    Intent(context, PlaybackService::class.java).setAction(action.intentAction),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
  )

  private fun openApp(context: Context): PendingIntent = PendingIntent.getActivity(
    context,
    0,
    Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
    PendingIntent.FLAG_IMMUTABLE,
  )

  private fun ensureChannel(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    // Low: no sound and no pop-up for every new track.
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, context.getString(R.string.playback_channel), NotificationManager.IMPORTANCE_LOW),
    )
  }

  internal val notificationId get() = NOTIFICATION_ID
}

/** Keeps the app alive while there is something to play, and shows the notification. */
class PlaybackService : Service() {
  companion object {
    var running: PlaybackService? = null
      private set
  }

  // Headphones unplugged or Bluetooth gone: pause instead of playing out of the speaker.
  private val noisy = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = Playback.send(MediaAction.PAUSE)
  }

  override fun onCreate() {
    super.onCreate()
    ContextCompat.registerReceiver(
      this,
      noisy,
      IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
      ContextCompat.RECEIVER_NOT_EXPORTED,
    )
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    MediaAction.fromIntentAction(intent?.action)?.let { Playback.send(it) }
    // Always into the foreground first: Android demands it of every started service, also of one
    // that is no longer needed by now.
    refresh()
    if (ServiceStep.afterStart(Playback.showsNotification) == ServiceStep.STOP) stop()
    return START_NOT_STICKY
  }

  /** Shows the current notification; [running] only from here on, in the foreground. */
  fun refresh() {
    val notification = Playback.notification(this)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(Playback.notificationId, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    } else {
      startForeground(Playback.notificationId, notification)
    }
    running = this
  }

  fun stop() {
    running = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    unregisterReceiver(noisy)
    running = null
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null
}
