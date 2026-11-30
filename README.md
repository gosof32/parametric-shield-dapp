# Parametric Shield dApp

**Weather insurance that pays out on GenLayer validator consensus instead of a claims adjuster or a single trusted oracle.**

Live demo: https://parametric-shield-dapp.vercel.app/
Contract on GenLayer Studionet: `0x07453D65AbEBBD92477981feAd10473e8c173625`
Contract primitive (standalone repo): https://github.com/gosof32/genlayer-parametric-shield

---

## The problem

Farmers, fishers, motorbike couriers and outdoor workers in places like Riau lose income when the weather turns: a flood-day closes the market, a dry season ruins a harvest. Traditional insurance barely reaches them, because every claim needs an adjuster.

**Parametric insurance** fixes the cost side: it pays a fixed amount when a measured number crosses a line (rainfall ≥ 100 mm in a day). But it moves the trust problem to the oracle. Who reports the number? A single data feed can be wrong, go offline, or be bribed, and whoever runs it decides every payout.

## What this app does

Parametric Shield turns "who reports the number" into a consensus problem.

- An **underwriter** locks GEN capital and defines a cover: a place, a measurable trigger, a threshold, a coverage window, and three public weather sources (Open-Meteo archive, ERA5 reanalysis, historical forecast archive).
- **Buyers** pay a premium before the window opens. Cover sold can never exceed capital plus premiums, so every payout is fully backed.
- After the window closes, **anyone** can press *Resolve with validators*. GenLayer validators each read every source on their own and only agree when their readings match within the cover's tolerance and the median lands on the same side of the threshold.
- **Settlement** is automatic: TRIGGERED → holders claim their cover; NOT_TRIGGERED → the underwriter gets capital and premiums back; sources down past the deadline → VOID, and everyone is refunded.

Every resolution stores the per-source readings and an evidence hash, so anyone can audit why a cover paid or didn't.

## Why it needs GenLayer

| Without GenLayer | With Parametric Shield |
|---|---|
| One oracle reports the number | Each validator reads all sources independently |
| One bad feed decides the payout | Median of 3 sources: one outlier can't move it |
| Data snapshots differ → disputes | Per-cover relative + absolute tolerance |
| Near-threshold readings → arbitrary result | Validators must agree on the side of the threshold, or GenLayer's appeal/rotation takes over |
| Text sources (bulletins) need humans | LLM extraction with a verbatim quote that contract code checks against the page |

## Using the app

1. **Connect wallet.** Any EIP-1193 wallet (MetaMask, Rabby, OKX…). The app adds and switches to GenLayer Studionet for you.
2. **Get test GEN.** One tap funds your address on Studionet (test tokens, no value).
3. **Covers tab.** Browse covers with their phase (Selling, Coverage window running, Ready to resolve, Triggered, Not triggered, Void), trigger, pool capacity, sources and the readings validators agreed on.
4. **Buy cover.** Enter an amount; the exact premium is computed the same way as the contract and attached to the transaction.
5. **Underwrite.**
   - *Quick demo (~10 min):* sales close in 5 minutes, the window ends 3 minutes later, and validators read real past data (October 2026 by default). You can watch a full lifecycle in one sitting.
   - *Real cover:* pick a future period; validators read the same days after it ends.
   - **Preview what validators will read** fetches the live sources in your browser, using the same path, reducer and median logic as the contract, and tells you whether the cover would trigger today.
6. **Resolve, claim, withdraw.** Buttons appear only when the contract allows them for your wallet.

Every transaction shows its full lifecycle in the side panel: *Sign in wallet → Submitted → Accepted by validators → Finalized*, with an explorer link and the contract's return value or revert reason. A transaction counts as successful only when it is FINALIZED with validator agreement and a successful execution.

## Proven on Studionet

`npm run lifecycle:studionet` deploys the contract and drives two real covers against live Open-Meteo data for Pekanbaru, October 2026. The results are recorded in [`deployments/studionet.json`](deployments/studionet.json):

- **Cover #1** (highest daily rainfall ≥ 15 mm): sources read 16.6, 24.3, 16.6 → median **16.6 → TRIGGERED**. The farmer claimed 100,000,000 units; the underwriter withdrew 908,000,000.
- **Cover #2** (monthly total ≥ 300 mm): 226.3, 184.6, 226.3 → **NOT_TRIGGERED**. The underwriter withdrew capital + premium (1,008,000,000).
- Four abuse attempts were rejected on-chain: wrong premium, double resolve, claim on a cover that didn't trigger, claim with no position.
- **Cover #3** (Pekanbaru heavy-rain day ≥ 50 mm, December 2026) stays open in the app for buyers until 2026-12-01.

