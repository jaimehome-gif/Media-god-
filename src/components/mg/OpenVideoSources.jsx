import React, {useEffect,useRef,useState} from "react";
import {searchOpenVideo} from "./openVideoProviders.js";
import {canOpenPersonalMovi} from "./PersonalMoviSource.jsx";

export default function OpenVideoSources({initialQuery="",provider=""}={}){
  const [query,setQuery]=useState(initialQuery);
  const [rows,setRows]=useState([]);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [active,setActive]=useState(null);
  const request=useRef(null);
  const video=useRef(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  if(!canOpenPersonalMovi())return null;
  const search=async e=>{
    e.preventDefault();
    request.current?.abort();
    const c=new AbortController();request.current=c;
    const timer=setTimeout(()=>c.abort(),15000);
    setRows([]);setActive(null);setBusy(true);setStatus("Searching open-licensed media…");
    try{
      const result=await searchOpenVideo(query,{signal:c.signal,provider});
      if(request.current!==c)return;
      if(c.signal.aborted){setStatus("Search timed out. Try again.");return;}
      setRows(result.rows);
      setStatus((result.rows.length?result.rows.length+" matching items. Select a file to test.":"No eligible files found.")+
        (result.failed.length?" Unavailable: "+result.failed.join(", ")+".":""));
    }catch{if(request.current===c)setStatus("Search unavailable. Try again.");}
    finally{clearTimeout(timer);if(request.current===c)setBusy(false);}
  };
  const choose=(row,file)=>{
    video.current?.pause();
    const probe=document.createElement("video");
    if(!probe.canPlayType(file.label==="WebM"?"video/webm":"video/mp4")){
      setActive(null);setStatus("This browser does not support the advertised container.");return;
    }
    setActive({row,file});setStatus("Checking selected file. Press Play and confirm picture and sound.");
  };
  return <section className="mt-5 rounded-2xl border border-white/10 bg-mg-card p-4 sm:p-5" data-mg-open-video-sources="true">
    <h2 className="font-bold text-white">{provider||"Open video sources"}</h2>
    <p className="mt-2 text-sm text-white/70">Search explicitly open-licensed files. Results are not guaranteed to match the film or episode; check the original item and credits before playing. Search terms are sent to the selected provider(s).</p>
    <form onSubmit={search} className="mt-3 flex gap-2">
      <input aria-label="Search open video sources" value={query} onChange={e=>setQuery(e.target.value)} maxLength={80} placeholder="Search open films and videos" className="min-w-0 flex-1 rounded bg-black/40 p-2 text-white"/>
      <button disabled={busy||query.trim().length<2} className="rounded bg-mg-green p-2 font-semibold text-black disabled:opacity-40">{busy?"Searching…":"Search"}</button>
    </form>
    <p role="status" className="mt-2 text-sm text-white/70">{status}</p>
    {active&&<div className="mt-3 space-y-2">
      <button type="button" onClick={()=>{video.current?.pause();setActive(null);setStatus("Player closed.");}} className="rounded border border-white/20 px-3 py-2">Close player</button>
      <p>{active.row.title} · {active.file.label}</p>
      <video key={active.file.url} ref={video} src={active.file.url} controls playsInline preload="metadata" className="w-full rounded bg-black"
        onPlaying={()=>setStatus("Playing. Confirm audible sound and picture; format support alone is not verification.")}
        onError={()=>setStatus("Selected file could not play. Choose another source; no automatic switch.")}/>
    </div>}
    <div className="mt-3 grid gap-2 sm:grid-cols-2">
      {rows.map(row=><article key={row.provider+":"+row.id} className="rounded border border-white/10 p-3">
        <p className="font-semibold text-white">{row.title}</p>
        <p className="text-sm text-white/60">{row.provider}{row.creator?" · "+row.creator:""}</p>
        <a className="text-sm underline mr-3" href={row.page} target="_blank" rel="noreferrer">Original item and credits</a>
        <a className="text-sm underline" href={row.license} target="_blank" rel="noreferrer">Licence</a>
        <div className="mt-2 flex flex-wrap gap-2">{row.files.map((file,i)=><button type="button" key={file.url} onClick={()=>choose(row,file)} className="rounded border border-white/20 px-3 py-2">{file.label} source {i+1}</button>)}</div>
      </article>)}
    </div>
  </section>;
}
