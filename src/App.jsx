import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CONTRACT_ADDRESS, EXPLORER_BASE } from "./config.js";
import {
  connectWallet as defaultConnect, createReadClient, fundTestGen as defaultFund, getBalance as defaultBalance,
  writeAndFinalize as defaultWrite,
} from "./lib/wallet.js";
import { formatGen, readCovers as defaultReadCovers, readPosition as defaultReadPosition } from "./lib/shield.js";
import CoverCard from "./components/CoverCard.jsx";
import Underwrite from "./components/Underwrite.jsx";
import TxLog, { short } from "./components/TxLog.jsx";

const TABS = [
  ["covers", "Covers"],
  ["underwrite", "Underwrite"],
  ["how", "How it works"],
];

export default function App({
  contractAddress = CONTRACT_ADDRESS,
  connect = defaultConnect,
  writeTx = defaultWrite,
  readCovers = defaultReadCovers,
  readPosition = defaultReadPosition,
  fundTestGen = defaultFund,
  getBalance = defaultBalance,
  readClient: injectedReadClient,
  fetchImpl,
  pollMs = 15000,
}) {
  const readClient = useMemo(() => injectedReadClient ?? createReadClient(), [injectedReadClient]);
  const [tab, setTab] = useState("covers");
  const [wallet, setWallet] = useState(null);
  const [balance, setBalance] = useState(null);
  const [walletError, setWalletError] = useState("");
  const [covers, setCovers] = useState(null);
  const [positions, setPositions] = useState({});
  const [loadError, setLoadError] = useState("");
  const [txs, setTxs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const txId = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const list = await readCovers(readClient, contractAddress);
      setCovers(list);
      setLoadError("");
      if (wallet) {
        const entries = await Promise.all(list.map(async (c) => [c.id, await readPosition(readClient, contractAddress, c.id, wallet.address)]));
        setPositions(Object.fromEntries(entries));
        setBalance(await getBalance(readClient, wallet.address).catch(() => null));
      }
    } catch (e) {
      setLoadError(`Could not read the contract: ${e.message}`);
    }
  }, [readClient, contractAddress, wallet, readCovers, readPosition, getBalance]);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const t = setInterval(() => { setNow(Date.now()); refresh(); }, pollMs);
    return () => clearInterval(t);
  }, [refresh, pollMs]);

  const handleConnect = async () => {
    setWalletError("");
    try {
      setWallet(await connect());
    } catch (e) {
      setWallet(null);
      setWalletError(e.message);
    }
  };

  const patchTx = (id, patch) => setTxs((all) => all.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  const run = async (label, functionName, args, value = 0n) => {
    const id = ++txId.current;
    if (!wallet) {
      setTxs((all) => [{ id, label, phase: "error", message: "Connect your wallet to sign this transaction." }, ...all]);
      return false;
    }
    setTxs((all) => [{ id, label, phase: "signing" }, ...all]);
    setBusy(true);
    let last = "signing";
    try {
      await writeTx({
        walletClient: wallet.client,
        readClient,
        address: contractAddress,
        functionName,
        args,
        value,
        onUpdate: (u) => { last = u.phase; patchTx(id, u); },
      });
      await refresh();
      return true;
    } catch (e) {
      patchTx(id, { phase: "error", lastPhase: last, message: e?.shortMessage ?? e?.message ?? String(e) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const getGen = async () => {
    const id = ++txId.current;
    setTxs((all) => [{ id, label: "Get 100 test GEN (Studionet)", phase: "submitted" }, ...all]);
    try {
      await fundTestGen(readClient, wallet.address, 100);
      patchTx(id, { phase: "finalized" });
      setBalance(await getBalance(readClient, wallet.address).catch(() => null));
    } catch (e) {
      patchTx(id, { phase: "error", lastPhase: "submitted", message: e.message });
    }
  };

  const onCreate = async (args, capitalWei) => {
    if (await run("Create cover", "create_cover", args, capitalWei)) setTab("covers");
  };

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden>◈</span>
          <div>
            <h1>Parametric Shield</h1>
            <p className="muted small">
              Weather insurance settled by GenLayer consensus · contract{" "}
              <a href={`${EXPLORER_BASE}/address/${contractAddress}`} target="_blank" rel="noreferrer">{short(contractAddress)}</a> on Studionet
            </p>
          </div>
        </div>
        <div className="wallet">
          {wallet ? (
            <>
              <span className="pill">{short(wallet.address)}</span>
              {balance !== null && <span className="pill">{formatGen(balance, 2)} GEN</span>}
              <button onClick={getGen}>Get test GEN</button>
            </>
          ) : (
            <button className="primary" onClick={handleConnect}>Connect wallet</button>
          )}
        </div>
      </header>
      {walletError && <p className="error" role="alert">{walletError}</p>}

      <section className="hero">
        <h2>Payouts that don't need a claims adjuster, or a trusted oracle.</h2>
        <p>
          Farmers, fishers and outdoor workers lose income when the weather turns. Parametric cover pays a fixed amount when a
          measured number crosses a line. Here, GenLayer validators independently read several public weather sources and must
          agree on the reading before any GEN moves.
        </p>
      </section>

      <nav className="tabs" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{label}</button>
        ))}
      </nav>

      <main className="layout">
        <div className="main-col">
          {tab === "covers" && (
            <>
              {loadError && <p className="error" role="alert">{loadError}</p>}
              {covers === null && !loadError && <p className="muted">Loading covers from the contract…</p>}
              {covers?.length === 0 && <p className="muted">No covers yet. Underwrite the first one.</p>}
              {covers?.map((c) => (
                <CoverCard key={c.id} cover={c} wallet={wallet?.address} position={positions[c.id]} busy={busy} now={now} onAction={run} />
              ))}
            </>
          )}
          {tab === "underwrite" && <Underwrite busy={busy} onCreate={onCreate} fetchImpl={fetchImpl} />}
          {tab === "how" && <HowItWorks />}
        </div>
        <aside className="side-col">
          <TxLog txs={txs} />
          {!wallet && (
            <section className="card">
              <h3>Try it</h3>
              <ol className="small">
                <li>Connect a wallet. The app adds GenLayer Studionet for you.</li>
                <li>Tap "Get test GEN".</li>
                <li>Underwrite a quick demo cover, buy some of it, then resolve it about 10 minutes later.</li>
              </ol>
            </section>
          )}
        </aside>
      </main>
      <footer className="muted small">
        Open source · contract, tests and this app on GitHub · Studionet test GEN has no value
      </footer>
    </div>
  );
}

