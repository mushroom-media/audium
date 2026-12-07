package io.github.mushroommedia.audium.plugin

/** The server the app is logged in to and its bearer token (Store keeps them encrypted). */
data class Credentials(val server: String, val token: String)

/** How a stream or cover URL is requested. */
data class Request(val url: String, val headers: Map<String, String>)

object Auth {
    /** URLs of the frontend carry a media token (`mt=...`), which expires after some hours: a queue
     * resumed the next morning would fail with it. For the logged-in server the token goes and the
     * request has the bearer token in a header instead, which lasts until the user logs out. Other
     * URLs stay as they are. */
    fun request(url: String, credentials: Credentials?): Request {
        if (credentials == null || !sameServer(url, credentials.server)) return Request(url, emptyMap())
        return Request(withoutMediaToken(url), mapOf("Authorization" to "Bearer ${credentials.token}"))
    }

    fun sameServer(url: String, server: String): Boolean {
        val base = server.trimEnd('/')
        return url == base || url.startsWith("$base/") || url.startsWith("$base?")
    }

    fun withoutMediaToken(url: String): String {
        val q = url.indexOf('?')
        if (q < 0) return url
        val hash = url.indexOf('#', q).let { if (it < 0) url.length else it }
        val kept = url.substring(q + 1, hash).split('&').filter { it.isNotEmpty() && !it.startsWith("mt=") && it != "mt" }
        val query = if (kept.isEmpty()) "" else "?" + kept.joinToString("&")
        return url.substring(0, q) + query + url.substring(hash)
    }
}
