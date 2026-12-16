import { useRef, useState } from "react";
import { api } from "../api";
import { t, Key } from "../i18n";
import { useLoad, errorText } from "../hooks";
import type { Thermostat, Thermostats } from "../types";
import { BackButton, ErrorBanner, PageHeader } from "../components/ui";
import { Icon } from "../components/icons";

const MODE_KEY: Record<string, Key> = {
  off: "thermo.mode.off",
  heat: "thermo.mode.heat",
  cool: "thermo.mode.cool",
  heat_cool: "thermo.mode.heatCool",
  auto: "thermo.mode.auto",
  dry: "thermo.mode.dry",
  fan_only: "thermo.mode.fanOnly",
};
const modeName = (m: string) => (MODE_KEY[m] ? t(MODE_KEY[m]) : m);

function ThermostatCard({ th, send }: { th: Thermostat; send: (id: string, change: Record<string, unknown>) => Promise<void> }) {
  const [target, setTarget] = useState<number | null>(null); // while tapping +/-
  const timer = useRef(0);
  const shown = target ?? th.target;
  const nudge = (d: number) => {
    const base = shown ?? th.current ?? th.min;
    const next = Math.min(th.max, Math.max(th.min, Math.round((base + d * th.step) * 10) / 10));
    setTarget(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void send(th.id, { target: next }).finally(() => setTarget(null)); }, 800);
  };
  return (
    <section className={`card thermo${th.available ? "" : " gone"}`}>
      <div className="room-head">
        <h2>{th.name}</h2>
        {!th.available && <span className="tag">{t("rooms.unavailable")}</span>}
      </div>
      <div className="thermo-row">
        <div className="thermo-now">
          <span className="hint">{t("thermo.now")}</span>
          <span className="thermo-big">{th.current !== null ? t("rooms.temp", { n: Math.round(th.current) }) : "–"}</span>
        </div>
        {th.mode !== "off" && th.mode !== "fan_only" && (
          <div className="thermo-set">
            <span className="hint">{t("thermo.setTo")}</span>
            <div className="thermo-ctl">
              <button type="button" className="icon-btn big" aria-label={t("thermo.cooler")} disabled={shown !== null && shown <= th.min} onClick={() => nudge(-1)}><Icon name="minus" /></button>
              <span className="thermo-big">{shown !== null ? t("rooms.temp", { n: shown }) : "–"}</span>
              <button type="button" className="icon-btn big" aria-label={t("thermo.warmer")} disabled={shown !== null && shown >= th.max} onClick={() => nudge(1)}><Icon name="plus" /></button>
            </div>
          </div>
        )}
      </div>
      {th.modes.length > 0 && (
        <div className="segmented wrap" role="group" aria-label={t("thermo.mode")}>
          {th.modes.map((m) => (
            <button key={m} type="button" className={`btn${th.mode === m ? " on" : ""}`} aria-pressed={th.mode === m} onClick={() => void send(th.id, { mode: m })}>{modeName(m)}</button>
          ))}
        </div>
      )}
      {th.fans.length > 0 && (
        <label className="field">
          <span>{t("thermo.fan")}</span>
          <select value={th.fan ?? ""} onChange={(e) => void send(th.id, { fan: e.target.value })}>
            {th.fans.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
      )}
    </section>
  );
}

export function ThermostatScreen() {
  const { data, error, reload } = useLoad(() => api<Thermostats>("/house/thermostats"), [], 10000);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async (id: string, change: Record<string, unknown>) => {
    try {
      await api(`/house/thermostats/${encodeURIComponent(id)}`, "POST", change);
      setProblem(null);
    } catch (e) { setProblem(errorText(e)); }
    void reload();
  };
  return (
    <div className="narrow stack">
      <PageHeader back={<BackButton to="/rooms" label={t("rooms.title")} />} title={t("thermo.title")} />
      <ErrorBanner message={problem ?? (data ? null : error)} />
      {data?.problems.includes("homeassistant") && <p className="banner error">{t("rooms.problem.homeassistant")}</p>}
      {!data ? <p className="hint">{t("common.loading")}</p> : data.thermostats.length === 0 ? (
        <section className="card soft">
          <p className="card-title"><Icon name="thermo" size={20} /> {t("thermo.none")}</p>
          <p className="hint">{t("thermo.noneHint")}</p>
        </section>
      ) : data.thermostats.map((th) => <ThermostatCard key={th.id} th={th} send={send} />)}
    </div>
  );
}
