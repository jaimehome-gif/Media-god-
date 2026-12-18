import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const read = name => readFileSync(new URL(
  "../firetv-android/app/src/main/java/com/mediagod/firetv/" + name + ".kt",
  import.meta.url
), "utf8");
const vlc = read("CompatibilityPlayerActivity");
const output = read("VodVideoSurface");
const restore = vlc.slice(vlc.indexOf("private fun restoreVideo"), vlc.indexOf("private fun showPausedControls"));

test("Fire TV VOD reconnects the same VLC player only after surface loss", () => {
  assert.match(vlc, /if \(payload.optBoolean\("live", false\)\) \{\s*player.attachViews\(videoLayout, null, true, false\)\s*\} else \{\s*val surface = VodVideoSurface/);
  assert.match(output, /onSurfacesDestroyed[\s\S]*ready = false[\s\S]*pending = true/);
  assert.match(output, /onSurfacesCreated[\s\S]*ready = true[\s\S]*schedule\(\)/);
  assert.match(output, /if \(!player.vlcVout.areViewsAttached\(\)\) \{[\s\S]*player.detachViews\(\)\s*player.attachViews\(layout, null, true, false\)\s*return@Runnable/);
  assert.match(output, /if \(!ready\) return@Runnable/);
  assert.match(output, /player.updateVideoSurfaces\(\)/);
  assert.doesNotMatch(output, /player\.(play|pause|stop|release)\(|FLAG_KEEP_SCREEN_ON/);
});

test("Wake waits for focus and real pixels, cancels stale repairs, and refreshes equal-sized outputs", () => {
  assert.match(output, /closed \|\| !pending \|\| !resumed \|\| !layout.hasWindowFocus\(\)/);
  assert.match(output, /!layout.isShown \|\| layout.width < 2 \|\| layout.height < 2/);
  assert.match(output, /fun close\(\) \{\s*closed = true\s*layout.removeCallbacks\(repair\)\s*player.vlcVout.removeCallback\(this\)/);
  assert.match(vlc, /vodSurface\?\.close\(\)[\s\S]*player\.release\(\)/);
  assert.match(restore, /resultSent \|\| vlcPlayer !== player \|\| !foreground \|\| isFinishing/);
  assert.match(restore, /lastVoutWidth = 0\s*lastVoutHeight = 0\s*syncVideoSurfacePixels\(player\)/);
});

test("Viewer pause and lifecycle pause have separate intent, with a precise paused redraw", () => {
  const hold = restore.slice(restore.indexOf("if (viewerPaused)"), restore.indexOf("else if (resumeAfterPause)"));
  assert.match(hold, /replaced && player.isSeekable && !userSeeking/);
  assert.match(hold, /player.setTime\(currentBookmark\(\), false\)/);
  assert.doesNotMatch(hold, /\.play\(|startCompatibilityPlayback|restartAtCurrentPosition/);
  assert.match(vlc, /KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_MEDIA_STOP -> \{ setViewerPlayback\(false\)/);
  assert.match(vlc, /resumeAfterPause = !viewerPaused/);
  assert.match(vlc, /putBoolean\("mg_vod_paused", viewerPaused\)/);
  assert.match(vlc, /savedInstanceState.getLong\(PlayerActivity.EXTRA_POSITION_MS, startPositionMs\)/);
  assert.match(vlc, /if \(viewerPaused\) \{\s*showPausedControls\(\)[\s\S]*?return\s*\}\s*try \{\s*val options/);
});
