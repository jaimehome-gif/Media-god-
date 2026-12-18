package com.mediagod.firetv

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.view.KeyEvent
import android.view.ViewGroup
import androidx.core.view.descendants
import androidx.lifecycle.Lifecycle
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class Media3ScreensaverTest {
    @Test
    fun pausedFilmRestoresPictureWithoutAutoplayOrRewinding() {
        PlaybackInstanceRegistry.resetForTests()
        // A video-only VP8 fixture exercises the software decoder and the video
        // clock independently of the headless emulator's audio hardware.
        LocalWakeFilm("wake-media3.webm").use { film ->
            val intent = Intent(ApplicationProvider.getApplicationContext<Context>(), PlayerActivity::class.java)
                .putExtra(PlayerActivity.EXTRA_PAYLOAD, JSONObject()
                    .put("url", film.url)
                    .put("requestId", "media3-wake")
                    .put("mediaType", "movie")
                    .put("live", false)
                    .put("startPositionMs", 12_000L)
                    .toString())

            ActivityScenario.launch<PlayerActivity>(intent).use { scenario ->
                // Issue a real Play key only once foregrounded. Do not send any
                // further Play commands until every paused wake has been checked.
                scenario.onActivity { activity -> activity.pressPlay() }
                awaitFrame(scenario, film, "initial Play", playing = true, afterMs = 12_800L)
                scenario.onActivity { activity ->
                    activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PAUSE))
                }
                val pausedAt = awaitFrame(scenario, film, "pause", playing = false)
                assertTrue(pausedAt >= 12_800L)

                // A transient screensaver can omit onStop. Also cover a full stop and
                // recreation, and require video output before sending any Play key.
                for (state in listOf(Lifecycle.State.STARTED, Lifecycle.State.CREATED)) {
                    scenario.moveToState(state)
                    assertEquals(0, PlaybackInstanceRegistry.activePlayers())
                    scenario.moveToState(Lifecycle.State.RESUMED)
                    assertEquals("Bookmark after $state", pausedAt,
                        awaitFrame(scenario, film, "return from $state", playing = false))
                }
                scenario.recreate()
                assertEquals("Bookmark after recreation", pausedAt,
                    awaitFrame(scenario, film, "recreation", playing = false))
                scenario.onActivity { activity ->
                    val player = requireNotNull(activity.currentPlayer())
                    assertFalse(player.playWhenReady)
                    activity.pressPlay()
                }
                assertTrue(awaitFrame(scenario, film, "remote Play", playing = true,
                    afterMs = pausedAt + 300L) > pausedAt)
                assertEquals(1, PlaybackInstanceRegistry.maxObservedPlayers())
            }
            assertEquals(0, PlaybackInstanceRegistry.activePlayers())
        }
    }

    private fun PlayerActivity.currentPlayer(): Player? =
        requireNotNull(findViewById<ViewGroup>(android.R.id.content))
            .descendants.filterIsInstance<PlayerView>().single().player

    private fun PlayerActivity.pressPlay() {
        // This fixture has no audio. It must not compete for system audio focus.
        val player = currentPlayer() as ExoPlayer
        player.setAudioAttributes(player.audioAttributes, false)
        assertTrue(dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PLAY)))
    }

    private fun awaitFrame(
        scenario: ActivityScenario<PlayerActivity>,
        film: LocalWakeFilm,
        stage: String,
        playing: Boolean,
        afterMs: Long = -1L
    ): Long {
        val deadline = SystemClock.elapsedRealtime() + 20_000L
        var previousMs = -1L
        var status = "no player"
        var pictureChecks = 0
        while (SystemClock.elapsedRealtime() < deadline) {
            var positionMs = -1L
            scenario.onActivity { activity ->
                film.observe(activity)
                val player = activity.currentPlayer() as? ExoPlayer
                if (player == null) {
                    status = "no attached Media3 player"
                    return@onActivity
                }
                status = "state=${player.playbackState}, playing=${player.isPlaying}, " +
                    "playWhenReady=${player.playWhenReady}, suppressed=${player.playbackSuppressionReason}, " +
                    "position=${player.currentPosition}, video=${player.videoSize.width}x${player.videoSize.height}, " +
                    "frames=${player.videoDecoderCounters?.renderedOutputBufferCount}, " +
                    "focus=${activity.hasWindowFocus()}, error=${player.playerError?.errorCodeName}"
                if (!playing) assertFalse("$stage started by itself: $status", player.playWhenReady)
                if (player.playbackState == Player.STATE_READY && player.isPlaying == playing) {
                    positionMs = player.currentPosition
                }
            }
            // Allow the playback thread to acknowledge pause before sampling its clock.
            if (positionMs > afterMs && (playing || positionMs == previousMs)) {
                pictureChecks++
                if (film.hasPicture()) return positionMs
            }
            previousMs = positionMs
            SystemClock.sleep(100)
        }
        throw AssertionError("No visible Media3 picture during $stage. Expected playing=$playing " +
            "after $afterMs ms, $pictureChecks picture checks. $status ${film.diagnostics()}")
    }
}
