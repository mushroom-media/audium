package io.github.mushroommedia.audium.plugin

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.SizeF
import android.view.KeyEvent
import android.view.View
import android.widget.RemoteViews
import androidx.media3.common.Player
import androidx.media3.session.MediaButtonReceiver
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.fasterxml.jackson.databind.ObjectMapper
import com.google.common.util.concurrent.MoreExecutors
import java.util.Calendar
import java.util.concurrent.Executors

/**
 * The three home screen widgets: the player, a playlist that plays at a tap, and an album of the
 * day. They draw with RemoteViews (no WebView out there) in a small and a large layout, light or
 * dark with the system. Nothing polls the server: the player widget is updated by the playback
 * service, the album once a day, the playlist when placed.
 */
object Widgets {
    const val OPEN = "audium.open" // extra of the app's launch intent: where to go (AudiumPlugin)
    private const val PREFS = "audium.widgets"
    private val json = ObjectMapper()
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Opens the app at `path` ("/albums/5", or "nowPlaying"). */
    fun openApp(context: Context, path: String, code: Int): PendingIntent? {
        val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        intent.putExtra(OPEN, path).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(context, code, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    /** A media button, as from headphones: Media3 starts the service if needed and resumes the queue. */
    private fun mediaButton(context: Context, keyCode: Int): PendingIntent {
        val intent = Intent(Intent.ACTION_MEDIA_BUTTON)
            .setComponent(ComponentName(context, MediaButtonReceiver::class.java))
            .putExtra(Intent.EXTRA_KEY_EVENT, KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
        return PendingIntent.getBroadcast(context, keyCode, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    /** One layout for small widgets and one from `large` (dp) on; Android picks while resizing. */
    private fun sized(manager: AppWidgetManager, id: Int, small: RemoteViews, large: RemoteViews, largeFrom: SizeF): RemoteViews {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return RemoteViews(mapOf(SizeF(60f, 40f) to small, largeFrom to large))
        }
        val opts = manager.getAppWidgetOptions(id)
        val big = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH) >= largeFrom.width &&
            opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT) >= largeFrom.height
        return if (big) large else small
    }

    private fun ids(context: Context, cls: Class<*>): IntArray =
        AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, cls))

    // --- player -------------------------------------------------------------------------------

    /** What the player widget shows: the playback service calls this when the track or play state
     * changes; the last track stays after the end. */
    fun playerChanged(context: Context, player: Player) {
        val meta = player.mediaMetadata
        val title = meta.title?.toString() ?: return
        val now = NowPlaying(title, meta.artist?.toString() ?: "", meta.artworkUri?.toString(), player.isPlaying)
        val app = context.applicationContext
        val before = nowPlaying(app)
        prefs(app).edit().putString("player", json.writeValueAsString(now)).apply()
        if (ids(app, PlayerWidget::class.java).isEmpty()) return
        if (before?.art == now.art && art != null) return drawPlayer(app, now, art)
        io.execute {
            val bmp = Api.bitmap(app, now.art, 300)
            main.post {
                art = bmp
                drawPlayer(app, now, bmp)
            }
        }
    }

    @Volatile private var art: Bitmap? = null

    class NowPlaying(var title: String = "", var artist: String = "", var art: String? = null, var playing: Boolean = false)

    private fun nowPlaying(context: Context): NowPlaying? = prefs(context).getString("player", null)?.let {
        try {
            json.readValue(it, NowPlaying::class.java)
        } catch (e: Exception) {
            null
        }
    }

    fun updatePlayers(context: Context) {
        val now = nowPlaying(context)
        if (now != null && art == null && now.art != null) {
            io.execute {
                val bmp = Api.bitmap(context, now.art, 300)
                main.post {
                    art = bmp
                    drawPlayer(context, now, bmp)
                }
            }
        }
        drawPlayer(context, now, art)
    }

    private fun drawPlayer(context: Context, now: NowPlaying?, cover: Bitmap?) {
        val manager = AppWidgetManager.getInstance(context)
        for (id in ids(context, PlayerWidget::class.java)) {
            val views = listOf(R.layout.widget_player_small, R.layout.widget_player_large).map { layout ->
                RemoteViews(context.packageName, layout).apply {
                    val title = now?.title ?: context.getString(R.string.widget_nothing_played)
                    setTextViewText(R.id.title, title)
                    setTextViewText(R.id.subtitle, now?.artist ?: "")
                    if (cover != null) setImageViewBitmap(R.id.cover, cover) else setImageViewResource(R.id.cover, R.drawable.widget_no_cover)
                    setContentDescription(R.id.cover, context.getString(R.string.widget_open_player, title))
                    openApp(context, "nowPlaying", 1)?.let { setOnClickPendingIntent(R.id.cover, it) }
                    // Saved as playing, but the app was ended or updated since: nothing plays.
                    val playing = now?.playing == true && PlaybackService.running
                    setImageViewResource(R.id.play, if (playing) R.drawable.widget_pause else R.drawable.widget_play)
                    setContentDescription(R.id.play, context.getString(if (playing) R.string.widget_pause else R.string.widget_play))
                    setOnClickPendingIntent(R.id.play, mediaButton(context, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE))
                    setOnClickPendingIntent(R.id.next, mediaButton(context, KeyEvent.KEYCODE_MEDIA_NEXT))
                    if (layout == R.layout.widget_player_large) setOnClickPendingIntent(R.id.prev, mediaButton(context, KeyEvent.KEYCODE_MEDIA_PREVIOUS))
                }
            }
            manager.updateAppWidget(id, sized(manager, id, views[0], views[1], SizeF(200f, 100f)))
        }
    }

