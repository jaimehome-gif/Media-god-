package com.mediagod.firetv

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.view.KeyEvent
import android.view.ViewGroup
import androidx.core.view.descendants
import androidx.lifecycle.Lifecycle
import androidx.media3.common.Player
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
        LocalWakeFilm().use { film ->
            // Exercise the Media3 activity directly with a local, unencrypted test film.
            val intent = Intent(ApplicationProvider.getApplicationContext<Context>(), PlayerActivity::class.java)
                .putExtra(PlayerActivity.EXTRA_PAYLOAD, JSONObject()
                    .put("url", film.url)
                    .put("requestId", "media3-wake")
                    .put("mediaType", "movie")
                    .put("live", false)
                    .put("startPositionMs", 12_000L)
                    .toString())

            ActivityScenario.launch<PlayerActivity>(intent).use { scenario ->
                awaitFrame(scenario, film, playing = true, afterMs = 12_800L)
                scenario.onActivity { activity ->
                    activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PAUSE))
                }
                val pausedAt = awaitFrame(scenario, film, playing = false)
                assertTrue(pausedAt >= 12_800L)

                // A transient screensaver can omit onStop. Also cover a full stop and
                // recreation, and require video output before sending any Play key.
                for (state in listOf(Lifecycle.State.STARTED, Lifecycle.State.CREATED)) {
                    scenario.moveToState(state)
                    assertEquals(0, PlaybackInstanceRegistry.activePlayers())
                    scenario.moveToState(Lifecycle.State.RESUMED)
                    assertEquals(pausedAt, awaitFrame(scenario, film, playing = false))
                }
                scenario.recreate()
                assertEquals(pausedAt, awaitFrame(scenario, film, playing = false))
                scenario.onActivity { activity ->
                    val player = requireNotNull(activity.currentPlayer())
                    assertFalse(player.playWhenReady)
                    activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PLAY))
                }
                assertTrue(awaitFrame(scenario, film, playing = true, afterMs = pausedAt + 300L) > pausedAt)
                assertEquals(1, PlaybackInstanceRegistry.maxObservedPlayers())
            }
            assertEquals(0, PlaybackInstanceRegistry.activePlayers())
        }
    }

    private fun PlayerActivity.currentPlayer(): Player? =
        requireNotNull(findViewById<ViewGroup>(android.R.id.content))
            .descendants.filterIsInstance<PlayerView>().single().player

    private fun awaitFrame(
        scenario: ActivityScenario<PlayerActivity>,
        film: LocalWakeFilm,
        playing: Boolean,
        afterMs: Long = -1L
    ): Long {
        val deadline = SystemClock.elapsedRealtime() + 15_000L
        var previousMs = -1L
        while (SystemClock.elapsedRealtime() < deadline) {
            var positionMs = -1L
            scenario.onActivity { activity ->
                val player = activity.currentPlayer() ?: return@onActivity
                if (!playing) assertFalse("Paused film started by itself", player.playWhenReady)
                if (player.playbackState == Player.STATE_READY && player.isPlaying == playing) {
                    positionMs = player.currentPosition
                }
            }
            // Allow the playback thread to acknowledge pause before sampling its clock.
            if (positionMs > afterMs && (playing || positionMs == previousMs) && film.hasPicture()) {
                return positionMs
            }
            previousMs = positionMs
            SystemClock.sleep(100)
        }
        throw AssertionError("Timed out waiting for visible Media3 film, playing=$playing")
    }
}
