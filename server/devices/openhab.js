// openHAB lights. openHAB's REST API needs no login on the home network (openHAB 2.x default).
// Lights are Switch and Dimmer items; a Dimmer's state is 0-100.

const MISSING = new Set(["NULL", "UNDEF", ""]);

/** One openHAB item as a light. */
export function toLight(item) {
  const state = String(item.state ?? "");
  const dimmer = item.type === "Dimmer";
  const level = dimmer && !MISSING.has(state) ? Math.max(0, Math.min(100, Math.round(Number(state) || 0))) : null;
  return {
    id: `openhab:${item.name}`,
    name: item.label || item.name,
    kind: dimmer ? "dimmer" : "switch",
    on: dimmer ? (level ?? 0) > 0 : state === "ON",
    level,
    available: !MISSING.has(state),
  };
}

/** @param base e.g. http://10.44.10.128:8080 */
export function openhabClient(base, fetchImpl = fetch) {
  const url = (p) => base.replace(/\/+$/, "") + p;
  return {
    async lights() {
      const res = await fetchImpl(url("/rest/items?recursive=false"));
      if (!res.ok) throw new Error(`openHAB: HTTP ${res.status}`);
      const items = await res.json();
      return items.filter((i) => i.type === "Switch" || i.type === "Dimmer").map(toLight);
    },
    /** Switch an item on/off, or set a Dimmer's level (0-100). */
    async set(name, { on, level }) {
      const body = level !== undefined && level !== null ? String(Math.max(0, Math.min(100, Math.round(level)))) : on ? "ON" : "OFF";
      const res = await fetchImpl(url(`/rest/items/${encodeURIComponent(name)}`), {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body,
      });
      if (!res.ok) throw new Error(`openHAB: HTTP ${res.status}`);
    },
  };
}
