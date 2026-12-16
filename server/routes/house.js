// Rooms (lights and temperatures), thermostats, cameras and the live event feed for camera popups.
// Anyone on the home Wi-Fi may switch lights and change the thermostat; setting up rooms and
// cameras is for the family. None of this is offered on the outside-access port (see access.js).
import { Router } from "express";
import { h, ah, actor, requireFamily } from "./util.js";
import { HttpError, cleanText, parseId, log } from "../services/context.js";
import { streamName } from "../devices/go2rtc.js";

const NONE = { lights: false, climate: false, cameras: false, video: false };

export function houseRouter({ db, devices }) {
  const r = Router();
  const has = devices?.has ?? NONE;
  const need = (what) => {
    if (!devices || !has[what]) throw new HttpError(404, "That is not set up on this house computer.");
  };
  const rooms = () => db.prepare("SELECT id, name, floor, sort, climate_id FROM rooms ORDER BY sort, id").all();
  const assigned = () => db.prepare("SELECT device_id, room_id, label, sort FROM room_lights ORDER BY sort, device_id").all();
  const empty = { lights: [], climates: [], temperatures: [], problems: [] };

  /** A room's temperature and, if it is a thermostat, its setpoint. */
  const climateOf = (id, live) => {
    if (!id) return { temperature: null, thermostat: null };
    const c = live.climates.find((x) => x.id === id);
    if (c) return { temperature: c.current, thermostat: c };
    const s = live.temperatures.find((x) => x.id === id);
    return { temperature: s?.value ?? null, thermostat: null };
  };

  // ---------- rooms ----------
  r.get("/house", ah(async (_req, res) => {
    const live = devices && (has.lights || has.climate) ? await devices.read() : empty;
    const byId = new Map(live.lights.map((l) => [l.id, l]));
    const lights = assigned();
    res.json({
      has,
      problems: live.problems,
      rooms: rooms().map((room) => ({
        ...room,
        ...climateOf(room.climate_id, live),
        lights: lights.filter((l) => l.room_id === room.id).map((l) => {
          const d = byId.get(l.device_id);
          return { id: l.device_id, name: l.label || d?.name || l.device_id, kind: d?.kind ?? "switch", on: d?.on ?? false, level: d?.level ?? null, available: !!d?.available };
        }),
      })),
    });
  }));

  r.post("/house/lights/:id", ah(async (req, res) => {
    actor(req);
    need("lights");
    const on = req.body?.on;
    const level = req.body?.level;
    if (level !== undefined && (typeof level !== "number" || level < 0 || level > 100)) throw new HttpError(400, "Brightness must be 0 to 100.");
    if (level === undefined && typeof on !== "boolean") throw new HttpError(400, "Say on or off.");
    await devices.setLight(req.params.id, { on, level });
    res.json({ ok: true });
  }));

  // Everything the family can put in rooms.
  r.get("/house/setup", ah(async (req, res) => {
    requireFamily(req);
    const live = devices && (has.lights || has.climate) ? await devices.read() : empty;
    const where = new Map(assigned().map((l) => [l.device_id, l]));
    res.json({
      has,
      problems: live.problems,
      rooms: rooms(),
      lights: live.lights.map((l) => ({ id: l.id, name: l.name, kind: l.kind, room_id: where.get(l.id)?.room_id ?? null, label: where.get(l.id)?.label ?? null })),
      climates: [...live.climates.map((c) => ({ id: c.id, name: c.name, thermostat: true })), ...live.temperatures.map((t) => ({ id: t.id, name: t.name, thermostat: false }))],
    });
  }));

  r.post("/house/rooms", h((req, res) => {
    requireFamily(req);
    const name = cleanText(req.body?.name, { required: true, field: "The room name", max: 40 });
    const floor = cleanText(req.body?.floor, { field: "The floor", max: 40 }) || null;
    const sort = db.prepare("SELECT COALESCE(MAX(sort), 0) + 1 FROM rooms").pluck().get();
    db.prepare("INSERT INTO rooms (name, floor, sort) VALUES (?,?,?)").run(name, floor, sort);
    res.status(201).json(rooms());
  }));

  r.patch("/house/rooms/:id", h((req, res) => {
    requireFamily(req);
    const id = parseId(req.params.id);
    const room = db.prepare("SELECT * FROM rooms WHERE id = ?").get(id);
    if (!room) throw new HttpError(404, "That room was not found.");
    const b = req.body ?? {};
    const name = b.name !== undefined ? cleanText(b.name, { required: true, field: "The room name", max: 40 }) : room.name;
    const floor = b.floor !== undefined ? cleanText(b.floor, { field: "The floor", max: 40 }) || null : room.floor;
    const climate = b.climate_id !== undefined ? (b.climate_id ? cleanText(b.climate_id, { max: 200 }) : null) : room.climate_id;
    db.transaction(() => {
      db.prepare("UPDATE rooms SET name = ?, floor = ?, climate_id = ? WHERE id = ?").run(name, floor, climate, id);
      // Move up / down: swap places with the neighbour.
      if (b.move === "up" || b.move === "down") {
        const list = rooms();
        const i = list.findIndex((x) => x.id === id);
        const j = b.move === "up" ? i - 1 : i + 1;
        if (j >= 0 && j < list.length) {
          list.splice(j, 0, list.splice(i, 1)[0]);
          list.forEach((x, k) => db.prepare("UPDATE rooms SET sort = ? WHERE id = ?").run(k + 1, x.id));
        }
      }
    })();
    res.json(rooms());
  }));

  r.delete("/house/rooms/:id", h((req, res) => {
    requireFamily(req);
    db.prepare("DELETE FROM rooms WHERE id = ?").run(parseId(req.params.id));
    res.json(rooms());
  }));

  // Put a light in a room (room_id null = not shown), optionally with a shorter name.
  r.put("/house/lights/:id", h((req, res) => {
    requireFamily(req);
    const id = cleanText(req.params.id, { required: true, max: 200 });
    const roomId = req.body?.room_id ?? null;
    if (roomId === null) {
      db.prepare("DELETE FROM room_lights WHERE device_id = ?").run(id);
      return res.json({ ok: true });
    }
    if (!db.prepare("SELECT 1 FROM rooms WHERE id = ?").get(roomId)) throw new HttpError(404, "That room was not found.");
    const label = cleanText(req.body?.label, { field: "The name", max: 40 }) || null;
    const sort = db.prepare("SELECT COALESCE(MAX(sort), 0) + 1 FROM room_lights WHERE room_id = ?").pluck().get(roomId);
    db.prepare(`INSERT INTO room_lights (device_id, room_id, label, sort) VALUES (?,?,?,?)
      ON CONFLICT(device_id) DO UPDATE SET label = excluded.label,
        sort = CASE WHEN room_lights.room_id = excluded.room_id THEN room_lights.sort ELSE excluded.sort END,
        room_id = excluded.room_id`).run(id, roomId, label, sort);
    res.json({ ok: true });
  }));

  // ---------- thermostats ----------
  r.get("/house/thermostats", ah(async (_req, res) => {
    const live = devices && has.climate ? await devices.read() : empty;
    res.json({ has, problems: live.problems, thermostats: live.climates });
  }));

  r.post("/house/thermostats/:id", ah(async (req, res) => {
    const who = actor(req);
    need("climate");
    const t = (await devices.read()).climates.find((c) => c.id === req.params.id);
    if (!t) throw new HttpError(404, "That thermostat was not found.");
    const b = req.body ?? {};
    let change;
    if (b.target !== undefined) {
      if (typeof b.target !== "number" || b.target < t.min || b.target > t.max) throw new HttpError(400, `Pick ${t.min}° to ${t.max}°.`);
      change = { target: b.target };
    } else if (b.mode !== undefined) {
      if (!t.modes.includes(b.mode)) throw new HttpError(400, "That mode is not available.");
      change = { mode: b.mode };
    } else if (b.fan !== undefined) {
      if (!t.fans.includes(b.fan)) throw new HttpError(400, "That fan speed is not available.");
      change = { fan: b.fan };
    } else throw new HttpError(400, "Say what to change.");
    await devices.setClimate(t.id, change);
    log(db, who, "climate.set", "thermostat", null, { name: t.name, ...change });
    res.json({ ok: true });
  }));

  // ---------- cameras ----------
  const cameraRows = () => new Map(db.prepare("SELECT camera_id, label, popup FROM cameras").all().map((c) => [c.camera_id, c]));

  r.get("/cameras", ah(async (_req, res) => {
    if (!devices || !has.cameras) return res.json({ has, video_base: null, cameras: [] });
    const rows = cameraRows();
    const list = await devices.cameras().catch(() => null);
    if (!list) return res.json({ has, video_base: devices.videoBase, problem: true, cameras: [] });
    res.json({
      has,
      video_base: devices.videoBase,
      cameras: list.map((c) => ({
        id: c.id,
        name: rows.get(c.id)?.label || c.name,
        camera_name: c.name,
        popup: !!rows.get(c.id)?.popup,
        connected: c.connected,
        stream: has.video && c.rtsps ? streamName(c.id) : null,
      })),
    });
  }));

  r.patch("/cameras/:id", ah(async (req, res) => {
    requireFamily(req);
    need("cameras");
    const id = cleanText(req.params.id, { required: true, max: 64 });
    const row = cameraRows().get(id) ?? { label: null, popup: 0 };
    const label = req.body?.label !== undefined ? cleanText(req.body.label, { field: "The name", max: 40 }) || null : row.label;
    const popup = req.body?.popup !== undefined ? (req.body.popup ? 1 : 0) : row.popup;
    db.prepare("INSERT INTO cameras (camera_id, label, popup) VALUES (?,?,?) ON CONFLICT(camera_id) DO UPDATE SET label = excluded.label, popup = excluded.popup").run(id, label, popup);
    await devices.syncStreams().catch(() => { /* the popup falls back to snapshots */ });
    res.json({ ok: true });
  }));

  r.get("/cameras/:id/snapshot", ah(async (req, res) => {
    need("cameras");
    const snap = await devices.snapshot(req.params.id);
    res.set("cache-control", "no-store").type(snap.type).send(snap.body);
  }));

  // Server-sent events: { type: 'person', camera } whenever a popup camera sees someone.
  r.get("/events", (req, res) => {
    res.set({ "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
    res.flushHeaders();
    res.write("retry: 5000\n\n");
    const send = (camera) => res.write(`data: ${JSON.stringify({ type: "person", camera })}\n\n`);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    devices?.events.on("person", send);
    req.on("close", () => {
      clearInterval(ping);
      devices?.events.off("person", send);
    });
  });

  return r;
}
