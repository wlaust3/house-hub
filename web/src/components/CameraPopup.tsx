// When a chosen camera sees a person, its picture pops up over whatever screen is open.
// Live video comes from go2rtc (the same player the baby monitor uses); until it plays, or when a
// camera has no stream, the popup shows a fresh snapshot every second.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { t } from "../i18n";
import type { Camera, CameraList } from "../types";
import { Icon } from "./icons";

const KEY = "hh.cameraPopups";
const SHOW_MS = 60_000; // stays up this long after the last time someone was seen

/** Popups are on unless someone turned them off on this device. */
export function popupsOn(): boolean {
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
}
export function setPopupsOn(on: boolean) {
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* private mode */ }
}

type VideoEl = HTMLElement & { mode: string; media: string; src: string; background: boolean; video?: HTMLVideoElement };

/** go2rtc's <video-rtc> player, loaded from go2rtc itself (served at `${base}/video-rtc.js`). */
async function videoTag(base: string): Promise<string | null> {
  const name = "hh-video";
  if (customElements.get(name)) return name;
  try {
    const mod = await import(/* @vite-ignore */ `${base}/video-rtc.js`);
    if (!customElements.get(name)) customElements.define(name, class extends mod.VideoRTC {});
    return name;
  } catch {
    return null;
  }
}

function LiveView({ cam, base }: { cam: Camera; base: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const [snap, setSnap] = useState<string | null>(null);

  // Snapshots until live video plays. Each picture is loaded fully before it replaces the last one.
  useEffect(() => {
    if (live) return;
    let stop = false;
    let n = 0;
    const next = () => {
      const url = `/api/cameras/${encodeURIComponent(cam.id)}/snapshot?n=${n++}`;
      const img = new Image();
      img.onload = () => { if (!stop) { setSnap(url); timer = window.setTimeout(next, 1000); } };
      img.onerror = () => { if (!stop) timer = window.setTimeout(next, 2000); };
      img.src = url;
    };
    let timer = 0;
    next();
    return () => { stop = true; window.clearTimeout(timer); };
  }, [cam.id, live]);

  useEffect(() => {
    if (!base || !cam.stream) return;
    let el: VideoEl | null = null;
    let poll = 0;
    let gone = false;
    void videoTag(base).then((tag) => {
      if (!tag || gone || !box.current) return;
      el = document.createElement(tag) as VideoEl;
      el.mode = "webrtc,mse,hls,mjpeg";
      el.media = "video";
      el.background = true;
      el.src = new URL(`${base}/api/ws?src=${encodeURIComponent(cam.stream!)}`, window.location.href).toString();
      box.current.appendChild(el);
      poll = window.setInterval(() => { if ((el?.video?.readyState ?? 0) >= 2) { setLive(true); window.clearInterval(poll); } }, 500);
    });
    return () => { gone = true; window.clearInterval(poll); el?.remove(); };
  }, [base, cam.stream]);

  return (
    <div className="cam-view">
      {snap && !live && <img src={snap} alt={t("camera.picture", { name: cam.name })} />}
      <div ref={box} className={`cam-live${live ? " on" : ""}`} />
    </div>
  );
}

export function CameraPopup() {
  const [shown, setShown] = useState<{ cam: Camera; base: string | null; until: number } | null>(null);

  useEffect(() => {
    const es = new EventSource("/api/events");
    es.onmessage = (e) => {
      let msg: { type?: string; camera?: string };
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.type !== "person" || !popupsOn()) return;
      api<CameraList>("/cameras").then((list) => {
        const cam = list.cameras.find((c) => c.id === msg.camera);
        if (!cam) return;
        // A newer camera takes over; the same camera just stays up longer.
        setShown({ cam, base: list.video_base, until: Date.now() + SHOW_MS });
      }).catch(() => undefined);
    };
    return () => es.close();
  }, []);

  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setShown(null), Math.max(0, shown.until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [shown]);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShown(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown]);

  if (!shown) return null;
  const { cam, base } = shown;
  return (
    <div className="cam-popup" role="dialog" aria-modal="true" aria-label={t("camera.seen", { name: cam.name })}>
      <div className="cam-box">
        <div className="cam-head">
          <span className="cam-title"><Icon name="camera" size={22} />{t("camera.seen", { name: cam.name })}</span>
          <button type="button" className="icon-btn" aria-label={t("camera.close")} onClick={() => setShown(null)}><Icon name="out" /></button>
        </div>
        <LiveView key={cam.id} cam={cam} base={base} />
        <button type="button" className="btn secondary" onClick={() => { setPopupsOn(false); setShown(null); }}>{t("camera.stopHere")}</button>
      </div>
    </div>
  );
}
