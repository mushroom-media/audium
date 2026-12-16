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

        /** Logged out: log in in the app. Anything else: the server was not reached, try again. */
        fun of(problem: Problem) = when (problem) {
            Problem.LOGGED_OUT -> PickerState(R.string.widget_logged_out, Action.OPEN_APP)
            Problem.OFFLINE, Problem.GONE -> PickerState(R.string.picker_offline, Action.RETRY)
        }
    }
}

/** Shown when a playlist widget is placed: which playlist it plays. A screen in audium's design:
 * the saved playlists (own, shared and saved mixes) first, then audium's other auto-playlists and
 * mixes, each with its cover (Library.rows). */
class PlaylistPicker : Activity() {
    private var widgetId = AppWidgetManager.INVALID_APPWIDGET_ID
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
        setTitle(R.string.widget_pick_title)
        setContentView(R.layout.widget_picker)
        list = findViewById(R.id.list)
        state = findViewById(R.id.state)
        progress = findViewById(R.id.progress)
        status = findViewById(R.id.status)
        action = findViewById(R.id.action)
        findViewById<View>(R.id.close).setOnClickListener { finish() }
        load()
    }

    override fun onDestroy() {
        super.onDestroy()
        loader.shutdownNow()
    }

    private fun load() {
        show(PickerState.LOADING)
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

    private fun showResult(result: Result<List<Choice>>) {
        val choices = result.getOrElse { e -> return show(PickerState.of((e as ApiException).problem)) }
        if (choices.isEmpty()) return show(PickerState.EMPTY)
        state.visibility = View.GONE
        list.visibility = View.VISIBLE
        val rows = Library.rows(choices)
        list.adapter = Adapter(rows, Store.credentials(this)?.server)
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

    private inner class Adapter(private val rows: List<PickerRow>, private val server: String?) : BaseAdapter() {
        override fun getCount() = rows.size
        override fun getItem(position: Int) = rows[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getViewTypeCount() = 2
        override fun getItemViewType(position: Int) = if (rows[position] is PickerRow.Header) 0 else 1
        override fun areAllItemsEnabled() = false
        override fun isEnabled(position: Int) = rows[position] is PickerRow.Item

        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View = when (val row = rows[position]) {
            is PickerRow.Header -> {
                val view = (convertView ?: layoutInflater.inflate(R.layout.widget_picker_header, parent, false)) as TextView
                view.setText(if (row.section == Section.SAVED) R.string.picker_saved else R.string.picker_more)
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
                }
                view.findViewById<TextView>(R.id.title).text = c.name
                view.findViewById<TextView>(R.id.subtitle).text = owner
                view.contentDescription = getString(R.string.picker_row, c.name, owner)
                cover(view.findViewById(R.id.cover), Library.coverOf(server, c, 256))
                view
            }
        }
    }
}
