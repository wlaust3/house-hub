// UniFi Protect (Integration API): the camera list, snapshots, the RTSPS stream addresses, and the
// live event feed that tells the hub when a camera sees a person.
//
// The gateway serves a self-signed certificate on the home network, so certificate checks are off
// for these calls (LAN only; the address comes from the server's own settings, never from a request).
import http from "node:http";
import https from "node:https";
import WebSocket from "ws";

const insecure = new https.Agent({ rejectUnauthorized: false, keepAlive: true });

function request(url, headers) {
  const u = new URL(url);
  const lib = u.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.get(u, { headers, agent: u.protocol === "https:" ? insecure : undefined, timeout: 8000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type: res.headers["content-type"] ?? "", body: Buffer.concat(chunks) }));
    });
    req.on("timeout", () => req.destroy(new Error("Protect: timed out")));
    req.on("error", reject);
  });
}

/** Protect's rtsps:// address -> go2rtc's rtspx:// (RTSPS without a certificate check). */
export function toGo2rtcSource(rtsps) {
  if (!rtsps) return null;
  const u = new URL(rtsps);
  return `rtspx://${u.host}${u.pathname}`;
}

/** Is this Protect event a person (or a doorbell ring)? Returns the camera id, or null. */
export function personEvent(msg) {
  const item = msg?.item;
  if (!item || item.modelKey !== "event" || !item.device) return null;
  if (item.type === "ring") return item.device;
  if ((item.type === "smartDetectZone" || item.type === "smartDetectLine") && (item.smartDetectTypes ?? []).includes("person")) return item.device;
  return null;
}

/**
 * @param base   e.g. https://10.44.10.1/proxy/protect/integration/v1
 * @param apiKey Protect Integration API key
 */
export function protectClient(base, apiKey, { WebSocketImpl = WebSocket, retryMs = 5000 } = {}) {
  const root = base.replace(/\/+$/, "");
  const headers = { "x-api-key": apiKey };
  const getJson = async (p) => {
    const r = await request(root + p, headers);
    if (r.status !== 200) throw new Error(`Protect: HTTP ${r.status}`);
    return JSON.parse(r.body.toString("utf8"));
  };

  let socket = null;
  let stopped = false;
  let timer = null;

  return {
    /** [{ id, name, connected, rtsps }] where rtsps is the best enabled stream (medium, high, low) or null. */
    async cameras() {
      const list = await getJson("/cameras");
      return Promise.all(list.map(async (c) => {
        let rtsps = null;
        try {
          const s = await getJson(`/cameras/${encodeURIComponent(c.id)}/rtsps-stream`);
          rtsps = s.medium ?? s.high ?? s.low ?? null;
        } catch { /* no stream info: snapshots still work */ }
        return { id: c.id, name: c.name, connected: c.state === "CONNECTED", rtsps };
      }));
    },
    /** A JPEG of what the camera sees now. */
    async snapshot(id) {
      const r = await request(`${root}/cameras/${encodeURIComponent(id)}/snapshot`, headers);
      if (r.status !== 200) throw new Error(`Protect snapshot: HTTP ${r.status}`);
      return { type: r.type || "image/jpeg", body: r.body };
    },
    /** Follow Protect's event feed; calls onPerson(cameraId) for every person detection. Reconnects on its own. */
    subscribe(onPerson, log = console) {
      stopped = false;
      const connect = () => {
        const ws = new WebSocketImpl(`${root.replace(/^http/, "ws")}/subscribe/events`, { headers, rejectUnauthorized: false });
        socket = ws;
        ws.on("message", (data) => {
          let msg;
          try { msg = JSON.parse(String(data)); } catch { return; }
          const cam = personEvent(msg);
          if (cam) onPerson(cam);
        });
        ws.on("error", (e) => log.warn?.(`Protect events: ${e.message}`));
        ws.on("close", () => {
          socket = null;
          if (!stopped) { timer = setTimeout(connect, retryMs); timer.unref?.(); }
        });
      };
      connect();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
    },
  };
}
