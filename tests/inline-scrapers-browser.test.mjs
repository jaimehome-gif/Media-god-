import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import puppeteer from "puppeteer-core";

const root = fileURLToPath(new URL("../", import.meta.url));
const executablePath = [process.env.CHROME_BIN, process.env.PUPPETEER_EXECUTABLE_PATH,
  "/usr/lib/chromium/chromium", "/usr/bin/google-chrome"].find(p => p && existsSync(p));
const fixture = `
  import { createRoot } from "react-dom/client";
  import { PlayerProvider, usePlayer } from "@/components/mg/PlayerProvider";
  function Launch() {
    const player = usePlayer();
    const item = { tmdbId:3456, imdbId:"tt1234567", title:"Test film", year:2019 };
    const media = location.pathname === "/movie" ? {...item,mediaType:"movie"}
      : {...item,mediaType:"tv",title:"Test show",season:2,episode:7};
    return <button id="launch" onClick={() => player.playOnlyFlix(media)}>Play</button>;
  }
  createRoot(document.querySelector("#root")).render(<PlayerProvider><Launch /></PlayerProvider>);
`;

test("Inline scrapers on Android mobile and the website", {
  skip: !executablePath && "Set CHROME_BIN to run Chromium regression tests",
}, async t => {
  const { outputFiles } = await build({
    absWorkingDir: root, stdin: { contents: fixture, resolveDir: root, loader: "jsx" },
    alias: { "@": "./src" }, write: false, bundle: true, format: "iife", minify: true,
    jsx: "automatic", loader: { ".css": "empty", ".html": "text" }, logLevel: "silent",
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
  });
  const css = ["index.css", "fire-tv-stable.css", "fire-tv-player-failsafe.css", "components/mg/fireTvScraperShelf.css"]
    .map(name => readFileSync(root + "src/" + name, "utf8")).join("\n");
  const styles = await postcss([tailwindcss(root + "tailwind.config.js")]).process(css, { from: root + "src/index.css" });
  const browser = await puppeteer.launch({ executablePath, args: process.getuid?.() === 0 ? ["--no-sandbox"] : [] });
  t.after(() => browser.close());

  for (const mobile of [true, false]) for (const kind of ["movie", "tv"]) {
    await t.test((mobile ? "Android touch " : "Desktop mouse ") + kind, async st => {
      const site = mobile ? "https://underworldhub.co.uk" : "https://www.underworldhub.co.uk";
      const page = await browser.newPage();
      st.after(() => page.close());
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport(mobile ? { width:390, height:844, isMobile:true, hasTouch:true } : { width:1440, height:900 });
      if (mobile) {
        await page.setUserAgent("Mozilla/5.0 (Linux; Android 14; wv) Mobile MediaGodMobile/1.0 AndroidMobile");
        await page.evaluateOnNewDocument(() => {
          window.MediaGodNative = { isAvailable:()=>true, play:()=>true,
            getAppInfo:()=>JSON.stringify({ platform:"android-mobile" }) };
        });
      }
      const queries = [];
      await page.setRequestInterception(true);
      page.on("request", req => {
        const url = new URL(req.url());
        if (url.origin === site && url.pathname === "/app.js")
          return req.respond({ contentType:"text/javascript", body:outputFiles[0].text });
        if (req.resourceType() === "document") return req.respond({
          contentType:"text/html", body:url.origin === site
            ? '<!doctype html><meta name="viewport" content="width=device-width"><style>' + styles.css +
              '</style><div id="root"></div><script src="/app.js"></script>'
            : "<!doctype html><title>Fixture</title>",
        });
        const headers = { "Access-Control-Allow-Origin":site, "Access-Control-Allow-Methods":"GET,POST,OPTIONS",
          "Access-Control-Allow-Headers":"Content-Type,Authorization" };
        if (req.method() === "OPTIONS") return req.respond({ status:204, headers });
        const json = data => req.respond({ headers, contentType:"application/json", body:JSON.stringify(data) });
        if (url.pathname === "/functions/resolveImdb") return json({ imdb_id:"tt1234567" });
        if (url.pathname === "/functions/fetchAddonStreams") {
          queries.push(JSON.parse(req.postData()));
          return json({ streams:[] });
        }
        if (url.hostname === "archive-addon.onrender.com" && url.pathname === "/stream/movie/tt1234567.json")
          return json({ streams:[{title:"Test film (2019)",url:"https://archive.org/download/fixture/test.mp4"}] });
        return req.abort();
      });

      await page.goto(site + "/" + kind, { waitUntil:"domcontentloaded" });
      const activate = sel => mobile ? page.tap(sel) : page.click(sel);
      await page.waitForSelector("#launch");
      await activate("#launch");
      const names = kind === "movie" ? ["Torrentio","TorrentsDB","Public Domain Movies","Internet Archive"]
        : ["Torrentio","TorrentsDB","StremSRC"];
      const last = '[data-mg-index-name="' + names.at(-1) + '"]';
      await page.waitForSelector("[data-mg-vyla-test-player]", { visible:true });
      const row = await page.$eval("[data-mg-vyla-test-player]", vyla => {
        const nav = vyla.closest("nav");
        const tabs = Array.from(nav.children);
        const rest = tabs.slice(tabs.indexOf(vyla)+1);
        return { names:rest.map(el => el.innerText), overflow:getComputedStyle(nav).overflowX,
          sameLine:rest.every(el => Math.abs(el.getBoundingClientRect().y - vyla.getBoundingClientRect().y) < 2) };
      });
      assert.deepEqual(row.names, names);
      assert.ok(row.sameLine);
      if (mobile) {
        assert.match(row.overflow, /auto|scroll/);
        assert.ok(await page.$eval(last, el => {
          const nav = el.closest("nav");
          nav.scrollLeft = nav.scrollWidth;
          return nav.scrollLeft > 0 && el.getBoundingClientRect().right <= innerWidth + 1;
        }));
      }
      await activate(last);
      await page.waitForSelector("[data-mg-index-dialog]", { visible:true });
      if (kind === "movie") await page.waitForSelector("[data-mg-index-result]", { visible:true });
      else {
        await page.waitForFunction(() => !document.querySelector("[data-mg-index-dialog]").innerText.includes("Searching"));
        assert.ok(queries.some(q => q.media_type === "tv" && q.season === 2 && q.episode === 7 &&
          q.include_addons?.includes("StremSRC")));
      }
      await activate("[data-mg-index-dialog] header button");
      await page.waitForSelector("[data-mg-index-dialog]", { hidden:true });
      await page.waitForSelector(last + ":focus");
      const toggle = "[data-mg-safe-fullscreen-toggle]";
      await activate(toggle);
      await page.waitForSelector('[data-mg-safe-embed-fullscreen="true"]');
      await activate(toggle);
      await page.waitForSelector('[data-mg-safe-embed-fullscreen="true"]', { hidden:true });
      await page.waitForSelector(last, { visible:true });
      assert.deepEqual(errors, []);
    });
  }
});
