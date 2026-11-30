import test from "node:test";
import assert from "node:assert/strict";
import {commonsRows,archiveRow,peerRow,searchOpenVideo} from "../src/components/mg/openVideoProviders.js";
const licence="https://creativecommons.org/licenses/by/4.0/";
const wiki={query:{pages:{1:{pageid:1,title:"File:Open film.webm",imageinfo:[{mime:"video/webm",url:"https://upload.wikimedia.org/open.webm",extmetadata:{LicenseUrl:{value:licence},Artist:{value:"Creator"}}}]}}}};
const archive={metadata:{identifier:"open-film",title:"Open film",mediatype:"movies",licenseurl:licence},files:[{name:"open.mp4",format:"h.264"}]};
const peer={uuid:"00000000-0000-0000-0000-000000000001",licence:{id:1},privacy:{id:1},state:{id:1},isLocal:true,name:"Open video",files:[{fileUrl:"https://framatube.org/open.mp4"}]};
test("open licence and expected HTTPS media hosts required",()=>{
  assert.equal(commonsRows(wiki).length,1);
  const bad=structuredClone(wiki);bad.query.pages[1].imageinfo[0].extmetadata.LicenseUrl.value="https://creativecommons.org/licenses/by-nc/4.0/";
  assert.equal(commonsRows(bad).length,0);
  bad.query.pages[1].imageinfo[0].extmetadata.LicenseUrl.value=licence;bad.query.pages[1].imageinfo[0].url="https://evil.example/open.webm";
  assert.equal(commonsRows(bad).length,0);
  assert.equal(archiveRow("open-film",archive).files.length,1);
  assert.equal(archiveRow("open-film",{...archive,metadata:{...archive.metadata,"access-restricted-item":"true"}}),null);
  assert.equal(archiveRow("open-film",{...archive,metadata:{...archive.metadata,licenseurl:""}}),null);
  assert.equal(archiveRow("open-film",{...archive,files:[{name:"private.mp4",format:"h.264",private:true}]}),null);
  assert.equal(peerRow(peer).files.length,1);
  assert.equal(peerRow({...peer,privacy:{id:2}}),null);
  assert.equal(peerRow({...peer,isLocal:false}),null);
  assert.equal(peerRow({...peer,licence:{id:4}}),null);
  assert.equal(peerRow({...peer,files:[{fileUrl:"https://evil.example/open.mp4"}]}),null);
});
test("provider errors isolated, no credentials, bounded searches",async()=>{
  const calls=[];
  const result=await searchOpenVideo("Open film",{fetcher:async(url,opts)=>{
    calls.push(String(url));assert.equal(opts.credentials,"omit");
    if(String(url).startsWith("https://commons.wikimedia.org/"))return {ok:true,json:async()=>wiki};
    return {ok:false};
  }});
  assert.equal(result.rows.length,1);assert.equal(result.failed.length,2);assert.equal(calls.length,3);
});

test("selecting one Play provider searches only that provider",async()=>{
  const calls=[];
  const result=await searchOpenVideo("Open film",{provider:"Wikimedia Commons",fetcher:async(url,opts)=>{
    calls.push(String(url));assert.equal(opts.credentials,"omit");return {ok:true,json:async()=>wiki};
  }});
  assert.equal(calls.length,1);assert.ok(calls[0].startsWith("https://commons.wikimedia.org/"));
  assert.equal(result.rows.length,1);assert.deepEqual(result.failed,[]);
});
