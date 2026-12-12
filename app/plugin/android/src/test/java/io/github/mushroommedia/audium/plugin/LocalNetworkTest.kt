package io.github.mushroommedia.audium.plugin

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Android 17 gates the home network behind ACCESS_LOCAL_NETWORK; before it, every app reaches it. */
class LocalNetworkTest {
    @Test
    fun beforeAndroid17TheHomeNetworkIsFree() {
        assertTrue(AudiumPlugin.localNetworkIsFree(36))
        assertTrue(AudiumPlugin.localNetworkIsFree(24))
    }

    @Test
    fun fromAndroid17TheAppMustAsk() {
        assertFalse(AudiumPlugin.localNetworkIsFree(37))
        assertFalse(AudiumPlugin.localNetworkIsFree(38))
    }

    @Test
    fun thePermissionIsTheOneAndroidNamesIt() {
        assertEquals("android.permission.ACCESS_LOCAL_NETWORK", AudiumPlugin.ACCESS_LOCAL_NETWORK)
    }
}
