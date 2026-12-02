package io.github.mushroommedia.audium

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalNetworkTest {
  @Test
  fun asksOnAndroid17UntilGranted() {
    assertTrue(LocalNetwork.mustAsk(sdkInt = 37, granted = false))
    assertTrue(LocalNetwork.mustAsk(sdkInt = 38, granted = false))
    assertFalse(LocalNetwork.mustAsk(sdkInt = 37, granted = true))
  }

  @Test
  fun neverAsksOnOlderAndroid() {
    // The permission does not exist there: asking would only fail.
    assertFalse(LocalNetwork.mustAsk(sdkInt = 36, granted = false))
    assertFalse(LocalNetwork.mustAsk(sdkInt = 26, granted = false))
  }

  @Test
  fun asksForTheManifestPermission() {
    assertEquals("android.permission.ACCESS_LOCAL_NETWORK", LocalNetwork.PERMISSION)
  }
}
