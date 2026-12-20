package io.github.mushroommedia.audium.plugin

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.os.Build
import android.os.Bundle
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
import java.util.concurrent.atomic.AtomicInteger

/**
 * The three home screen widgets: the player, a playlist that plays at a tap, and an album of the
 * day. They draw with RemoteViews (no WebView out there) in a layout for each size (WidgetSizes),
 * light or dark with the system. Nothing polls the server: the player widget is updated by the playback
 * service, the album once a day, the playlist when placed, at every redraw and when the app opens (it asks
 * the server for the playlist's name and cover then). Work that reaches the server runs off
 * the main thread while the broadcast that asked for it is kept alive (goAsync), and every
 * failure ends in a message on the widget, never in a crash.
 *
 * A playlist or album widget has the source it was placed with (MusicSource): the server, or the
 * music on the device. A device widget reads the app's extract of the library (LocalLibrary) and
 * the music files; it makes no connection at all, so it works with no server and no network.
 */
object Widgets {
    const val OPEN = "audium.open" // extra of the app's launch intent: where to go (AudiumPlugin)
    private const val PREFS = "audium.widgets"
    private val json = ObjectMapper()
    /** Covers and the album of the day. */
    private val io = Executors.newSingleThreadExecutor()
    /** A tap on a playlist: not behind cover downloads, the broadcast has only seconds. */
    private val tap = Executors.newSingleThreadExecutor()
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