    // --- playlist -----------------------------------------------------------------------------

    const val PLAY = "io.github.mushroommedia.audium.widget.PLAY"

    fun saveChoice(context: Context, widgetId: Int, choice: Choice) {
        prefs(context).edit().putString("playlist.$widgetId", json.writeValueAsString(mapOf(
            "kind" to choice.kind, "id" to choice.id, "name" to choice.name, "cover" to choice.cover,
        ))).apply()
    }

    fun choice(context: Context, widgetId: Int): Choice? = prefs(context).getString("playlist.$widgetId", null)?.let {
        try {
            val n = json.readTree(it)
            Choice(n.path("kind").asText(), n.path("id").asLong(), n.path("name").asText(), n.path("cover").takeIf { c -> c.isTextual }?.asText())
        } catch (e: Exception) {
            null
        }
    }

    fun forget(context: Context, widgetIds: IntArray) {
        val edit = prefs(context).edit()
        widgetIds.forEach { edit.remove("playlist.$it") }
        edit.apply()
    }

    /** Draws the playlist widgets; `message` instead of the name for one that could not play. */
    fun updatePlaylists(context: Context, widgetIds: IntArray, message: String? = null) {
        val manager = AppWidgetManager.getInstance(context)
        for (id in widgetIds) {
            val choice = choice(context, id) ?: continue
            drawCover(context, manager, id, choice.name, message, null, play(context, id), context.getString(R.string.widget_play_playlist, choice.name))
            val server = Store.credentials(context)?.server ?: continue
            io.execute {
                val bmp = Api.bitmap(context, Library.coverUrl(server, choice.cover, 256), 256) ?: return@execute
                main.post { drawCover(context, manager, id, choice.name, message, bmp, play(context, id), context.getString(R.string.widget_play_playlist, choice.name)) }
            }
        }
    }

