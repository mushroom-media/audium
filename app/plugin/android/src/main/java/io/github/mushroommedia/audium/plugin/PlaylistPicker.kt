package io.github.mushroommedia.audium.plugin

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.graphics.Bitmap
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.ImageView
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.TextView
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** What the picker shows instead of the list, and what its button does. */
data class PickerState(val message: Int, val action: Action?) {
    enum class Action { RETRY, OPEN_APP }

    companion object {
        val LOADING = PickerState(R.string.widget_loading, null)
        val EMPTY = PickerState(R.string.picker_empty, Action.OPEN_APP)

        /** The device has no playlist yet, or no music folder (any more): create one in the app. */
        val EMPTY_DEVICE = PickerState(R.string.picker_empty_device, Action.OPEN_APP)
        val NOT_SET_UP = PickerState(R.string.widget_device_gone, Action.OPEN_APP)

        /** What the picker says for a list of the device's playlists that is empty. */
        fun ofDevice(state: DeviceState) = if (state == DeviceState.NOT_SET_UP) NOT_SET_UP else EMPTY_DEVICE

        /** Logged out: log in in the app. Anything else: the server was not reached, try again. */
        fun of(problem: Problem) = when (problem) {
            Problem.LOGGED_OUT -> PickerState(R.string.widget_logged_out, Action.OPEN_APP)
            Problem.OFFLINE, Problem.GONE -> PickerState(R.string.picker_offline, Action.RETRY)
        }
    }
}

/** What the configuration screen is for: the widget it was opened for. */
object PickerFlow {
    /** The album widget has nothing to choose but the source; the playlist widget its playlist too. */
    fun isAlbum(provider: String?): Boolean = provider == AlbumWidget::class.java.name
}

/** Shown when a playlist or album widget is placed. Both set up (the device and the server): first
 * which of the two ("This device" / "Server"), because the widget keeps its source whatever the app
 * plays from later. For the album that is all (with only one source it does not even show). The
 * playlist widget then asks which playlist, a screen in audium's design: from the server the
 * saved playlists (own, shared and saved mixes) first, then audium's other auto-playlists and
 * mixes, each with its cover (Library.rows); from the device its playlists, read from the app's
 * extract with no connection. */
