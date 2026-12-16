import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { openDb } from "../server/db/index.js";
import { createHub } from "../server/hub.js";
import { createDevices } from "../server/devices/index.js";
import { personEvent, toGo2rtcSource } from "../server/devices/protect.js";
import { toLight as ohLight } from "../server/devices/openhab.js";
import { lanOnly } from "../server/access.js";
import { boot } from "./helpers.js";
import { fakeDevices, personAt } from "./fake-devices.js";

const quiet = { warn() {} };

async function bootHouse(cfg = {}) {
  const fake = await fakeDevices();
  const db = openDb(":memory:");
  const devices = createDevices(db, { ...fake.config, ...cfg }, { log: quiet });
  const server = createHub(db, { now: () => new Date("2026-10-15T09:00:00"), devices }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, role = "family", extra = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(role ? { "x-role": role } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, type, body: type.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  return {
    fake, db, devices, base,
    get: (p, role, extra) => call("GET", p, undefined, role, extra),
    post: (p, b, role, extra) => call("POST", p, b ?? {}, role, extra),
    patch: (p, b, role) => call("PATCH", p, b ?? {}, role),
    put: (p, b, role) => call("PUT", p, b ?? {}, role),
    del: (p, role) => call("DELETE", p, undefined, role),
    close: async () => { devices.stop(); server.closeAllConnections(); await new Promise((r) => server.close(r)); await fake.close(); },
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await wait(20); }
  return false;
}

test("openHAB items become lights; NULL state means unavailable", () => {
  assert.deepEqual(ohLight({ name: "L", label: "Lamp", type: "Dimmer", state: "40" }), { id: "openhab:L", name: "Lamp", kind: "dimmer", on: true, level: 40, available: true });
  assert.equal(ohLight({ name: "S", type: "Switch", state: "ON" }).on, true);
  assert.equal(ohLight({ name: "S", type: "Switch", state: "NULL" }).available, false);
});

test("Protect events: person detections and doorbell rings only", () => {
  assert.equal(personEvent(personAt("cam1")), "cam1");
  assert.equal(personEvent(personAt("cam1", "smartDetectLine")), "cam1");
  assert.equal(personEvent({ item: { modelKey: "event", type: "ring", device: "cam9" } }), "cam9");
  assert.equal(personEvent({ item: { modelKey: "event", type: "smartDetectZone", device: "cam1", smartDetectTypes: ["vehicle"] } }), null);
  assert.equal(personEvent({ item: { modelKey: "camera", id: "cam1" } }), null);
  assert.equal(toGo2rtcSource("rtsps://10.44.10.1:7441/AbC?enableSrtp"), "rtspx://10.44.10.1:7441/AbC");
});

test("without any devices configured the screens say so instead of failing", async () => {
  const app = await boot();
  const house = await app.get("/api/house");
  assert.equal(house.status, 200);
  assert.deepEqual(house.body.has, { lights: false, climate: false, cameras: false, video: false });
  assert.deepEqual(house.body.rooms, []);
  assert.equal((await app.post("/api/house/lights/openhab:Light_Bar", { on: true })).status, 404);
  assert.deepEqual((await app.get("/api/cameras")).body.cameras, []);
  assert.deepEqual((await app.get("/api/house/thermostats")).body.thermostats, []);
  await app.close();
});

test("family sets up rooms; anyone on the LAN switches lights", async () => {
  const app = await bootHouse();
  try {
    const setup = (await app.get("/api/house/setup")).body;
    assert.deepEqual(setup.lights.map((l) => l.id).sort(),
      ["ha:light.nursery_fan", "ha:switch.christmas_lights", "openhab:Light_BR1_Shower", "openhab:Light_Bar", "openhab:Light_Deck_Far"]);
    assert.deepEqual(setup.climates.map((c) => [c.id, c.thermostat]), [["ha:climate.living_room", true], ["ha:sensor.closet_temperature", false]]);
    assert.equal((await app.get("/api/house/setup", "housekeeper")).status, 403);

    const rooms = (await app.post("/api/house/rooms", { name: "Kitchen", floor: "Main floor" })).body;
    const kitchen = rooms[0].id;
    await app.post("/api/house/rooms", { name: "Deck" });
    assert.equal((await app.post("/api/house/rooms", { name: "Hall" }, "housekeeper")).status, 403);
    assert.equal((await app.put("/api/house/lights/openhab:Light_Bar", { room_id: kitchen, label: "Bar" })).status, 200);
    await app.put("/api/house/lights/ha:switch.christmas_lights", { room_id: kitchen });
    await app.patch(`/api/house/rooms/${kitchen}`, { climate_id: "ha:climate.living_room" });

    let house = (await app.get("/api/house", "housekeeper")).body;
    assert.deepEqual(house.rooms.map((r) => r.name), ["Kitchen", "Deck"]);
    const k = house.rooms[0];
    assert.equal(k.temperature, 68);
    assert.equal(k.thermostat.target, 70);
    assert.deepEqual(k.lights.map((l) => [l.name, l.kind, l.on]), [["Bar", "dimmer", false], ["Christmas Lights", "switch", true]]);

    // The housekeeper can switch lights too.
    assert.equal((await app.post("/api/house/lights/openhab:Light_Bar", { level: 40 }, "housekeeper")).status, 200);
    assert.equal((await app.post("/api/house/lights/ha:switch.christmas_lights", { on: false })).status, 200);
    assert.deepEqual(app.fake.calls.openhab, [["Light_Bar", "40"]]);
    assert.deepEqual(app.fake.calls.ha.at(-1), ["switch", "turn_off", { entity_id: "switch.christmas_lights" }]);
    house = (await app.get("/api/house")).body;
    assert.deepEqual(house.rooms[0].lights.map((l) => [l.on, l.level]), [[true, 40], [false, null]]);

    // No role, bad values, unknown lights.
    assert.equal((await app.post("/api/house/lights/openhab:Light_Bar", { on: true }, null)).status, 400);
    assert.equal((await app.post("/api/house/lights/openhab:Light_Bar", { level: 140 })).status, 400);
    assert.equal((await app.post("/api/house/lights/zigbee:x", { on: true })).status, 404);

    // Moving and deleting rooms.
    const moved = (await app.patch(`/api/house/rooms/${kitchen}`, { move: "down" })).body;
    assert.deepEqual(moved.map((r) => r.name), ["Deck", "Kitchen"]);
    await app.del(`/api/house/rooms/${kitchen}`);
    assert.equal(app.db.prepare("SELECT COUNT(*) FROM room_lights").pluck().get(), 0);
  } finally {
    await app.close();
  }
});

test("a broken source is reported, the rest keeps working", async () => {
  const app = await bootHouse();
  try {
    const rooms = (await app.post("/api/house/rooms", { name: "Bar" })).body;
    await app.put("/api/house/lights/openhab:Light_Bar", { room_id: rooms[0].id });
    app.fake.haDown = true;
    await wait(1600); // past the state cache
    const house = (await app.get("/api/house")).body;
    assert.deepEqual(house.problems, ["homeassistant"]);
    assert.equal(house.rooms[0].lights[0].available, true);
  } finally {
    await app.close();
  }
});

test("thermostat: anyone changes setpoint within the unit's range; it is logged", async () => {
  const app = await bootHouse();
  try {
    const list = (await app.get("/api/house/thermostats", "housekeeper")).body.thermostats;
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].current, list[0].target, list[0].mode, list[0].min, list[0].max], [68, 70, "heat", 61, 88]);
    const id = encodeURIComponent(list[0].id);
    assert.equal((await app.post(`/api/house/thermostats/${id}`, { target: 72 }, "housekeeper")).status, 200);
    assert.equal((await app.post(`/api/house/thermostats/${id}`, { target: 95 })).status, 400);
    assert.equal((await app.post(`/api/house/thermostats/${id}`, { mode: "cool" })).status, 200);
    assert.equal((await app.post(`/api/house/thermostats/${id}`, { mode: "dry" })).status, 400);
    assert.equal((await app.post(`/api/house/thermostats/${id}`, { fan: "high" })).status, 200);
    assert.deepEqual(app.fake.calls.ha.map((c) => c[1]), ["set_temperature", "set_hvac_mode", "set_fan_mode"]);
    const log = app.db.prepare("SELECT actor, action, detail FROM activity_log WHERE action = 'climate.set' ORDER BY id").all();
    assert.equal(log.length, 3);
    assert.deepEqual([log[0].actor, JSON.parse(log[0].detail)], ["housekeeper", { name: "Living room mini-split", target: 72 }]);
  } finally {
    await app.close();
  }
});

