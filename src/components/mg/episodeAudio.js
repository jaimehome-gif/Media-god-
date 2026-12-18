const clean = value => String(value ?? "").trim().toLowerCase().replace(/_/g, "-");
const commentary = /commentary|audio[ ._-]*description|descriptive|visually[ ._-]*impaired|describes-video/i;
const unknown = /^(?:und|unknown|original|default|auto|n\/a|none|null|unspecified|unlabelled|unlabeled|zxx|mis)$/i;
const english = /(?:^|[^a-z])(?:en|eng|english|ᴇɴ|ᴇɴɢ|ᴇɴɢʟɪꜱʜ)(?=$|[^a-z])/i;
const multi = /^(?:mul)$|\b(?:multi|dual)(?:[ .-]?(?:audio|lang(?:uage)?))?\b|ᴍᴜʟᴛɪ/i;
// In free text, two-letter words like "It", "No" and "He" can be film titles.
// Recognise short ISO codes in real language fields instead.
const foreign = /\b(?:rus|russian|ukr|ukrainian|hin|hindi|tam|tamil|tel|telugu|spa|spanish|fre|fra|french|truefrench|ger|deu|german|ita|italian|por|portuguese|pol|polish|tur|turkish|ara|arabic|jpn|japanese|kor|korean|chi|zho|chinese|mandarin|cantonese|dut|nld|dutch|swe|swedish|nor|norwegian|dan|danish|fin|finnish|cze|ces|czech|slo|slk|slovak|hun|hungarian|rum|ron|romanian|bul|bulgarian|gre|ell|greek|heb|hebrew|ind|indonesian|tha|thai|vie|vietnamese)\b/i;
const subTag = /\b(?:sub(?:s|bed|titles?)?|hard[ .-]?subs?|captions?|cc|sdh|srt|vtt)\b/i;
const stripSubtitles = value => {
  const text = clean(value).replace(/[[({]\s*(cc|sdh|subs?|subtitles?|captions?)\s*[\])}]/g, " $1").replace(/(?:https?:\/\/|magnet:\?)\S+/g, " ");
  if (!subTag.test(text)) return text;
  // Handle lists on either side of a subtitle marker without looking at a
  // different metadata field, e.g. "Japanese audio | Subs: EN, FR".
  return text
    .replace(/\b(?:sub(?:s|titles?)?|captions?|cc|sdh)\s*[:=]\s*(?:[a-z]{2,12}\s*[,/+&]\s*){0,8}[a-z]{2,12}\b/gi, " ")
    .replace(/\b(?:[a-z]{2,12}\s*[,/+&]\s*){0,8}[a-z]{2,12}(?:\s+|[.\])-]+)(?:forced[ .-]+)?(?:hard[ .-]?)?(?:sub(?:s|bed|titles?)?|captions?|cc|sdh|srt|vtt)\b/gi,
      phrase => /^(?:en|eng|english|multi|dual|[a-z]{2,3})\b/.test(phrase) || foreign.test(phrase) ? " " : phrase)
    .replace(/\b(?:sub(?:s|titles?)?|captions?|cc|sdh)[ .:[(-]+(?:[a-z]{2,12}\s*[,/+&]\s*){0,8}[a-z]{2,12}\b/gi, " ");
};

// A film's title can contain a language name. Keep explicit audio tags and
// the technical part of a release name, ignoring words in the title itself.
function releaseLabel(value) {
  const label = stripSubtitles(value);
  const boundary = /\b(?:(?:19|20)\d\d|s\d{1,3}e\d{1,4})\b/.exec(label);
  if (boundary && !/\b(?:audio|dub(?:bed)?)\b/.test(label.slice(0, boundary.index))) {
    return label.slice(boundary.index);
  }
  // Without a year, "French Connection" is prose, "French Audio" is a tag.
  return label.replace(/\b[a-z]+\b(?=[ .-]+([a-z]+)\b)/g, (word, next) => {
    if (!english.test(word) && !foreign.test(word)) return word;
    return /^(?:audio|dub|dubbed|main|dual|multi|aac|dts|ac|ddp|atmos|hd|uhd|web|webdl|webrip|bluray|remux|mkv|mp)$/i.test(next)
      || english.test(next) || foreign.test(next) ? word : "";
  });
}

const trackLabel = track => [typeof track === "string" ? track : "", track?.language, track?.lang, track?.name, track?.label, track?.title, track?.description,
  track?.tags?.title, track?.tags?.TITLE, track?.attrs?.NAME, track?.attrs?.CHARACTERISTICS]
  .filter(Boolean).join(" ");
const flagged = value => value === true || value === 1 || value === "1";
const secondary = track => [track?.commentary, track?.descriptive, track?.disposition?.comment,
  track?.disposition?.visual_impaired].some(flagged) || commentary.test(trackLabel(track));
const trackKind = track => clean(track?.codec_type || track?.type || track?.kind ||
  track?.stream_type || track?.attrs?.TYPE);
const notAudio = track => /^(?:video|v|subtitle|subtitles|s|text|caption|captions|data|attachment)$/.test(trackKind(track));

function languageState(value) {
  const text = stripSubtitles(value);
  if (!text || unknown.test(text)) return "unknown";
  if (english.test(text)) return "english";
  if (multi.test(text)) return "multi";
  return foreign.test(text) || /^[a-z]{2,3}(?:-[a-z]{2,4})?$/.test(text) ? "foreign" : "unknown";
}

function trackState(track) {
  // A provider may call a French track "English". Prefer the track code.
  for (const value of [track?.language_iso, track?.lang_iso, track?.languageCode,
    track?.language_code, track?.tags?.language, track?.tags?.LANGUAGE,
    track?.language, track?.lang, track?.attrs?.LANGUAGE]) {
    if (!value) continue;
    const state = languageState(value);
    if (state === "english" || state === "foreign") return state;
  }
  const label = stripSubtitles(typeof track === "string" ? track : trackLabel(track));
  if (english.test(label)) return "english";
  return foreign.test(label) ? "foreign" : "unknown";
}

export function isEnglishMainTrack(track) {
  return !!track && !notAudio(track) && !secondary(track) && trackState(track) === "english";
}

// Empty snapshots can be normal during loading. A later populated list takes
// precedence. Never read subtitle language from a mixed stream inventory.
export function audioTracksFor(source) {
  for (const info of [source?.mediaInfo, source?.media_info, source?.probe,
    source?.mediaProbe, source?.media_probe, source]) {
    if (!info) continue;
    for (const list of [info.audioTracks, info.audio_tracks, info.audios, info.audio]) {
      if (!Array.isArray(list) || !list.length) continue;
      const audio = list.filter(track => track && !notAudio(track));
      if (audio.length) return audio;
    }
    for (const list of [info.streams, info.tracks]) {
      if (!Array.isArray(list)) continue;
      const audio = list.filter(track => /^(?:audio|a)$/.test(trackKind(track)));
      if (audio.length) return audio;
    }
  }
  return [];
}

const evidence = (state, verified = false) => ({ state, verified });

// "Verified" refers to inspected main-track language, never to readiness of
// the transport, decoder, or the actual sound output on a particular device.
export function sourceAudioEvidence(source, extraText = "", languageHint = "unknown") {
  const tracks = audioTracksFor(source);
  if (tracks.length) {
    const main = tracks.filter(track => !secondary(track));
    if (!main.length) return evidence("commentary", true);
    const states = main.map(trackState);
    if (states.includes("english")) return evidence("english", true);
    if (states.every(state => state === "foreign")) return evidence("foreign", true);
    if (source?.runtimeEnglishAudioVerified === true) return evidence("english", true);
    return evidence("unknown");
  }
  const info = source?.mediaInfo || source?.media_info || source?.probe;
  if (source?.hasAudio === false || source?.has_audio === false ||
      info?.hasAudio === false || info?.has_audio === false ||
      /^(?:RD_)?NO_AUDIO_TRACKS$/i.test(source?.errorCode || source?.error_code || "")) {
    return evidence("silent", true);
  }
  if (source?.runtimeEnglishAudioVerified === true || source?.englishMainAudio === true) {
    return evidence("english", true);
  }
  const labels = [source?.filename, source?.name, source?.description, source?.label,
    source?.title, source?.path, source?.file, source?.audio, source?.quality, source?.release, source?.behaviorHints?.filename,
    source?.behavior_hints?.filename, extraText].filter(value => typeof value === "string" && value);
  const label = labels.map(releaseLabel).join(" ");
  if (commentary.test(label)) return evidence("commentary");

  // Audio-specific fields outrank generic catalogue language and release tags.
  const audio = [source?.audioLanguage, source?.audio_language, source?.audioLanguages, source?.audio_languages]
    .flat().filter(value => value != null && String(value).trim());
  const states = (audio.length ? audio : [source?.language, source?.languages, source?.lang].flat())
    .filter(Boolean).map(languageState);
  if (states.includes("english")) return evidence("english");
  if (states.includes("multi")) return evidence("multi");
  if (states.length && states.every(state => state === "foreign")) return evidence("foreign");
  if (source?.english_audio === true || source?.englishAudio === true || english.test(label)) return evidence("english");
  if (multi.test(label)) return evidence("multi");
  if (foreign.test(label)) return evidence("foreign");
  if (!labels.length && !states.length && ["english", "foreign", "multi"].includes(languageHint)) {
    return evidence(languageHint);
  }
  return evidence("unknown");
}

export const episodeAudioState = source => sourceAudioEvidence(source).state;
export const audioEvidenceRank = ({ state, verified }) => state === "english" ? (verified ? 0 : 1) :
  state === "multi" ? 2 : state === "unknown" ? 3 : 4;
export const episodeAudioRank = source => audioEvidenceRank(sourceAudioEvidence(source));
export const hasUnusableEpisodeAudio = source => episodeAudioRank(source) === 4;

// Parse each source once. Preserve original order for ties and leave manual
// alternatives in the untouched input list.
export const episodeAutoplayCandidates = sources => (Array.isArray(sources) ? sources : [])
  .filter(source => source && !source.diagnostic && !source.autoplayRejected && source.type !== "status")
  .map((source, index) => ({ source, index, rank: episodeAudioRank(source) }))
  .filter(({ rank }) => rank < 4)
  .sort((a, b) => a.rank - b.rank || a.index - b.index)
  .map(({ source }) => source);