function HowItWorks() {
  return (
    <section className="card how">
      <h3>How a cover settles</h3>
      <ol>
        <li><b>Underwrite.</b> Lock capital and define the trigger, for example the heaviest daily rainfall in Pekanbaru ≥ 100 mm, read from three public sources.</li>
        <li><b>Buy.</b> Pay the premium before the window opens. Cover sold can never exceed capital plus premiums, so every payout is fully backed.</li>
        <li><b>Resolve.</b> After the window closes, anyone can call resolve. The leader validator reads each source; JSON APIs are parsed deterministically, and text pages need a verbatim quote that is checked against the page.</li>
        <li><b>Validate.</b> Other validators re-read every source and only agree if each reading matches within tolerance, quotes appear on their own copy of the page, and the median lands on the same side of the threshold.</li>
        <li><b>Settle.</b> TRIGGERED pays holders their cover. NOT_TRIGGERED returns capital and premiums to the underwriter. If sources stay down past the deadline the cover is VOID and everyone is refunded.</li>
      </ol>
      <h3>Why it matters</h3>
      <p>
        Parametric insurance fails when nobody trusts who reports the number. A single oracle can be bribed or go offline. Here the
        reading is the result of independent validators agreeing, the median ignores one bad source, and every resolution stores an
        evidence hash of what was read.
      </p>
    </section>
  );
}