test("cameras: list, popup choice registers the stream in go2rtc, snapshots", async () => {
  const app = await bootHouse();
  try {
    let cams = (await app.get("/api/cameras")).body;
    assert.equal(cams.video_base, "/video");
    assert.deepEqual(cams.cameras.map((c) => [c.id, c.name, c.popup, c.stream]), [["cam1", "G6 180", false, "hh_cam1"], ["cam2", "G6 Turret", false, null]]);
    assert.equal((await app.patch("/api/cameras/cam1", { popup: true, label: "Front door" }, "housekeeper")).status, 403);
    assert.equal((await app.patch("/api/cameras/cam1", { popup: true, label: "Front door" })).status, 200);
    await app.patch("/api/cameras/cam2", { popup: true });
    cams = (await app.get("/api/cameras")).body;
    assert.deepEqual(cams.cameras.map((c) => [c.name, c.popup]), [["Front door", true], ["G6 Turret", true]]);
    // Only cameras with a stream turned on in Protect can be carried by go2rtc.
    assert.deepEqual(app.fake.calls.go2rtc.at(-1), ["hh_cam1", "rtspx://10.44.10.1:7441/AAAA"]);
    assert.ok(app.fake.calls.go2rtc.every(([n]) => n === "hh_cam1"));
    const snap = await app.get("/api/cameras/cam1/snapshot");
    assert.equal(snap.status, 200);
    assert.equal(snap.type, "image/jpeg");
    assert.equal(snap.body.length, 4);
  } finally {
    await app.close();
  }
});

