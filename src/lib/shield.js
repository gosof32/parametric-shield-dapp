// Reads, units, presets and a local preview that mirrors the contract's aggregation.

// ---------- units (GEN has 18 decimals; contract amounts are wei integers)

const WEI = 10n ** 18n;

export function parseGen(text) {
  const s = String(text ?? "").trim();
  if (!/^\d+(\.\d{1,18})?$/.test(s)) throw new Error("Enter an amount like 10 or 2.5");
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * WEI + BigInt((frac + "0".repeat(18)).slice(0, 18));
}

export function formatGen(wei, digits = 4) {
  const v = BigInt(wei ?? 0);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = abs / WEI;
  let frac = (abs % WEI).toString().padStart(18, "0").slice(0, digits).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}${frac ? "." + frac : ""}`;
}

export function premiumFor(coverageWei, premiumBp) {
  const c = BigInt(coverageWei);
  const bp = BigInt(premiumBp);
  return (c * bp + 9999n) / 10000n; // same rounding as the contract (ceil)
}

// ---------- calldata normalization (genlayer-js returns Maps and BigInts)

export function plain(v) {
  if (v instanceof Map) return Object.fromEntries([...v.entries()].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === "bigint") return v;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

const toBig = (x) => (typeof x === "bigint" ? x : BigInt(x ?? 0));

export function normalizeCover(raw) {
  const c = plain(raw);
  return {
    ...c,
    id: Number(c.id),
    capital: toBig(c.capital),
    premiums: toBig(c.premiums),
    sold: toBig(c.sold),
    capacity_left: toBig(c.capacity_left),
    premium_bp: Number(c.premium_bp),
    quorum: Number(c.quorum),
    tolerance_bp: Number(c.tolerance_bp),
    sources_ok: Number(c.sources_ok),
    attempts: Number(c.attempts),
    holders: Number(c.holders),
    sources: c.sources ?? [],
    source_values: c.source_values ?? [],
  };
}

export async function readCovers(readClient, address) {
  const raw = await readClient.readContract({ address, functionName: "list_covers", args: [] });
  return (plain(raw) ?? []).map(normalizeCover).sort((a, b) => b.id - a.id);
}

export async function readPosition(readClient, address, coverId, holder) {
  const raw = plain(await readClient.readContract({ address, functionName: "get_position", args: [coverId, holder] }));
  return { coverage: toBig(raw.coverage), premium: toBig(raw.premium), claimed: !!raw.claimed };
}

// ---------- phase of a cover, from the clock and its status

export function phaseOf(cover, now = Date.now()) {
  if (cover.status !== "OPEN") return cover.status;
  const start = Date.parse(cover.window_start);
  const end = Date.parse(cover.window_end);
  const deadline = Date.parse(cover.resolve_deadline);
  if (now < start) return "SELLING";
  if (now < end) return "ACTIVE";
  if (now <= deadline) return "RESOLVABLE";
  return "EXPIRABLE";
}

// What a given wallet can do with a cover right now.
export function actionsFor(cover, { wallet, position, now = Date.now() }) {
  const phase = phaseOf(cover, now);
  const me = wallet?.toLowerCase();
  const isUnderwriter = !!me && cover.underwriter?.toLowerCase() === me;
  const hasPosition = position && position.coverage > 0n;
  return {
    buy: phase === "SELLING",
    addCapital: phase === "SELLING" && isUnderwriter,
    resolve: phase === "RESOLVABLE",
    expire: phase === "EXPIRABLE",
    claim: hasPosition && !position.claimed && (cover.status === "TRIGGERED" || cover.status === "VOID"),
    withdraw: isUnderwriter && !cover.settled && ["TRIGGERED", "NOT_TRIGGERED", "VOID"].includes(cover.status),
  };
}

// ---------- local preview (mirrors _select_path / _reduce / _aggregate in the contract)

export function selectPath(data, path) {
  let node = data;
  for (const part of path.split(".")) {
    if (Array.isArray(node) && /^\d+$/.test(part)) node = node[Number(part)];
    else if (node && typeof node === "object" && part in node) node = node[part];
    else throw new Error(`path segment "${part}" not found`);
    if (node === undefined) throw new Error("index out of range");
  }
  return node;
}

const milli = (x) => Math.round(Number(x) * 1000);

export function reduceSeries(node, reducer) {
  if (!Array.isArray(node)) return milli(node);
  const nums = node.filter((x) => x !== null && typeof x !== "boolean").map(milli);
  if (!nums.length) throw new Error("series is empty");
  if (reducer === "max") return Math.max(...nums);
  if (reducer === "min") return Math.min(...nums);
  if (reducer === "sum") return nums.reduce((a, b) => a + b, 0);
  if (reducer === "mean") return Math.floor(nums.reduce((a, b) => a + b, 0) / nums.length);
  return nums[nums.length - 1];
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.floor((s[m - 1] + s[m]) / 2);
}

export function aggregate(values, quorum, comparator, thresholdMilli) {
  const got = values.filter((v) => v !== null && v !== undefined);
  if (got.length < quorum) return { quorum: false, observed: null, triggered: false, count: got.length };
  const observed = median(got);
  return {
    quorum: true,
    observed,
    triggered: comparator === "gte" ? observed >= thresholdMilli : observed <= thresholdMilli,
    count: got.length,
  };
}

export const fmtMilli = (m) => (m === null || m === undefined ? "–" : String(Math.round(m) / 1000));

// Reads JSON sources in the browser the way validators will. Text sources need an LLM,
// so the preview marks them as "read by validators".
export async function previewSources(sources, { quorum, comparator, threshold }, fetchImpl = fetch) {
  const readings = await Promise.all(sources.map(async (src) => {
    if (!src.path) return { url: src.url, value: null, note: "text source: read by validators with an LLM" };
    try {
      const res = await fetchImpl(src.url);
      if (!res.ok) return { url: src.url, value: null, note: `HTTP ${res.status}` };
      const value = reduceSeries(selectPath(await res.json(), src.path), src.reducer || "max");
      return { url: src.url, value, note: "" };
    } catch (e) {
      return { url: src.url, value: null, note: e.message };
    }
  }));
  const agg = aggregate(readings.map((r) => r.value), quorum, comparator, milli(threshold));
  return { readings, ...agg };
}

// ---------- presets: real places, real Open-Meteo endpoints

export const PLACES = {
  pekanbaru: { name: "Pekanbaru, Riau", lat: 0.51, lon: 101.45 },
  jakarta: { name: "Jakarta", lat: -6.2, lon: 106.85 },
  medan: { name: "Medan", lat: 3.59, lon: 98.67 },
  surabaya: { name: "Surabaya", lat: -7.25, lon: 112.75 },
};

export const METRICS = {
  rain_day: { label: "Heaviest single-day rainfall", unit: "mm", variable: "precipitation_sum", reducer: "max", comparator: "gte" },
  rain_total: { label: "Total rainfall over the period", unit: "mm", variable: "precipitation_sum", reducer: "sum", comparator: "gte" },
  drought: { label: "Total rainfall (drought cover)", unit: "mm", variable: "precipitation_sum", reducer: "sum", comparator: "lte" },
  heat: { label: "Hottest daily maximum temperature", unit: "°C", variable: "temperature_2m_max", reducer: "max", comparator: "gte" },
  frost: { label: "Coldest daily minimum temperature", unit: "°C", variable: "temperature_2m_min", reducer: "min", comparator: "lte" },
  bulletin: { label: "November precipitation, bulletin (text)", unit: "mm", variable: null, reducer: null, comparator: "gte", text: true },
};

export function openMeteoSources(place, metricKey, startDate, endDate) {
  const p = PLACES[place];
  const m = METRICS[metricKey];
  const q = `latitude=${p.lat}&longitude=${p.lon}&start_date=${startDate}&end_date=${endDate}&daily=${m.variable}&timezone=UTC`;
  const path = `daily.${m.variable}`;
  return [
    { url: `https://archive-api.open-meteo.com/v1/archive?${q}`, path, reducer: m.reducer },
    { url: `https://archive-api.open-meteo.com/v1/archive?${q}&models=era5`, path, reducer: m.reducer },
    { url: `https://historical-forecast-api.open-meteo.com/v1/forecast?${q}`, path, reducer: m.reducer },
  ];
}

