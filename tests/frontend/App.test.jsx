import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("genlayer-js", () => ({ createClient: () => ({}) }));
vi.mock("genlayer-js/chains", () => ({ studionet: { id: 61999, name: "studionet" } }));

const { default: App } = await import("../../src/App.jsx");
const { normalizeCover } = await import("../../src/lib/shield.js");

const WEI = 10n ** 18n;
const ME = "0xAbC0000000000000000000000000000000000001";
const DAY = 86400000;

function cover(over = {}) {
  const now = Date.now();
  return normalizeCover({
    id: 1, underwriter: "0x2222222222222222222222222222222222222222", title: "Pekanbaru heavy-rain day",
    metric: "highest single-day rainfall in Pekanbaru, in millimetres", comparator: "gte", threshold: "15",
    sources: [{ url: "https://archive-api.open-meteo.com/v1/archive?x=1", path: "daily.precipitation_sum", reducer: "max" }],
    quorum: 1, tolerance_bp: 500, abs_tolerance: "1",
    window_start: new Date(now + DAY).toISOString(), window_end: new Date(now + 2 * DAY).toISOString(),
    resolve_deadline: new Date(now + 3 * DAY).toISOString(), premium_bp: 800, capital: 100n * WEI, premiums: 0n,
    sold: 0n, capacity_left: 100n * WEI, status: "OPEN", observed: "", source_values: [], sources_ok: 0,
    evidence_hash: "", attempts: 0, resolved_at: "", settled: false, holders: 0, ...over,
  });
}

function setup(covers, extra = {}) {
  const writeTx = vi.fn(async ({ onUpdate }) => {
    onUpdate({ phase: "signing" });
    onUpdate({ phase: "submitted", hash: "0xabc123abc123abc123" });
    onUpdate({ phase: "accepted", hash: "0xabc123abc123abc123" });
    onUpdate({ phase: "finalized", hash: "0xabc123abc123abc123", result: { returnValue: "ok" } });
  });
  const props = {
    contractAddress: "0x62D6040b907DBeDCCC77a5C7956AFca61c06C6f7",
    readClient: {},
    connect: vi.fn(async () => ({ address: ME, client: { tag: "wallet" } })),
    writeTx,
    readCovers: vi.fn(async () => covers),
    readPosition: vi.fn(async () => ({ coverage: 0n, premium: 0n, claimed: false })),
    getBalance: vi.fn(async () => 50n * WEI),
    fundTestGen: vi.fn(async () => "0x1"),
    pollMs: 1e9,
    ...extra,
  };
  render(<App {...props} />);
  return props;
}

describe("App", () => {
  it("lists covers read from the contract", async () => {
    setup([cover()]);
    expect(await screen.findByText("Pekanbaru heavy-rain day")).toBeInTheDocument();
    expect(screen.getByText("Selling cover")).toBeInTheDocument();
  });

  it("refuses to sign without a wallet", async () => {
    const p = setup([cover()]);
    await screen.findByText("Pekanbaru heavy-rain day");
    await userEvent.click(screen.getByRole("button", { name: /Buy · pay 0.8 GEN/ }));
    expect(await screen.findByText(/Connect your wallet/)).toBeInTheDocument();
    expect(p.writeTx).not.toHaveBeenCalled();
  });

  it("buys cover with the exact premium attached and shows the lifecycle to FINALIZED", async () => {
    const p = setup([cover()]);
    await userEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    await screen.findByText("50 GEN");
    await userEvent.click(screen.getByRole("button", { name: /Buy · pay 0.8 GEN/ }));
    await waitFor(() => expect(p.writeTx).toHaveBeenCalled());
    const call = p.writeTx.mock.calls[0][0];
    expect(call.functionName).toBe("buy_cover");
    expect(call.args).toEqual([1, 10n * WEI]);
    expect(call.value).toBe(8n * 10n ** 17n);
    expect(call.walletClient).toEqual({ tag: "wallet" });
    const item = await screen.findByText(/Buy 10 GEN cover/);
    expect(item.closest("li")).toHaveAttribute("data-phase", "finalized");
  });

  it("shows a failed transaction with its reason", async () => {
    const writeTx = vi.fn(async ({ onUpdate }) => {
      onUpdate({ phase: "signing" });
      onUpdate({ phase: "submitted", hash: "0xdead" });
      throw new Error("Contract execution failed (ERROR): [CAPACITY] not enough capital");
    });
    setup([cover()], { writeTx });
    await userEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    await screen.findByText("50 GEN");
    await userEvent.click(screen.getByRole("button", { name: /Buy · pay/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("[CAPACITY]");
  });

  it("offers resolve after the window and claim after a trigger", async () => {
    const past = Date.now() - DAY;
    setup([
      cover({ id: 2, title: "Ready", window_start: new Date(past - DAY).toISOString(), window_end: new Date(past).toISOString() }),
      cover({ id: 3, title: "Paid", status: "TRIGGERED", observed: "16.6", evidence_hash: "f".repeat(64), source_values: ["16.6"] }),
    ], { readPosition: vi.fn(async () => ({ coverage: 5n * WEI, premium: 4n * 10n ** 17n, claimed: false })) });
    await userEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    expect(await screen.findByRole("button", { name: "Resolve with validators" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Claim payout" })).toBeInTheDocument();
    expect(screen.getByText(/Agreed median/)).toBeInTheDocument();
  });

  it("funds the wallet with Studionet test GEN", async () => {
    const p = setup([]);
    await userEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    await userEvent.click(await screen.findByRole("button", { name: "Get test GEN" }));
    await waitFor(() => expect(p.fundTestGen).toHaveBeenCalledWith({}, ME, 100));
  });

  it("creates a demo cover with capital attached", async () => {
    const p = setup([]);
    await userEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    await userEvent.click(screen.getByRole("tab", { name: "Underwrite" }));
    await userEvent.click(screen.getByRole("button", { name: /Create cover/ }));
    await waitFor(() => expect(p.writeTx).toHaveBeenCalled());
    const call = p.writeTx.mock.calls[0][0];
    expect(call.functionName).toBe("create_cover");
    expect(call.value).toBe(100n * WEI);
    expect(call.args[2]).toBe("gte");
    expect(JSON.parse(call.args[4])).toHaveLength(3);
    expect(Date.parse(call.args[8])).toBeGreaterThan(Date.now());
  });
});
