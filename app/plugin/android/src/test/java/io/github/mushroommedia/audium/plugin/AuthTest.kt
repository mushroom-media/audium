package io.github.mushroommedia.audium.plugin

import org.junit.Assert.assertEquals
import org.junit.Test

class AuthTest {
    private val creds = Credentials("https://music.example.org/audium", "secret")

    @Test
    fun theServersUrlsGetTheBearerTokenInsteadOfTheMediaToken() {
        val req = Auth.request("https://music.example.org/audium/api/v1/tracks/5/stream?format=raw&mt=old.sig", creds)
        assertEquals("https://music.example.org/audium/api/v1/tracks/5/stream?format=raw", req.url)
        assertEquals(mapOf("Authorization" to "Bearer secret"), req.headers)
    }

    @Test
    fun theMediaTokenGoesWhereverItIsInTheQuery() {
        assertEquals("https://a/x?b=2", Auth.withoutMediaToken("https://a/x?mt=1&b=2"))
        assertEquals("https://a/x", Auth.withoutMediaToken("https://a/x?mt=1"))
        assertEquals("https://a/x?b=2&c=3#f", Auth.withoutMediaToken("https://a/x?b=2&mt=1&c=3#f"))
        assertEquals("https://a/x?mtx=1", Auth.withoutMediaToken("https://a/x?mtx=1"))
        assertEquals("https://a/x", Auth.withoutMediaToken("https://a/x"))
    }

    @Test
    fun otherHostsAndLoggedOutStayAsTheyAre() {
        val other = "https://music.example.org.evil/audium/api/v1/x?mt=1"
        assertEquals(Request(other, emptyMap()), Auth.request(other, creds))
        val lookalike = "https://music.example.org/audiumx/api?mt=1"
        assertEquals(Request(lookalike, emptyMap()), Auth.request(lookalike, creds))
        val own = "https://music.example.org/audium/api/v1/x?mt=1"
        assertEquals(Request(own, emptyMap()), Auth.request(own, null))
    }
}