    private fun play(context: Context, widgetId: Int): PendingIntent {
        val intent = Intent(context, PlaylistWidget::class.java).setAction(PLAY).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
        return PendingIntent.getBroadcast(context, widgetId, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    /** Plays the widget's playlist from the top (shuffled if shuffle is on in the app): its tracks
     * from the server, straight into the playback service. */
    fun playPlaylist(context: Context, widgetId: Int, done: () -> Unit) {
        val choice = choice(context, widgetId) ?: return done()
        io.execute {
            val tracks = try {
                val server = Store.credentials(context)?.server ?: throw ApiException(loggedOut = true)
                Library.tracks(server, Api.get(context, choice.itemsPath()))
            } catch (e: ApiException) {
                main.post {
                    updatePlaylists(context, intArrayOf(widgetId), context.getString(if (e.loggedOut) R.string.widget_logged_out else R.string.widget_offline))
                    done()
                }
                return@execute
            }
            val list = if (Store.shuffle(context)) tracks.shuffled() else tracks
            main.post {
                if (list.isEmpty()) {
                    updatePlaylists(context, intArrayOf(widgetId), context.getString(R.string.widget_empty))
                    return@post done()
                }
                withController(context) { c ->
                    c.setMediaItems(list.map(Track::toMediaItem), 0, 0)
                    c.prepare()
                    c.play()
                    updatePlaylists(context, intArrayOf(widgetId))
                    done()
                }
            }
        }
    }

    private fun withController(context: Context, fn: (MediaController) -> Unit) {
        val token = SessionToken(context, ComponentName(context, PlaybackService::class.java))
        val future = MediaController.Builder(context, token).buildAsync()
        future.addListener({
            val c = try {
                future.get()
            } catch (e: Exception) {
                return@addListener
            }
            fn(c)
            // Let the commands reach the session before letting go of it.
            main.postDelayed({ c.release() }, 2_000)
        }, MoreExecutors.directExecutor())
    }

    // --- album of the day ---------------------------------------------------------------------

    fun updateAlbums(context: Context, widgetIds: IntArray) {
        if (widgetIds.isEmpty()) return
        scheduleMidnight(context)
        io.execute {
            val manager = AppWidgetManager.getInstance(context)
            val result = try {
                Result.success(albumOfToday(context))
            } catch (e: ApiException) {
                Result.failure(e)
            }
            val album = result.getOrNull()
            val server = Store.credentials(context)?.server
            val bmp = album?.let { Api.bitmap(context, Library.coverUrl(server ?: "", it.cover, 600), 400) }
            main.post {
                for (id in widgetIds) {
                    val e = result.exceptionOrNull() as ApiException?
                    when {
                        e != null -> drawCover(context, manager, id, context.getString(R.string.widget_album_name), context.getString(if (e.loggedOut) R.string.widget_logged_out else R.string.widget_offline), null, openApp(context, "/", 3), null)
                        album == null -> drawCover(context, manager, id, context.getString(R.string.widget_album_name), context.getString(R.string.widget_no_album), null, openApp(context, "/", 3), null)
                        else -> drawCover(context, manager, id, album.title, album.artist, bmp, openApp(context, "/albums/${album.id}", 4), context.getString(R.string.widget_open_album, album.title, album.artist))
                    }
                }
            }
        }
    }

    /** Today's album: kept for the day, so all album widgets and redraws show the same one. */
    private fun albumOfToday(context: Context): Album? {
        val day = Library.today()
        val p = prefs(context)
        if (p.getLong("album.day", -1) == day) {
            p.getString("album", null)?.let { s ->
                val n = json.readTree(s)
                return Album(n.path("id").asLong(), n.path("title").asText(), n.path("artist").asText(), n.path("cover").asText())
            }
        }
        val total = Api.get(context, "/api/v1/albums?limit=1").path("total").asInt(0)
        var offset = Library.dailyOffset(day, total)
        var album: Album? = null
        // From the day's place on, the first album that has a cover (a few pages at most).
        for (i in 0 until 5) {
            album = Library.firstWithCover(Api.get(context, "/api/v1/albums?limit=50&offset=$offset")) ?: run {
                offset = (offset + 50).let { if (it >= total) 0 else it }
                null
            }
            if (album != null) break
        }
        if (album != null) {
            p.edit().putLong("album.day", day).putString("album", json.writeValueAsString(mapOf(
                "id" to album.id, "title" to album.title, "artist" to album.artist, "cover" to album.cover,
            ))).apply()
        }
        return album
    }

    /** Next local midnight: a new album of the day (inexact; Android may wait a bit). */
    private fun scheduleMidnight(context: Context) {
        val at = Calendar.getInstance().apply {
            add(Calendar.DAY_OF_YEAR, 1)
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 1)
            set(Calendar.SECOND, 0)
        }.timeInMillis
        val intent = Intent(context, AlbumWidget::class.java).setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids(context, AlbumWidget::class.java))
        val pending = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).set(AlarmManager.RTC, at, pending)
    }

    // --- shared -------------------------------------------------------------------------------

    /** A cover with a line or two below: the playlist and the album widget. */
    private fun drawCover(
        context: Context,
        manager: AppWidgetManager,
        id: Int,
        title: String,
        subtitle: String?,
        cover: Bitmap?,
        click: PendingIntent?,
        description: String?,
    ) {
        val views = listOf(R.layout.widget_cover_small, R.layout.widget_cover_large).map { layout ->
            RemoteViews(context.packageName, layout).apply {
                setTextViewText(R.id.title, title)
                setTextViewText(R.id.subtitle, subtitle ?: "")
                setViewVisibility(R.id.subtitle, if (subtitle.isNullOrEmpty()) View.GONE else View.VISIBLE)
                if (cover != null) setImageViewBitmap(R.id.cover, cover) else setImageViewResource(R.id.cover, R.drawable.widget_no_cover)
                setContentDescription(R.id.root, description ?: listOfNotNull(title, subtitle).joinToString(". "))
                click?.let { setOnClickPendingIntent(R.id.root, it) }
            }
        }
        // From two cells high the cover gets the space above the name.
        manager.updateAppWidget(id, sized(manager, id, views[0], views[1], SizeF(100f, 110f)))
    }
}

/** After an update of the app the launcher shows the widgets' first layout again, empty: all of
 * them are drawn anew. */
class WidgetRefresh : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val manager = AppWidgetManager.getInstance(context)
        Widgets.updatePlayers(context)
        Widgets.updatePlaylists(context, manager.getAppWidgetIds(ComponentName(context, PlaylistWidget::class.java)))
        Widgets.updateAlbums(context, manager.getAppWidgetIds(ComponentName(context, AlbumWidget::class.java)))
    }
}

/** The player: cover, title, artist, back, play/pause, next. */
class PlayerWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = Widgets.updatePlayers(context)
    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: android.os.Bundle) = Widgets.updatePlayers(context)
}

/** A playlist chosen when placing it (PlaylistPicker); a tap plays it. */
class PlaylistWidget : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Widgets.PLAY) {
            val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            val pending = goAsync()
            Widgets.playPlaylist(context.applicationContext, id) { pending.finish() }
            return
        }
        super.onReceive(context, intent)
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = Widgets.updatePlaylists(context, ids)
    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: android.os.Bundle) =
        Widgets.updatePlaylists(context, intArrayOf(id))
    override fun onDeleted(context: Context, ids: IntArray) = Widgets.forget(context, ids)
}

/** An album of the library with a cover, another each day; a tap opens it in the app. */
class AlbumWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = Widgets.updateAlbums(context, ids)
    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: android.os.Bundle) =
        Widgets.updateAlbums(context, intArrayOf(id))
}
