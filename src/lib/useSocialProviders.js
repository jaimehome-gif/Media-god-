import { useCallback, useEffect, useState } from "react";
import { base44 } from "@/api/base44Client";

export function needsBrowserApproval() {
  // The sign-in page can mount before the Android media bridge is ready.
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return /MediaGodFireTV|MediaGodMobile|AndroidMobile|\bwv\b/i.test(ua);
}

export function rememberSocialDestination(path) {
  try {
    if (path === "/device-login") {
      window.sessionStorage.setItem("mg:social-return-path", path);
    } else {
      window.sessionStorage.removeItem("mg:social-return-path");
    }
  } catch { /* A browser with restricted session storage can still sign in. */ }
}

// Retry only the public availability lookup. An OAuth code or exchange ticket
// must never be resubmitted by this mechanism.
export function useSocialProviders() {
  const [availableProviders, setAvailable] = useState({});
  const [socialStatus, setStatus] = useState("loading");
  const [generation, setGeneration] = useState(0);
  const retrySocial = useCallback(() => setGeneration(value => value + 1), []);
  useEffect(() => {
    let active = true;
    let timer;
    setStatus("loading");
    const load = async attempt => {
      try {
        const response = await base44.auth.getSocialProviders();
        if (!active) return;
        if (!Array.isArray(response?.providers)) throw new Error("Provider list unavailable");
        const enabled = {};
        for (const entry of response.providers) {
          if (entry?.configured === true && ["google","facebook","microsoft","apple"].includes(entry.id)) {
            enabled[entry.id] = true;
          }
        }
        setAvailable(enabled);
        setStatus("ready");
      } catch (error) {
        if (!active) return;
        if (attempt === 0 && (!error?.status || error.status >= 500)) {
          timer = window.setTimeout(() => load(1), 650);
          return;
        }
        setAvailable({});
        setStatus("unavailable");
      }
    };
    void load(0);
    window.addEventListener("online", retrySocial);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", retrySocial);
    };
  }, [generation, retrySocial]);
  return { availableProviders, socialStatus, retrySocial };
}
