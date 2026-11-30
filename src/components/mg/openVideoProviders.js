// Browser-only opt-in catalogue of explicitly open-licensed videos.
// No account keys, proxies, trackers, DRM bypass or changes to Combined Debrid.
const text = x => typeof x === "string" ? x.trim().slice(0, 300) : "";
const list = x => Array.isArray(x) ? x : [];
const field = (x, key) => text(x?.[key]?.value);
const cc = value => {
  try {
    const u = new URL(value);
    if (!["http:", "https:"].includes(u.protocol) || u.hostname !== "creativecommons.org" || u.username || u.password) return "";
    if (!/^\/(?:licenses\/(?:by|by-sa)\/(?:1\.0|2\.0|2\.5|3\.0|4\.0)(?:\/[a-z]{2})?\/?|publicdomain\/(?:zero|mark)\/1\.0\/?|licenses\/publicdomain\/?)$/.test(u.pathname)) return "";
    return "https://creativecommons.org" + u.pathname;
  } catch { return ""; }
};
const plain = value => text(value).replace(/<[^>]*>/g,"").replace(/\s+/g," ");
const secureFile = (value, host) => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.hostname === host && !u.username && !u.password && !u.port && !u.search && !u.hash && /\.(mp4|webm)$/i.test(u.pathname) ? u.href : "";
  } catch { return ""; }
};
const label = url => /\.webm$/i.test(url) ? "WebM" : "MP4";
const make = (provider,id,title,creator,license,page,files) => ({
  provider,id,title:plain(title),creator:plain(creator),license,page,
  files:[...new Set(files.filter(Boolean))].slice(0,4).map(url=>({url,label:label(url)}))
});
export const OPEN_PROVIDERS = ["Wikimedia Commons","Internet Archive","PeerTube"];
export function commonsRows(data) {
  return Object.values(data?.query?.pages || {}).flatMap(p=>{
    const v=p?.imageinfo?.[0], m=v?.extmetadata, license=cc(field(m,"LicenseUrl"));
    if(!license || !/^video\/(?:webm|mp4)$/.test(v?.mime || "") || field(m,"Restrictions"))return [];
    const url=secureFile(v.url,"upload.wikimedia.org");
    const title=text(p.title);
    if(!url||!title.startsWith("File:"))return [];
    return [make(OPEN_PROVIDERS[0],String(p.pageid),title.slice(5),field(m,"Artist"),license,
      "https://commons.wikimedia.org/wiki/"+encodeURIComponent(title.replace(/ /g,"_")),[url])];
  }).filter(row=>row.title&&row.files.length);
}
export function archiveRow(id,data) {
  if(!/^[a-zA-Z0-9_.-]{1,150}$/.test(id))return null;
  const m=data?.metadata;
  const license=cc(text(m?.licenseurl));
  if(m?.identifier!==id||m?.mediatype!=="movies"||!license||m?.["access-restricted-item"]||m?.["no-download"]||m?.["is_dark"])return null;
  const files=list(data.files).filter(f=>!f?.private && typeof f?.name==="string" &&
    /\.(mp4|webm)$/i.test(f.name) && !f.name.includes("/") && !f.name.includes("\\") &&
    /^(?:h\.?264|mpeg4|512kb mpeg4|webm|720p mp4|1080p mp4)$/i.test(f.format||""))
    .map(f=>secureFile("https://archive.org/download/"+encodeURIComponent(id)+"/"+encodeURIComponent(f.name),"archive.org"));
  const row=make(OPEN_PROVIDERS[1],id,m.title,m.creator,license,"https://archive.org/details/"+encodeURIComponent(id),files);
  return row.title&&row.files.length?row:null;
}
export function peerRow(data) {
  const id=text(data?.uuid);
  const licenses={1:"https://creativecommons.org/licenses/by/4.0/",2:"https://creativecommons.org/licenses/by-sa/4.0/",7:"https://creativecommons.org/publicdomain/zero/1.0/"};
  const license=licenses[data?.licence?.id];
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||
    !license||data?.privacy?.id!==1||data?.isLocal!==true||data?.isLive||data?.nsfw||data?.state?.id!==1)return null;
  const files=list(data.files).map(f=>secureFile(f?.fileUrl,"framatube.org"));
  const row=make(OPEN_PROVIDERS[2],id,data.name,data?.account?.displayName,license,"https://framatube.org/w/"+id,files);
  return row.title&&row.files.length?row:null;
}
const get = async (url,signal,fetcher) => {
  const res=await fetcher(url,{signal,credentials:"omit",referrerPolicy:"no-referrer",headers:{Accept:"application/json"}});
  if(!res.ok)throw Error("Provider unavailable");
  return res.json();
};
export async function searchOpenVideo(query,{signal,fetcher=fetch,provider}={}) {
  const q=text(query).replace(/[^\p{L}\p{N} -]/gu," ").replace(/\s+/g," ").trim().slice(0,80);
  if(q.length<2)return {rows:[],failed:[]};
  const commons = async ()=>{
    const u=new URL("https://commons.wikimedia.org/w/api.php");
    u.search=new URLSearchParams({action:"query",generator:"search",gsrsearch:q+" filetype:video",gsrnamespace:"6",gsrlimit:"8",prop:"imageinfo",iiprop:"url|mime|extmetadata",iiextmetadatafilter:"LicenseUrl|Artist|Restrictions",format:"json",origin:"*"}).toString();
    return commonsRows(await get(u,signal,fetcher));
  };
  const archive = async ()=>{
    const u=new URL("https://archive.org/advancedsearch.php");
    u.search=new URLSearchParams({q:'mediatype:movies AND title:"'+q+'" AND licenseurl:*',output:"json",rows:"6","fl[]":"identifier"}).toString();
    const ids=list((await get(u,signal,fetcher))?.response?.docs).map(x=>x.identifier).filter(x=>typeof x==="string"&&/^[a-zA-Z0-9_.-]{1,150}$/.test(x)).slice(0,6);
    const all=await Promise.allSettled(ids.map(async id=>archiveRow(id,await get("https://archive.org/metadata/"+encodeURIComponent(id),signal,fetcher))));
    if(all.length&&all.every(x=>x.status==="rejected"))throw Error("Archive metadata unavailable");
    return all.flatMap(x=>x.status==="fulfilled"&&x.value?[x.value]:[]);
  };
  const peer = async ()=>{
    const u=new URL("https://framatube.org/api/v1/search/videos");
    u.search=new URLSearchParams({search:q,count:"6",nsfw:"false",isLocal:"true"}).toString();
    const ids=list((await get(u,signal,fetcher))?.data).map(x=>x.uuid).filter(x=>typeof x==="string"&&/^[0-9a-f-]{36}$/i.test(x)).slice(0,6);
    const all=await Promise.allSettled(ids.map(async id=>peerRow(await get("https://framatube.org/api/v1/videos/"+id,signal,fetcher))));
    if(all.length&&all.every(x=>x.status==="rejected"))throw Error("PeerTube metadata unavailable");
    return all.flatMap(x=>x.status==="fulfilled"&&x.value?[x.value]:[]);
  };
  const jobs=[commons,archive,peer];
  const selected=OPEN_PROVIDERS.map((name,i)=>({name,run:jobs[i]})).filter(x=>!provider||x.name===provider);
  const all=await Promise.allSettled(selected.map(x=>x.run()));
  return {rows:all.flatMap(x=>x.status==="fulfilled"?x.value:[]),failed:selected.filter((_,i)=>all[i].status==="rejected").map(x=>x.name)};
}
