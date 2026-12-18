package com.mediagod.firetv

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.abs

@RunWith(AndroidJUnit4::class)
class PausedFilmWakeTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext
    private val ui get() = instrumentation.uiAutomation

    // LibVLC runs in :compatibility_player. ActivityScenario only tracks
    // activities in the instrumentation process, so use the real TV controls
    // and composed display instead of inspecting a second, test-only player.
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
                .put("startPositionMs", 14_000L)
            app.startActivity(Intent(app, CompatibilityPlayerActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra(PlayerActivity.EXTRA_PAYLOAD, payload.toString()))
            try {
                await("No video before pause") { film.hasPicture() }
                await("Film did not reach its requested start point") { positionMs() >= 14_500L }
                toggle()
                await("Play button did not reflect pause") { playButton()?.text?.toString() == "▶" }
                // The native progress UI refreshes at 500 ms intervals.
                SystemClock.sleep(750L)
                val pausedAt = readPosition()
                assertTrue("Expected a non-zero pause point, got $pausedAt", pausedAt >= 14_000L)

                // An opaque system activity forces onPause/onStop and loss
                // of the video surface, without altering screensaver settings.
                app.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                await("System activity never covered the player") {
                    ui.rootInActiveWindow?.packageName?.toString()?.contains("settings", true) == true
                }
                SystemClock.sleep(1_500L)
                assertTrue(ui.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK))
                await("Player did not return paused") { playButton()?.text?.toString() == "▶" }
                await("No restored pause picture") { film.hasPicture() }
                SystemClock.sleep(1_200L)
                val restored = readPosition()
                assertTrue("Paused timeline jumped from $pausedAt ms to $restored ms",
                    abs(pausedAt - restored) <= 600L)

                toggle()
                await("Play did not continue from pause") { positionMs() >= pausedAt + 1_000L }
                // The movie alternates cyan and teal each second. Require a
                // changing image as well as time progress to catch frozen video.
                var first = -1
                await("Time advanced with black or frozen video") {
                    val now = film.pictureBrightness() ?: return@await false
                    if (first < 0) first = now
                    abs(now - first) > 50
                }
            } finally {
                if (ui.rootInActiveWindow?.packageName == app.packageName) {
                    ui.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
                }
            }
        }
    }

    private fun controls(): AccessibilityNodeInfo? {
        val root = ui.rootInActiveWindow ?: return null
        if (root.packageName != app.packageName) return null
        // Show the controls again if the TV auto-hid them during a long wake.
        if (root.findAccessibilityNodeInfosByText("Pause or play video").isEmpty()) {
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_UP)
            return null
        }
        return root
    }

    private fun playButton() = controls()?.findAccessibilityNodeInfosByText("Pause or play video")
        ?.firstOrNull { it.isClickable && it.isVisibleToUser }

    private fun toggle() {
        await("Could not press Play/Pause") {
            playButton()?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
        }
    }

    private fun readPosition(): Long {
        var position = -1L
        await("Paused film has no timeline") {
            position = positionMs()
            position >= 0L
        }
        return position
    }

    private fun positionMs(): Long {
        fun findProgress(node: AccessibilityNodeInfo): AccessibilityNodeInfo.RangeInfo? {
            if (node.className == "android.widget.SeekBar") return node.rangeInfo
            for (i in 0 until node.childCount) {
                val child = node.getChild(i) ?: continue
                findProgress(child)?.let { return it }
            }
            return null
        }
        val range = controls()?.let { findProgress(it) } ?: return -1L
        if (range.max <= 0) return -1L
        return (range.current * 60_000 / range.max).toLong()
    }

    private fun await(message: String, predicate: () -> Boolean) {
        val stop = SystemClock.elapsedRealtime() + 15_000L
        do {
            if (predicate()) return
            SystemClock.sleep(150L)
        } while (SystemClock.elapsedRealtime() < stop)
        throw AssertionError(message)
    }
}
