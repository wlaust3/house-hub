// A screen left open (the kitchen tablet) picks up a new version of House Hub by itself.
// Every build has its own id. When the server starts answering with a different one, this page
// reloads, but only once nobody is in the middle of something.
import { api } from "./api";

declare const __BUILD_ID__: string; // set by web/vite.config.ts

const KEY = "hh.reloadedFor";
const CHECK_MS = 60_000;
export const QUIET_MS = 2 * 60_000;          // nobody has touched the screen for this long
export const QUIET_EDITING_MS = 30 * 60_000; // ...or this long, if something may be half filled in
export const RETRY_MS = 60 * 60_000;         // a reload that didn't bring the new version isn't repeated sooner

export type ReloadState = {
  mine: string;
  server: string | null;
  quietMs: number;
  editing: boolean;
  dialogOpen: boolean;
  lastTry: { build: string; msAgo: number } | null;
};

export function shouldReload(s: ReloadState): boolean {
  if (!s.server || s.server === s.mine) return false;
  if (s.lastTry && s.lastTry.build === s.server && s.lastTry.msAgo < RETRY_MS) return false;
  if (s.dialogOpen) return false;
  return s.quietMs >= (s.editing ? QUIET_EDITING_MS : QUIET_MS);
}

function readLastTry(): ReloadState["lastTry"] {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { build: string; at: number } | null;
    return v ? { build: v.build, msAgo: Date.now() - v.at } : null;
  } catch {
    return null;
  }
}

export function startAutoUpdate() {
  let touchedAt = Date.now();
  let editing = false;
  const touched = () => { touchedAt = Date.now(); };
  for (const type of ["pointerdown", "keydown", "wheel", "touchmove"]) window.addEventListener(type, touched, { capture: true, passive: true });

  // Unsaved work: anything typed or picked in a field, a tap in a form, or ticks on the end-of-day
  // screen (kept on the page until "All done"). Moving to another screen drops it anyway.
  window.addEventListener("input", () => { touched(); editing = true; }, true);
  window.addEventListener("click", (e) => {
    if ((e.target instanceof Element && e.target.closest("form")) || window.location.hash.startsWith("#/end-of-day")) editing = true;
  }, true);
  window.addEventListener("hashchange", () => { editing = false; });

  const check = async () => {
    let build: string | null;
    try {
      ({ build } = await api<{ build: string | null }>("/version"));
    } catch {
      return; // offline or restarting: ask again next time
    }
    const reload = shouldReload({
      mine: __BUILD_ID__,
      server: build,
      quietMs: Date.now() - touchedAt,
      editing,
      dialogOpen: document.querySelector('[role="dialog"]') !== null,
      lastTry: readLastTry(),
    });
    if (!reload) return;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ build, at: Date.now() }));
    } catch {
      return; // without the note, a reload that doesn't help would repeat forever
    }
    window.location.reload();
  };
  window.setInterval(() => void check(), CHECK_MS);
}
