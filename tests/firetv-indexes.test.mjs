import {test} from "node:test";
import assert from "node:assert/strict";
import {availableIndexes, fromIndex, lookupIndex, archiveRows, manualPlayback} from "../src/components/mg/fireTvSourceIndexes.js";

const movie = {mediaType:"movie", title:"Night of the Living Dead", year:1968, tmdbId:10331, imdbId:"tt0063350"};
const show = {mediaType:"tv", season:2, episode:19, title:"Bonanza", imdbId:"tt0052451"};
const file = {type:"rd", addon:"Torrentio", sourceAddons:["TorrentsDB"], fileIdx:0, title:"Bonanza S02E19", src:"magnet:?xt=urn:btih:"+"1".repeat(40)};
test("Named indexes distinguish movies, complete episodes, and unrelated playback",()=>{
  assert.deepEqual(availableIndexes(movie),["Torrentio","TorrentsDB","Public Domain Movies","Internet Archive"]);
  assert.deepEqual(availableIndexes(show),["Torrentio","TorrentsDB","StremSRC"]);
  for(const media of [{mediaType:"live"},{...movie,type:"live"},{...show,episode:null},{...show,season:undefined}]) assert.deepEqual(availableIndexes(media),[]);
});
test("Preserve merged provenance, episode identity and the chosen file without relaunching discovery", async()=>{
  const named={...file,addon:"TorrentsDB",fileIdx:5};
  const player={prepare:async r=>{
    assert.deepEqual(r.includeAddonNames,["TorrentsDB"]);assert.equal(r.season,2);assert.equal(r.episode,19);
    assert(r.skipRdLookup && r.noRd);
    return {discoveredSources:[file,named,{...file,title:"Bonanza S02E18"},{...file,src:"https://invalid.example/embed/42"},{...file,sourceAddons:[]}]};
  }};
  const results=await lookupIndex("TorrentsDB",show,player);
  assert.deepEqual(results,[file,named]);
  const play=manualPlayback(show,results,named);
  assert(play.skipRdLookup && play.skipAddonLookup && play.manualSourceSelection);
  assert.equal(play.sources[0].fileIdx,5);
  assert.equal(play.completeSources[1].fileIdx,0);
  assert.deepEqual(fromIndex([file],"Public Domain Movies",show),[]);
  assert.throws(()=>manualPlayback(show,results,{}));
});
test("Archive takes exact film matches and direct video downloads only",async t=>{
  const url="https://archive.org/download/example/Test.mp4";
  const entry={url,title:"✎ Night of the Living Dead (1968)\n1080p · English"};
  const data={streams:[entry,entry,{...entry,url:url.replace("archive.org","archive.org.bad.invalid")},
    {...entry,url:url.replace("mp4","html")},{...entry,url:url.replace("Test","trailer")},
    {...entry,url:url+"?auth=private"},{...entry,url:url.replace("Test","Other"),title:"Other (1968)"}]};
  assert.equal(archiveRows(data,movie).length,1);
  assert.deepEqual(archiveRows(data,{...movie,year:1990}),[]);
  assert.deepEqual(archiveRows(data,show),[]);
  const control = new AbortController();
  t.mock.method(globalThis,"fetch",async (endpoint,opts)=>{
    assert.equal(endpoint,"https://archive-addon.onrender.com/stream/movie/tt0063350.json");
    assert.equal(opts.credentials,"omit");assert.equal(opts.referrerPolicy,"no-referrer");
    return Response.json(data);
  });
  const results=await lookupIndex("Internet Archive",{...movie,imdbId:null},null,async()=>({data:{imdb_id:movie.imdbId}}),control.signal);
  assert.equal(results[0].src,url);
  control.abort();
  assert.deepEqual(await lookupIndex("Internet Archive",movie,null,null,control.signal),[]);
});
