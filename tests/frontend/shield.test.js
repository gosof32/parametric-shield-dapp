import { describe, it, expect } from "vitest";
import {
  BULLETIN_SOURCES, METRICS, parseGen, formatGen, premiumFor, plain, normalizeCover, phaseOf, actionsFor, selectPath, reduceSeries, median,
  aggregate, previewSources, openMeteoSources, bulletinSources, buildCreateArgs,
} from "../../src/lib/shield.js";

const WEI = 10n ** 18n;
const ME = "0xAbC0000000000000000000000000000000000001";

function cover(over = {}) {
  return normalizeCover({
    id: 1n, underwriter: ME.toLowerCase(), title: "t", metric: "m", comparator: "gte", threshold: "15",
    sources: [], quorum: 2n, tolerance_bp: 500n, abs_tolerance: "1",
    window_start: "2026-12-01T00:00:00+00:00", window_end: "2026-12-31T23:59:59+00:00",
    resolve_deadline: "2027-01-07T23:59:59+00:00", premium_bp: 800n, capital: 100n * WEI, premiums: 0n,
    sold: 0n, capacity_left: 100n * WEI, status: "OPEN", observed: "", source_values: [], sources_ok: 0n,
    evidence_hash: "", attempts: 0n, resolved_at: "", settled: false, holders: 0n, ...over,
  });
}

describe("units", () => {
  it("parses and formats GEN with 18 decimals", () => {
    expect(parseGen("2.5")).toBe(25n * 10n ** 17n);
    expect(formatGen(25n * 10n ** 17n)).toBe("2.5");
    expect(formatGen(1234n * WEI)).toBe("1,234");
    expect(() => parseGen("abc")).toThrow();
  });
  it("rounds premium up like the contract", () => {
    expect(premiumFor(100n * WEI, 800)).toBe(8n * WEI);
    expect(premiumFor(1n, 800)).toBe(1n);
  });
});

describe("calldata normalization", () => {
  it("turns genlayer-js Maps into plain objects", () => {
    const m = new Map([["a", new Map([["b", 1n]])], ["c", [new Map([["d", "x"]])]]]);
    expect(plain(m)).toEqual({ a: { b: 1n }, c: [{ d: "x" }] });
  });
});

describe("phases and actions", () => {
  const c = cover();
  it("follows the clock", () => {
    expect(phaseOf(c, Date.parse("2026-11-20"))).toBe("SELLING");
    expect(phaseOf(c, Date.parse("2026-12-10"))).toBe("ACTIVE");
    expect(phaseOf(c, Date.parse("2027-01-02"))).toBe("RESOLVABLE");
    expect(phaseOf(c, Date.parse("2027-01-09"))).toBe("EXPIRABLE");
    expect(phaseOf(cover({ status: "TRIGGERED" }))).toBe("TRIGGERED");
  });
  it("offers only the actions the contract allows", () => {
    const pos = { coverage: 10n, premium: 1n, claimed: false };
    expect(actionsFor(c, { wallet: ME, position: null, now: Date.parse("2026-11-20") })).toMatchObject({ buy: true, addCapital: true, resolve: false });
    expect(actionsFor(c, { wallet: "0x9", position: null, now: Date.parse("2026-11-20") }).addCapital).toBe(false);
    expect(actionsFor(c, { wallet: ME, position: null, now: Date.parse("2027-01-02") })).toMatchObject({ buy: false, resolve: true });
    const t = cover({ status: "TRIGGERED" });
    expect(actionsFor(t, { wallet: ME, position: pos })).toMatchObject({ claim: true, withdraw: true });
    expect(actionsFor(t, { wallet: ME, position: { ...pos, claimed: true } }).claim).toBe(false);
    expect(actionsFor(cover({ status: "NOT_TRIGGERED" }), { wallet: ME, position: pos }).claim).toBe(false);
    expect(actionsFor(cover({ status: "TRIGGERED", settled: true }), { wallet: ME, position: null }).withdraw).toBe(false);
  });
});

