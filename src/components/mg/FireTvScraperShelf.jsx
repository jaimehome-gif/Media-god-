import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { base44 } from "@/api/base44Client";
import { usePlayer } from "./MediaPlayerProvider";
import { isNativeFireTvEmbedRemoteAvailable } from "./nativeFireTvBridge";
import { ARCHIVE, availableIndexes, lookupIndex, manualPlayback } from "./fireTvSourceIndexes";
import "./fireTvScraperShelf.css";

// This handler runs ahead of the iframe's pointer adapter. Outside an active
// index picker, the existing player handles every remote key.
export function sourcePickerKeys(event) {
  const panel = document.querySelector('[data-mg-index-dialog]');
  if (!panel) return;
  const key = event.type === "mg:native-back" ? "Escape" : ({
    4:"Escape",19:"ArrowUp",20:"ArrowDown",21:"ArrowLeft",22:"ArrowRight",
    23:"Enter",66:"Enter",82:"ContextMenu"
  })[event.keyCode] || event.key;
  const buttons = Array.from(panel.querySelectorAll("button:not([disabled])"));
  const position = buttons.indexOf(document.activeElement);
  const back = ["Escape","Backspace","GoBack","BrowserBack","ContextMenu","Menu"].includes(key);
  const select = ["Enter","Select","Accept"," "].includes(key);
  const step = ["ArrowDown","ArrowRight"].includes(key) ? 1 : ["ArrowUp","ArrowLeft"].includes(key) ? -1 : 0;
  if (!back && !select && !step) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (step) {
    const next = buttons[Math.max(0,Math.min(buttons.length-1,position+step))];
    if (next instanceof HTMLElement) { next.focus(); next.scrollIntoView({block:"nearest"}); }
  } else if (!event.repeat) {
    const active = back ? buttons[0] : buttons[position];
    if (active instanceof HTMLElement) active.click();
  }
}

function optionName(item, i) {
  const text = [item.label, item.title, item.name, item.filename, item.quality, item.sizeLabel]
    .filter(a=>typeof a==="string" && a.trim() && !/(?:https?:|magnet:|bearer )/i.test(a))
    .map(a=>a.replace(/\s+/g," ").trim());
  return [...new Set(text)].join(" · ").slice(0,185) || "Video source " + (i+1);
}

export default function FireTvScraperShelf({media}) {
  const player=usePlayer();
  const [bar,setBar]=useState(null);
  const [panel,setPanel]=useState(null);
  const pending=useRef(null), anchor=useRef(null), picker=useRef(null);
  useLayoutEffect(()=>{
    if (!isNativeFireTvEmbedRemoteAvailable() || !availableIndexes(media).length) return;
    const nav=document.querySelector('[data-mg-onlyflix-player="true"] nav[data-mg-movie-player-backups], [data-mg-onlyflix-player="true"] nav[data-mg-episode-player-backups]');
    const root=nav?.closest('[data-mg-embedded-remote-player]');
    if (!nav || !(root instanceof HTMLElement)) return;
    root.dataset.mgScraperShelf="true";
    const size=()=>{
      const top=Math.ceil(nav.getBoundingClientRect().bottom)+4;
      if (top>0 && top<window.innerHeight) root.style.setProperty("--mg-video-start",top+"px");
    };
    setBar(nav);
    const observer=typeof ResizeObserver==="function" ? new ResizeObserver(size) : null;
    observer?.observe(nav);
    const frame=requestAnimationFrame(size);
    window.addEventListener("resize",size);
    return ()=>{
      pending.current?.abort();
      observer?.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize",size);
      root.style.removeProperty("--mg-video-start");
      delete root.dataset.mgScraperShelf;
    };
  },[media]);
  useLayoutEffect(()=>{
    if (!panel) {
      anchor.current?.focus();
      anchor.current=null;
      return;
    }
    const el=picker.current;
    if (!el) return;
    const next=el.querySelector('[data-mg-index-result]') || el.querySelector("button");
    next?.focus();
    // Menu on the installed APK can focus the background controls directly,
    // without delivering a keydown to the picker. Keep the visible list active.
    function keepFocus(event) {
      if (el.contains(event.target)) return;
      if (event.relatedTarget instanceof HTMLElement && el.contains(event.relatedTarget)) {
        event.relatedTarget.focus();
      } else next?.focus();
    }
    document.addEventListener("focusin",keepFocus,true);
    return ()=>document.removeEventListener("focusin",keepFocus,true);
  },[panel]);

  if (!bar) return null;
  function close() {
    pending.current?.abort();
    pending.current=null;
    setPanel(null);
  }
  async function choose(name, button) {
    anchor.current=button;
    pending.current?.abort();
    const task=new AbortController();
    pending.current=task;
    setPanel({name,message:"Searching for video sources…",items:[]});
    const timeout=setTimeout(()=>{
      if (pending.current!==task || task.signal.aborted) return;
      task.abort();
      setPanel({name,items:[],message:"Search timed out. Return to the scrapers to try another."});
    },24000);
    try {
      const items=await lookupIndex(name,media,player,(id,body)=>base44.functions.invoke(id,body),task.signal);
      if (task.signal.aborted || task!==pending.current) return;
      const empty=name!==ARCHIVE && !player.hasDebrid
        ? "No direct videos found. Connect Real-Debrid or another debrid service in Settings to see torrent sources."
        : "No matching video sources found. Try another scraper.";
      setPanel({name,items,message:items.length ? "" : empty});
    } catch {
      if (!task.signal.aborted && task===pending.current) {
        setPanel({name,items:[],message:"Couldn’t reach this scraper. Try another or come back later."});
      }
    } finally { clearTimeout(timeout); }
  }
  function play(item) {
    const request=manualPlayback(media,panel.items,item);
    close();
    void player.play(request);
  }
  return <>
    {createPortal(<div className="mg-indexes" role="group" aria-label="Video sources">
      <strong>Video sources</strong>
      {availableIndexes(media).map(name=><button type="button" key={name}
        data-mg-index-name={name} aria-haspopup="dialog" aria-expanded={panel?.name===name}
        onClick={event=>choose(name,event.currentTarget)}>{name}</button>)}
      <span>☰ Menu · ◀ ▶ Choose · OK</span>
    </div>,bar)}
    {panel && createPortal(<div className="mg-index-shade" onClick={close}>
      <section ref={picker} role="dialog" aria-modal="true" aria-label={panel.name+" video sources"}
        data-mg-index-dialog={panel.name} onClick={event=>event.stopPropagation()}>
        <header><button type="button" onClick={close}>‹ Scrapers</button>
          <strong>{panel.name}</strong><span>{media.title}</span></header>
        {panel.message && <p role="status">{panel.message}</p>}
        <div className="mg-found">
          {panel.items.map((item,i)=><button type="button" data-mg-index-result={i}
            key={i} onClick={()=>play(item)}><b>{i+1}</b><span>{optionName(item,i)}</span></button>)}
        </div>
      </section>
    </div>,document.body)}
  </>;
}
