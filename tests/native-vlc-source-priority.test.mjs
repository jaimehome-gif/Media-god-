import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { supportsLegacyBoxWebPlayer } from "../src/components/mg/legacyBoxWebPlayer.js";
import { buildOnlyFlixEmbedUrl } from "../src/components/mg/onlyFlixEmbed.js";
import { mediaForTorrentFallback } from "../src/components/mg/automaticWebFallback.js";

const code = readFileSync(new URL("../src/components/mg/fireTvCardPlay.js", import.meta.url), "utf8")
  .replace(/^import\s+[^\n]+\n/gm, "")
  .replace("export const launchFireTvCardPlay", "const launchFireTvCardPlay");
const film = { title: "Sample Film", id: 123, tmdbId: 123, mediaType: "movie" };
const episode = { title: "Sample Show", tmdbId: 321, mediaType: "series", season: 2, episode: 11 };

function launch(media, {
  hardware = "Android 9; AFTMM", isTv = true, h264Aac = true, preferNative = false,
  hasOnlyFlix = true, hasVidCore = true,
} = {}) {
  const calls = [];
  const context = {
    navigator: { userAgent: "Mozilla/5.0 (Linux; " + hardware + "; wv) MediaGodFireTV/1.0 AmazonWebAppPlatform FireTV" },
    getPlaybackDeviceProfile: () => ({ nativeFireTv: isTv }),
    supportsLegacyBoxWebPlayer,
    prefersNativeBoxPlayer: () => preferNative,
    isNativeFireTvPlayerAvailable: () => true,
    browserCodecSupport: { h264Aac },
    mediaForTorrentFallback,
  };
  const handler = vm.runInNewContext(code+"\nlaunchFireTvCardPlay",context);
  const player = {
    play: async request => { calls.push({ mode: "native", request }); },
    playOnlyFlix: request => {
      const url = hasOnlyFlix && buildOnlyFlixEmbedUrl(request);
      if (!url) return false;
      calls.push({ mode:"web", url });
      return true;
    },
    playVidCore: request => {
      if (!hasVidCore) return false;
      calls.push({mode:"vidcore", request});
      return true;
    }
  };
  const result = handler(player,media);
  return { result, calls };
}

test("installed Fire Stick opens selectable scrapers even with native VLC present", () => {
  for (const hardware of ["Android 9; AFTMM", "Android 11; AFTKA"]) {
    const {result,calls} = launch(film, {hardware});
    assert.equal(result,true);
    assert.deepEqual(calls.map(c=>c.mode),["web"]);
    assert.match(calls[0].url,/\/tmdb\/123$/);
    const show = launch(episode, {hardware});
    assert.deepEqual(show.calls.map(c=>c.mode),["web"]);
    assert.match(show.calls[0].url,/\/tmdb\/321\?season=2&episode=11$/);
  }
});

test("second web scraper retains the exact episode if the first is unavailable", () => {
  const {calls}=launch(episode,{hasOnlyFlix:false});
  assert.deepEqual(calls.map(c=>c.mode),["vidcore"]);
  assert.equal(calls[0].request.mediaType,"tv");
  assert.equal(calls[0].request.episode,11);
  assert.equal(calls[0].request.season,2);
});

test("VLC fallback discovers verified direct media without passing iframe links", () => {
  for (const settings of [
    {hasOnlyFlix:false,hasVidCore:false},
    {hardware:"Android 9; X96", h264Aac:false},
    {hardware:"Android 9; MINIX",preferNative:true},
  ]) {
    const {result,calls}=launch({...film,url:"https://example.invalid/embed",src:"https://example.invalid/embed"},settings);
    assert.equal(result,true);
    assert.deepEqual(calls.map(c=>c.mode),["native"]);
    const {request}=calls[0];
    assert.equal(request.preferRd,true);
    assert.equal(request.verifiedPlaybackPolicy,"strict");
    assert.equal(request.skipRdLookup,false);
    assert.equal(request.skipAddonLookup,false);
    assert.equal(request.src,"");
    assert.equal(request.url,"");
  }
});

test("phone, desktop and Live TV do not enter Fire Stick scraper routing", () => {
  for (const {result,calls} of [launch(film,{isTv:false}), launch({mediaType:"live"})]) {
    assert.equal(result,false);
    assert.equal(calls.length,0);
  }
});
