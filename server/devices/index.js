// The house's devices: lights (openHAB and/or Home Assistant), thermostats and temperatures (Home
// Assistant), cameras (UniFi Protect) and live video (go2rtc). Each source is optional: whatever is
// not configured is simply not shown. See docs/SMART-HOME.md.
import { EventEmitter } from "node:events";
import { openhabClient } from "./openhab.js";
import { homeAssistantClient } from "./homeassistant.js";
import { protectClient, toGo2rtcSource } from "./protect.js";
import { go2rtcClient, streamName } from "./go2rtc.js";
import { HttpError } from "../services/context.js";

/** Settings from the environment (deploy/env.example). */
export function devicesConfig(env = process.env) {
  return {
    openhabUrl: env.OPENHAB_URL || null,
    haUrl: env.HA_URL || null,
    haToken: env.HA_TOKEN || null,
    protectUrl: env.PROTECT_URL || null,
    protectKey: env.PROTECT_API_KEY || null,
    go2rtcApi: env.GO2RTC_API || null,
    videoPublic: env.GO2RTC_PUBLIC || "/video",
  };
}

const split = (id) => {
  const i = String(id).indexOf(":");
  return i < 0 ? [null, null] : [id.slice(0, i), id.slice(i + 1)];
};

/**
 * @param cfg  devicesConfig()
 * @param opts.fetchImpl / opts.WebSocketImpl injectable for tests
 */
export function createDevices(db, cfg, { fetchImpl = fetch, WebSocketImpl, log = console } = {}) {
  const oh = cfg.openhabUrl ? openhabClient(cfg.openhabUrl, fetchImpl) : null;
  const ha = cfg.haUrl && cfg.haToken ? homeAssistantClient(cfg.haUrl, cfg.haToken, fetchImpl) : null;
  const protect = cfg.protectUrl && cfg.protectKey ? protectClient(cfg.protectUrl, cfg.protectKey, { WebSocketImpl }) : null;
  const video = protect && cfg.go2rtcApi ? go2rtcClient(cfg.go2rtcApi, fetchImpl) : null;
  const events = new EventEmitter();
  events.setMaxListeners(0);

  // Screens poll every few seconds from several devices at once: read each source at most every 1.5 s.
  let states = null;
  const read = () => {
    if (states && Date.now() - states.at < 1500) return states.promise;
    const promise = (async () => {
      const problems = [];
      const fail = (name) => (e) => { problems.push(name); log.warn?.(e.message); return null; };
      const [o, h] = await Promise.all([oh?.lights().catch(fail("openhab")), ha?.read().catch(fail("homeassistant"))]);
      return { lights: [...(o ?? []), ...(h?.lights ?? [])], climates: h?.climates ?? [], temperatures: h?.temperatures ?? [], problems };
    })();
    states = { at: Date.now(), promise };
    return promise;
  };

  let cams = null;
  const cameras = () => {
    if (!protect) return Promise.resolve([]);
    if (cams && Date.now() - cams.at < 60_000) return cams.promise;
    const promise = protect.cameras().catch((e) => { cams = null; throw e; });
    cams = { at: Date.now(), promise };
    return promise;
  };

  const popupIds = () => new Set(db.prepare("SELECT camera_id FROM cameras WHERE popup = 1").pluck().all());

  const unreachable = (what) => (e) => {
    log.warn?.(e.message);
    throw new HttpError(502, `Could not reach ${what}. Try again in a moment.`);
  };

  const devices = {
    has: { lights: !!(oh || ha), climate: !!ha, cameras: !!protect, video: !!video },
    videoBase: video ? cfg.videoPublic : null,
    events,
    read,
    cameras,

    async setLight(id, change) {
      const [src, key] = split(id);
      if (src === "openhab" && oh) await oh.set(key, change).catch(unreachable("the lights (openHAB)"));
      else if (src === "ha" && ha) await ha.setLight(key, change).catch(unreachable("Home Assistant"));
      else throw new HttpError(404, "That light was not found.");
      states = null;
    },

    async setClimate(id, change) {
      const [src, key] = split(id);
      if (src !== "ha" || !ha) throw new HttpError(404, "That thermostat was not found.");
      await ha.setClimate(key, change).catch(unreachable("Home Assistant"));
      states = null;
    },

    async snapshot(id) {
      if (!protect) throw new HttpError(404, "No cameras are set up.");
      return protect.snapshot(id).catch(unreachable("the camera"));
    },

    /** Tell go2rtc about every popup camera that has a stream turned on in Protect. */
    async syncStreams() {
      if (!video) return;
      const want = popupIds();
      for (const c of await cameras()) {
        if (want.has(c.id) && c.rtsps) await video.put(streamName(c.id), toGo2rtcSource(c.rtsps));
      }
    },

    start() {
      protect?.subscribe((cameraId) => {
        if (popupIds().has(cameraId)) events.emit("person", cameraId);
      }, log);
      devices.syncStreams().catch((e) => log.warn?.(`go2rtc: ${e.message}`));
    },
    stop() {
      protect?.stop();
    },
  };
  return devices;
}
