package io.github.mushroommedia.audium.plugin

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.sin
import kotlin.math.sqrt

class EqualizerTest {
    private val flat = DoubleArray(5)
    private val bass = doubleArrayOf(6.0, 4.0, 0.0, 0.0, 0.0)

    @Test
    fun theFiltersAreThoseOfTheBrowser() {
        // The same numbers as frontend/src/lib/equalizer.ts (equalizer.test.ts), so a preset sounds alike.
        assertArrayEquals(
            doubleArrayOf(0.9772740086009813, -1.8256832765906272, 0.8670974116088195, -1.8256832765906272, 0.8443714202098009),
            Equalizer.coefficients(2, -3.0, 44100.0),
            1e-12,
        )
        assertEquals(-6.250079524031422, Equalizer.headroomDb(bass), 1e-9)
        assertEquals(-6.119266061053263, Equalizer.headroomDb(doubleArrayOf(6.0, 2.0, -1.0, 2.0, 5.0)), 1e-9)
    }

    @Test
    fun loweringOnlyNeedsNoHeadroom() {
        assertEquals(0.0, Equalizer.headroomDb(flat), 0.0)
        assertEquals(0.0, Equalizer.headroomDb(doubleArrayOf(-6.0, 0.0, -3.0, 0.0, -12.0)), 0.0)
        assertEquals(0.0, Equalizer.responseDb(flat, 1000.0), 1e-12)
    }

    @Test
    fun settingsKeepToTheRangeAndSurviveStorage() {
        val s = Equalizer.Settings(true, doubleArrayOf(20.0, -30.0, Double.NaN))
        assertArrayEquals(doubleArrayOf(12.0, -12.0, 0.0, 0.0, 0.0), s.gains, 0.0)
        val back = Equalizer.Settings.decode(Equalizer.Settings(true, bass).encode())
        assertTrue(back.on)
        assertArrayEquals(bass, back.gains, 0.0)
        assertEquals(Equalizer.headroomDb(bass), back.levelDb, 1e-12)
        assertFalse(Equalizer.Settings.decode(null).on)
        assertFalse(Equalizer.Settings.decode("garbage").on)
        // Off, it does not lower anything.
        assertEquals(0.0, Equalizer.Settings(false, bass).levelDb, 0.0)
    }

    private fun sine(freq: Double, frames: Int, amp: Double = 0.5, fs: Int = 48000) =
        FloatArray(frames * 2) { (amp * sin(2 * PI * freq * (it / 2) / fs)).toFloat() }

    private fun rms(x: FloatArray, from: Int) = sqrt(x.drop(from).sumOf { it.toDouble() * it } / (x.size - from))

    @Test
    fun liftsTheBandAndLowersTheWholeSoNothingClips() {
        val eq = Equalizer.Settings(true, doubleArrayOf(0.0, 0.0, 0.0, 0.0, 12.0))
        val filter = EqFilter(48000, 2)
        val input = sine(12000.0, 48000, amp = 1.0) // full scale
        val out = input.copyOf()
        filter.process(out, 48000, eq)
        val tail = 24000 // after the glide
        val gainDb = 20 * log10(rms(out, tail) / rms(input, tail))
        // +12 dB at 12 kHz, minus the level that makes room for it: about where it was, and never above.
        assertEquals(0.0, gainDb, 0.2)
        assertTrue(out.drop(tail).all { abs(it) <= 1.01f })
        // A frequency far away loses the level.
        val low = sine(100.0, 48000)
        val lowOut = low.copyOf()
        EqFilter(48000, 2).process(lowOut, 48000, eq)
        assertEquals(eq.levelDb, 20 * log10(rms(lowOut, tail) / rms(low, tail)), 0.2)
    }

    @Test
    fun glidesToNewSettingsInsteadOfJumping() {
        val filter = EqFilter(48000, 2)
        val out = FloatArray(4800 * 2) { 0.5f } // a constant: only the level acts on it
        filter.process(out, 4800, Equalizer.Settings(true, doubleArrayOf(12.0, 12.0, 12.0, 12.0, 12.0)))
        val steps = out.toList().zipWithNext { a, b -> abs(a - b) }
        assertTrue(steps.maxOrNull()!! < 0.02f)
    }

    @Test
    fun isIdleOnlyOnceBackAtFlat() {
        val filter = EqFilter(48000, 1)
        val on = Equalizer.Settings(true, bass)
        val off = Equalizer.Settings(false, bass)
        assertTrue(filter.idle(off))
        assertFalse(filter.idle(on))
        filter.process(FloatArray(4800), 4800, on)
        assertFalse(filter.idle(off)) // still on its way back
        filter.process(FloatArray(48000), 48000, off)
        assertTrue(filter.idle(off))
    }

    private fun processor(eq: () -> Equalizer.Settings): EqualizerProcessor {
        val p = EqualizerProcessor(eq)
        val format = p.configure(AudioProcessor.AudioFormat(48000, 2, C.ENCODING_PCM_16BIT))
        assertEquals(C.ENCODING_PCM_16BIT, format.encoding)
        p.flush()
        return p
    }

    private fun pcm(samples: ShortArray): ByteBuffer {
        val b = ByteBuffer.allocateDirect(samples.size * 2).order(ByteOrder.nativeOrder())
        samples.forEach { b.putShort(it) }
        b.flip()
        return b
    }

    private fun shorts(b: ByteBuffer) = ShortArray(b.remaining() / 2) { b.short }

    @Test
    fun offPassesTheSamplesUnchanged() {
        val p = processor { Equalizer.Settings(false, bass) }
        assertTrue(p.isActive)
        val samples = ShortArray(2000) { (it * 37 % 65536 - 32768).toShort() }
        p.queueInput(pcm(samples))
        assertArrayEquals(samples, shorts(p.output))
    }

    @Test
    fun onAndFlatChangesNothingEither() {
        val p = processor { Equalizer.Settings(true, DoubleArray(5)) }
        val samples = ShortArray(2000) { (it * 37 % 65536 - 32768).toShort() }
        p.queueInput(pcm(samples))
        assertArrayEquals(samples, shorts(p.output))
    }

    @Test
    fun onLiftsTheBassAndStaysWithinRange() {
        val p = processor { Equalizer.Settings(true, doubleArrayOf(12.0, 0.0, 0.0, 0.0, 0.0)) }
        val samples = ShortArray(96000) { (30000 * sin(2 * PI * 60 * (it / 2) / 48000.0)).toInt().toShort() }
        p.queueInput(pcm(samples))
        val out = shorts(p.output)
        assertEquals(samples.size, out.size)
        // Not louder than before (the level made room for the lift), but not the same samples any more.
        assertFalse(out.contentEquals(samples))
        assertTrue(out.drop(48000).all { abs(it.toInt()) <= 30000 * 1.02 })
    }

    @Test
    fun leavesOtherFormatsAlone() {
        val p = EqualizerProcessor { Equalizer.Settings(true, bass) }
        p.configure(AudioProcessor.AudioFormat(48000, 2, C.ENCODING_PCM_FLOAT))
        assertFalse(p.isActive)
    }
}