class PlaylistPicker : Activity() {
    private var widgetId = AppWidgetManager.INVALID_APPWIDGET_ID
    private var source = MusicSource.SERVER
    private val main = Handler(Looper.getMainLooper())
    /** Covers load off the main thread, two at a time, and stay while the picker is open. */
    private val loader: ExecutorService = Executors.newFixedThreadPool(2)
    private val covers = object : LruCache<String, Bitmap>(8 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }
    private lateinit var list: ListView
    private lateinit var state: View
    private lateinit var progress: ProgressBar
    private lateinit var status: TextView
    private lateinit var action: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Leaving without a choice removes the widget again.
        setResult(RESULT_CANCELED)
        widgetId = intent?.extras?.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            ?: AppWidgetManager.INVALID_APPWIDGET_ID
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) return finish()
        val album = PickerFlow.isAlbum(AppWidgetManager.getInstance(this).getAppWidgetInfo(widgetId)?.provider?.className)
        val available = SourceChoice.available(Store.credentials(this) != null, DeviceState.of(LocalLibrary.read(this)) != DeviceState.NOT_SET_UP)
        // An album widget with no choice to make is done before there is anything to see.
        if (album && available.size < 2) return finishAlbum(SourceChoice.only(available) ?: MusicSource.SERVER)
        setTitle(R.string.widget_pick_title)
        setContentView(R.layout.widget_picker)
        list = findViewById(R.id.list)
        state = findViewById(R.id.state)
        progress = findViewById(R.id.progress)
        status = findViewById(R.id.status)
        action = findViewById(R.id.action)
        findViewById<View>(R.id.close).setOnClickListener { finish() }
        val only = SourceChoice.only(available)
        when {
            available.size == 2 -> askSource(available, album)
            // Neither is set up: the server's way shows what to do (log in in the app).
            else -> chosen(only ?: MusicSource.SERVER, album)
        }
    }

    /** The two sources as a list; a tap chooses. */
    private fun askSource(available: List<MusicSource>, album: Boolean) {
        findViewById<TextView>(R.id.heading).setText(R.string.widget_pick_source)
        setTitle(R.string.widget_pick_source)
        state.visibility = View.GONE
        list.visibility = View.VISIBLE
        val rows = Library.sourceRows(available)
        list.adapter = Adapter(rows, null, null)
        list.setOnItemClickListener { _, _, pos, _ -> (rows[pos] as? PickerRow.Source)?.let { chosen(it.source, album) } }
    }

    private fun chosen(picked: MusicSource, album: Boolean) {
        if (album) return finishAlbum(picked)
        source = picked
        findViewById<TextView>(R.id.heading).setText(R.string.widget_pick_title)
        setTitle(R.string.widget_pick_title)
        load()
    }

    /** An album widget only has a source to keep. */
    private fun finishAlbum(picked: MusicSource) {
        Widgets.saveAlbumSource(this, widgetId, picked)
        Widgets.updateAlbums(this, intArrayOf(widgetId))
        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
        finish()
    }

    override fun onDestroy() {
        super.onDestroy()
        loader.shutdownNow()
    }

    private fun load() {
        show(PickerState.LOADING)
        if (source == MusicSource.DEVICE) return loadDevice()
        Thread {
            val result = try {
                Result.success(
                    Library.choices(
                        Api.get(this, "/api/v1/playlists?include=subscriptions"),
                        Api.get(this, "/api/v1/autoplaylists"),
                    )
                )
            } catch (e: ApiException) {
                Result.failure(e)
            }
            main.post { if (!isDestroyed) showResult(result) }
        }.start()
    }

    /** The device's playlists, from the app's extract: no request, so no waiting and no failing. */
    private fun loadDevice() {
        Thread {
            val extract = LocalLibrary.read(this)
            val choices = extract?.let { LocalLibrary.choices(it) }.orEmpty()
            main.post {
                if (isDestroyed) return@post
                if (choices.isEmpty()) return@post show(PickerState.ofDevice(DeviceState.of(extract)))
                // One list, no headings: they would say "saved" and "more" of the server's playlists.
                showRows(choices.map { PickerRow.Item(it) }, extract?.covers)
            }
        }.start()
    }

    private fun showResult(result: Result<List<Choice>>) {
        val choices = result.getOrElse { e -> return show(PickerState.of((e as ApiException).problem)) }
        if (choices.isEmpty()) return show(PickerState.EMPTY)
        showRows(Library.rows(choices), null)
    }

    private fun showRows(rows: List<PickerRow>, covers: String?) {
        state.visibility = View.GONE
        list.visibility = View.VISIBLE
        list.adapter = Adapter(rows, Store.credentials(this)?.server, covers)
        list.setOnItemClickListener { _, _, pos, _ -> (rows[pos] as? PickerRow.Item)?.let { pick(it.choice) } }
    }

    private fun show(s: PickerState) {
        list.visibility = View.GONE
        state.visibility = View.VISIBLE
        progress.visibility = if (s == PickerState.LOADING) View.VISIBLE else View.GONE
        status.setText(s.message)
        action.visibility = if (s.action == null) View.GONE else View.VISIBLE
        when (s.action) {
            PickerState.Action.RETRY -> {
                action.setText(R.string.picker_retry)
                action.setOnClickListener { load() }
            }
            PickerState.Action.OPEN_APP -> {
                action.setText(R.string.widget_open_app)
                action.setOnClickListener {
                    packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it) }
                    finish()
                }
            }
            null -> action.setOnClickListener(null)
        }
    }

    private fun pick(choice: Choice) {
        Widgets.saveChoice(this, widgetId, choice)
        Widgets.updatePlaylists(this, intArrayOf(widgetId))
        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
        finish()
    }

    /** Shows the cover in `view` once loaded, if the row still shows that playlist: a built-in
     * design from the device, an image from the server. */
    private fun cover(view: ImageView, source: CoverSource) {
        val key = when (source) {
            is CoverSource.Preset -> "preset:${source.number}"
            is CoverSource.Image -> source.url
            CoverSource.None -> null
        }
        view.tag = key
        val cached = key?.let { covers.get(it) }
        if (cached != null) return view.setImageBitmap(cached)
        view.setImageResource(R.drawable.widget_no_cover)
        if (key == null || loader.isShutdown) return
        val px = (48 * resources.displayMetrics.density).toInt()
        loader.execute {
            val bmp = when (source) {
                is CoverSource.Preset -> PresetCovers.bitmap(this, source.number, px)
                is CoverSource.Image -> Api.bitmap(this, source.url, px)
                CoverSource.None -> null
            } ?: return@execute
            main.post {
                covers.put(key, bmp)
                if (view.tag == key) view.setImageBitmap(bmp)
            }
        }
    }

    private inner class Adapter(private val rows: List<PickerRow>, private val server: String?, private val covers: String?) : BaseAdapter() {
        override fun getCount() = rows.size
        override fun getItem(position: Int) = rows[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getViewTypeCount() = 2
        override fun getItemViewType(position: Int) = if (rows[position] is PickerRow.Header) 0 else 1
        override fun areAllItemsEnabled() = false
        override fun isEnabled(position: Int) = rows[position] !is PickerRow.Header

        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View = when (val row = rows[position]) {
            is PickerRow.Header -> {
                val view = (convertView ?: layoutInflater.inflate(R.layout.widget_picker_header, parent, false)) as TextView
                view.setText(if (row.section == Section.SAVED) R.string.picker_saved else R.string.picker_more)
                view
            }
            is PickerRow.Source -> {
                val view = convertView ?: layoutInflater.inflate(R.layout.widget_picker_row, parent, false).also {
                    it.findViewById<View>(R.id.cover).clipToOutline = true
                }
                val (name, hint) = if (row.source == MusicSource.DEVICE) R.string.source_device to R.string.source_device_hint else R.string.source_server to R.string.source_server_hint
                view.findViewById<TextView>(R.id.title).setText(name)
                view.findViewById<TextView>(R.id.subtitle).setText(hint)
                view.contentDescription = getString(R.string.picker_row, getString(name), getString(hint))
                view.findViewById<ImageView>(R.id.cover).also {
                    it.tag = null
                    it.setImageResource(R.drawable.widget_no_cover)
                }
                view
            }
            is PickerRow.Item -> {
                val view = convertView ?: layoutInflater.inflate(R.layout.widget_picker_row, parent, false).also {
                    it.findViewById<View>(R.id.cover).clipToOutline = true
                }
                val c = row.choice
                val owner = when (val by = c.by) {
                    Owner.You -> getString(R.string.picker_by_you)
                    is Owner.Other -> getString(R.string.picker_by, by.name)
                    Owner.Audium -> getString(R.string.picker_audium)
                    Owner.Device -> getString(R.string.source_device)
                }
                view.findViewById<TextView>(R.id.title).text = c.name
                view.findViewById<TextView>(R.id.subtitle).text = owner
                view.contentDescription = getString(R.string.picker_row, c.name, owner)
                cover(view.findViewById(R.id.cover), Library.coverOf(server, c, 256, covers))
                view
            }
        }
    }
}
