package com.mediagod.firetv

import android.app.Activity
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import androidx.core.view.descendants
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import android.graphics.Bitmap
import android.graphics.Color
import androidx.test.platform.app.InstrumentationRegistry
import java.io.Closeable
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

/**
 * Seekable, test-only video. Both native players accept HTTP URLs. Nothing
 * leaves this device and only the fixture is served, on an ephemeral port.
 *
 * Video-only so a headless emulator's audio clock cannot stall the test.
 * Recreate androidTest/assets/wake-film.mp4 with:
 * ffmpeg -f lavfi -i 'color=c=cyan:s=256x144:r=10:d=60' \
 *   -vf "drawbox=c=0x009999:t=fill:enable='gte(mod(t,2),1)'" \
 *   -an -c:v libx264 -g 10 -profile:v baseline -pix_fmt yuv420p -movflags +faststart wake-film.mp4
 * For wake-media3.webm use the same input/filter and -an -c:v libvpx -g 10 -pix_fmt yuv420p.
 */
internal class LocalWakeFilm(name: String = "wake-film.mp4") : Closeable {
    private val mime = if (name.endsWith(".webm")) "video/webm" else "video/mp4"
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val bytes = instrumentation.context.assets.open(name).use { it.readBytes() }
    private val server = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
    val url = "http://127.0.0.1:${server.localPort}/$name"

    private val worker = thread(name = "wake-film", isDaemon = true) {
        while (!server.isClosed) {
            try {
                server.accept().use { serve(it) }
            } catch (_: IOException) {
                // Players may cancel a read to seek or destroy their surface.
            }
        }
    }

    private fun serve(socket: Socket) {
        socket.soTimeout = 2500
        val input = socket.getInputStream().bufferedReader(Charsets.US_ASCII)
        val request = input.readLine() ?: return
        var range: MatchResult? = null
        while (true) {
            val header = input.readLine() ?: return
            if (header.isEmpty()) break
            if (header.startsWith("Range:", ignoreCase = true)) {
                range = Regex("""bytes=(\d+)-(\d*)""", RegexOption.IGNORE_CASE).find(header)
            }
        }
        val start = range?.groupValues?.get(1)?.toIntOrNull() ?: 0
        val end = minOf(range?.groupValues?.get(2)?.toIntOrNull() ?: bytes.lastIndex, bytes.lastIndex)
        val out = socket.getOutputStream()
        if (start > end) {
            out.write("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
            return
        }
        val length = end - start + 1
        val headers = buildString {
            append(if (range == null) "HTTP/1.1 200 OK\r\n" else "HTTP/1.1 206 Partial Content\r\n")
            if (range != null) append("Content-Range: bytes $start-$end/${bytes.size}\r\n")
            append("Content-Type: $mime\r\nAccept-Ranges: bytes\r\n")
            append("Content-Length: $length\r\nConnection: close\r\n\r\n")
        }
        out.write(headers.toByteArray())
        if (!request.startsWith("HEAD ")) out.write(bytes, start, length)
    }

    private var surfaces = emptyList<SurfaceView>()
    private var focused = false
    private var copyStatus = "pending"

    // Run on the activity thread to pick up any newly inflated/replaced surfaces.
    fun observe(activity: Activity) {
        val root = requireNotNull(activity.findViewById<ViewGroup>(android.R.id.content))
        focused = activity.hasWindowFocus()
        surfaces = root.descendants.filterIsInstance<SurfaceView>()
            .filter { it.isShown && it.width > 1 && it.height > 1 && it.holder.surface.isValid }
            .toList()
    }

    fun diagnostics() = "focus=$focused surfaces=${surfaces.size} copy=$copyStatus " +
        "window=${instrumentation.uiAutomation.rootInActiveWindow?.packageName}"

    fun hasPicture() = pictureBrightness() != null

    // On a fresh emulator Android can cover the player with its first-run
    // immersive tutorial. Only dismiss that specific system acknowledgement.
    private fun dismissImmersiveTutorial() {
        val root = instrumentation.uiAutomation.rootInActiveWindow ?: return
        if (root.packageName?.toString() !in setOf("com.android.systemui", "android")) return
        val hint = root.findAccessibilityNodeInfosByText("full screen") +
            root.findAccessibilityNodeInfosByText("full-screen")
        if (hint.isEmpty()) return
        root.findAccessibilityNodeInfosByText("Got it").firstOrNull {
            it.isClickable && it.text?.toString().equals("Got it", ignoreCase = true)
        }?.performAction(AccessibilityNodeInfo.ACTION_CLICK)
    }

    fun pictureBrightness(): Int? {
        if (!focused) dismissImmersiveTutorial()
        if (Build.VERSION.SDK_INT >= 24) {
            // PixelCopy samples the decoded frame, independent of the controls.
            // A transparent subtitle plane cannot satisfy the colour test.
            for (surface in surfaces) {
                val pixels = Bitmap.createBitmap(64, 36, Bitmap.Config.ARGB_8888)
                val done = CountDownLatch(1)
                var status = -1
                try {
                    PixelCopy.request(surface, pixels, { result ->
                        status = result
                        done.countDown()
                    }, Handler(Looper.getMainLooper()))
                } catch (_: IllegalArgumentException) {
                    pixels.recycle()
                    continue
                }
                if (!done.await(750, TimeUnit.MILLISECONDS)) {
                    copyStatus = "timeout"
                    continue
                }
                copyStatus = status.toString()
                if (status == PixelCopy.SUCCESS) {
                    measure(pixels)?.let { return it }
                } else pixels.recycle()
            }
        }
        // Use the composed display as well for devices without PixelCopy.
        val screen = instrumentation.uiAutomation.takeScreenshot() ?: return null
        val sample = Bitmap.createScaledBitmap(screen, 64, 36, false)
        val pixels = sample.copy(Bitmap.Config.ARGB_8888, false)
        sample.recycle()
        screen.recycle()
        return pixels?.let { measure(it) }
    }

    private fun measure(pixels: Bitmap): Int? {
        var total = 0
        var count = 0
        for (y in 6..18) for (x in 12..51) {
            val colour = pixels.getPixel(x, y)
            val cyan = minOf(Color.green(colour), Color.blue(colour))
            if (cyan > 75 && Color.red(colour) < cyan / 2) {
                total += cyan
                count++
            }
        }
        pixels.recycle()
        return if (count >= 80) total / count else null
    }

    override fun close() {
        server.close()
        worker.join(3000)
    }
}
