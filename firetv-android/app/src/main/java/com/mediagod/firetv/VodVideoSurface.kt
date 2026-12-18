package com.mediagod.firetv

import org.videolan.libvlc.MediaPlayer
import org.videolan.libvlc.interfaces.IVLCVout
import org.videolan.libvlc.util.VLCVideoLayout

/**
 * A Fire OS dream can replace either SurfaceView, even without stopping the
 * Activity. LibVLC 3.6 detaches BOTH views in that case. The media, audio and
 * playback clock still belong to the existing player.
 */
internal class VodVideoSurface(
    private val player: MediaPlayer,
    private val layout: VLCVideoLayout,
    private val onRestored: (lostSurface: Boolean) -> Unit
) : IVLCVout.Callback {
    private var ready = false
    private var lost = false
    private var pending = false
    private var closed = false
    private var resumed = false

    val canPlay: Boolean
        get() = resumed && !closed && !pending

    fun attach() {
        player.vlcVout.addCallback(this)
        player.attachViews(layout, null, true, false)
    }

    fun pause() {
        resumed = false
        pending = true
        layout.removeCallbacks(repair)
    }

    fun resume() {
        resumed = true
        schedule()
    }

    fun focusChanged(hasFocus: Boolean) {
        if (!hasFocus) pending = true else schedule()
    }

    override fun onSurfacesDestroyed(vout: IVLCVout) {
        ready = false
        lost = true
        pending = true
        schedule()
    }

    override fun onSurfacesCreated(vout: IVLCVout) {
        ready = true
        // VLC enables its video track after notifying application callbacks.
        // Post the refresh so we never mutate its callback list mid-dispatch.
        schedule()
    }

    fun schedule() {
        if (!pending || closed || !resumed) return
        layout.removeCallbacks(repair)
        layout.post(repair)
    }

    private val repair = Runnable {
        if (closed || !pending || !resumed || !layout.hasWindowFocus() ||
            !layout.isShown || layout.width < 2 || layout.height < 2) return@Runnable

        if (!player.vlcVout.areViewsAttached()) {
            ready = false
            lost = true
            // Dispose of the old layout helper before reusing its views.
            // attachViews may call onSurfacesCreated synchronously, or later.
            player.detachViews()
            player.attachViews(layout, null, true, false)
            return@Runnable
        }
        if (!ready) return@Runnable
        pending = false
        val replaced = lost
        lost = false
        if (replaced) player.setVideoTrackEnabled(true)
        player.updateVideoSurfaces()
        layout.invalidate()
        onRestored(replaced)
    }

    fun close() {
        closed = true
        layout.removeCallbacks(repair)
        player.vlcVout.removeCallback(this)
    }
}
