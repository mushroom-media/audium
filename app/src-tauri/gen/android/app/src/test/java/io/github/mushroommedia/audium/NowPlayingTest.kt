package io.github.mushroommedia.audium

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NowPlayingTest {
  @Test
  fun parsesTheMessagesOfThePage() {
    assertEquals(
      PlayerMessage.Metadata("Song", "Artist", "Album", "http://server/cover/600"),
      PlayerMessage.parse("""{"kind":"metadata","title":"Song","artist":"Artist","album":"Album","artwork":"http://server/cover/600"}"""),
    )
    assertEquals(
      PlayerMessage.Metadata("Song", "Artist", "Album", null),
      PlayerMessage.parse("""{"kind":"metadata","title":"Song","artist":"Artist","album":"Album","artwork":null}"""),
    )
    assertEquals(PlayerMessage.Position(200_500, 10_250), PlayerMessage.parse("""{"kind":"position","duration":200.5,"position":10.25}"""))
    assertEquals(PlayerMessage.State(PlayState.PLAYING), PlayerMessage.parse("""{"kind":"state","state":"playing"}"""))
    assertEquals(PlayerMessage.State(PlayState.NONE), PlayerMessage.parse("""{"kind":"state","state":"none"}"""))
  }

  @Test
  fun ignoresWhatItDoesNotKnow() {
    assertNull(PlayerMessage.parse("""{"kind":"lyrics"}"""))
    assertNull(PlayerMessage.parse("""{"kind":"state","state":"rewinding"}"""))
    assertNull(PlayerMessage.parse("not json"))
  }

  @Test
  fun aNewTrackStartsAtZero() {
    val before = NowPlaying(title = "Old", state = PlayState.PLAYING, durationMs = 200_000, positionMs = 150_000, positionAt = 0)
    val after = before.apply(PlayerMessage.Metadata("New", "Artist", "Album", null), now = 5_000)
    assertEquals("New", after.title)
    assertEquals(PlayState.PLAYING, after.state)
    assertEquals(0, after.positionAt(5_000))
  }

  @Test
  fun thePositionMovesOnOnlyWhilePlaying() {
    val playing = NowPlaying(title = "Song")
      .apply(PlayerMessage.State(PlayState.PLAYING), now = 0)
      .apply(PlayerMessage.Position(200_000, 10_000), now = 1_000)
    assertEquals(14_000, playing.positionAt(5_000))

    val paused = playing.apply(PlayerMessage.State(PlayState.PAUSED), now = 5_000)
    assertEquals(14_000, paused.positionAt(60_000))
  }

  @Test
  fun thePositionNeverPassesTheEnd() {
    val playing = NowPlaying(title = "Song", state = PlayState.PLAYING, durationMs = 3_000, positionMs = 2_000, positionAt = 0)
    assertEquals(3_000, playing.positionAt(10_000))
  }

  @Test
  fun theNotificationStaysWhilePausedAndGoesWithTheQueue() {
    val track = NowPlaying().apply(PlayerMessage.Metadata("Song", "Artist", "Album", null), now = 0)
    assertFalse("nothing played yet", track.showsNotification)

    val playing = track.apply(PlayerMessage.State(PlayState.PLAYING), now = 0)
    assertTrue(playing.showsNotification)
    assertTrue(playing.keepsPageAwake)

    val paused = playing.apply(PlayerMessage.State(PlayState.PAUSED), now = 0)
    assertTrue(paused.showsNotification)
    assertFalse(paused.keepsPageAwake)

    assertFalse(paused.apply(PlayerMessage.State(PlayState.NONE), now = 0).showsNotification)
  }

  @Test
  fun buttonsReachThePageByTheirMediaSessionNames() {
    assertEquals("window.__audiumMediaAction && window.__audiumMediaAction('nexttrack')", MediaAction.NEXT.script())
    assertEquals("window.__audiumMediaAction && window.__audiumMediaAction('seekto', 42.5)", MediaAction.SEEK_TO.script(42_500))
    assertEquals(MediaAction.PAUSE, MediaAction.fromIntentAction(MediaAction.PAUSE.intentAction))
    assertNull(MediaAction.fromIntentAction("something.else"))
  }
}
