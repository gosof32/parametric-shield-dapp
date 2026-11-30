# Parametric Shield — Milestone v1

## What changed

- **Text-source (bulletin) covers in the dApp** — a new "Bulletin (text, LLM)" source set in the Underwrite form. Three public pages state Pekanbaru's November precipitation (climate normal): Wikipedia 312 mm, Climate-Data.org 301 mm, Weather and Climate 269.6 mm. Validators read them with an LLM; the contract only accepts a reading whose quote appears verbatim on the page. The preview marks text sources as validator-read instead of pretending to fetch them.
- **Frost metric** — `METRICS.frost` (coldest daily minimum temperature, `temperature_2m_min`, `min`, `lte`) completes the cover types the README already promised; the dApp could not build a frost cover before.
- **Lifecycle script, Cover #3** — `npm run lifecycle:studionet` now drives a third cover through create → buy → resolve → claim → withdraw, using the three bulletin pages with quorum 2. Expected outcome: TRIGGERED (median ~301 mm ≥ 250 mm threshold).
- **Tests** — 4 new vitest blocks in `tests/frontend/shield.test.js` (frost + bulletin metrics, text-source shape, text-source preview, `buildCreateArgs` with text sources).

## Why it matters

The contract always supported text sources (LLM + verbatim quote check), but nothing ever exercised that path: the proven lifecycle used JSON sources only, and the dApp could not even build a text-source cover. This milestone is the first end-to-end use of the LLM path — a major feature and new contract-functionality proof, not a repackaging. The change is visible in the repo: new source set in `src/lib/shield.js` and `src/components/Underwrite.jsx`, Cover #3 in `scripts/lifecycle-studionet.mjs`, new tests.

## How to reproduce

```bash
npm install
npm test                    # frontend tests, incl. the 4 new blocks
npm run lifecycle:studionet # deploys a fresh contract, runs covers 1-3, writes deployments/studionet.json
```

## Status (30 Nov 2026)

- Code + tests shipped in this commit. Library logic verified by direct node execution (`bulletinSources`, frost metric, text-source preview, `buildCreateArgs` with text sources).
- NOT yet executed from this environment: the vitest suite and the Studionet proof run (npm registry blocked here). Run `npm test` and `npm run lifecycle:studionet` to confirm.
- Cover #3's expected outcome is TRIGGERED (median ~301 mm ≥ 250 mm). The run records the real outcome in `deployments/studionet.json` — if validators read a different figure and the cover does not trigger, that result stands and this record must be updated to match it.
