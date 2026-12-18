package com.mediagod.firetv

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.view.KeyEvent
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.videolan.libvlc.MediaPlayer
import kotlin.math.abs

@RunWith(AndroidJUnit4::class)
class PausedFilmWakeTest {
    // Debug builds keep the real activity in the instrumentation process.
    // Inspect LibVLC itself, independently of hidden transport controls.
    private val decoder = CompatibilityPlayerActivity::class.java.getDeclaredField("vlcPlayer")
        .apply { isAccessible = true }

    @Test
    fun stoppedWhilePausedReturnsAtSamePositionAndPlaysMovingVideo() {
        LocalWakeFilm().use { film ->
            val payload = JSONObject()
                .put("requestId", "paused-film-wake")
                .put("mediaType", "movie")
                .put("title", "Wake test")
                .put("url", film.url)
                .put("live", false)
                .put("forceSoftwareVideoDecode", true)
                .put("startPositionMs", 5_000L)
            val intent = Intent(ApplicationProvider.getApplicationContext<Context>(),
                CompatibilityPlayerActivity::class.java)
                .putExtra(PlayerActivity.EXTRA_PAYLOAD, payload.toString())

            ActivityScenario.launch<CompatibilityPlayerActivity>(intent).use { scenario ->
                awaitVideo(scenario, film, "startup") { it.playing && it.timeMs >= 5_500L }
                scenario.press(KeyEvent.KEYCODE_MEDIA_PAUSE)
                val paused = awaitVideo(scenario, film, "pause") { !it.playing && it.timeMs >= 5_000L }

                // Cover the entire activity and allow the old SurfaceView to be destroyed.
                scenario.moveToState(Lifecycle.State.CREATED)
                SystemClock.sleep(500L)
                scenario.moveToState(Lifecycle.State.RESUMED)
                val restored = awaitVideo(scenario, film, "wake") {
                    assertFalse("Film resumed without Play: $it", it.playing)
                    abs(it.timeMs - paused.timeMs) <= 600L
                }
                // Keep the player paused longer than a VLC clock update to catch autoplay.
                SystemClock.sleep(1_200L)
                val held = sample(scenario, film)
                assertTrue("Pause position changed: $paused -> $restored -> $held",
                    !held.playing && held.attached && abs(held.timeMs - paused.timeMs) <= 600L)
                assertTrue("Picture vanished while paused: $held", film.hasPicture())

                scenario.press(KeyEvent.KEYCODE_MEDIA_PLAY)
                val first = awaitVideo(scenario, film, "Play") {
                    it.playing && it.timeMs >= paused.timeMs + 400L
                }
                // The fixture changes colour every second. A moving clock with
                // a frozen last frame must fail, even when audio would continue.
                awaitVideo(scenario, film, "moving picture after Play") {
                    it.playing && it.timeMs >= paused.timeMs + 1_000L &&
                        abs(it.brightness - first.brightness) > 50
                }
            }
        }
    }

    private fun ActivityScenario<CompatibilityPlayerActivity>.press(code: Int) {
        onActivity { activity ->
            assertTrue(activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code)))
            activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
        }
    }

    private data class Sample(
        val timeMs: Long, val durationMs: Long, val playing: Boolean, val attached: Boolean,
        val focus: Boolean, val state: Int, val videoTrack: Int, val seekable: Boolean,
        val brightness: Int = -1
    )

    private fun sample(scenario: ActivityScenario<CompatibilityPlayerActivity>, film: LocalWakeFilm): Sample {
        var current: Sample? = null
        scenario.onActivity { activity ->
            film.observe(activity)
            val player = decoder.get(activity) as? MediaPlayer
            current = Sample(player?.time ?: -1L, player?.length ?: -1L, player?.isPlaying == true,
                player?.vlcVout?.areViewsAttached() == true, activity.hasWindowFocus(),
                player?.playerState ?: -1, player?.videoTrack ?: -1, player?.isSeekable == true)
        }
        return requireNotNull(current)
    }

    private fun awaitVideo(
        scenario: ActivityScenario<CompatibilityPlayerActivity>,
        film: LocalWakeFilm,
        phase: String,
        ready: (Sample) -> Boolean
    ): Sample {
        val deadline = SystemClock.elapsedRealtime() + 20_000L
        var last: Sample? = null
        var brightest = -1
        while (SystemClock.elapsedRealtime() < deadline && scenario.state != Lifecycle.State.DESTROYED) {
            val state = sample(scenario, film)
            val frame = state.copy(brightness = film.pictureBrightness() ?: -1)
            last = frame
            brightest = maxOf(brightest, frame.brightness)
            if (ready(frame) && frame.focus && frame.attached && frame.brightness >= 0) return frame
            SystemClock.sleep(150L)
        }
        throw AssertionError("VLC $phase timed out, lifecycle=${scenario.state}, last=$last, brightest=$brightest ${film.diagnostics()}")
    }
}
