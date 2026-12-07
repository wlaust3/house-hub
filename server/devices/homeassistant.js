// Home Assistant: lights and switches, thermostats (climate entities) and temperature sensors.
// Uses HA's REST API with a long-lived access token.

const domainOf = (id) => id.split(".")[0];
const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

export function toLight(s) {
  const a = s.attributes ?? {};
  const modes = a.supported_color_modes ?? [];
  const dimmer = domainOf(s.entity_id) === "light" && modes.some((m) => m !== "onoff");
  const on = s.state === "on";
  return {
    id: `ha:${s.entity_id}`,
    name: a.friendly_name || s.entity_id,
    kind: dimmer ? "dimmer" : "switch",
    on,
    level: dimmer ? (on ? Math.round(((a.brightness ?? 255) / 255) * 100) : 0) : null,
    available: s.state !== "unavailable" && s.state !== "unknown",
  };
}

export function toClimate(s) {
  const a = s.attributes ?? {};
  return {
    id: `ha:${s.entity_id}`,
    name: a.friendly_name || s.entity_id,
    current: num(a.current_temperature),
    target: num(a.temperature),
    mode: s.state,
    modes: a.hvac_modes ?? [],
    fan: a.fan_mode ?? null,
    fans: a.fan_modes ?? [],
    min: num(a.min_temp) ?? 50,
    max: num(a.max_temp) ?? 90,
    step: num(a.target_temp_step) ?? 1,
    available: s.state !== "unavailable" && s.state !== "unknown",
  };
}

export function toTemperature(s) {
  const a = s.attributes ?? {};
  return { id: `ha:${s.entity_id}`, name: a.friendly_name || s.entity_id, value: num(s.state), unit: a.unit_of_measurement ?? "" };
}

/** @param base e.g. http://10.44.10.177:8123 */
export function homeAssistantClient(base, token, fetchImpl = fetch) {
  const url = (p) => base.replace(/\/+$/, "") + p;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const call = async (domain, service, data) => {
    const res = await fetchImpl(url(`/api/services/${domain}/${service}`), { method: "POST", headers, body: JSON.stringify(data) });
    if (!res.ok) throw new Error(`Home Assistant: HTTP ${res.status}`);
  };
  return {
    /** Everything the hub shows, from one /api/states read. */
    async read() {
      const res = await fetchImpl(url("/api/states"), { headers });
      if (!res.ok) throw new Error(`Home Assistant: HTTP ${res.status}`);
      const states = await res.json();
      const of = (d) => states.filter((s) => domainOf(s.entity_id) === d);
      return {
        lights: [...of("light"), ...of("switch")].map(toLight),
        climates: of("climate").map(toClimate),
        temperatures: of("sensor").filter((s) => s.attributes?.device_class === "temperature").map(toTemperature),
      };
    },
    async setLight(entityId, { on, level }) {
      const domain = domainOf(entityId);
      if (level !== undefined && level !== null && domain === "light") {
        if (level <= 0) return call("light", "turn_off", { entity_id: entityId });
        return call("light", "turn_on", { entity_id: entityId, brightness_pct: Math.min(100, Math.round(level)) });
      }
      return call(domain, on ? "turn_on" : "turn_off", { entity_id: entityId });
    },
    /** change: { target } | { mode } | { fan } */
    async setClimate(entityId, change) {
      if (change.target !== undefined) return call("climate", "set_temperature", { entity_id: entityId, temperature: change.target });
      if (change.mode !== undefined) return call("climate", "set_hvac_mode", { entity_id: entityId, hvac_mode: change.mode });
      if (change.fan !== undefined) return call("climate", "set_fan_mode", { entity_id: entityId, fan_mode: change.fan });
    },
  };
}
