import React, { useEffect, useState } from "react";
import { actionsFor, formatGen, parseGen, phaseOf, premiumFor } from "../lib/shield.js";
import { short } from "./TxLog.jsx";

const PHASE_TEXT = {
  SELLING: "Selling cover",
  ACTIVE: "Coverage window running",
  RESOLVABLE: "Ready to resolve",
  EXPIRABLE: "Resolve deadline passed",
  TRIGGERED: "Triggered: paying out",
  NOT_TRIGGERED: "Not triggered",
  VOID: "Void: refunds open",
};

const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const host = (url) => { try { return new URL(url).host + (new URL(url).search.includes("models=era5") ? " (ERA5)" : ""); } catch { return url; } };

export default function CoverCard({ cover, wallet, position, busy, onAction, now }) {
  const phase = phaseOf(cover, now);
  const can = actionsFor(cover, { wallet, position, now });
  const [amount, setAmount] = useState("10");
  const [capital, setCapital] = useState("100");
  const [err, setErr] = useState("");

  let coverageWei = null;
  try { coverageWei = parseGen(amount); } catch { coverageWei = null; }
  const premium = coverageWei ? premiumFor(coverageWei, cover.premium_bp) : null;
  const backing = cover.capital + cover.premiums;
  const usedPct = backing > 0n ? Number((cover.sold * 1000n) / backing) / 10 : 0;

  useEffect(() => setErr(""), [amount]);

  const buy = () => {
    if (!coverageWei || coverageWei <= 0n) return setErr("Enter how much cover you want");
    if (coverageWei > cover.capacity_left + premium) return setErr("More than the pool can back");
    onAction(`Buy ${amount} GEN cover on #${cover.id}`, "buy_cover", [cover.id, coverageWei], premium);
  };

  return (
    <article className={`card cover phase-${phase.toLowerCase()}`} aria-label={`Cover ${cover.id}`}>
      <header className="cover-head">
        <div>
          <span className="muted">#{cover.id}</span>
          <h3>{cover.title}</h3>
        </div>
        <span className={`badge b-${phase.toLowerCase()}`}>{PHASE_TEXT[phase]}</span>
      </header>

      <p className="trigger">
        Pays out if <b>{cover.metric}</b> is <b>{cover.comparator === "gte" ? "≥" : "≤"} {cover.threshold}</b>
      </p>

      <dl className="facts">
        <div><dt>Window</dt><dd>{when(cover.window_start)} → {when(cover.window_end)}</dd></div>
        <div><dt>Premium</dt><dd>{cover.premium_bp / 100}% of cover</dd></div>
        <div><dt>Pool</dt><dd>{formatGen(backing)} GEN backing, {formatGen(cover.sold)} sold</dd></div>
        <div><dt>Consensus</dt><dd>{cover.quorum} of {cover.sources.length} sources, ±{cover.tolerance_bp / 100}% / ±{cover.abs_tolerance}</dd></div>
      </dl>
      <div className="bar" aria-label="capacity used"><span style={{ width: `${Math.min(usedPct, 100)}%` }} /></div>

      <table className="sources">
        <thead><tr><th>Source</th><th>Read by validators</th></tr></thead>
        <tbody>
          {cover.sources.map((s, i) => (
            <tr key={s.url}>
              <td><a href={s.url} target="_blank" rel="noreferrer">{host(s.url)}</a>{s.path && <code> {s.path} · {s.reducer}</code>}</td>
              <td>{cover.source_values[i] ?? (cover.attempts ? "no value" : "–")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {cover.observed && (
        <p className="observed">
          Agreed median <b>{cover.observed}</b> vs threshold {cover.threshold} · evidence <code>{cover.evidence_hash.slice(0, 12)}…</code>
        </p>
      )}
      {cover.status === "OPEN" && cover.attempts > 0 && (
        <p className="muted">Last attempt had no quorum ({cover.sources_ok}/{cover.quorum} sources). Anyone can retry.</p>
      )}

      {position && position.coverage > 0n && (
        <p className="position">
          Your cover: <b>{formatGen(position.coverage)} GEN</b> for {formatGen(position.premium)} GEN premium{position.claimed ? " · claimed" : ""}
        </p>
      )}
      <p className="muted small">Underwriter {short(cover.underwriter)}</p>

      <div className="actions">
        {can.buy && (
          <div className="buy">
            <label>
              Cover (GEN)
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" aria-label={`coverage for cover ${cover.id}`} />
            </label>
            <button className="primary" disabled={busy} onClick={buy}>
              Buy · pay {premium ? formatGen(premium) : "–"} GEN
            </button>
          </div>
        )}
        {can.addCapital && (
          <div className="buy">
            <label>
              Capital (GEN)
              <input value={capital} onChange={(e) => setCapital(e.target.value)} inputMode="decimal" />
            </label>
            <button disabled={busy} onClick={() => { try { onAction(`Add capital to #${cover.id}`, "add_capital", [cover.id], parseGen(capital)); } catch (e) { setErr(e.message); } }}>Add capital</button>
          </div>
        )}
        {can.resolve && <button className="primary" disabled={busy} onClick={() => onAction(`Resolve #${cover.id}`, "resolve", [cover.id])}>Resolve with validators</button>}
        {can.expire && <button disabled={busy} onClick={() => onAction(`Expire #${cover.id}`, "expire", [cover.id])}>Mark void</button>}
        {can.claim && <button className="primary" disabled={busy} onClick={() => onAction(`Claim #${cover.id}`, "claim", [cover.id])}>{cover.status === "VOID" ? "Claim premium refund" : "Claim payout"}</button>}
        {can.withdraw && <button disabled={busy} onClick={() => onAction(`Withdraw #${cover.id}`, "withdraw_underwriter", [cover.id])}>Withdraw underwriter funds</button>}
        {phase === "ACTIVE" && <span className="muted">Resolves after {when(cover.window_end)}</span>}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
    </article>
  );
}
