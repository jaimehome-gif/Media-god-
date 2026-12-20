import { episodeSourceMatchesRequest } from "./episodeSourcePolicy.js";
import { classifyTvBoxSource } from "./tvBoxSourceGate.js";

export const ARCHIVE = "Internet Archive";
export function availableIndexes(media) {
  if (!media || media.type === "live" || media.mediaType === "live") return [];
  if (media.mediaType === "movie") return ["Torrentio", "TorrentsDB", "Public Domain Movies", ARCHIVE];
  if (media.mediaType === "tv" && Number.isInteger(+media.season) && media.season != null &&
      +media.season >= 0 && Number.isInteger(+media.episode) && +media.episode > 0) {
    return ["Torrentio", "TorrentsDB", "StremSRC"];
  }
  return [];
}

// Display only the selected index's own rows. Discovery may merge identical
// copies across several indexers. Keep the original file index and resolver.
export function fromIndex(rows, name, media) {
  if (!availableIndexes(media).includes(name) || !Array.isArray(rows)) return [];
  return rows.filter(row => {
    if (!row || row.live || row.type === "live") return false;
    const names = [row.addon, ...(Array.isArray(row.sourceAddons) ? row.sourceAddons : [])];
    if (!names.some(n => String(n).toLowerCase() === name.toLowerCase())) return false;
    if (media.mediaType === "tv" && !episodeSourceMatchesRequest(row, media)) return false;
    const kind = classifyTvBoxSource(row).kind;
    return kind === "media" || (kind !== "webpage" && /^magnet:\?xt=urn:btih:/i.test(row.src || row.url || row.magnet || ""));
  });
}

const words = value => String(value || "").toLowerCase().normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export function archiveRows(payload, media) {
  if (media?.mediaType !== "movie" || !Array.isArray(payload?.streams)) return [];
  const title = words(media.rdTitle || media.title);
  const year = String(media.rdYear || media.year || "").slice(0,4);
  const seen = new Set(), result = [];
  for (const item of payload.streams.slice(0,100)) {
    let url;
    try { url = new URL(item.url); } catch { continue; }
    if (url.origin !== "https://archive.org" || url.username || url.password || url.search || url.hash ||
        !/^\/download\/[\w.-]+\/[^?#]+\.(mp4|m4v|mkv|webm)$/i.test(url.pathname) ||
        /%2f|%5c|%00/i.test(url.pathname) || seen.has(url.href)) continue;
    const label = String(item.title || "").split("\n");
    const match = label[0]?.match(/^(.+?)\s*\((\d{4})\)\s*$/);
    if (!title || !match || words(match[1]) !== title || (year && match[2] !== year)) continue;
    if (/\b(trailer|sample|excerpt|preview|teaser|commentary)\b/i.test(words(url.pathname))) continue;
    const quality = label.join(" ").match(/\b(2160|1080|720|576|480|360)p\b/i)?.[0];
    const size = label.join(" ").match(/\b[\d.]+\s*(?:GB|MB)\b/i)?.[0];
    const format = url.pathname.split(".").pop().toUpperCase();
    const text = [media.rdTitle || media.title, match[2], quality, format, size].filter(Boolean).join(" · ");
    seen.add(url.href);
    result.push({type:"url", src:url.href, url:url.href, addon:ARCHIVE, title:text, label:text});
  }
  return result;
}

export async function lookupIndex(name, media, player, invoke, signal) {
  if (!availableIndexes(media).includes(name)) return [];
  if (name !== ARCHIVE) {
    const data = await player.prepare({
      ...media, src:"", url:"", video_url:"", sources:[], completeSources:[],
      skipAddonLookup:false, skipRdLookup:true, noRd:true, verifiedPlaybackPolicy:"manual",
      includeAddonNames:[name],
    });
    return fromIndex(data?.discoveredSources || data?.completeSources, name, media);
  }
  let id = media.imdbId || media.imdb_id;
  const valid = x => /^tt[0-9]{5,12}$/.test(String(x));
  if (!valid(id)) {
    const response = await invoke("resolveImdb", {
      tmdb_id:media.tmdbId || media.tmdb_id || media.id, media_type:"movie",
      title:media.rdTitle || media.title, year:media.rdYear || media.year,
    });
    id = (response?.data ?? response)?.imdb_id;
  }
  if (!valid(id) || signal.aborted) return [];
  const response = await fetch("https://archive-addon.onrender.com/stream/movie/" + id + ".json", {
    signal, credentials:"omit", referrerPolicy:"no-referrer", redirect:"error",
  });
  if (!response.ok) throw new Error("Archive unavailable");
  return archiveRows(await response.json(), media);
}

export function manualPlayback(media, items, selected, preferNativeVlc = true) {
  if (!items.includes(selected)) throw new Error("Unknown selection");
  const keep = item => ({...item, preferNativeVlc});
  return {
    ...media, src:"", url:"", video_url:"", skipAddonLookup:true, skipRdLookup:true,
    verifiedPlaybackPolicy:"manual", manualSourceSelection:true, preparedEpisodeHandoff:true,
    preferRd:selected.type === "rd", sources:[keep(selected)],
    completeSources:[selected, ...items.filter(i=>i!==selected)].map(keep),
    discoveredSources:[], openSourcesDrawer:false,
  };
}
