import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const player = readFileSync(new URL(
  "../firetv-android/app/src/main/java/com/mediagod/firetv/PlayerActivity.kt",
  import.meta.url
), "utf8");

function method(name) {
  const start = player.indexOf("fun " + name + "(");
  assert.notEqual(start, -1, name);
  return player.slice(start, player.indexOf("\n    }", start));
}

test("Fire TV restores released Media3 VOD even when a screensaver skipped onStop/onStart", () => {
  assert.match(method("onPause"), /releasePlayer\(\)/);
  const resume = method("onResume");
  assert.match(resume, /resultSent \|\| isFinishing \|\| compatibilityPlayerOpen [^\n]*return/);
  assert.match(resume, /if \(!live && player == null\) initialisePlayer\(\)/);
  assert.doesNotMatch(resume, /\.play\(\)|\.seekTo\(|FLAG_KEEP_SCREEN_ON/);
  assert.match(method("initialisePlayer"), /player != null \|\| resultSent \|\| compatibilityPlayerOpen/);
  assert.match(method("restoreControllerVisibility"), /!live && !shouldPlayWhenReady && player\?\.playWhenReady == false[\s\S]*showControllerTemporarily\(\)/);
});

test("Media3 preserves paused state and exact position across release and activity recreation", () => {
  const release = method("releasePlayer");
  assert.ok(release.indexOf("rememberPlaybackState()") >= 0 &&
    release.indexOf("rememberPlaybackState()") < release.indexOf("activePlayer.release()"));
  assert.doesNotMatch(release, /shouldPlayWhenReady = activePlayer\.playWhenReady/);
  assert.match(method("rememberPlaybackState"), /restorePositionMs = max\(0L, it\.currentPosition\)[\s\S]*if \(!strictEnglishStartupPending\) shouldPlayWhenReady = it\.playWhenReady/);
  const save = method("onSaveInstanceState");
  assert.match(save, /!live && !resultSent && !compatibilityPlayerOpen[\s\S]*rememberPlaybackState\(\)/);
  assert.match(save, /putLong\(EXTRA_POSITION_MS, restorePositionMs\)/);
  assert.match(save, /putBoolean\(STATE_PLAY_WHEN_READY, shouldPlayWhenReady\)/);
  assert.doesNotMatch(save, /putString|streamUrl|headers|payload/);
  const create = method("onCreate");
  assert.match(create, /!live && savedInstanceState != null[\s\S]*getLong\(EXTRA_POSITION_MS, initialPositionMs\)/);
  assert.match(create, /shouldPlayWhenReady = savedInstanceState\.getBoolean\(STATE_PLAY_WHEN_READY, true\)/);
});

test("Media3 prepares at the paused frame and leaves Live TV at its default position", () => {
  const init = method("initialisePlayer");
  assert.match(init, /if \(live\) \{\s*exoPlayer\.setMediaItem\(mediaItem\)\s*\} else \{\s*exoPlayer\.setMediaItem\(mediaItem, restorePositionMs\)\s*\}\s*exoPlayer\.prepare\(\)/);
  assert.doesNotMatch(init, /seekTo\(restorePositionMs\)/);
  assert.match(init, /exoPlayer\.playWhenReady =\s*shouldPlayWhenReady && !holdForEnglishStartup/);
});
