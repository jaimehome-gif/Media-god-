# Fire TV 1.4.131 paused film test build

The reported defect is a black screen after the Fire Stick screensaver covers a paused movie. This branch tests the native player changes separately from the automatic update channels. The previous signed 1.4.130 release and sources remain intact at GitHub commit `6e5b1bacaf93482635d2879e36fcd96642302f27`.

## Review

LibVLC 3.6.5 detaches its output and disables the video track when either SurfaceView is destroyed. For films and episodes, the new callback reconnects lost views on a focused, measured screen, resends sizes even at unchanged resolution, then requests the paused frame with a precise seek on seekable sources. Recovery keeps the active media player. Pause intent is distinct from a pause imposed on backgrounding. If Android instead destroys the process, restoration holds the bookmark with a Play prompt until the viewer starts the decoder. No stream URL is added to saved instance state.

Media3 released the player in onPause but relied on onStart to restore it. On a pause without a stop, onResume now recreates a missing VOD player. Preparation uses the saved millisecond position and playback intent. Live streams retain their original routing and default start position. No changes to the phone, catalogue, scrapers, login, Live TV providers, permissions, screensaver settings, or audio/video libraries.

The following are the original SHA-256 values from the signed release's source. The release candidate locks the reviewed replacements and new surface handler in the same protection check. No other tracked player hash changes.

- CompatibilityPlayerActivity.kt `102c74a1312e07b504ed7fc9ab45765f1122a2c4d4b64848ccc0159817e1b60f`
- PlayerActivity.kt `d118db73344d014c6cf3fb784401a64fa8e874ac8c2d2c0941b756b050fe1397`

## Verification

Run npm run test:regression and the Fire TV connected Android tests. Two local, video-only clips change colour once a second. The emulator stops and resumes the VLC activity, checks the paused picture and timeline, then checks that the picture changes after Play. The debug manifest keeps the player in the test process so the checks can read the actual playback clock. The signed release retains the separate player process. Media3 also exercises a pause with no stop, a full stop, and activity recreation. The signed upgrade check installs version 1.4.130 followed by 1.4.131.

Physical Fire Stick acceptance is outstanding. Before promoting, pause a film and an episode, wait for the actual screensaver, wake with a directional button, check that the picture returns without sound or timeline movement, and press Play to verify moving video and sound at the bookmark. Repeat, including a second wake, seek, Back, Continue Watching, and ordinary Live TV playback.
