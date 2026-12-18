import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";

const executablePath = [process.env.CHROME_BIN, process.env.PUPPETEER_EXECUTABLE_PATH,
  "/usr/lib/chromium/chromium", "/usr/bin/google-chrome"].find(path => path && existsSync(path));
const site = "https://www.underworldhub.co.uk";
const identity = "https://media-god-identity-api-production.up.railway.app";
const mockTicket = "T".repeat(43);
const fakeSession = "S".repeat(43);
const mockUser = {id:"mock-id", email:"member@example.invalid", preferences:{}};
const mockSession = {access_token:fakeSession, expires_in:1209600, user:mockUser};
const providers = ["google", "facebook", "microsoft", "apple"].map(id => ({ id, configured: id === "google" }));

// Compile current sources in memory. Every request is intercepted, including
// navigation to the identity server. No real OAuth, account, or network access.
test("Media God social login in Chromium", {
  skip: !executablePath && "Set CHROME_BIN to run Chromium regression tests",
}, async t => {
  const { outputFiles } = await build({
    absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
    entryPoints: ["src/main.jsx"], alias: { "@": "./src" },
    write: false, bundle: true, format: "iife", minify: true, jsx: "automatic",
    loader: { ".css": "empty", ".html": "text" },
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  const script = outputFiles[0].text;
  const browser = await puppeteer.launch({
    executablePath, args: process.getuid?.() === 0 ? ["--no-sandbox"] : [],
  });
  t.after(() => browser.close());

  async function visit(subtest, start, { native, retry, cancelOnce, missingSession, approved, lateApproval, provider = "google" } = {}) {
    const context = await browser.createBrowserContext();
    subtest.after(() => context.close());
    const page = await context.newPage();
    const calls = [];
    let signalPoll;
    const pollStarted = new Promise(resolve => { signalPoll = resolve; });
    const count = path => calls.filter(p => p === path).length;
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    subtest.after(() => assert.deepEqual(errors, []));
    page.setDefaultTimeout(7500);
    if (native === "mobile") {
      await page.setUserAgent("Mozilla/5.0 (Linux; Android 12; wv) MediaGodMobile/1.0 AndroidMobile");
    } else if (native) {
      await page.setUserAgent("Mozilla/5.0 (Linux; Android 9; AFTMM; wv) MediaGodFireTV/1.0 AmazonWebAppPlatform FireTV");
      await page.evaluateOnNewDocument(() => { window.MediaGodNative = { play() {} }; });
    }
    await page.setRequestInterception(true);
    page.on("request", async req => {
      const url = new URL(req.url());
      const path = url.pathname;
      const html = body => req.respond({ status: 200, contentType: "text/html", body });
      if (url.origin === site) {
        if (path === "/app.js") return req.respond({ contentType: "text/javascript", body: script });
        if (req.resourceType() === "document") return html('<div id="root"></div><script src="/app.js"></script>');
      }
      const oauthPath = "/auth/oauth/" + provider + "/start";
      const startHost = provider === "apple" ? "https://auth.underworldhub.co.uk" : identity;
      if (url.origin !== (path === oauthPath ? startHost : identity)) return req.abort();
      const headers = {
        "Access-Control-Allow-Origin": site,
        "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type,Authorization",
      };
      if (req.method() === "OPTIONS") return req.respond({ status: 204, headers });
      calls.push(path);
      const json = (data, status = 200) => req.respond({
        status, headers, contentType: "application/json", body: JSON.stringify(data),
      });
      if (path === "/auth/providers") {
        if (retry && count(path) === 1) return json({ error: "Temporarily down" }, 503);
        return json({ providers: providers.map(p => p.id === provider ? {...p, configured:true} : p) });
      }
      if (path === "/auth/config") return json({ registration_ready: true });
      if (path === oauthPath && url.searchParams.get("return_to") === site) {
        const target = cancelOnce && count(path) === 1
          ? "/login?social_error=cancelled" : "/auth/callback#ticket=" + mockTicket;
        return html("<script>location.replace(" + JSON.stringify(site + target) + ")</script>");
      }
      if (path === "/auth/oauth/exchange") {
        if (JSON.parse(req.postData()).ticket !== mockTicket) return json({error:"Invalid ticket"},401);
        return json(missingSession ? {} : mockSession);
      }
      if (path === "/auth/device/start") {
        if (JSON.parse(req.postData()).provider !== provider) return json({}, 400);
        return json({provider, user_code:"ABCDE234", device_token:"D".repeat(43), expires_in:600, interval:3,
          verification_url:site + "/device-login"});
      }
      if (path === "/auth/device/status") {
        signalPoll();
        if (lateApproval) await lateApproval;
        return json(approved ? {status:"approved", ...mockSession} : {status:"pending"});
      }
      if (req.headers().authorization !== "Bearer " + fakeSession) return json({}, 401);
      if (path === "/auth/me") return json(mockUser);
      if (path === "/auth/device/verify" || path === "/auth/device/approve") {
        if (JSON.parse(req.postData()).user_code !== "ABCDE234") return json({}, 404);
        return json(path.endsWith("/verify") ? {ready:true, provider} : {ok:true, provider});
      }
      return json({});
    });
    await page.goto(site + start, { waitUntil: "domcontentloaded" });
    const google = async () => {
      const button = await page.waitForFunction(() =>
        [...document.querySelectorAll("button")].find(b => !b.disabled && /\bGoogle\b/i.test(b.innerText)));
      return button.asElement();
    };
    return { page, google, count, pollStarted };
  }

  await t.test("guests can open login, then sign in and sign out again", async st => {
    const { page, google, count } = await visit(st, "/");
    const nav = label => page.waitForSelector('aside button[title="' + label + '"]');
    await (await nav("Sign in")).click();
    await (await google()).click();
    await (await nav("Sign out")).click();
    await google();
    assert.equal(await page.evaluate(() => localStorage.getItem("mg:jaime-home-session:v1")), null);
    assert.equal(new URL(page.url()).pathname, "/login");
    assert.equal(count("/auth/logout"), 1);
  });

  await t.test("a failed provider lookup retries and only configured choices are enabled", async st => {
    const { page, google, count } = await visit(st, "/login", { retry:true });
    await google();
    assert.ok(count("/auth/providers") >= 2);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("button")]
      .filter(b => !b.disabled && /Google|Facebook|Apple|Microsoft/.test(b.innerText))
      .map(b => b.innerText.match(/Google|Facebook|Apple|Microsoft/)[0])), ["Google"]);
  });

  await t.test("Fire TV Select starts one code and ignores approval after cancellation", {timeout:18000}, async st => {
    let completeApproval;
    const lateApproval = new Promise(resolve => { completeApproval = resolve; });
    const { page, google, count, pollStarted } = await visit(st, "/login", {native:true, approved:true, lateApproval});
    const statusUrl = identity + "/auth/device/status";
    await (await google()).focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.body.innerText.includes("ABCDE234"));
    const cancel = await page.waitForFunction(() => [...document.querySelectorAll("button")]
      .find(b => /^cancel\b/i.test(b.innerText.trim())));
    await pollStarted;
    await cancel.asElement().click();
    await page.waitForFunction(() => !document.body.innerText.includes("ABCDE234"));
    // A response received after cancellation must not sign in this device.
    const finished = page.waitForResponse(res => res.url() === statusUrl && res.status() === 200);
    completeApproval();
    await (await finished).buffer();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(() => localStorage.getItem("mg:jaime-home-session:v1")), null);
    assert.equal(count("/auth/device/start"), 1);
    assert.equal(count("/auth/oauth/google/start"), 0);
    assert.equal(count("/auth/device/status"), 1);
    await google();
  });

  await t.test("Android before its media bridge is ready accepts a browser-approved device session", async st => {
    const { page, google, count } = await visit(st, "/login", {native:"mobile", approved:true});
    await (await google()).click();
    await page.waitForSelector('aside button[title="Sign out"]');
    assert.equal(count("/auth/device/start"), 1);
    assert.equal(count("/auth/device/status"), 1);
    assert.equal(count("/auth/oauth/google/start"), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("mg:jaime-home-session:v1")), fakeSession);
  });

  for (const [path, cancelOnce] of [["login",false], ["register",false], ["login",true]]) {
    await t.test(path + " returns to device approval" + (cancelOnce ? " after cancellation and retry" : ""), async st => {
      const { page, google, count } = await visit(st, "/" + path + "?returnTo=%2Fdevice-login", {cancelOnce});
      await (await google()).click();
      if (cancelOnce) {
        await page.waitForFunction(() => /cancelled/i.test(document.body.innerText));
        await (await google()).click();
      }
      await page.waitForSelector("#mg-device-code");
      assert.equal(new URL(page.url()).pathname, "/device-login");
      assert.equal(count("/auth/oauth/exchange"), 1);
      assert.equal(count("/auth/device/approve"), 0);
      if (path === "login" && !cancelOnce) {
        await page.type("#mg-device-code", "abcde234");
        await page.click('form button[type="submit"]');
        const approve = await page.waitForFunction(() => [...document.querySelectorAll("button")]
          .find(b => /yes, approve this device/i.test(b.innerText)));
        assert.equal(count("/auth/device/verify"), 1);
        assert.equal(count("/auth/device/approve"), 0);
        await approve.asElement().click();
        await page.waitForFunction(() => /device approved successfully/i.test(document.body.innerText));
        assert.equal(count("/auth/device/approve"), 1);
      }
    });
  }

  for (const label of ["Facebook", "Microsoft", "Apple"]) {
    const provider = label.toLowerCase();
    await t.test(label + " uses its registered start host and returns to pairing when enabled", async st => {
      const {page,count} = await visit(st, "/login?returnTo=%2Fdevice-login", { provider });
      const button = await page.waitForFunction(text => [...document.querySelectorAll("button")]
        .find(b => !b.disabled && b.innerText.trim() === "Continue with " + text), {}, label);
      await button.asElement().click();
      await page.waitForSelector("#mg-device-code");
      assert.equal(count("/auth/oauth/" + provider + "/start"),1);
      assert.equal(count("/auth/oauth/exchange"),1);
      assert.equal(count("/auth/device/approve"),0);
    });
    await t.test("Fire TV starts device pairing for " + label + " when enabled", async st => {
      const {page,count} = await visit(st, "/login", { native:true, provider });
      const button = await page.waitForFunction(text => [...document.querySelectorAll("button")]
        .find(b => !b.disabled && b.innerText.trim() === "Continue with " + text), {}, label);
      await button.asElement().focus();
      await page.keyboard.press("Enter");
      await page.waitForSelector('[aria-label="Eight-character device code"]');
      assert.equal(count("/auth/device/start"),1);
      assert.equal(count("/auth/oauth/" + provider + "/start"),0);
      assert.equal(count("/auth/oauth/google/start"),0);
    });
  }

  await t.test("a malformed exchange cannot silently log in as a guest", async st => {
    const { page, count } = await visit(st, "/auth/callback#ticket=" + mockTicket, {missingSession:true});
    await page.waitForSelector('[role="alert"]');
    assert.equal(count("/auth/oauth/exchange"), 1);
    assert.equal(new URL(page.url()).hash, "");
    assert.equal(new URL(page.url()).pathname, "/auth/callback");
    assert.equal(await page.evaluate(() => localStorage.getItem("mg:jaime-home-session:v1")), null);
    await page.click('a[href="/login"]');
    await page.waitForSelector("#email");
  });
});
