package io.github.mushroommedia.audium

import org.json.JSONObject

// What the page's player reported last (frontend/src/lib/nativeMedia.ts): the track, whether it
// plays, and where. Plain Kotlin without Android classes, so the rules below run as unit tests.

enum class PlayState { NONE, PLAYING, PAUSED }

/** One message of the page, as nativeMedia.ts sends it. */
sealed class PlayerMessage {
  data class Metadata(val title: String, val artist: String, val album: String, val artwork: String?) : PlayerMessage()
  data class Position(val durationMs: Long, val positionMs: Long) : PlayerMessage()
  data class State(val state: PlayState) : PlayerMessage()

  companion object {
    /** Null for a message this app version does not know: a newer page must not crash it. */
    fun parse(json: String): PlayerMessage? {
      val o = try {
        JSONObject(json)
      } catch (e: org.json.JSONException) {
        return null
      }
      return when (o.optString("kind")) {
        "metadata" -> Metadata(
          title = o.optString("title"),
          artist = o.optString("artist"),
          album = o.optString("album"),
          artwork = if (o.isNull("artwork")) null else o.optString("artwork").ifEmpty { null },
        )
        "position" -> Position(
          durationMs = seconds(o.optDouble("duration")),
          positionMs = seconds(o.optDouble("position")),
        )
        "state" -> when (o.optString("state")) {
          "playing" -> State(PlayState.PLAYING)
          "paused" -> State(PlayState.PAUSED)
          "none" -> State(PlayState.NONE)
          else -> null
        }
        else -> null
      }
    }

    private fun seconds(value: Double): Long =
      if (value.isNaN() || value.isInfinite() || value < 0) 0 else (value * 1000).toLong()
  }
}

data class NowPlaying(
  val title: String = "",
  val artist: String = "",
  val album: String = "",
  val artwork: String? = null,
  val state: PlayState = PlayState.NONE,
  val durationMs: Long = 0,
  /** The position at [positionAt] (elapsed realtime, ms); Android moves the bar on from there. */
  val positionMs: Long = 0,
  val positionAt: Long = 0,
) {
  /** The notification and the foreground service exist while there is a track to come back to,
   * paused too: a headset button or the notification must still be able to start it again. */
  val showsNotification: Boolean get() = state != PlayState.NONE && title.isNotEmpty()

  /** The page's WebView keeps running in the background only while music plays. */
  val keepsPageAwake: Boolean get() = state == PlayState.PLAYING

  fun apply(message: PlayerMessage, now: Long): NowPlaying = when (message) {
    is PlayerMessage.Metadata -> copy(
      title = message.title,
      artist = message.artist,
      album = message.album,
      artwork = message.artwork,
      durationMs = 0,
      positionMs = 0,
      positionAt = now,
    )
    is PlayerMessage.Position -> copy(durationMs = message.durationMs, positionMs = message.positionMs, positionAt = now)
    // The position stops where it was when the music stops.
    is PlayerMessage.State -> copy(state = message.state, positionMs = positionAt(now), positionAt = now)
  }

  /** Where the track is now, counting on from the last report while it plays. */
  fun positionAt(now: Long): Long {
    val moved = if (state == PlayState.PLAYING) (now - positionAt).coerceAtLeast(0) else 0
    val position = positionMs + moved
    return if (durationMs > 0) position.coerceAtMost(durationMs) else position
  }
}

/** The buttons of the notification and the lock screen, by their names in the MediaSession API
 * of the page (nativeMedia.ts dispatches them to the player's handlers). */
enum class MediaAction(val pageName: String) {
  PLAY("play"),
  PAUSE("pause"),
  NEXT("nexttrack"),
  PREVIOUS("previoustrack"),
  SEEK_TO("seekto"),
  STOP("stop");

  /** The JavaScript that hands this button to the page. */
  fun script(seekToMs: Long? = null): String {
    val seconds = if (this == SEEK_TO && seekToMs != null) ", ${seekToMs / 1000.0}" else ""
    return "window.__audiumMediaAction && window.__audiumMediaAction('$pageName'$seconds)"
  }

  companion object {
    fun fromIntentAction(action: String?): MediaAction? = entries.firstOrNull { it.intentAction == action }
  }

  val intentAction: String get() = "io.github.mushroommedia.audium.media.$pageName"

  /** Buttons that (may) start the music again. Paused with the screen off, the WebView sleeps and
   * would not play: it is woken first. */
  val wakesPage: Boolean get() = this != PAUSE && this != STOP
}

/** What happens to the foreground service after a message of the page. Android ends the app when a
 * started service is stopped before it is in the foreground, so only a running one is stopped; one
 * still on its way stops itself after its start ([afterStart]). */
enum class ServiceStep {
  START,
  UPDATE,
  STOP,
  NOTHING;

  companion object {
    fun next(showsNotification: Boolean, running: Boolean): ServiceStep = when {
      showsNotification -> if (running) UPDATE else START
      running -> STOP
      else -> NOTHING
    }

    fun afterStart(showsNotification: Boolean): ServiceStep = if (showsNotification) UPDATE else STOP
  }
}
