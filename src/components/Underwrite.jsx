import React, { useMemo, useState } from "react";
import {
  BULLETIN_METRIC, METRICS, PLACES, buildCreateArgs, bulletinSources, fmtMilli, isoMinute, metricText, openMeteoSources, parseGen, previewSources,
} from "../lib/shield.js";

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

export default function Underwrite({ busy, onCreate, fetchImpl }) {
  const [mode, setMode] = useState("demo");
  const [sourceSet, setSourceSet] = useState("json");
  const [place, setPlace] = useState("pekanbaru");
  const [metric, setMetric] = useState("rain_day");
  const [dataStart, setDataStart] = useState("2026-10-01");
  const [dataEnd, setDataEnd] = useState("2026-10-31");
  const [threshold, setThreshold] = useState("15");
  const [capital, setCapital] = useState("100");
  const [premiumPct, setPremiumPct] = useState("8");
  const [quorum, setQuorum] = useState(2);
  const [tolPct, setTolPct] = useState("5");
  const [absTol, setAbsTol] = useState("1");
  const [winStart, setWinStart] = useState(plusDays(today(), 1));
  const [winEnd, setWinEnd] = useState(plusDays(today(), 31));
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [err, setErr] = useState("");

  const isBulletin = sourceSet === "bulletin";
  const effectiveMetric = isBulletin ? "bulletin" : metric;
  const m = METRICS[effectiveMetric];
  const sources = useMemo(
    () => (isBulletin ? bulletinSources() : openMeteoSources(place, metric, dataStart, dataEnd)),
    [isBulletin, place, metric, dataStart, dataEnd],
  );
  const allText = sources.every((s) => !s.path);

  const switchMode = (next) => {
    setMode(next);
    setPreview(null);
    if (next === "real") {
      // A real cover measures the same days it covers.
      setDataStart(winStart);
      setDataEnd(winEnd);
    } else {
      setDataStart("2026-10-01");
      setDataEnd("2026-10-31");
    }
  };

  const switchSourceSet = (next) => {
    setSourceSet(next);
    setPreview(null);
    // Bulletin covers read climate normals; 250 mm triggers on every listed reading.
    setThreshold(next === "bulletin" ? "250" : "15");
  };

  const runPreview = async () => {
    setPreviewing(true);
    setPreview(await previewSources(sources, { quorum, comparator: m.comparator, threshold }, fetchImpl));
    setPreviewing(false);
  };

  const submit = (e) => {
    e.preventDefault();
    setErr("");
    let capitalWei;
    try { capitalWei = parseGen(capital); } catch (x) { return setErr(`Capital: ${x.message}`); }
    if (capitalWei <= 0n) return setErr("Capital must be more than 0");
    if (!/^-?\d+(\.\d+)?$/.test(threshold.trim())) return setErr("Threshold must be a number");
    const pct = Number(premiumPct);
    if (!(pct > 0 && pct < 100)) return setErr("Premium must be between 0 and 100%");

    let ws, we;
    if (mode === "demo") {
      // Sales open now, window closes ~8 minutes later, then anyone can resolve.
      ws = isoMinute(Date.now() + 5 * 60000);
      we = isoMinute(Date.now() + 8 * 60000);
    } else {
      ws = `${winStart}T00:00:00Z`;
      we = `${winEnd}T23:59:59Z`;
      if (Date.parse(ws) <= Date.now()) return setErr("The coverage window must start in the future");
      if (Date.parse(we) <= Date.parse(ws)) return setErr("Window end must be after start");
    }
    const placeName = PLACES[place].name.split(",")[0];
    const metricValue = isBulletin ? BULLETIN_METRIC : metricText(place, metric, dataStart, dataEnd);
    const args = buildCreateArgs({
      title: `${placeName}: ${m.label.toLowerCase()} ${m.comparator === "gte" ? "≥" : "≤"} ${threshold} ${m.unit}`.slice(0, 100),
      metric: metricValue,
      comparator: m.comparator,
      threshold,
      sources,
      quorum,
      toleranceBp: Math.round(Number(tolPct) * 100),
      absTolerance: absTol,
      windowStart: ws,
      windowEnd: we,
      graceDays: mode === "demo" ? 1 : 7,
      premiumBp: Math.round(pct * 100),
    });
    onCreate(args, capitalWei);
  };

  return (
    <form className="card form" onSubmit={submit} aria-label="Underwrite a cover">
      <h3>Underwrite a cover</h3>
      <div className="seg" role="radiogroup">
        <button type="button" className={mode === "demo" ? "on" : ""} onClick={() => switchMode("demo")}>Quick demo (~10 min)</button>
        <button type="button" className={mode === "real" ? "on" : ""} onClick={() => switchMode("real")}>Real cover</button>
      </div>
      <p className="muted small">
        {mode === "demo"
          ? "Sales close in 5 minutes and the window ends 3 minutes later. Validators then read real past data (default October 2026), so you can watch the whole lifecycle in one sitting."
          : "Cover a future period. Validators read the same days once the window has closed."}
      </p>

      <div className="seg" role="radiogroup" aria-label="Source set">
        <button type="button" className={sourceSet === "json" ? "on" : ""} onClick={() => switchSourceSet("json")}>Open-Meteo (JSON)</button>
        <button type="button" className={sourceSet === "bulletin" ? "on" : ""} onClick={() => switchSourceSet("bulletin")}>Bulletin (text, LLM)</button>
      </div>
      {isBulletin && (
        <p className="muted small">
          Bulletin sources are human-written pages (climate normals). Validators read them with an LLM;
          the contract only accepts a reading whose quote appears verbatim on the page. No date range is needed.
        </p>
      )}

      <div className="grid">
        <label>Place
          <select value={place} onChange={(e) => { setPlace(e.target.value); setPreview(null); }}>
            {Object.entries(PLACES).map(([k, p]) => <option key={k} value={k}>{p.name}</option>)}
          </select>
        </label>
        {!isBulletin && (
          <label>Trigger
            <select value={metric} onChange={(e) => { setMetric(e.target.value); setPreview(null); }}>
              {Object.entries(METRICS).filter(([, x]) => !x.text).map(([k, x]) => <option key={k} value={k}>{x.label} ({x.comparator === "gte" ? "≥" : "≤"})</option>)}
            </select>
          </label>
        )}
        <label>Threshold ({m.unit})
          <input value={threshold} onChange={(e) => { setThreshold(e.target.value); setPreview(null); }} inputMode="decimal" />
        </label>
        {mode === "real" ? (
          <>
            <label>Window start<input type="date" value={winStart} onChange={(e) => { setWinStart(e.target.value); setDataStart(e.target.value); }} /></label>
            <label>Window end<input type="date" value={winEnd} onChange={(e) => { setWinEnd(e.target.value); setDataEnd(e.target.value); }} /></label>
          </>
        ) : (
          !isBulletin && (
            <>
              <label>Data from<input type="date" value={dataStart} onChange={(e) => { setDataStart(e.target.value); setPreview(null); }} /></label>
              <label>Data to<input type="date" value={dataEnd} onChange={(e) => { setDataEnd(e.target.value); setPreview(null); }} /></label>
            </>
          )
        )}
        <label>Capital (GEN)<input value={capital} onChange={(e) => setCapital(e.target.value)} inputMode="decimal" /></label>
        <label>Premium (% of cover)<input value={premiumPct} onChange={(e) => setPremiumPct(e.target.value)} inputMode="decimal" /></label>
        <label>Quorum (of 3)
          <select value={quorum} onChange={(e) => setQuorum(Number(e.target.value))}>
            {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label>Tolerance (%)<input value={tolPct} onChange={(e) => setTolPct(e.target.value)} inputMode="decimal" /></label>
        <label>Tolerance floor ({m.unit})<input value={absTol} onChange={(e) => setAbsTol(e.target.value)} inputMode="decimal" /></label>
      </div>

      <div className="preview">
        <button type="button" onClick={runPreview} disabled={previewing}>{previewing ? "Reading sources…" : "Preview what validators will read"}</button>
        {preview && (
          <div aria-label="preview">
            <ul>
              {preview.readings.map((r) => (
                <li key={r.url}><code>{new URL(r.url).host}{r.url.includes("models=era5") ? " (ERA5)" : ""}</code>: {r.value === null ? r.note : `${fmtMilli(r.value)} ${m.unit}`}</li>
              ))}
            </ul>
            <p>
              {allText
                ? <>Text sources are read by validators with an LLM — the preview cannot fetch them; the median and trigger check happen on-chain at resolve.</>
                : preview.quorum
                  ? <>Median today: <b>{fmtMilli(preview.observed)} {m.unit}</b> → would <b>{preview.triggered ? "TRIGGER" : "NOT trigger"}</b></>
                  : <>Only {preview.count} of {quorum} required sources have data yet (normal for a future period).</>}
            </p>
          </div>
        )}
      </div>

      {err && <p className="error" role="alert">{err}</p>}
      <button className="primary" type="submit" disabled={busy}>Create cover · lock {capital} GEN</button>
    </form>
  );
}
