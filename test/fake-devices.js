// One fake server playing openHAB, Home Assistant, UniFi Protect (REST + event WebSocket) and go2rtc.
import http from "node:http";
import { WebSocketServer } from "ws";

export async function fakeDevices() {
  const items = new Map([
    ["Light_Bar", { name: "Light_Bar", label: "Bar Lights", type: "Dimmer", state: "0" }],
    ["Light_Deck_Far", { name: "Light_Deck_Far", label: "Far Deck Lights", type: "Switch", state: "OFF" }],
    ["Light_BR1_Shower", { name: "Light_BR1_Shower", label: "Shower Light", type: "Switch", state: "NULL" }],
    ["Light_LR_TV_Scene", { name: "Light_LR_TV_Scene", label: "TV scene", type: "Number", state: "0" }],
  ]);
  const states = new Map([
    ["light.nursery_fan", { entity_id: "light.nursery_fan", state: "off", attributes: { friendly_name: "Nursery fan light", supported_color_modes: ["brightness"] } }],
    ["switch.christmas_lights", { entity_id: "switch.christmas_lights", state: "on", attributes: { friendly_name: "Christmas Lights" } }],
    ["climate.living_room", { entity_id: "climate.living_room", state: "heat", attributes: {
      friendly_name: "Living room mini-split", current_temperature: 68, temperature: 70, hvac_modes: ["off", "heat", "cool", "fan_only"],
      fan_mode: "auto", fan_modes: ["auto", "low", "high"], min_temp: 61, max_temp: 88, target_temp_step: 1 } }],
    ["sensor.closet_temperature", { entity_id: "sensor.closet_temperature", state: "71.4", attributes: { friendly_name: "Closet temperature", device_class: "temperature", unit_of_measurement: "°F" } }],
    ["sensor.closet_humidity", { entity_id: "sensor.closet_humidity", state: "40", attributes: { friendly_name: "Closet humidity", device_class: "humidity" } }],
  ]);
  const cameras = [
    { id: "cam1", name: "G6 180", state: "CONNECTED", stream: "rtsps://10.44.10.1:7441/AAAA?enableSrtp" },
    { id: "cam2", name: "G6 Turret", state: "CONNECTED", stream: null },
  ];
  const calls = { openhab: [], ha: [], go2rtc: [] };
  let haDown = false;

  const body = (req) => new Promise((r) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => r(s)); });
  const json = (res, v, status = 200) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const p = u.pathname;
    // openHAB
    if (p === "/rest/items" && req.method === "GET") return json(res, [...items.values()]);
    if (p.startsWith("/rest/items/") && req.method === "POST") {
      const it = items.get(decodeURIComponent(p.slice(12)));
      if (!it) return json(res, {}, 404);
      const b = await body(req);
      calls.openhab.push([it.name, b]);
      it.state = it.type === "Dimmer" ? (b === "ON" ? "100" : b === "OFF" ? "0" : b) : b;
      return res.writeHead(200).end();
    }
    // Home Assistant
    if (p.startsWith("/api/") && !p.startsWith("/api/streams")) {
      if (req.headers.authorization !== "Bearer ha-token") return json(res, { message: "401" }, 401);
      if (haDown) return json(res, {}, 500);
      if (p === "/api/states") return json(res, [...states.values()]);
      const m = p.match(/^\/api\/services\/(\w+)\/(\w+)$/);
      if (m && req.method === "POST") {
        const data = JSON.parse(await body(req));
        calls.ha.push([m[1], m[2], data]);
        const s = states.get(data.entity_id);
        if (m[2] === "turn_on") { s.state = "on"; if (data.brightness_pct) s.attributes.brightness = Math.round((data.brightness_pct / 100) * 255); }
        if (m[2] === "turn_off") s.state = "off";
        if (m[2] === "set_temperature") s.attributes.temperature = data.temperature;
        if (m[2] === "set_hvac_mode") s.state = data.hvac_mode;
        if (m[2] === "set_fan_mode") s.attributes.fan_mode = data.fan_mode;
        return json(res, []);
      }
    }
    // go2rtc
    if (p === "/video/api/streams" && req.method === "PUT") {
      calls.go2rtc.push([u.searchParams.get("name"), u.searchParams.get("src")]);
      return res.writeHead(200).end();
    }
    // Protect
    if (p.startsWith("/protect/")) {
      if (req.headers["x-api-key"] !== "protect-key") return json(res, { error: "unauthorized" }, 401);
      if (p === "/protect/cameras") return json(res, cameras.map(({ stream: _s, ...c }) => c));
      const m = p.match(/^\/protect\/cameras\/(\w+)\/(rtsps-stream|snapshot)$/);
      const cam = m && cameras.find((c) => c.id === m[1]);
      if (cam && m[2] === "rtsps-stream") return json(res, { high: null, medium: cam.stream, low: null, package: null });
      if (cam && m[2] === "snapshot") return res.writeHead(200, { "content-type": "image/jpeg" }).end(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    }
    json(res, { error: "not found" }, 404);
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (req.url !== "/protect/subscribe/events" || req.headers["x-api-key"] !== "protect-key") return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws));
  });

  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    items,
    states,
    calls,
    set haDown(v) { haDown = v; },
    config: {
      openhabUrl: base, haUrl: base, haToken: "ha-token", protectUrl: `${base}/protect`, protectKey: "protect-key",
      go2rtcApi: `${base}/video`, videoPublic: "/video",
    },
    /** Send a Protect event to every connected subscriber. */
    emit(msg) { for (const c of wss.clients) c.send(JSON.stringify(msg)); },
    subscribers: () => wss.clients.size,
    close: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); server.close(r); }),
  };
}

export const personAt = (device, type = "smartDetectZone") => ({ type: "add", item: { id: "e1", modelKey: "event", type, start: 1, device, smartDetectTypes: ["person"] } });