| Step | Result | Tx |
|---|---|---|
| deploy contract | FINALIZED / success | `0xaa8b6d7e…` |
| create_cover "Pekanbaru heavy-rain day, Oct 2026" (>= 15) | FINALIZED / success | `0xc383bdb6…` |
| create_cover "Pekanbaru wet month, Oct 2026" (>= 300) | FINALIZED / success | `0xa3f4a092…` |
| buy_cover #1 (100 units, premium 8000000) | FINALIZED / success | `0x6b88af86…` |
| buy_cover #2 (100 units, premium 8000000) | FINALIZED / success | `0xc5ea60d1…` |
| buy_cover #1 with wrong premium (must be rejected) | FINALIZED / reverted as expected | `0xffefa4ae…` |
| resolve #1 (validators read 3 live Open-Meteo sources) | FINALIZED / success | `0xee18ee99…` |
| resolve #2 (validators read 3 live Open-Meteo sources) | FINALIZED / success | `0x3fd22549…` |
| resolve #1 again (must be rejected: already resolved) | FINALIZED / reverted as expected | `0x6c416165…` |
| claim #1 by farmer (triggered: pays coverage) | FINALIZED / success | `0x1798d660…` |
| claim #2 by farmer (must be rejected: did not trigger) | FINALIZED / reverted as expected | `0x294fb6cf…` |
| claim #1 by outsider (must be rejected: no position) | FINALIZED / reverted as expected | `0xa4a9c665…` |
| withdraw_underwriter #1 (capital + premiums - payout) | FINALIZED / success | `0x99a7b6c5…` |
| withdraw_underwriter #2 (capital + premiums) | FINALIZED / success | `0xaa9318a1…` |
| create_cover "Pekanbaru heavy-rain day, Dec 2026" (open for the demo) | FINALIZED / success | `0x542533eb…` |

## Milestone v1 — text-source (bulletin) covers

The contract always supported text sources (LLM + verbatim quote check), but the dApp only offered JSON sources. Milestone v1 adds a "Bulletin (text, LLM)" source set — three public pages stating Pekanbaru's November precipitation (Wikipedia 312 mm, Climate-Data.org 301 mm, Weather and Climate 269.6 mm) — plus the frost metric the README already promised, and a third cover in `npm run lifecycle:studionet` that resolves through the LLM path. Details: [`docs/milestone-v1.md`](docs/milestone-v1.md).

## Architecture

```
contracts/parametric_shield.py   GenLayer Intelligent Contract (Python)
src/lib/wallet.js                 wallet connect, Studionet switch, write → ACCEPTED → FINALIZED
src/lib/tx.js                     receipt interpretation (status, consensus, execution, revert reason)
src/lib/shield.js                 reads, GEN units, phases/permissions, live source preview, presets
src/components/                   CoverCard, Underwrite, TxLog
scripts/lifecycle-studionet.mjs   reproducible end-to-end run on Studionet
tests/direct/                     46 contract tests (GenLayer direct mode, mocked web + LLM)
tests/frontend/                   15 frontend tests (vitest + Testing Library)
```

Contract consensus in short: `resolve` runs `gl.vm.run_nondet_unsafe`. The leader reads each source (JSON: deterministic path + reducer; text: LLM + verbatim quote check). Validators re-read and accept only if shared readings agree within tolerance, quotes appear on their own copy of the page, the quorum result matches, and both medians fall on the same side of the threshold. The final decision (median + quorum vs threshold) is deterministic. Full details are in the [contract repo](https://github.com/gosof32/genlayer-parametric-shield).

## Run locally

```bash
npm install
npm run dev          # app at http://localhost:5173
npm test             # frontend tests
pip install -r requirements-dev.txt
npm run test:contract  # contract tests
```

Point the app at your own deployment with `VITE_CONTRACT_ADDRESS` (see `.env.example`). Without it, the app uses the reference deployment above.

## Path to continued use

- **More triggers without code changes:** drought (sum ≤), heat (max ≥), frost (min ≤), and any JSON API or bulletin page as a source.
- **Cooperative pools:** a farmer group underwrites its own cover and members buy in.
- **Graded payouts:** stack covers at stepped thresholds (50 / 100 / 150 mm).
- **Mainnet:** the contract holds no admin keys and has no upgrade hooks, so the same code can move to GenLayer mainnet as is.

## License

MIT
