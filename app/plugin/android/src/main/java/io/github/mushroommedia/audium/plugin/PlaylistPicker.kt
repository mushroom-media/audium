package io.github.mushroommedia.audium.plugin

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.ListView
import android.widget.TextView

/** Shown when a playlist widget is placed: which playlist it plays. The user's playlists, saved
 * auto-playlists and mixes, and the server's auto-playlists and mixes (Library.choices). */
class PlaylistPicker : Activity() {
    private var widgetId = AppWidgetManager.INVALID_APPWIDGET_ID
    private val main = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Leaving without a choice removes the widget again.
        setResult(RESULT_CANCELED)
        widgetId = intent?.extras?.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            ?: AppWidgetManager.INVALID_APPWIDGET_ID
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) return finish()
        setTitle(R.string.widget_pick_title)
        setContentView(R.layout.widget_picker)
        val status = findViewById<TextView>(R.id.status)
        val list = findViewById<ListView>(R.id.list)
        status.setText(R.string.widget_loading)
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
            main.post { show(result, status, list) }
        }.start()
    }

    private fun show(result: Result<List<Choice>>, status: TextView, list: ListView) {
        val choices = result.getOrElse { e ->
            status.setText(if ((e as ApiException).problem == Problem.LOGGED_OUT) R.string.widget_logged_out else R.string.widget_offline)
            return
        }
        if (choices.isEmpty()) return status.setText(R.string.widget_empty)
        status.visibility = View.GONE
        list.adapter = Adapter(choices)
        list.setOnItemClickListener { _, _, pos, _ -> pick(choices[pos]) }
    }

    private fun pick(choice: Choice) {
        Widgets.saveChoice(this, widgetId, choice)
        Widgets.updatePlaylists(this, intArrayOf(widgetId))
        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
        finish()
    }

    private inner class Adapter(private val items: List<Choice>) : BaseAdapter() {
        override fun getCount() = items.size
        override fun getItem(position: Int) = items[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val view = convertView ?: layoutInflater.inflate(R.layout.widget_picker_row, parent, false)
            val c = items[position]
            view.findViewById<TextView>(R.id.title).text = c.name
            view.findViewById<TextView>(R.id.subtitle).setText(
                when (c.kind) {
                    "playlist" -> R.string.widget_kind_playlist
                    "subscription" -> R.string.widget_kind_saved
                    else -> R.string.widget_kind_auto
                }
            )
            return view
        }
    }
}
