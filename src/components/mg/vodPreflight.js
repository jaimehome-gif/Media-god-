import { classifyTvBoxSource } from "./tvBoxSourceGate.js";
import { isVerificationChallengeStream } from "./verificationChallengeGuard.js";
import { episodeSourceMismatchReason } from "./episodeSourcePolicy.js";

export const prefersEnglishAudio = language =>
  /^(?:en|eng|english)(?:[-_][a-z]{2,4})?$/i.test(String(language || "en").trim());

// This is a negative check only. A signed, extensionless URL may be valid,
// and an uninspected torrent is still eligible for resolution. Neither one
// proves the presence of English audio or that a decoder can play it.
export function vodPreflightIssue(item, context = {}, resolved = false) {
  if (!item || item.autoplayRejected) return "rejected_file";
  const info = item.mediaInfo || item.media_info || item.probe;
  const url = String(resolved ? item.stream_url || "" :
    item.src || item.url || item.stream_url || item.providerPlaybackUrl || "").trim();
  if (isVerificationChallengeStream(item) ||
      (url && url !== (item.url || item.src) && isVerificationChallengeStream({ url }))) {
    return "verification_required";
  }
  if (resolved || /^https?:/i.test(url)) {
    if (classifyTvBoxSource({ url, type: resolved ? "url" : item.type }).kind !== "media") {
      return "not_direct_media";
    }
    const mime = String(item.contentType || item.content_type || item.mimeType || item.mime_type || "");
    if (/^(?:text\/(?:html|vtt)|application\/(?:json|xhtml\+xml)|image\/|audio\/)/i.test(mime) ||
        /\.(?:srt|vtt|ass|nfo|jpg|png|zip|rar|txt)$/i.test(url.split(/[?#]/, 1)[0])) {
      return "not_video";
    }
  }
  if (item.hasVideo === false || item.has_video === false ||
      info?.hasVideo === false || info?.has_video === false) return "no_video_tracks";
  if (context?.season != null && context?.episode != null) {
    // A pack label is weaker evidence than the file returned by the resolver.
    const file = resolved ? { filename: item.filename || info?.filename } : item;
    return episodeSourceMismatchReason(file, context);
  }
  return "";
}
