import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import puppeteer from "puppeteer-core";

const executablePath = [
  process.env.CHROME_BIN, process.env.PUPPETEER_EXECUTABLE_PATH,
  "/usr/lib/chromium/chromium", "/usr/bin/google-chrome",
].find(path => path && existsSync(path));

const source = file => readFileSync(
  new URL("../src/components/mg/" + file, import.meta.url), "utf8"
).replace(/^import [^;]+;/gm, "").replaceAll("export default ", "").replaceAll("export ", "");

// Use a real DOM with native focus, geometry and MutationObserver. The fixture
// replaces only React hook plumbing and the TV platform detector.
const mount = (entry, ...files) => `(() => {
  const isFireTvRuntime = () => true, isAndroidMobileRuntime = () => false;
  const useEffect = fn => fn(), useRef = current => ({current}), useState = () => [true, () => {}];
  ${files.map(source).join("\n")}
  ${entry}();
})()`;

test("Fire TV remote in a WebView-style DOM", {
  skip: !executablePath && "Set CHROME_BIN to run Chromium regression tests",
}, async t => {
  const browser = await puppeteer.launch({
    executablePath, args: process.getuid?.() === 0 ? ["--no-sandbox"] : [],
  });
  t.after(() => browser.close());

  const setup = async () => {
    const page = await browser.newPage();
    await page.setContent(`<style>
      [data-mg-tv-row] {display:flex;overflow:auto;height:100px}
      button,.snap-start {width:90px;height:90px;flex-shrink:0}
      </style><div id="root"><main></main></div>`);
    await page.evaluate(() => {
      window.time = 1000;
      Date.now = () => window.time;
      window.press = (key, repeat = false) => {
        const event = new KeyboardEvent("keydown", {key, repeat, bubbles:true, cancelable:true});
        document.activeElement.dispatchEvent(event);
        return document.activeElement.id;
      };
      window.row = (prefix, size, direct = false) => {
        const container = document.createElement("div");
        container.dataset.mgTvRow = "true";
        container.innerHTML = Array.from({length: size}, (_, i) => {
          const button = `<button data-mg-card-primary="true" data-mg-focus-key="${prefix}${i}"
            class="${direct ? "mg-fire-tv-resume-card" : ""}" id="${prefix}${i}">${i}</button>`;
          return direct ? button : `<div class="snap-start"><article class="mg-fire-tv-card">${button}</article></div>`;
        }).join("");
        document.querySelector("main").append(container);
      };
    });
    return page;
  };

  await t.test("one move has bounded layout reads, taps and direction changes stay responsive", async () => {
    const page = await setup();
    await page.evaluate(mount("installFireTvStableMode", "fireTvRepeatLimiter.js", "fireTvStableMode.js"));
    await page.evaluate(mount("FireTvFocusMemory", "FireTvFocusMemory.jsx"));
    const result = await page.evaluate(() => {
      row("a", 300);
      row("empty", 0);
      row("b", 6, true);
      document.querySelector("#a0").focus();
      const rect = HTMLElement.prototype.getBoundingClientRect;
      let reads = 0;
      HTMLElement.prototype.getBoundingClientRect = function () {
        reads++;
        return rect.call(this);
      };
      const ids = [press("ArrowRight")];
      const firstMove = reads;
      document.querySelector("#a2").disabled = true;
      document.querySelector("#a3").hidden = true;
      ids.push(press("ArrowRight"), press("ArrowRight", true), press("ArrowLeft", true));
      window.time += 90;
      ids.push(press("ArrowLeft", true), press("ArrowDown"), press("ArrowRight"), press("ArrowUp"));
      return { ids, firstMove };
    });
    t.diagnostic(`Geometry reads for one step in 300 posters: ${result.firstMove}`);
    assert.ok(result.firstMove <= 6);
    assert.deepEqual(result.ids, ["a1","a4","a4","a1","a0","b0","b1","a1"]);
  });

  await t.test("dialog close restores the remounted poster unless focus already moved", async () => {
    const page = await setup();
    await page.evaluate(() => { row("a", 100); document.querySelector("#a1").focus(); });
    await page.evaluate(mount("FireTvFocusMemory", "FireTvFocusMemory.jsx"));
    const ids = await page.evaluate(async () => {
      const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
      const closeDialog = async (move) => {
        const overlay = document.createElement("div");
        overlay.setAttribute("role", "dialog");
        overlay.innerHTML = "<button>Details</button>";
        document.body.append(overlay);
        overlay.firstElementChild.focus();
        await pause(80);
        const original = document.querySelector("#a1");
        original.replaceWith(original.cloneNode(true));
        overlay.remove();
        await pause(80);
        if (move) document.querySelector("#a2").focus();
        await pause(150);
        return document.activeElement.id;
      };
      return [await closeDialog(false), await closeDialog(true)];
    });
    assert.deepEqual(ids, ["a1", "a2"]);
  });

  await t.test("auth retains fresh taps, paces holds and activates OK only once", async () => {
    const page = await setup();
    await page.evaluate(() => {
      document.querySelector("main").dataset.mgAuthPage = "true";
      row("a", 4);
      document.querySelector("#a0").focus();
    });
    await page.evaluate(mount("FireTvAuthNavigation", "tvCecRemoteCompatibility.js", "FireTvAuthNavigation.jsx"));
    const result = await page.evaluate(() => {
      let clicks = 0;
      document.addEventListener("click", () => clicks++);
      const ids = [press("ArrowDown"), press("ArrowDown"), press("ArrowDown", true)];
      window.time += 125;
      ids.push(press("ArrowDown", true));
      press("Enter");
      press("Enter", true);
      return { ids, clicks };
    });
    assert.deepEqual(result, { ids:["a1", "a2", "a2", "a3"], clicks:1 });
  });
});
