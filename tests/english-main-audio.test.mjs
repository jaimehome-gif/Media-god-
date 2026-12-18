import { test } from "node:test";
import assert from "node:assert/strict";
import { sourceAudioEvidence, isEnglishMainTrack, episodeAudioState, episodeAutoplayCandidates,
  hasUnusableEpisodeAudio } from "../src/components/mg/episodeAudio.js";
import { smartSourceEvidence } from "../src/components/mg/smartSourceSelection.js";

test("language words in movie titles do not imply the language of the soundtrack", () => {
  for (const title of ["The English Patient", "The French Connection", "French Dispatch",
    "The.French.Dispatch.2021.WEB-DL", "Johnny.English.2003.1080p", "The.Italian.Job.S01E01"]) {
    assert.equal(smartSourceEvidence({ title }).audioState, "unknown", title);
    assert.equal(smartSourceEvidence({ title, language: "en" }).audioState, "english", title);
    assert.equal(smartSourceEvidence({ filename: title + ".ENG.1080p" }).audioState, "english", title);
  }
  assert.equal(smartSourceEvidence({ label:"The.English.Patient.1996.French.1080p" }).audioState, "foreign");
});

test("an English subtitle does not identify the main audio", () => {
  for (const label of ["Movie.2026.ENG.SUBS.mkv", "English forced subtitles", "Subs: ENG, FR",
    "Captions: English", "Multi.Subs", "English/French subtitles", "Film.Eng.SDH.mkv"]) {
    assert.equal(smartSourceEvidence({ label }, "english").languageRank, 3, label);
  }
  for (const label of ["Japanese audio | Subs: EN, FR", "French 1080p ENG.SUBS",
    "Hindi Audio • English subtitles", "Audio French - Subs English", "English subtitles French Audio"]) {
    assert.equal(episodeAudioState({ label }), "foreign", label);
  }
  assert.equal(episodeAudioState({ label: "English Audio | Subtitles: Spanish" }), "english");
});

test("explicit track language and role outrank misleading release names and commentary", () => {
  const claims = { name: "Movie.ENG.2160p", englishAudio: true, audioLanguage: "en" };
  const media_info = { streams: [
    { codec_type: "video", tags: { language: "eng" } },
    { codec_type: "subtitle", tags: { language: "eng" } },
    { codec_type: "audio", tags: { language: "fr", title: "English" } },
    { codec_type: "audio", tags: { language: "eng" }, disposition: { comment: 1 } },
    { codec_type: "audio", language: "eng", disposition: { visual_impaired: 1 } },
  ] };
  const source = { ...claims, media_info };
  assert.deepEqual(sourceAudioEvidence(source), { state: "foreign", verified: true });
  assert.equal(smartSourceEvidence(source, "english").languageRank, 4);
  assert.equal(isEnglishMainTrack({ kind: "subtitles", lang: "en" }), false);
  assert.equal(isEnglishMainTrack({ lang: "en", attrs: { CHARACTERISTICS: "public.accessibility.describes-video" } }), false);
  assert.equal(isEnglishMainTrack({ lang: "eng", tags: { title: "Commentary" } }), false);
  assert.equal(isEnglishMainTrack({ lang: "eng", descriptive: true }), false);
  assert.equal(isEnglishMainTrack({ lang: "eng", commentary: true }), false);
  assert.equal(isEnglishMainTrack({ lang_iso: "und", tags: { LANGUAGE: "en_GB" } }), true);
});

test("main English tracks override the default foreign track and permit multilingual files", () => {
  const tracks = [{ language: "fr", selected: true }, { languageCode: "en-GB", selected: false }];
  for (const source of [{ audioTracks: tracks }, { media_info: { audioTracks: tracks } },
    { mediaInfo: { audio_tracks: [] }, audio_tracks: tracks }, { probe: { tracks: [
      { type: "video" }, { type: "audio", tags: { LANGUAGE: "eng" } }] } }]) {
    assert.deepEqual(sourceAudioEvidence(source), { state: "english", verified: true });
    assert.equal(smartSourceEvidence(source, "foreign").languageRank, 0);
  }
  assert.equal(smartSourceEvidence({ audioLanguages: ["fr", "en-US"] }).languageRank, 1);
  assert.equal(smartSourceEvidence({ audioLanguage: "fr", language: "english" }).languageRank, 4);
  assert.equal(smartSourceEvidence({ audioLanguage: "multi" }).languageRank, 2);
});

test("confirmed missing audio is blocked while empty or incomplete track lists remain unverified", () => {
  for (const source of [{ hasAudio: false }, { media_info: {has_audio:false} }, { error_code:"RD_NO_AUDIO_TRACKS" }]) {
    assert.equal(hasUnusableEpisodeAudio(source), true);
    assert.equal(smartSourceEvidence(source).languageLabel, "No audio");
  }
  const unlabelled = { audioTracks: [{ language:"fr" }, { language:"und", name:"Main" }] };
  assert.equal(episodeAudioState(unlabelled), "unknown");
  assert.equal(hasUnusableEpisodeAudio(unlabelled), false);
  assert.deepEqual(sourceAudioEvidence({ mediaInfo: { audio_tracks: [] } }), {state:"unknown", verified:false});
  assert.equal(smartSourceEvidence({ audioTracks: [{ lang:"und" }], name:"ENG" }).languageRank, 3);
});

test("automatic candidates keep individual user choices and compare audio before quality", () => {
  const candidates = [
    { id:1, label:"720p Dual Audio" }, { id:2, audioLanguage:"fr", label:"ENG" },
    { id:3, title:"No Country for Old Men" }, { id:4, name:"⛿ ᴇɴ 4K" },
    { id:5, name:"HD", audioTracks:[{lang:"en-GB"}] }, { id:6, has_audio:false },
    { id:7, audioTracks:[{lang:"en",commentary:true}] }, { id:8, name:"It" },
  ];
  assert.deepEqual(episodeAutoplayCandidates(candidates).map(row=>row.id), [5,4,1,3,8]);
  assert.equal(candidates.length, 8);
  assert.equal(smartSourceEvidence({}, "multi").languageRank, 2);
});
