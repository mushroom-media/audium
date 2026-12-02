package io.github.mushroommedia.audium

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackRulesTest {
  @Test
  fun buttonsThatStartMusicWakeThePage() {
    // Paused with the screen off, the WebView sleeps: play from a headset would reach a page that
    // cannot play.
    assertTrue(MediaAction.PLAY.wakesPage)
    assertTrue(MediaAction.NEXT.wakesPage)
    assertTrue(MediaAction.PREVIOUS.wakesPage)
    assertTrue(MediaAction.SEEK_TO.wakesPage)
    assertFalse(MediaAction.PAUSE.wakesPage)
    assertFalse(MediaAction.STOP.wakesPage)
  }

  @Test
  fun startsTheServiceOnceAndUpdatesItAfterwards() {
    assertEquals(ServiceStep.START, ServiceStep.next(showsNotification = true, running = false))
    assertEquals(ServiceStep.UPDATE, ServiceStep.next(showsNotification = true, running = true))
  }

  @Test
  fun stopsOnlyAServiceThatIsInTheForeground() {
    assertEquals(ServiceStep.STOP, ServiceStep.next(showsNotification = false, running = true))
    // Started but not yet in the foreground (or not started at all): stopping it now would make
    // Android end the app. The service stops itself once it has started (afterStart).
    assertEquals(ServiceStep.NOTHING, ServiceStep.next(showsNotification = false, running = false))
  }

  @Test
  fun aServiceStartedForNothingStopsRightAfterItsStart() {
    assertEquals(ServiceStep.STOP, ServiceStep.afterStart(showsNotification = false))
    assertEquals(ServiceStep.UPDATE, ServiceStep.afterStart(showsNotification = true))
  }
}
