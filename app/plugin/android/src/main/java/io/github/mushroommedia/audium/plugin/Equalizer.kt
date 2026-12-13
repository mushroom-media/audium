package io.github.mushroommedia.audium.plugin

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * The equalizer of the Android app (set in the frontend, frontend/src/lib/equalizer.ts): five bands
 * of ±12 dB. It sits in the playback service's own audio path (EqualizerProcessor in ExoPlayer's
 * audio sink), so it goes on in the background and with the screen locked like the music itself.
 * Web Audio in the WebView could not: the music does not play there (PlaybackService).
 *
 * The same filters as Web Audio's BiquadFilterNode in the browser and the desktop app, with the
 * same level that keeps it from clipping, so a preset sounds alike everywhere.
 */
object Equalizer {
    val BANDS = doubleArrayOf(60.0, 250.0, 1000.0, 4000.0, 12000.0)
    const val Q = 1.0
    const val MAX_DB = 12.0

    /** What the frontend set last (AudiumPlugin.setEqualizer, kept in Store), read by the playback
     * thread for each buffer. */
    @Volatile
    var settings = Settings(false, DoubleArray(0))

    /** On or off and the dB of each band; out of range or missing values become 0 or the limit. */
    class Settings(val on: Boolean, gains: DoubleArray) {
        val gains = DoubleArray(BANDS.size) { i -> gains.getOrElse(i) { 0.0 }.let { if (it.isNaN()) 0.0 else it.coerceIn(-MAX_DB, MAX_DB) } }

        /** The level of the whole while it is on (≤ 0 dB). */
        val levelDb = if (on) headroomDb(this.gains) else 0.0

        fun encode(): String = (listOf(if (on) "1" else "0") + gains.map { it.toString() }).joinToString(",")

        companion object {
            /** Off and flat for nothing usable. */
            fun decode(text: String?): Settings {
                val parts = text?.split(",") ?: return Settings(false, DoubleArray(0))
                return Settings(parts[0] == "1", parts.drop(1).map { it.toDoubleOrNull() ?: 0.0 }.toDoubleArray())
            }
        }
    }

    /** The peaking filter of band `band` at `fs` Hz: [b0, b1, b2, a1, a2], normalised. Audio EQ
     * Cookbook (R. Bristow-Johnson), as the Web Audio spec defines BiquadFilterNode "peaking". */
    fun coefficients(band: Int, gainDb: Double, fs: Double): DoubleArray {
        val a = 10.0.pow(gainDb / 40)
        val w = 2 * PI * BANDS[band] / fs
        val al = sin(w) / (2 * Q)
        val a0 = 1 + al / a
        return doubleArrayOf((1 + al * a) / a0, -2 * cos(w) / a0, (1 - al * a) / a0, -2 * cos(w) / a0, (1 - al / a) / a0)
    }

    /** How much the bands together lift (dB) the frequency `f`, at `fs` Hz. */
    fun responseDb(gains: DoubleArray, f: Double, fs: Double = 48000.0): Double {
        val w = 2 * PI * f / fs
        fun mag(c0: Double, c1: Double, c2: Double): Double {
            val re = c0 + c1 * cos(w) + c2 * cos(2 * w)
            val im = c1 * sin(w) + c2 * sin(2 * w)
            return re * re + im * im
        }
        return gains.indices.sumOf { i ->
            val c = coefficients(i, gains[i], fs)
            10 * log10(mag(c[0], c[1], c[2]) / mag(1.0, c[3], c[4]))
        }
    }

    /** Minus the highest lift from 20 Hz to about 20 kHz, in steps of a twelfth of an octave (≤ 0). */
    fun headroomDb(gains: DoubleArray): Double {
        var peak = 0.0
        for (k in 0 until 120) peak = max(peak, responseDb(gains, 20 * 2.0.pow(k / 12.0)))
        return -peak
    }
}

/**
 * The filters on interleaved samples of `channels` channels. New settings are reached in small
 * steps (a quarter dB every 64 frames, 12 dB in about 60 ms), so a change sounds at once but
 * does not click.
 */
class EqFilter(private val sampleRate: Int, private val channels: Int) {
    private val gains = DoubleArray(Equalizer.BANDS.size)
    private var levelDb = 0.0
    private val coef = Array(gains.size) { doubleArrayOf(1.0, 0.0, 0.0, 0.0, 0.0) }
    private val state = Array(gains.size) { DoubleArray(channels * 2) }

    /** Off and back at flat: the sound passes as it is. */
    fun idle(target: Equalizer.Settings) = !target.on && levelDb == 0.0 && gains.all { it == 0.0 }

    fun reset() = state.forEach { it.fill(0.0) }

    fun process(samples: FloatArray, frames: Int, target: Equalizer.Settings) {
        var start = 0
        while (start < frames) {
            step(target)
            val level = 10.0.pow(levelDb / 20)
            val end = min(frames, start + BLOCK)
            for (i in start * channels until end * channels) {
                val k = i % channels * 2
                var x = samples[i].toDouble()
                for (b in coef.indices) {
                    // Transposed direct form II.
                    val c = coef[b]
                    val z = state[b]
                    val y = c[0] * x + z[k]
                    z[k] = c[1] * x - c[3] * y + z[k + 1]
                    z[k + 1] = c[2] * x - c[4] * y
                    x = y
                }
                samples[i] = (x * level).toFloat()
            }
            start = end
        }
    }

    private fun step(target: Equalizer.Settings) {
        for (b in gains.indices) {
            val goal = if (target.on) target.gains[b] else 0.0
            if (gains[b] == goal) continue
            gains[b] = toward(gains[b], goal)
            coef[b] = Equalizer.coefficients(b, gains[b], sampleRate.toDouble())
        }
        levelDb = toward(levelDb, target.levelDb)
    }

    private fun toward(now: Double, goal: Double) = if (abs(goal - now) <= STEP_DB) goal else now + STEP_DB * Math.signum(goal - now)

    companion object {
        const val BLOCK = 64
        const val STEP_DB = 0.25
    }
}

/**
 * The equalizer in ExoPlayer's audio path (PlaybackService). 16-bit samples only: the sink turns
 * everything into those before its own processors run, as long as float output stays off (the
 * default). Switched off and back at flat, it copies the samples unchanged.
 */
@OptIn(UnstableApi::class)
class EqualizerProcessor(private val settings: () -> Equalizer.Settings = { Equalizer.settings }) : BaseAudioProcessor() {
    private var filter: EqFilter? = null
    private var samples = FloatArray(0)

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat =
        if (inputAudioFormat.encoding == C.ENCODING_PCM_16BIT) inputAudioFormat else AudioProcessor.AudioFormat.NOT_SET

    override fun queueInput(inputBuffer: ByteBuffer) {
        val size = inputBuffer.remaining()
        if (size == 0) return
        val out = replaceOutputBuffer(size)
        val f = filter
        val target = settings()
        if (f == null || f.idle(target)) {
            f?.reset()
            out.put(inputBuffer)
        } else {
            val n = size / 2
            if (samples.size < n) samples = FloatArray(n)
            for (i in 0 until n) samples[i] = inputBuffer.short / 32768f
            f.process(samples, n / inputAudioFormat.channelCount, target)
            for (i in 0 until n) out.putShort((samples[i] * 32768f).roundToInt().coerceIn(-32768, 32767).toShort())
        }
        out.flip()
    }

    override fun onFlush() {
        val format = inputAudioFormat
        filter = if (format == AudioProcessor.AudioFormat.NOT_SET) null else EqFilter(format.sampleRate, format.channelCount)
    }

    override fun onReset() {
        filter = null
    }
}