    /** A layout for each size of `sizes` (WidgetSizes); from Android 12 on the launcher picks while
     * resizing, before that the widget's size when it is drawn decides. */
    private fun sized(manager: AppWidgetManager, id: Int, sizes: List<Sized<RemoteViews>>, unknown: RemoteViews): RemoteViews {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return RemoteViews(sizes.associate { SizeF(it.width, it.height) to it.layout })
        }
        val opts = manager.getAppWidgetOptions(id)
        return WidgetSizes.pick(
            opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH).toFloat(),
            opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT).toFloat(),
            sizes,
            unknown,
        )
    }

    fun ids(context: Context, cls: Class<*>): IntArray =
        AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, cls))

    private fun message(context: Context, problem: Problem, gone: Int = R.string.widget_offline): String =
        context.getString(
            when (problem) {
                Problem.LOGGED_OUT -> R.string.widget_logged_out
                Problem.OFFLINE -> R.string.widget_offline
                Problem.GONE -> gone
            }
        )

    /** Calls `done` once all of `parts` have called theirs. */
    private fun all(parts: Int, done: () -> Unit): () -> Unit {
        if (parts <= 0) {
            done()
            return {}
        }
        val left = AtomicInteger(parts)
        return { if (left.decrementAndGet() == 0) done() }
    }

    /** Logged in or out in the app: all widgets are drawn anew; logged out, they forget what they
     * knew of the account (chosen playlists, the album, the last track). */
    fun credentialsChanged(context: Context, loggedOut: Boolean) {
        val app = context.applicationContext
        if (loggedOut) {
            // Only what came from the server: the music of the device is still there.
            val p = prefs(app)
            val edit = p.edit()
            Library.forgottenAtLogout(p.all).forEach { edit.remove(it) }
            edit.apply()
            art.forget()
        }
        main.post { updateAll(app) {} }
    }

    /** The device's library changed (a playlist, a cover, the folders, a scan): the widgets of the
     * device are drawn anew from the app's extract. */
    fun localChanged(context: Context) {
        val app = context.applicationContext
        updateAll(app) {}
    }

    fun updateAll(context: Context, done: () -> Unit) {
        val playlists = ids(context, PlaylistWidget::class.java)
        val albums = ids(context, AlbumWidget::class.java)
        val part = all(2, done)
        updatePlayers(context)
        updatePlaylists(context, playlists, done = part)
        updateAlbums(context, albums, part)
    }

    // --- player -------------------------------------------------------------------------------

    class NowPlaying(var title: String = "", var artist: String = "", var art: String? = null, var playing: Boolean = false)

    /** The last cover, with the address it came from; a failed load is tried again later (Art.kt). */
    private val art = ArtMemory<Bitmap>()

    private fun nowPlaying(context: Context): NowPlaying? = prefs(context).getString("player", null)?.let {
        try {
            json.readValue(it, NowPlaying::class.java)
        } catch (e: Exception) {
            null
        }
    }

    /** What the player widget shows: the playback service calls this when the track or play state
     * changes; the last track stays after the end. */
    fun playerChanged(context: Context, player: Player) {
        val meta = player.mediaMetadata
        val title = meta.title?.toString() ?: return
        val app = context.applicationContext
        val now = NowPlaying(title, meta.artist?.toString() ?: "", meta.artworkUri?.toString(), player.isPlaying)
        prefs(app).edit().putString("player", json.writeValueAsString(now)).apply()
        updatePlayers(app)
    }

    /** Draws the player widgets now, with the cover once it is loaded (only if it still belongs
     * to the track by then). */
    fun updatePlayers(context: Context) {
        val app = context.applicationContext
        if (ids(app, PlayerWidget::class.java).isEmpty()) return
        val now = nowPlaying(app)
        val url = now?.art
        if (url == null) return drawPlayer(app, now, null)
        when (art.step(url, System.currentTimeMillis())) {
            ArtMemory.Step.USE -> drawPlayer(app, now, art.cover(url))
            ArtMemory.Step.WAIT -> drawPlayer(app, now, null)
            ArtMemory.Step.LOAD -> {
                drawPlayer(app, now, null)
                io.execute {
                    val bmp = Api.bitmap(app, url, 300)
                    main.post {
                        art.loaded(url, bmp, System.currentTimeMillis())
                        val current = nowPlaying(app)
                        if (current?.art == url) drawPlayer(app, current, bmp)
                    }
                }
            }
        }
    }

    private fun drawPlayer(context: Context, now: NowPlaying?, cover: Bitmap?) {
        val manager = AppWidgetManager.getInstance(context)
        for (id in ids(context, PlayerWidget::class.java)) {
            val views = WidgetSizes.PLAYER.map { size ->
                size.with(RemoteViews(context.packageName, size.layout).apply {
                    val title = now?.title ?: context.getString(R.string.widget_nothing_played)
                    setTextViewText(R.id.title, title)
                    setTextViewText(R.id.subtitle, now?.artist ?: "")
                    // Nothing played yet: the one line of text sits in the middle, not above an empty one.
                    setViewVisibility(R.id.subtitle, if (PlayerTaps.showSubtitle(now)) View.VISIBLE else View.GONE)
                    setViewVisibility(R.id.prev, if (PlayerTaps.showPrevious(now)) View.VISIBLE else View.GONE)
                    if (cover != null) setImageViewBitmap(R.id.cover, cover) else setImageViewResource(R.id.cover, R.drawable.widget_no_cover)
                    val (label, track) = PlayerTaps.label(now)
                    setContentDescription(R.id.root, if (track == null) context.getString(label) else context.getString(label, track))
                    for ((view, tap) in PlayerTaps.of(now)) {
                        val intent = when (tap) {
                            is Tap.Open -> openApp(context, tap.path, 1)
                            is Tap.Key -> mediaButton(context, tap.keyCode)
                        }
                        intent?.let { setOnClickPendingIntent(view, it) }
                    }
                    // Saved as playing, but the app was ended or updated since: nothing plays.
                    val playing = now?.playing == true && PlaybackService.running
                    setImageViewResource(R.id.play, if (playing) R.drawable.widget_pause else R.drawable.widget_play)
                    setContentDescription(R.id.play, context.getString(if (playing) R.string.widget_pause else R.string.widget_play))
                })
            }
            manager.updateAppWidget(id, sized(manager, id, views, views[0].layout))
        }
    }

    // --- playlist -----------------------------------------------------------------------------

    const val PLAY = "io.github.mushroommedia.audium.widget.PLAY"

    fun saveChoice(context: Context, widgetId: Int, choice: Choice) {
        prefs(context).edit().putString("playlist.$widgetId", Library.encodeChoice(choice)).apply()
    }

    fun choice(context: Context, widgetId: Int): Choice? =
        prefs(context).getString("playlist.$widgetId", null)?.let { Library.decodeChoice(it) }

    fun forget(context: Context, widgetIds: IntArray) {
        val edit = prefs(context).edit()
        widgetIds.forEach { edit.remove("playlist.$it").remove("albumsrc.$it") }
        edit.apply()
    }

    fun saveAlbumSource(context: Context, widgetId: Int, source: MusicSource) {
        prefs(context).edit().putString("albumsrc.$widgetId", source.code).apply()
    }

    /** The source an album widget was placed with. One placed before there were two sources, or
     * with nothing chosen: the only source that is set up, else the server. */
    fun albumSource(context: Context, widgetId: Int): MusicSource =
        SourceChoice.forAlbum(prefs(context).getString("albumsrc.$widgetId", null), Store.credentials(context) != null, DeviceState.of(LocalLibrary.read(context)) != DeviceState.NOT_SET_UP)

    /** Draws the playlist widgets; `message` below the name of one that could not play. */
    fun updatePlaylists(context: Context, widgetIds: IntArray, message: String? = null, done: () -> Unit = {}) {
        val app = context.applicationContext
        val manager = AppWidgetManager.getInstance(app)
        val server = Store.credentials(app)?.server
        val local = LocalLibrary.read(app)
        val drawn = all(widgetIds.size, done)
        // One request for all server widgets of this redraw, off the main thread, and only if one needs it.
        val withAutos = widgetIds.any { choice(app, it)?.kind == "auto" }
        val served = lazy { servedChoices(app, withAutos) }
        for (id in widgetIds) {
            val kept = choice(app, id)
            if (kept == null) {
                // Chosen before a logout, or never: a tap opens the app.
                val none = if (server == null && DeviceState.of(local) == DeviceState.READY) R.string.widget_choose_again else R.string.widget_logged_out
                drawCover(app, manager, id, app.getString(R.string.widget_playlist_name), app.getString(none), null, openApp(app, "/", 2), null)
                drawn()
                continue
            }
            // A playlist of the device as it is now (renamed, a new cover), or gone from it.
            val current = if (kept.source == MusicSource.DEVICE) local?.playlist(kept.id) else null
            if (kept.source == MusicSource.DEVICE && current == null) {
                drawCover(app, manager, id, kept.name, app.getString(DeviceState.problem(DeviceState.of(local), found = false)), null, openApp(app, "/", 2), null)
                drawn()
                continue
            }
            val choice = current?.let { kept.copy(name = it.name, cover = it.cover, preset = it.preset) } ?: kept
            // Kept as it is now, so the next redraw starts from it (the server's changes follow below).
            if (choice != kept) saveChoice(app, id, choice)
            val description = app.getString(R.string.widget_play_playlist, choice.name)
            drawCover(app, manager, id, choice.name, message, null, play(app, id), description)
            // A line about a failed tap stays as it is; else the server says what the playlist looks like now.
            val refresh = kept.source == MusicSource.SERVER && message == null && server != null
            if (Library.coverOf(server, choice, 256, local?.covers) == CoverSource.None && !refresh) {
                drawn()
                continue
            }
            io.execute {
                val shown = if (refresh) served.value?.let { Library.refreshed(choice, it) } ?: choice else choice
                val bmp = when (val cover = Library.coverOf(server, shown, 256, local?.covers)) {
                    is CoverSource.Preset -> PresetCovers.bitmap(app, cover.number, 256)
                    is CoverSource.Image -> Api.bitmap(app, cover.url, 256)
                    CoverSource.None -> null
                }
                main.post {
                    if (shown != choice && choice(app, id) != null) saveChoice(app, id, shown)
                    if (bmp != null || shown != choice) {
                        drawCover(app, manager, id, shown.name, message, bmp, play(app, id), app.getString(R.string.widget_play_playlist, shown.name))
                    }
                    drawn()
                }
            }
        }
    }

    /** The server's playlists as the picker lists them (with the auto-playlists if `withAutos`);
     * null when the server cannot be reached: the widget keeps what it knows. Off the main thread. */
    private fun servedChoices(app: Context, withAutos: Boolean): List<Choice>? = try {
        Library.choices(
            Api.get(app, "/api/v1/playlists?include=subscriptions"),
            if (withAutos) Api.get(app, "/api/v1/autoplaylists") else json.createArrayNode(),
        )
    } catch (e: ApiException) {
        null
    }

    private fun play(context: Context, widgetId: Int): PendingIntent {
        val intent = Intent(context, PlaylistWidget::class.java).setAction(PLAY).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
        return PendingIntent.getBroadcast(context, widgetId, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    /** Plays the widget's playlist from the top (shuffled if shuffle is on in the app): its tracks
     * from the server, straight into the playback service. `done` is called in every case. */
    fun playPlaylist(context: Context, widgetId: Int, done: () -> Unit) {
        val app = context.applicationContext
        val choice = choice(app, widgetId) ?: return done()
        if (choice.source == MusicSource.DEVICE) return playDevice(app, widgetId, choice, done)
        tap.execute {
            val tracks = try {
                val server = Store.credentials(app)?.server ?: throw ApiException(Problem.LOGGED_OUT)
                Library.tracks(server, Api.get(app, choice.itemsPath()))
            } catch (e: ApiException) {
                val text = message(app, e.problem, gone = R.string.widget_playlist_gone)
                main.post { updatePlaylists(app, intArrayOf(widgetId), text, done) }
                return@execute
            }
            main.post { startPlaying(app, widgetId, tracks, done) }
        }
    }

    /** Plays a playlist of the device: its files, from the app's extract, with no connection. A
     * playlist that is gone, a library with nothing in it or files that are not there (a memory
     * card taken out) end in a line on the widget. */
    private fun playDevice(app: Context, widgetId: Int, choice: Choice, done: () -> Unit) {
        tap.execute {
            val plan = LocalLibrary.plan(LocalLibrary.read(app), choice.id) { java.io.File(it).isFile }
            main.post {
                when (plan) {
                    is PlayPlan.Tracks -> startPlaying(app, widgetId, plan.tracks, done)
                    is PlayPlan.Problem -> updatePlaylists(app, intArrayOf(widgetId), app.getString(plan.message), done)
                }
            }
        }
    }

    /** Hands the tracks to the playback service (shuffled if shuffle is on in the app) and plays. */
    private fun startPlaying(app: Context, widgetId: Int, tracks: List<Track>, done: () -> Unit) {
        val list = if (Store.shuffle(app)) tracks.shuffled() else tracks
        if (list.isEmpty()) return updatePlaylists(app, intArrayOf(widgetId), app.getString(R.string.widget_empty), done)
        withController(app, failed = {
            updatePlaylists(app, intArrayOf(widgetId), app.getString(R.string.widget_offline), done)
        }) { c ->
            c.setMediaItems(list.map(Track::toMediaItem), 0, 0)
            c.prepare()
            c.play()
            updatePlaylists(app, intArrayOf(widgetId), done = done)
        }
    }

    private fun withController(context: Context, failed: () -> Unit, fn: (MediaController) -> Unit) {
        val token = SessionToken(context, ComponentName(context, PlaybackService::class.java))
        val future = MediaController.Builder(context, token).buildAsync()
        future.addListener({
            val c = try {
                future.get()
            } catch (e: Exception) {
                return@addListener failed()
            }
            fn(c)
            // Let the commands reach the session before letting go of it.
            main.postDelayed({ c.release() }, 2_000)
        }, MoreExecutors.directExecutor())
    }

    // --- album of the day ---------------------------------------------------------------------

    fun updateAlbums(context: Context, widgetIds: IntArray, done: () -> Unit = {}) {
        val app = context.applicationContext
        if (widgetIds.isEmpty()) return done()
        scheduleMidnight(app)
        val sources = widgetIds.associateWith { albumSource(app, it) }
        io.execute {
            val manager = AppWidgetManager.getInstance(app)
            // Only what a widget needs: with the device as the only source nothing goes to a server.
            val fromServer = if (MusicSource.SERVER in sources.values) {
                try {
                    Result.success(albumOfToday(app))
                } catch (e: ApiException) {
                    // Out of reach (the phone just woke up, say): yesterday's album rather than nothing.
                    cachedAlbum(app)?.let { Result.success(it) } ?: Result.failure(e)
                }
            } else null
            val album = fromServer?.getOrNull()
            val server = Store.credentials(app)?.server
            val bmp = if (album != null && server != null) Api.bitmap(app, Library.coverUrl(server, album.cover, 600), 400) else null
            val fromDevice = if (MusicSource.DEVICE in sources.values) deviceAlbum(app) else null
            main.post {
                for (id in widgetIds) {
                    val name = app.getString(R.string.widget_album_name)
                    if (sources[id] == MusicSource.DEVICE) {
                        val d = fromDevice!!
                        when {
                            d.album == null -> drawCover(app, manager, id, name, app.getString(d.message), null, openApp(app, "/", 3), null)
                            else -> drawCover(app, manager, id, d.album.title, d.album.artist, d.cover, openApp(app, "/albums/${d.album.id}?${WidgetOpen.SOURCE}=device", 5), app.getString(R.string.widget_open_album, d.album.title, d.album.artist))
                        }
                        continue
                    }
                    val e = fromServer?.exceptionOrNull() as ApiException?
                    when {
                        // A tap tries again.
                        e != null -> drawCover(app, manager, id, name, message(app, e.problem), null, retryAlbums(app), null)
                        album == null -> drawCover(app, manager, id, name, app.getString(R.string.widget_no_album), null, openApp(app, "/", 3), null)
                        else -> drawCover(app, manager, id, album.title, album.artist, bmp, openApp(app, "/albums/${album.id}?${WidgetOpen.SOURCE}=server", 4), app.getString(R.string.widget_open_album, album.title, album.artist))
                    }
                }
                done()
            }
        }
    }

    /** What an album widget of the device shows: the album with its cover, or what is missing. */
    private class DeviceAlbum(val album: Album?, val cover: Bitmap?, val message: Int)

    /** Today's album of the device: the same all day (kept, so a library that grows meanwhile does
     * not change it). Reads the app's extract and the cover file; no connection. */
    private fun deviceAlbum(context: Context): DeviceAlbum {
        val extract = LocalLibrary.read(context)
        val state = DeviceState.of(extract)
        if (state != DeviceState.READY || extract == null) return DeviceAlbum(null, null, DeviceState.problem(state, found = true))
        val day = Library.today()
        val p = prefs(context)
        val keep = p.getLong("album.device.id", -1).takeIf { p.getLong("album.device.day", -1) == day && it >= 0 }
        val album = LocalLibrary.albumOfDay(extract, day, keep) ?: return DeviceAlbum(null, null, R.string.widget_no_album)
        p.edit().putLong("album.device.day", day).putLong("album.device.id", album.id).apply()
        return DeviceAlbum(album, Api.bitmap(context, LocalLibrary.coverUrl(extract.covers, album.cover, 600), 400), R.string.widget_no_album)
    }

    private fun retryAlbums(context: Context): PendingIntent {
        val intent = Intent(context, AlbumWidget::class.java).setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids(context, AlbumWidget::class.java))
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun cachedAlbum(context: Context): Album? = prefs(context).getString("album", null)?.let { s ->
        try {
            val n = json.readTree(s)
            Album(n.path("id").asLong(), n.path("title").asText(), n.path("artist").asText(), n.path("cover").asText())
        } catch (e: Exception) {
            null
        }
    }

    /** Today's album: kept for the day, so all album widgets and redraws show the same one. */
    private fun albumOfToday(context: Context): Album? {
        val day = Library.today()
        val p = prefs(context)
        if (p.getLong("album.day", -1) == day) cachedAlbum(context)?.let { return it }
        val total = Api.get(context, "/api/v1/albums?limit=1").path("total").asInt(0)
        var offset = Library.dailyOffset(day, total)
        var album: Album? = null
        // From the day's place on, the first album that has a cover (a few pages at most).
        for (i in 0 until 5) {
            album = Library.firstWithCover(Api.get(context, "/api/v1/albums?limit=50&offset=$offset"))
            if (album != null) break
            offset = (offset + 50).let { if (it >= total) 0 else it }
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
        (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).set(AlarmManager.RTC, at, retryAlbums(context))
    }

    // --- shared -------------------------------------------------------------------------------

    /** A cover with a line or two beside or below it: the playlist and the album widget. At one
     * cell (WidgetSizes.COVER) only the cover, with round corners; TalkBack reads the same label. */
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
        val label = listOfNotNull(description ?: title, subtitle.takeIf { description == null }).joinToString(". ")
        val rounded = cover?.let { roundCorners(it) }
        val views = WidgetSizes.COVER.map { size ->
            size.with(RemoteViews(context.packageName, size.layout).apply {
                if (size.layout == R.layout.widget_cover_only) {
                    if (rounded != null) setImageViewBitmap(R.id.cover, rounded) else setImageViewResource(R.id.cover, R.drawable.widget_no_cover)
                } else {
                    setTextViewText(R.id.title, title)
                    setTextViewText(R.id.subtitle, subtitle ?: "")
                    setViewVisibility(R.id.subtitle, if (subtitle.isNullOrEmpty()) View.GONE else View.VISIBLE)
                    if (cover != null) setImageViewBitmap(R.id.cover, cover) else setImageViewResource(R.id.cover, R.drawable.widget_no_cover)
                }
                setContentDescription(R.id.root, label)
                click?.let { setOnClickPendingIntent(R.id.root, it) }
            })
        }
        manager.updateAppWidget(id, sized(manager, id, views, views[1].layout))
    }

    /** The cover with round corners, as the placeholder has them (a widget of one cell has no
     * frame around the cover that would round it). */
    private fun roundCorners(bmp: Bitmap): Bitmap {
        val out = Bitmap.createBitmap(bmp.width, bmp.height, Bitmap.Config.ARGB_8888)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = BitmapShader(bmp, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP) }
        val radius = minOf(bmp.width, bmp.height) * WidgetSizes.CORNER
        Canvas(out).drawRoundRect(RectF(0f, 0f, bmp.width.toFloat(), bmp.height.toFloat()), radius, radius, paint)
        return out
    }
}

