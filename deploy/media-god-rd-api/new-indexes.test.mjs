import { test } from "node:test";
import assert from "node:assert/strict";
import fetchAddonStreams from "./fetchAddonStreams.mjs";

const film = {
  imdb_id: "tt0063350", title: "Film title", year: "1968",
  media_type: "movie", include_addons: ["TorrentsDB", "Public Domain Movies"]
};
const episode = { ...film, imdb_id: "tt0052451", media_type: "tv", season: 2, episode: 19 };
const valid = { infoHash: "A".repeat(40), fileIdx: 0, name: "1080p", title: "English HD" };
const lookup = async (payload, addons = []) => {
  const request = new Request("http://localhost/", {
    method: "POST", headers: { Authorization: "Bearer mock-user-credential" },
    body: JSON.stringify(payload)
  });
  const user = { id: "test-user" };
  request.__mediaGodVerifiedClient = {
    auth: { me: async () => user }, entities: { Addon: { list: async () => addons } }
  };
  request.__mediaGodVerifiedUserId = user.id;
  request.__mediaGodVerifiedUser = user;
  const result = await fetchAddonStreams(request);
  assert.equal(result.status, 200);
  return result.json();
};

test("film sources merge identical files, retain file zero and only send the exact ID", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, headers: options.headers });
    return Response.json({ streams: [valid] });
  });
  const result = await lookup(film);
  assert.deepEqual(calls.map(call => call.url).sort(), [
    "https://caching.stremio.net/publicdomainmovies.now.sh/stream/movie/tt0063350.json",
    "https://torrentsdb.com/stream/movie/tt0063350.json"
  ]);
  assert.doesNotMatch(JSON.stringify(calls), /credential|Film title|test-user|Authorization/i);
  assert.equal(result.streams.length, 1);
  assert.deepEqual(result.streams[0].sourceAddons, film.include_addons);
  assert.equal(result.streams[0].fileIdx, 0);
  assert.equal(result.streams[0].type, "rd");
  assert.equal(result.streams[0].debridCached, undefined);
});

test("episode index rejects wrong files, negative indexes, controls and unverified cache claims", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(decodeURIComponent(url));
    return Response.json({ streams: [
      {...valid, fileIdx: 18, behaviorHints: {filename: "Show.S02E19.mkv"}},
      {...valid, fileIdx: 19, behaviorHints: {filename: "Show.S02E20.mkv"}},
      {...valid, fileIdx: 11, title: "Show 1x19"},
      {...valid, fileIdx: -1}, {...valid, fileIdx: 9, title: "Captcha required"},
      {...valid, fileIdx: 7, name: "[RD+] HD"},
      {...valid, fileIdx: 3, url: "https://example.test/setup"},
      {...valid, fileIdx: 12, externalUrl: "https://example.test/choose"},
      { infoHash: "broken" }
    ]});
  });
  const data = await lookup({ ...episode, fast_mode: true });
  assert.deepEqual(calls, ["https://torrentsdb.com/stream/series/tt0052451:2:19.json"]);
  assert.deepEqual(data.streams.map(row => row.fileIdx), [18]);
  assert.equal(data.streams[0].behaviorHints.filename, "Show.S02E19.mkv");
});

test("no extra traffic for title-only searches, bad IDs, invalid episodes or live TV", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => { calls.push(url); return Response.json({streams: []}); });
  for (const request of [
    {...film, imdb_id:""}, {...film, imdb_id:"tt12345?token"}, {...film, media_type:"live"},
    {...episode, episode:0}, {...episode, season:null}, {...episode, episode:1.5},
    {...episode, exclude_addons:["TorrentsDB"]}
  ]) await lookup(request);
  assert.deepEqual(calls, []);
});

test("empty special episode search does not fan out across alternate titles", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => { calls.push(decodeURIComponent(url)); return Response.json({streams: []}); });
  const data = await lookup({...episode, season:0, episode:2, alternate_titles:["Other title"]});
  assert.deepEqual(calls, ["https://torrentsdb.com/stream/series/tt0052451:0:2.json"]);
  assert.equal(data.streams.length, 0);
});

test("full lists keep the earlier results inside the signed-in response limit", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    if (url.includes("torrentio.strem.fun")) {
      return Response.json({ streams: [{ title:"Primary", url:"https://example.test/clip.mp4",
        description:"d".repeat(1_899_900) }] });
    }
    return Response.json({ streams: [valid] });
  });
  const data = await lookup({ ...film, fast_mode:true, include_addons: [] });
  assert.deepEqual(data.streams.map(row => row.addon), ["Torrentio"]);
  assert.ok(JSON.stringify(data).length < 2_000_000);
  assert.equal(data.diagnostics.at(-1).status, "size_limit");
});

test("a limited index backs off without removing the other index", async t => {
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async url => {
    if (url.includes("torrentsdb.com")) {
      attempts++;
      return new Response("", { status: 429 });
    }
    return Response.json({ streams: [valid] });
  });
  for (const fast_mode of [true, false]) {
    const data = await lookup({...film, fast_mode});
    assert.deepEqual(data.streams.map(item => item.addon), ["Public Domain Movies"]);
    assert.equal(data.diagnostics[0].status, "http_429");
  }
  assert.equal(attempts, 1);
});

test("a personal configuration takes precedence even when disabled", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => { calls.push(url); return Response.json({streams: []}); });
  const data = await lookup(episode, [{ name: "torrentsdb", active: false, url: "https://example.test/manifest.json" }]);
  assert.equal(data.addons_checked, 0);
  assert.deepEqual(calls, []);
});
