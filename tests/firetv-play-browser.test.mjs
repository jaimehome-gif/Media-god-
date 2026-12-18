import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import puppeteer from "puppeteer-core";

const executablePath = [process.env.CHROME_BIN, process.env.PUPPETEER_EXECUTABLE_PATH,
  "/usr/lib/chromium/chromium", "/usr/bin/google-chrome"].find(path => path && existsSync(path));
const root = fileURLToPath(new URL("../", import.meta.url));
const site = "https://www.underworldhub.co.uk";
const app = `
  import { createRoot } from "react-dom/client";
  import { PlayerProvider } from "@/components/mg/PlayerProvider";
  import FireTvRemote from "@/components/mg/FireTvRemote";
  import MediaCard from "@/components/mg/MediaCard";
  import EpisodeSelector from "@/components/mg/EpisodeSelector";
  const item = { id: 3456, tmdb_id: 3456, title: "Remote fixture", year: 2019 };
  createRoot(document.querySelector("#root")).render(
    <PlayerProvider>
      <FireTvRemote />
      <main>
        {location.pathname === "/movie"
          ? <MediaCard item={{...item, media_type: "movie"}} />
          : <EpisodeSelector item={{...item, media_type: "tv"}} seasons={[{season_number: 2}]} providers={[]} />}
      </main>
    </PlayerProvider>
  );
`;

// Exercise the real component tree and Fire TV visibility/focus rules. All
// catalogue responses and cross-origin frames are served locally in memory.
test("Installed Fire TV Play and scraper controls in Chromium", {
  skip: !executablePath && "Set CHROME_BIN to run Chromium regression tests",
}, async t => {
  const { outputFiles } = await build({
    absWorkingDir: root, stdin: { contents: app, resolveDir: root, loader: "jsx" },
    alias: { "@": "./src" }, write: false, bundle: true, format: "iife", minify: true,
    jsx: "automatic", loader: { ".css": "empty", ".html": "text" },
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  const css = ["index.css", "fire-tv-stable.css", "fire-tv-player-failsafe.css"]
    .map(name => readFileSync(root + "src/" + name, "utf8")).join("\n");
  const styles = await postcss([tailwindcss(root + "tailwind.config.js")]).process(css, { from: root + "src/index.css" });
  const browser = await puppeteer.launch({
    executablePath, args: process.getuid?.() === 0 ? ["--no-sandbox"] : [],
  });
  t.after(() => browser.close());

  for (const kind of ["movie", "episode"]) {
    await t.test(kind + " Play opens scraper tabs, switches provider and opens Sources", async st => {
      const context = await browser.createBrowserContext();
      st.after(() => context.close());
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      st.after(() => assert.deepEqual(errors, []));
      await page.setViewport({ width: 1280, height: 720 });
      await page.setUserAgent("Mozilla/5.0 (Linux; Android 9; AFTMM; wv) MediaGodFireTV/1.0 AmazonWebAppPlatform FireTV");
      await page.evaluateOnNewDocument(() => {
        window.bridgeCalls = [];
        window.MediaGodNative = {
          getAppInfo: () => JSON.stringify({ platform: "fire-tv", versionName: "1.4.130" }),
          isAvailable: () => true,
          play() { window.bridgeCalls.push("native"); return true; },
          setEmbeddedPlayerRemoteActive(enabled) { window.bridgeCalls.push(enabled ? "on" : "off"); return true; },
          simulateTap() { window.bridgeCalls.push("tap"); return true; },
        };
      });
      await page.setRequestInterception(true);
      page.on("request", req => {
        const url = new URL(req.url());
        if (url.origin === site && url.pathname === "/app.js")
          return req.respond({ contentType: "text/javascript", body: outputFiles[0].text });
        if (req.resourceType() === "document") return req.respond({
          contentType: "text/html", body: url.origin === site
            ? '<!doctype html><html class="mg-fire-tv"><style>' + styles.css +
              '</style><body class="mg-fire-tv"><div id="root"></div><script src="/app.js"></script></body></html>'
            : "<!doctype html><title>Mock video frame</title>",
        });
        const headers = {
          "Access-Control-Allow-Origin": site, "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type,Authorization",
        };
        if (req.method() === "OPTIONS") return req.respond({ status: 204, headers });
        if (url.pathname === "/functions/getTmdbMovies") return req.respond({
          headers, contentType: "application/json",
          body: JSON.stringify({ episodes: [{ id: 78, name: "Fixture", season_number: 2, episode_number: 7 }] }),
        });
        return req.abort();
      });

      await page.goto(site + "/" + kind, { waitUntil: "domcontentloaded" });
      const movie = kind === "movie";
      const play = movie ? '[data-mg-card-primary="true"]' : '[data-mg-focus-key="episode:3456:2:7:action"]';
      const provider = id => '[data-mg-' + kind + '-provider="' + id + '"]';
      const frame = 'iframe[data-mg-embed-iframe="true"]';
      await (await page.waitForSelector(play, { visible: true })).focus();
      await page.keyboard.press("Enter");
      await page.waitForSelector(provider("onlyflix") + '[aria-pressed="true"]', { visible: true });
      await page.waitForSelector(provider("vidcore"), { visible: true });
      await page.waitForSelector('[data-mg-embedded-top-sources="true"]', { visible: true });
      await page.waitForFunction(selector => document.activeElement === document.querySelector(selector), {}, frame);
      assert.equal(await page.$eval(frame, el => el.src),
        "https://share.cdnm.ink/embed/tmdb/3456" + (movie ? "" : "?season=2&episode=7"));

      // The native iframe adapter dispatches Menu to the parent document.
      await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", {
        key: "ContextMenu", bubbles: true, cancelable: true,
      })));
      await page.waitForSelector(provider("onlyflix") + ":focus");
      await page.keyboard.press("ArrowRight");
      await page.waitForSelector(provider("vidcore") + ":focus");
      await page.keyboard.press("Enter");
      await page.waitForSelector(provider("vidcore") + '[aria-pressed="true"]');
      assert.equal(await page.$eval(frame, el => el.src),
        "https://vidcore.org/embed/" + (movie ? "movie/3456" : "tv/3456/2/7"));
      assert.deepEqual(await page.evaluate(() => window.bridgeCalls), ["on"]);

      await page.keyboard.press("ArrowUp");
      await page.waitForSelector('[data-mg-embedded-open-sources="true"]:focus');
      await page.keyboard.press("Enter");
      await page.waitForSelector('[data-mg-in-player-source-drawer="true"]', { visible: true });
      assert.equal(await page.$(frame), null);
      assert.deepEqual(await page.evaluate(() => window.bridgeCalls), ["on", "off"]);
    });
  }
});