/** A widget layout (or what is drawn with it) for a size in dp and up. */
data class Sized<T>(val width: Float, val height: Float, val layout: T) {
    fun <U> with(value: U) = Sized(width, height, value)
}

/** Which layout a widget shows at which size. Pure, for tests. */
object WidgetSizes {
    /** Playlist and album: one cell (under two cells wide) only the cover; then the cover beside
     * the name; from two cells high the cover above the name. One cell is about 57 to 100 dp,
     * depending on the launcher; two cells 110 dp and more. */
    val COVER = listOf(
        Sized(40f, 40f, R.layout.widget_cover_only),
        Sized(110f, 40f, R.layout.widget_cover_small),
        Sized(110f, 110f, R.layout.widget_cover_large),
    )

    val PLAYER = listOf(
        Sized(60f, 40f, R.layout.widget_player_small),
        Sized(200f, 100f, R.layout.widget_player_large),
    )

    /** Corner radius of the cover alone, as part of its width (like the 12 dp of the placeholder). */
    const val CORNER = 0.12f

    /** The layout for a widget of `width` x `height` dp, as Android picks from a map of sizes
     * since Android 12: the largest that fits, else the smallest. `unknown` when the size is not
     * known yet (0: older launchers before the first resize). */
    fun <T> pick(width: Float, height: Float, sizes: List<Sized<T>>, unknown: T): T {
        if (width <= 0f || height <= 0f) return unknown
        val fits = sizes.filter { it.width <= width && it.height <= height }
        return (fits.maxByOrNull { it.width * it.height } ?: sizes.minByOrNull { it.width * it.height }!!).layout
    }
}

