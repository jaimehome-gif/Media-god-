import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildSync } from "esbuild";
import { vodPreflightIssue, prefersEnglishAudio } from "../src/components/mg/vodPreflight.js";
import { isEnglishMainTrack, episodeAutoplayCandidates, sourceAudioEvidence } from "../src/components/mg/episodeAudio.js";
import { mergeCompleteSourcePool } from "../src/components/mg/sourcePoolCompleteness.js";

const base = fileURLToPath(new URL("../src", import.meta.url));
const provider = readFileSync(base + "/components/mg/MediaPlayerProvider.jsx", "utf8");
const bundle = buildSync({
  stdin: { contents: [
    "sourceSelectorPreferences", "playbackReliability", "trustedCachedSources", "mediaTrackPreferences",
  ].map(name => 'export * from "@/components/mg/' + name + '";').join("\n"), resolveDir: base },
  bundle: true, alias: { "@": base }, platform: "node", format: "esm", write: false,
});
const selector = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const playback = (name, info = {}) => ({
  name, type: "url", src: "https://media.test/file/" + encodeURIComponent(name),
  debridCached: true, launchQualified: true, ...info,
});
const memory = new Map();
const reads = new Map();
globalThis.window = {
  location: { search: "", hostname: "media.test" },
  localStorage: {
    getItem(key) { reads.set(key, (reads.get(key) || 0) + 1); return memory.get(key) || null; },
    setItem(key, value) { memory.set(key, String(value)); },
    removeItem(key) { memory.delete(key); },
  },
};

test("an inspected direct file must be real video with main English audio and the requested episode", () => {
  const block = provider.slice(provider.indexOf("const SAFE_RD_LAUNCH_AUDIO_STATES"), provider.indexOf("const findRdLibrarySource ="));
  const launch = vm.runInNewContext(block + "\nstrictRdLaunchQualification", {
    vodPreflightIssue, prefersEnglishAudio, isEnglishMainTrack, readTrackPreferences: () => ({audioLanguage:"en-GB"}),
    getPlaybackDeviceProfile: () => ({}), readPlaybackPreferences: () => ({}), scoreSourceCompatibility: () => 0,
  });
  const data = {
    filename: "Series.S02E19.mkv", stream_url: "https://cdn.test/signed/stream?token=example",
    media_info: { audio_tracks: [{ language_iso:"eng" }], video_tracks: [{height:1080}] },
  };
  const check = patch => launch({ data: {...data, ...patch}, season:2, episode:19 }).ok;
  assert.equal(check({}), true);
  assert.equal(check({filename:"Series.S02E18-E20.mkv"}), true);
  assert.equal(check({filename:"Series.S02E18.mkv", behaviorHints:{filename:data.filename}}), false);
  for (const path of ["/watch/123", "/player.html", "/captcha/verify", "/audio.srt", "/download.zip"]) {
    assert.equal(check({stream_url:"https://cdn.test" + path}), false, path);
  }
  assert.equal(check({content_type:"text/html; charset=utf-8"}), false);
  assert.equal(check({media_info:{...data.media_info, video_tracks:[]}}), false);
  for (const tracks of [[], ["English commentary"], [{language:"English Audio Description"}], ["English [CC]"],
    [{language:"spa"},{language:"en", disposition:{comment:1}}], [{language:"eng", type:"subtitle"}]]) {
    assert.equal(check({media_info:{...data.media_info, audio_tracks:tracks}}), false, JSON.stringify(tracks));
  }
  assert.equal(check({media_info:{...data.media_info, audio_tracks:[{language:"fr"},{tags:{language:"eng"}}]}}), true);
});

test("verified English beats a cache hint or stale success and every manual alternative survives", () => {
  const main = playback("File", {mediaInfo:{audio_tracks:[{language:"en-GB"}]}});
  const rows = [
    playback("English 2160p", {mediaInfo:{audio_tracks:[{language:"fr"}]}, playbackVerified:true}),
    playback("English", {hasAudio:false}), playback("English", {hasVideo:false}),
    playback("English", {src:"https://cdn.test/watch/321", runtimeQualificationFallback:true}),
    playback("English", {autoplayRejected:true}), playback("English 4K"), main,
  ];
  const ranked = selector.sortSourceEntries(rows, "best", {mediaType:"movie"});
  assert.equal(ranked[0].item, main);
  assert.equal(ranked[0].englishEvidenceVerified, true);
  assert.deepEqual(ranked.slice(2).map(row=>[row.autoBlocked,row.autoplayReady]), Array(5).fill([true,false]));
  assert.equal(new Set(ranked.map(row => row.item)).size, rows.length);
  const pending = {label:"Instant Ready English", type:"torrent", infoHash:"a".repeat(40)};
  const [entry] = selector.sortSourceEntries([pending], "best", {mediaType:"movie"});
  assert.equal(entry.cached, false);
  assert.equal(entry.autoplayReady, false);
  assert.equal(selector.sortSourceEntries(rows, "best", {mediaType:"live"}).some(row=>row.autoBlocked),false);
  assert.equal(sourceAudioEvidence({audioTracks:["English [CC]"]}).state,"unknown");
});

