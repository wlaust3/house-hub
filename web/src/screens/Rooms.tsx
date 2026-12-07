import { useRef, useState } from "react";
import { api } from "../api";
import { t, Key } from "../i18n";
import { useLoad, errorText } from "../hooks";
import type { CameraList, HouseView, Room, RoomLight } from "../types";
import type { Role } from "../role";
import { BackButton, ErrorBanner, LinkButton, PageHeader } from "../components/ui";
import { Icon } from "../components/icons";
import { popupsOn, setPopupsOn } from "../components/CameraPopup";

const PROBLEM_KEY: Record<string, Key> = {
  openhab: "rooms.problem.openhab",
  homeassistant: "rooms.problem.homeassistant",
};

function stateText(l: RoomLight): string {
  if (!l.available) return t("rooms.unavailable");
  if (!l.on) return t("rooms.off");
  return l.kind === "dimmer" && l.level !== null && l.level < 100 ? t("rooms.level", { n: l.level }) : t("rooms.on");
}

/** One light: tap to switch; dimmers also get a brightness slider. */
function LightRow({ light, onChange }: { light: RoomLight; onChange: (id: string, change: { on?: boolean; level?: number }) => void }) {
  const [level, setLevel] = useState<number | null>(null); // while dragging
  const timer = useRef(0);
  const shown = level ?? light.level ?? 0;
  const slide = (v: number) => {
    setLevel(v);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { onChange(light.id, { level: v }); setLevel(null); }, 350);
  };
  return (
    <li className={`light${light.on ? " on" : ""}${light.available ? "" : " gone"}`}>
      <button type="button" className="light-btn" role="switch" aria-checked={light.on} onClick={() => onChange(light.id, { on: !light.on })}>
        <span className="light-icon"><Icon name="bulb" size={22} /></span>
        <span className="grow row-title">{light.name}</span>
        <span className="light-state">{stateText(light)}</span>
      </button>
      {light.kind === "dimmer" && (
        <input type="range" className="dim" min={0} max={100} step={5} value={shown}
          aria-label={t("rooms.brightness", { name: light.name })} onChange={(e) => slide(Number(e.target.value))} />
      )}
    </li>
  );
}

function RoomCard({ room, onChange }: { room: Room; onChange: (id: string, change: { on?: boolean; level?: number }) => void }) {
  return (
    <section className="card room">
      <div className="room-head">
        <h2>{room.name}</h2>
        {room.temperature !== null && <span className="room-temp"><Icon name="thermo" size={18} />{t("rooms.temp", { n: Math.round(room.temperature) })}</span>}
      </div>
      {room.thermostat && room.thermostat.target !== null && (
        <a className="room-thermo" href="#/thermostat">{t("rooms.setTo", { n: room.thermostat.target })}<Icon name="right" size={18} /></a>
      )}
      {room.lights.length === 0 ? <p className="hint">{t("rooms.noLights")}</p> : (
        <ul className="lights">{room.lights.map((l) => <LightRow key={l.id} light={l} onChange={onChange} />)}</ul>
      )}
    </section>
  );
}

/** Per-device switch for the camera popups. */
function PopupSwitch() {
  const { data } = useLoad(() => api<CameraList>("/cameras"), [], 0);
  const [on, setOn] = useState(popupsOn);
  if (!data?.has.cameras || !data.cameras.some((c) => c.popup)) return null;
  const pick = (v: boolean) => { setPopupsOn(v); setOn(v); };
  return (
    <section className="card soft">
      <p className="card-title"><Icon name="camera" size={20} /> {t("popups.title")}</p>
      <p className="hint">{t("popups.hint")}</p>
      <div className="segmented">
        <button type="button" className={`btn${on ? " on" : ""}`} aria-pressed={on} onClick={() => pick(true)}>{t("rooms.on")}</button>
        <button type="button" className={`btn${!on ? " on" : ""}`} aria-pressed={!on} onClick={() => pick(false)}>{t("rooms.off")}</button>
      </div>
    </section>
  );
}

export function RoomsScreen({ role }: { role: Role }) {
  const { data, setData, error, reload } = useLoad(() => api<HouseView>("/house"), [], 5000);
  const [problem, setProblem] = useState<string | null>(null);

  const change = async (id: string, c: { on?: boolean; level?: number }) => {
    if (data) {
      // Show the change straight away; the next read confirms it.
      setData({ ...data, rooms: data.rooms.map((r) => ({ ...r, lights: r.lights.map((l) => l.id !== id ? l
        : c.level !== undefined ? { ...l, level: c.level, on: c.level > 0 } : { ...l, on: !!c.on, level: l.kind === "dimmer" ? (c.on ? 100 : 0) : l.level }) })) });
    }
    try {
      await api(`/house/lights/${encodeURIComponent(id)}`, "POST", c);
      setProblem(null);
    } catch (e) {
      setProblem(errorText(e));
    }
    void reload();
  };

  const family = role === "family";
  let body;
  if (!data) body = <p className="hint">{error ?? t("common.loading")}</p>;
  else if (!data.has.lights && !data.has.climate) body = <p className="card soft empty">{t("rooms.notConnected")}</p>;
  else if (data.rooms.length === 0) body = <p className="card soft empty">{family ? t("rooms.noRoomsFamily") : t("rooms.noRooms")}</p>;
  else {
    // Group by floor, keeping the family's order.
    const groups: { floor: string | null; rooms: Room[] }[] = [];
    for (const r of data.rooms) {
      const last = groups[groups.length - 1];
      if (last && last.floor === r.floor) last.rooms.push(r); else groups.push({ floor: r.floor, rooms: [r] });
    }
    body = groups.map((g, i) => (
      <div key={`${g.floor}-${i}`} className="stack">
        {g.floor && <h2 className="floor-head">{g.floor}</h2>}
        <div className="room-grid">{g.rooms.map((r) => <RoomCard key={r.id} room={r} onChange={(id, c) => void change(id, c)} />)}</div>
      </div>
    ));
  }

  return (
    <div className="stack">
      <PageHeader back={<BackButton to="/more" label={t("nav.more")} phoneOnly />} title={t("rooms.title")}
        actions={<>
          {data?.has.climate && <LinkButton to="/thermostat" icon="thermo">{t("nav.thermostat")}</LinkButton>}
          {family && <LinkButton to="/rooms/setup" icon="sliders">{t("rooms.setup")}</LinkButton>}
        </>} />
      <ErrorBanner message={problem ?? (data ? null : error)} />
      {data?.problems.map((p) => PROBLEM_KEY[p] && <p key={p} className="banner error">{t(PROBLEM_KEY[p])}</p>)}
      {body}
      <PopupSwitch />
    </div>
  );
}
