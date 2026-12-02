package io.github.mushroommedia.audium

/**
 * Android 17 (API 37) lets apps reach the home network only with this runtime permission; without
 * it a server at 192.168.x.x never answers (MainActivity asks for it at the start).
 */
object LocalNetwork {
  const val PERMISSION = "android.permission.ACCESS_LOCAL_NETWORK"
  const val SINCE_SDK = 37

  /** Whether the app has to ask: only on Android 17 and newer, and only until it is granted. */
  fun mustAsk(sdkInt: Int, granted: Boolean): Boolean = sdkInt >= SINCE_SDK && !granted
}