export function metricText(place, metricKey, startDate, endDate) {
  const m = METRICS[metricKey];
  return `${m.label.toLowerCase()} in ${PLACES[place].name} from ${startDate} to ${endDate}, in ${m.unit === "°C" ? "degrees Celsius" : "millimetres"}`;
}

// Text sources: human-written pages read by validators with an LLM, not JSON.
// A text source carries no `path`: the leader extracts {"value","quote"} and the
// contract accepts the reading only if the quote appears verbatim on the page.
// These three pages all state Pekanbaru's November precipitation (climate normal):
// Wikipedia 312 mm, Climate-Data.org 301 mm, Weather and Climate 269.6 mm.
// Median ~301 mm, so a 250 mm threshold triggers with margin on every reading.
export const BULLETIN_SOURCES = [
  { url: "https://en.m.wikipedia.org/wiki/Pekanbaru#Air" },
  { url: "https://En.Climate-Data.Org/asia/indonesia/riau/pekanbaru-4036/" },
  { url: "https://weatherandclimate.com/indonesia/riau/pekanbaru" },
];

export function bulletinSources() {
  return BULLETIN_SOURCES.map((s) => ({ ...s }));
}

export const BULLETIN_METRIC = "November precipitation total in Pekanbaru, in millimetres (climate normal, read from public bulletin pages)";

// Builds create_cover args in contract order. Pure, so it is unit-tested.
export function buildCreateArgs(f) {
  return [
    f.title.trim(),
    f.metric.trim(),
    f.comparator,
    String(f.threshold).trim(),
    JSON.stringify(f.sources),
    Number(f.quorum),
    Number(f.toleranceBp),
    String(f.absTolerance).trim(),
    f.windowStart,
    f.windowEnd,
    Number(f.graceDays),
    Number(f.premiumBp),
  ];
}

export const isoMinute = (d) => new Date(d).toISOString().replace(/\.\d+Z$/, "Z");
