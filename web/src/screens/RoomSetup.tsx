import { FormEvent, useState } from "react";
import { api } from "../api";
import { t, Key } from "../i18n";
import { useLoad, errorText } from "../hooks";
import type { HouseSetup, RoomDef } from "../types";
import { BackButton, ErrorBanner, PageHeader, PrimaryButton, SecondaryButton, Section } from "../components/ui";
import { Icon } from "../components/icons";

const PROBLEM_KEY: Record<string, Key> = {
  openhab: "rooms.problem.openhab",
  homeassistant: "rooms.problem.homeassistant",
};

function RoomEditor({ room, setup, first, last, onSaved, setProblem }: {
  room: RoomDef; setup: HouseSetup; first: boolean; last: boolean;
  onSaved: () => void; setProblem: (s: string | null) => void;
}) {
  const [name, setName] = useState(room.name);
  const [floor, setFloor] = useState(room.floor ?? "");
  const [confirm, setConfirm] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); setProblem(null); onSaved(); } catch (e) { setProblem(errorText(e)); }
  };
  const patch = (b: Record<string, unknown>) => run(() => api(`/house/rooms/${room.id}`, "PATCH", b));
  const dirty = name.trim() !== room.name || floor.trim() !== (room.floor ?? "");
  return (
    <li className="room-edit">
      <div className="field-row">
        <label className="field">
          <span>{t("setup.roomName")}</span>
          <input type="text" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>{t("setup.floor")}</span>
          <input type="text" value={floor} maxLength={40} onChange={(e) => setFloor(e.target.value)} />
        </label>
        {dirty && <button type="button" className="btn primary small" onClick={() => void patch({ name, floor })}>{t("action.save")}</button>}
      </div>
      {setup.climates.length > 0 && (
        <label className="field">
          <span>{t("setup.temp")}</span>
          <select value={room.climate_id ?? ""} onChange={(e) => void patch({ climate_id: e.target.value || null })}>
            <option value="">{t("setup.noTemp")}</option>
            {setup.climates.map((c) => <option key={c.id} value={c.id}>{c.thermostat ? t("setup.thermostat", { name: c.name }) : c.name}</option>)}
          </select>
        </label>
      )}
      {confirm ? (
        <div className="card warn">
          <p className="card-title">{t("setup.deleteConfirm", { name: room.name })}</p>
          <div className="btn-row">
            <SecondaryButton danger onClick={() => void run(() => api(`/house/rooms/${room.id}`, "DELETE"))}>{t("setup.deleteYes")}</SecondaryButton>
            <SecondaryButton onClick={() => setConfirm(false)}>{t("action.cancel")}</SecondaryButton>
          </div>
        </div>
      ) : (
        <div className="btn-row">
          <SecondaryButton disabled={first} onClick={() => void patch({ move: "up" })}><Icon name="up" size={20} />{t("setup.moveUp")}</SecondaryButton>
          <SecondaryButton disabled={last} onClick={() => void patch({ move: "down" })}><Icon name="down" size={20} />{t("setup.moveDown")}</SecondaryButton>
          <SecondaryButton danger onClick={() => setConfirm(true)}><Icon name="trash" size={20} />{t("setup.deleteRoom")}</SecondaryButton>
        </div>
      )}
    </li>
  );
}

function LightAssign({ light, rooms, onSaved, setProblem }: {
  light: HouseSetup["lights"][number]; rooms: RoomDef[]; onSaved: () => void; setProblem: (s: string | null) => void;
}) {
  const [label, setLabel] = useState(light.label ?? "");
  const save = async (roomId: number | null, newLabel = label) => {
    try {
      await api(`/house/lights/${encodeURIComponent(light.id)}`, "PUT", { room_id: roomId, label: newLabel });
      setProblem(null); onSaved();
    } catch (e) { setProblem(errorText(e)); }
  };
  return (
    <li className="light-assign">
      <span className="row-title"><Icon name="bulb" size={18} /> {light.name}</span>
      <div className="field-row">
        <label className="field">
          <span>{t("nav.rooms")}</span>
          <select value={light.room_id ?? ""} onChange={(e) => void save(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t("setup.notShown")}</option>
            {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        {light.room_id !== null && (
          <label className="field">
            <span>{t("setup.shortName")}</span>
            <input type="text" value={label} maxLength={40} placeholder={light.name}
              onChange={(e) => setLabel(e.target.value)} onBlur={() => { if (label !== (light.label ?? "")) void save(light.room_id, label); }} />
          </label>
        )}
      </div>
    </li>
  );
}

export function RoomSetupScreen() {
  const { data, error, reload } = useLoad(() => api<HouseSetup>("/house/setup"), [], 0);
  const [name, setName] = useState("");
  const [floor, setFloor] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/house/rooms", "POST", { name, floor });
      setName(""); setProblem(null); void reload();
    } catch (err) { setProblem(errorText(err)); }
  };

  return (
    <div className="narrow stack">
      <PageHeader back={<BackButton to="/rooms" label={t("rooms.title")} />} title={t("setup.title")} />
      <ErrorBanner message={problem ?? (data ? null : error)} />
      {data?.problems.map((p) => PROBLEM_KEY[p] && <p key={p} className="banner error">{t(PROBLEM_KEY[p])}</p>)}
      {!data ? <p className="hint">{t("common.loading")}</p> : (
        <>
          <Section title={t("nav.rooms")} icon="home">
            <form className="field-row" onSubmit={add}>
              <label className="field">
                <span>{t("setup.roomName")}</span>
                <input type="text" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="field">
                <span>{t("setup.floor")}</span>
                <input type="text" value={floor} maxLength={40} onChange={(e) => setFloor(e.target.value)} />
              </label>
              <PrimaryButton type="submit" onClick={() => undefined}><Icon name="plus" size={20} />{t("setup.addRoom")}</PrimaryButton>
            </form>
            <ul className="room-edits">
              {data.rooms.map((r, i) => (
                <RoomEditor key={`${r.id}-${r.name}-${r.floor}`} room={r} setup={data} first={i === 0} last={i === data.rooms.length - 1}
                  onSaved={() => void reload()} setProblem={setProblem} />
              ))}
            </ul>
          </Section>
          <Section title={t("setup.lights")} icon="bulb" hint={t("setup.lightsHint")}>
            {data.lights.length === 0 ? <p className="hint">{t("setup.noLightsFound")}</p> : (
              <ul className="light-assigns">
                {data.lights.map((l) => <LightAssign key={`${l.id}-${l.room_id}`} light={l} rooms={data.rooms} onSaved={() => void reload()} setProblem={setProblem} />)}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