test("a no-sound report applies only to the exact file on this device, including file zero", () => {
  const item = {infoHash:"a".repeat(40), addon:"Example", fileIdx:0, type:"torrent", debridCached:true};
  const other = {...item, fileIdx:1};
  assert.notEqual(selector.trustedSourceFingerprint(item),selector.trustedSourceFingerprint(other));
  assert.notEqual(selector.exactPlaybackSourceLabel(item),selector.exactPlaybackSourceLabel({...item,fileIdx:undefined}));
  selector.recordPlaybackReliability(selector.exactPlaybackSourceLabel(item),"no-sound");
  const list = selector.sortSourceEntries([item,other],"best",{mediaType:"movie"});
  assert.equal(list[0].item,other);
  assert.equal(list[0].autoBlocked,false);
  assert.equal(list[1].autoBlocked,true);
  assert.equal(selector.createNoSoundCheck({fireTv:true})(item),false);
  memory.clear();
});

test("large episode lists read episode and sound history once each and reject a conflicting filename", () => {
  reads.clear();
  const rows = Array.from({length:200},(_,i)=> playback(String(i), {filename:i ? "A.S02E19.mkv":"A.S02E20.mkv"}));
  const list = selector.sortSourceEntries(rows,"best",{mediaType:"tv",episodeContext:{tmdbId:12,season:2,episode:19}});
  assert.equal(list.length,200);
  assert.equal(list.at(-1).item,rows[0]);
  assert.equal(list.at(-1).autoBlocked,true);
  assert.equal(reads.get("mg:episode-source-health:v1"),1);
  assert.equal(reads.get(selector.PLAYBACK_RELIABILITY_KEY),1);
});

test("rejected rows cannot replace a waiting message, explicit manual playback is still possible", () => {
  const status = {type:"status",diagnostic:true,holdAutoplay:true};
  const file = playback("ENG",{launchQualified:false,autoplayRejected:true});
  assert.deepEqual(episodeAutoplayCandidates([file]),[]);
  assert.deepEqual(mergeCompleteSourcePool([status,file],[file]),[status,file]);
  assert.deepEqual(mergeCompleteSourcePool([file],[file]),[file]);
});

test("the initial VOD wait survives a complete pool refresh before discovery finishes", () => {
  const block = provider.slice(provider.indexOf("        const initialSources ="), provider.indexOf("        const initialPrimary ="));
  const file = playback("English",{hasAudio:false});
  for (const qualificationMode of [true,false]) {
    const published = vm.runInNewContext(block + "\ninitialSources", {
      qualificationMode, initialPlayableSources:[], automaticVod:true,
    });
    const merged = mergeCompleteSourcePool(published,[file],{preservePublishedStatus:qualificationMode});
    assert.equal(merged[0].type,"status");
    assert.equal(merged[1],file);
  }
});

test("duplicate provider matches cannot exhaust the inspection budget", async () => {
  const block = provider.slice(provider.indexOf("const qualifyCachedRealDebridLaunchPool ="),provider.indexOf("const restoreQualifiedLaunchRows ="));
  const calls = [];
  const pool = vm.runInNewContext(block + "\nqualifyCachedRealDebridLaunchPool", {
    prioritiseEnglishAutoplayCandidates: items => items, sourceIsConfirmedCachedForPlayback: () => true,
    sourceTargetsRealDebrid: () => true, stableDiscoveredSourceKey: item => item.id,
    window: {setTimeout,clearTimeout}, qualifyCachedRealDebridLaunchSource: async ({item}) => {
      calls.push(item.id);
      return {...item, launchQualified:true};
    },
  });
  const items = [1,1,1,1,1,1,2,3,4].map(id=>({id}));
  const result = await pool({items,scanLimit:3,targetCount:3,rejectedKeys:new Set([2])});
  assert.deepEqual(calls,[1,3,4]);
  assert.equal(result.length,3);
  assert.equal(items.length,9);
});