/** What a tap on a part of a widget does: open the app at a path, or press a media key. */
sealed class Tap {
    data class Open(val path: String) : Tap()
    data class Key(val keyCode: Int) : Tap()
}

/** The player widget's taps and its name for TalkBack, by what was played last. */
object PlayerTaps {
    /** A tap anywhere on the widget opens the app: at Now Playing when a track is loaded (playing
     * or paused), else at the start page. Cover, title and artist have no tap of their own, so a
     * tap on them reaches the root; the buttons keep theirs, they come first. */
    fun of(now: Widgets.NowPlaying?): Map<Int, Tap> = mapOf(
        R.id.root to Tap.Open(if (now != null) "nowPlaying" else "/"),
        R.id.prev to Tap.Key(KeyEvent.KEYCODE_MEDIA_PREVIOUS),
        R.id.play to Tap.Key(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE),
        R.id.next to Tap.Key(KeyEvent.KEYCODE_MEDIA_NEXT),
    )

    /** "Previous" only where there is a track to go back from. */
    fun showPrevious(now: Widgets.NowPlaying?): Boolean = now != null

    /** The artist line only when there is an artist; else the title alone is centered. */
    fun showSubtitle(now: Widgets.NowPlaying?): Boolean = !now?.artist.isNullOrEmpty()

    /** The string that names what a tap opens, and the track's title it takes (if any). */
    fun label(now: Widgets.NowPlaying?): Pair<Int, String?> =
        if (now != null) R.string.widget_open_player to now.title else R.string.widget_open_app to null
}

/** After an update of the app the launcher shows the widgets' first layout again, empty: all of
 * them are drawn anew. */
class WidgetRefresh : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val pending = goAsync()
        Widgets.updateAll(context.applicationContext) { pending.finish() }
    }
}

/** The player: cover, title, artist, back, play/pause, next. */
class PlayerWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = Widgets.updatePlayers(context)
    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = Widgets.updatePlayers(context)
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

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val pending = goAsync()
        Widgets.updatePlaylists(context, ids) { pending.finish() }
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) =
        Widgets.updatePlaylists(context, intArrayOf(id))

    override fun onDeleted(context: Context, ids: IntArray) = Widgets.forget(context, ids)
}

/** An album of the library with a cover, another each day; a tap opens it in the app. */
class AlbumWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val pending = goAsync()
        Widgets.updateAlbums(context, ids) { pending.finish() }
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) =
        Widgets.updateAlbums(context, intArrayOf(id))

    override fun onDeleted(context: Context, ids: IntArray) = Widgets.forget(context, ids)
}