test("a person at a popup camera reaches every open screen; other cameras do not", async () => {
  const app = await bootHouse();
  try {
    await app.patch("/api/cameras/cam1", { popup: true });
    app.devices.start();
    assert.ok(await until(() => app.fake.subscribers() === 1), "subscribed to Protect events");

    const ctrl = new AbortController();
    const res = await fetch(`${app.base}/api/events`, { signal: ctrl.signal });
    assert.match(res.headers.get("content-type"), /^text\/event-stream/);
    const reader = res.body.getReader();
    let text = "";
    const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += new TextDecoder().decode(value); } } catch { /* aborted */ } })();
    await wait(50);
    app.fake.emit(personAt("cam2")); // not a popup camera
    app.fake.emit({ type: "add", item: { modelKey: "event", type: "smartDetectZone", device: "cam1", smartDetectTypes: ["vehicle"] } });
    app.fake.emit(personAt("cam1"));
    assert.ok(await until(() => text.includes("cam1")), "event delivered");
    await wait(50);
    await reader.cancel();
    ctrl.abort();
    await pump;
    const events = text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
    assert.deepEqual(events, [{ type: "person", camera: "cam1" }]);
  } finally {
    await app.close();
  }
});

test("test mode never touches real devices", async () => {
  const app = await bootHouse();
  try {
    await app.post("/api/test-mode", { date: "2026-10-20" });
    const house = (await app.get("/api/house", "family", { "x-test-mode": "1" })).body;
    assert.equal(house.has.lights, false);
    assert.equal((await app.post("/api/house/lights/openhab:Light_Bar", { on: true }, "family", { "x-test-mode": "1" })).status, 404);
    assert.deepEqual(app.fake.calls.openhab, []);
  } finally {
    await app.del("/api/test-mode");
    await app.close();
  }
});

test("the outside-access port never offers lights, thermostats or cameras", async () => {
  const pub = express();
  pub.use(lanOnly);
  pub.use((_req, res) => res.json({ ok: true }));
  const server = pub.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const p of ["/api/house", "/api/house/lights/x", "/api/cameras", "/api/cameras/c/snapshot", "/api/events"]) {
    assert.equal((await fetch(base + p)).status, 404, p);
  }
  assert.equal((await fetch(`${base}/api/home`)).status, 200);
  assert.equal((await fetch(`${base}/api/housework`)).status, 200);
  await new Promise((r) => server.close(r));
});