describe("preview mirrors the contract", () => {
  it("selects, reduces and aggregates like _select_path/_reduce/_aggregate", () => {
    const data = { daily: { precipitation_sum: [1, null, 4, 2] } };
    const node = selectPath(data, "daily.precipitation_sum");
    expect(reduceSeries(node, "max")).toBe(4000);
    expect(reduceSeries(node, "sum")).toBe(7000);
    expect(reduceSeries(node, "mean")).toBe(2333);
    expect(median([16600, 24300, 16600])).toBe(16600);
    expect(aggregate([16600, 24300, 16600], 2, "gte", 15000)).toMatchObject({ quorum: true, observed: 16600, triggered: true });
    expect(aggregate([16600, null, null], 2, "gte", 15000).quorum).toBe(false);
    expect(aggregate([1000, 2000], 1, "lte", 1500)).toMatchObject({ observed: 1500, triggered: true });
  });

  it("reads JSON sources and reports failures per source", async () => {
    const sources = openMeteoSources("pekanbaru", "rain_day", "2026-10-01", "2026-10-31");
    const fake = async (url) => (url.includes("era5")
      ? { ok: false, status: 503 }
      : { ok: true, json: async () => ({ daily: { precipitation_sum: [3, 16.6, 2] } }) });
    const p = await previewSources(sources, { quorum: 2, comparator: "gte", threshold: "15" }, fake);
    expect(p.readings.map((r) => r.value)).toEqual([16600, null, 16600]);
    expect(p.readings[1].note).toBe("HTTP 503");
    expect(p).toMatchObject({ quorum: true, observed: 16600, triggered: true });
  });
});

describe("create_cover arguments", () => {
  it("are built in contract order with sources as JSON", () => {
    const sources = openMeteoSources("pekanbaru", "rain_total", "2026-12-01", "2026-12-31");
    const args = buildCreateArgs({
      title: " T ", metric: "m", comparator: "gte", threshold: "300", sources, quorum: 2, toleranceBp: 500,
      absTolerance: "1", windowStart: "2026-12-01T00:00:00Z", windowEnd: "2026-12-31T23:59:59Z", graceDays: 7, premiumBp: 800,
    });
    expect(args).toHaveLength(12);
    expect(args[0]).toBe("T");
    expect(JSON.parse(args[4])).toHaveLength(3);
    expect(JSON.parse(args[4])[0]).toMatchObject({ path: "daily.precipitation_sum", reducer: "sum" });
    expect(args.slice(5)).toEqual([2, 500, "1", "2026-12-01T00:00:00Z", "2026-12-31T23:59:59Z", 7, 800]);
  });
});

describe("milestone v1: bulletin text sources and frost", () => {
  it("exposes the frost metric the README promises", () => {
    expect(METRICS.frost).toMatchObject({ variable: "temperature_2m_min", reducer: "min", comparator: "lte" });
    expect(METRICS.bulletin).toMatchObject({ comparator: "gte", text: true });
  });
  it("builds three text sources with no JSON path", () => {
    const srcs = bulletinSources();
    expect(srcs).toHaveLength(3);
    expect(srcs).toEqual(BULLETIN_SOURCES);
    for (const s of srcs) {
      expect(s.url.startsWith("https://")).toBe(true);
      expect("path" in s).toBe(false);
      expect("reducer" in s).toBe(false);
    }
  });
  it("marks text sources as validator-read in the preview", async () => {
    const p = await previewSources(bulletinSources(), { quorum: 2, comparator: "gte", threshold: "250" });
    expect(p.readings.map((r) => r.value)).toEqual([null, null, null]);
    expect(p.readings[0].note).toMatch(/text source/);
    expect(p.quorum).toBe(false);
  });
  it("builds create_cover args with text sources as JSON", () => {
    const args = buildCreateArgs({
      title: "T", metric: "m", comparator: "gte", threshold: "250", sources: bulletinSources(), quorum: 2, toleranceBp: 500,
      absTolerance: "1", windowStart: "2026-12-01T00:00:00Z", windowEnd: "2026-12-31T23:59:59Z", graceDays: 7, premiumBp: 800,
    });
    const parsed = JSON.parse(args[4]);
    expect(parsed).toHaveLength(3);
    expect(parsed.every((s) => !("path" in s))).toBe(true);
  });
});
