package com.mediagod.firetv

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
 * Recreate androidTest/assets/wake-film.mp4 with:
 * ffmpeg -f lavfi -i 'color=c=cyan:s=256x144:r=10:d=60' \
 *   -f lavfi -i 'anullsrc=r=24000:cl=mono:d=60' \
 *   -vf "drawbox=c=0x009999:t=fill:enable='gte(mod(t,2),1)'" \
 *   -c:v libx264 -g 10 -profile:v baseline -pix_fmt yuv420p -c:a aac \
 *   -metadata:s:a:0 language=eng -movflags +faststart wake-film.mp4
 */
internal class LocalWakeFilm : Closeable {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val bytes = instrumentation.context.assets.open("wake-film.mp4").use { it.readBytes() }
    private val server = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
    val url = "http://127.0.0.1:${server.localPort}/wake-film.mp4"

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
            append("Content-Type: video/mp4\r\nAccept-Ranges: bytes\r\n")
            append("Content-Length: $length\r\nConnection: close\r\n\r\n")
        }
        out.write(headers.toByteArray())
        if (!request.startsWith("HEAD ")) out.write(bytes, start, length)
    }

    fun hasPicture() = pictureBrightness() != null

    // Sample the composed display, including the SurfaceView on the other
    // side of the VLC process boundary. UI labels alone must never pass.
    fun pictureBrightness(): Int? {
        val screen = instrumentation.uiAutomation.takeScreenshot() ?: return null
        val sample = Bitmap.createScaledBitmap(screen, 64, 36, false)
        val pixels = sample.copy(Bitmap.Config.ARGB_8888, false)
        sample.recycle()
        screen.recycle()
        if (pixels == null) return null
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
