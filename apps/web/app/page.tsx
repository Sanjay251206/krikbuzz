"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type {
  AskResponse,
  BallMessage,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
} from "@krikbuzz/schema";
import { api, ApiError, clearStoredAuth, loadStoredAuth, MATCH_ID } from "../lib/api";
import { useMatchStream } from "../lib/useMatchStream";
import { AuthModal } from "../components/AuthModal";
import { ClerkAuthBridge } from "../components/ClerkAuthBridge";
import { Scoreboard } from "../components/Scoreboard";

const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

type Tab = "live" | "predict" | "chat" | "ask" | "leaderboard";

const ASK_CHIPS = [
  "What is the score?",
  "Current run rate",
  "Top scorer",
  "Best bowler",
  "Current partnership",
  "Fall of wickets",
  "How many boundaries?",
  "Last 6 balls",
];

function formatBallBadge(b: BallMessage) {
  if (b.wicket) {
    return {
      text: "WICKET",
      cls: "bg-rose-600 text-white",
    };
  }
  if (b.runsBat === 6) {
    return {
      text: "SIX",
      cls: "bg-amber-500 text-zinc-950",
    };
  }
  if (b.runsBat === 4) {
    return {
      text: "FOUR",
      cls: "bg-accent text-zinc-950",
    };
  }
  if (b.extraType) {
    return {
      text: `${b.extraType.toUpperCase()} +${b.extraRuns}`,
      cls: "bg-sky-500/20 text-sky-600 dark:text-sky-300",
    };
  }
  return {
    text: b.runsBat === 0 ? "DOT" : `${b.runsBat} RUN${b.runsBat === 1 ? "" : "S"}`,
    cls: "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200",
  };
}

export default function MatchCentrePage() {
  const stream = useMatchStream(MATCH_ID);
  const [tab, setTab] = useState<Tab>("live");
  const [dark, setDark] = useState(true);
  const [authOpen, setAuthOpen] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);

  // Evidence highlighting from Ask receipts
  const [highlightedSeqs, setHighlightedSeqs] = useState<Set<number>>(new Set());
  const ballRowRefs = useRef<Map<number, HTMLLIElement>>(new Map());

  // Predictions state
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [predBusy, setPredBusy] = useState(false);
  const [predMsg, setPredMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Chat state
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatErr, setChatErr] = useState<string | null>(null);

  // Ask state
  const [askInput, setAskInput] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [askErr, setAskErr] = useState<string | null>(null);
  const [askHistory, setAskHistory] = useState<Array<{ q: string; res: AskResponse }>>([]);

  // Leaderboard me row
  const [lbMe, setLbMe] = useState<{ rank: number; name: string; points: number; exact: number; played: number } | null>(null);

  // Brief celebration toast on FOUR / SIX / WICKET
  const [eventToast, setEventToast] = useState<{ seq: number; label: string; cls: string } | null>(null);
  const lastToastedSeqRef = useRef<number>(0);

  useEffect(() => {
    const newest = stream.balls[0];
    if (!newest || newest.seq === lastToastedSeqRef.current) return;
    if (lastToastedSeqRef.current === 0) {
      lastToastedSeqRef.current = newest.seq;
      return;
    }
    lastToastedSeqRef.current = newest.seq;
    if (newest.wicket) {
      setEventToast({
        seq: newest.seq,
        label: `WICKET! ${newest.wicket.playerOut}`,
        cls: "bg-rose-600 text-white shadow-rose-500/40",
      });
    } else if (newest.runsBat === 6) {
      setEventToast({
        seq: newest.seq,
        label: `SIX! ${newest.striker}`,
        cls: "bg-amber-400 text-zinc-950 shadow-amber-400/40",
      });
    } else if (newest.runsBat === 4) {
      setEventToast({
        seq: newest.seq,
        label: `FOUR! ${newest.striker}`,
        cls: "bg-accent text-zinc-950 shadow-emerald-500/40",
      });
    }
  }, [stream.balls]);

  useEffect(() => {
    if (!eventToast) return;
    const t = setTimeout(() => setEventToast(null), 2400);
    return () => clearTimeout(t);
  }, [eventToast]);

  const handleClerkToken = useCallback((t: string | null, u: PublicUser | null) => {
    setToken(t);
    setUser(u);
  }, []);

  useEffect(() => {
    if (CLERK_ENABLED) return;
    const stored = loadStoredAuth();
    setToken(stored.token);
    setUser(stored.user);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  useEffect(() => {
    if (!token) {
      setMyPredictions([]);
      setLbMe(null);
      return;
    }
    void api.getMyPredictions(token, MATCH_ID).then((r) => setMyPredictions(r.predictions)).catch(() => {});
    void api.getLeaderboard(token, MATCH_ID).then((r) => {
      stream.setLeaderboard(r.leaderboard);
      setLbMe(r.me);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, stream.snapshot?.score.overs]);

  function handleLogout() {
    clearStoredAuth();
    setToken(null);
    setUser(null);
  }

  async function handlePredict(bucket: PredictionBucket) {
    if (!token) {
      setAuthOpen(true);
      return;
    }
    const openOver = stream.snapshot?.openOver;
    if (!openOver) return;
    setPredBusy(true);
    setPredMsg(null);
    try {
      const res = await api.submitPrediction(
        token,
        { innings: openOver.innings, over: openOver.over, bucket },
        MATCH_ID
      );
      setMyPredictions((prev) => [res.prediction, ...prev]);
      setPredMsg({
        type: "ok",
        text: `Locked in ${bucket} for Innings ${openOver.innings}, Over ${openOver.over}!`,
      });
    } catch (err) {
      setPredMsg({
        type: "err",
        text: err instanceof ApiError ? err.message : "Could not save prediction.",
      });
    } finally {
      setPredBusy(false);
    }
  }

  async function handleChatSend(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      setAuthOpen(true);
      return;
    }
    const text = chatInput.trim();
    if (!text) return;
    setChatBusy(true);
    setChatErr(null);
    try {
      await api.sendChat(token, text, MATCH_ID);
      setChatInput("");
    } catch (err) {
      setChatErr(err instanceof ApiError ? err.message : "Failed to send message.");
    } finally {
      setChatBusy(false);
    }
  }

  async function handleAsk(question: string) {
    if (!token) {
      setAuthOpen(true);
      return;
    }
    const q = question.trim();
    if (!q) return;
    setAskBusy(true);
    setAskErr(null);
    try {
      const res = await api.ask(token, q, MATCH_ID);
      setAskHistory((prev) => [{ q, res }, ...prev.slice(0, 9)]);
      setAskInput("");
    } catch (err) {
      setAskErr(err instanceof ApiError ? err.message : "Could not answer question.");
    } finally {
      setAskBusy(false);
    }
  }

  function showEvidence(seqs: number[]) {
    if (seqs.length === 0) return;
    setHighlightedSeqs(new Set(seqs));
    setTab("live");
    setTimeout(() => {
      const firstSeq = Math.max(...seqs);
      const el = ballRowRefs.current.get(firstSeq);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);
  }

  const openOver = stream.snapshot?.openOver ?? null;
  const activePick = openOver
    ? myPredictions.find(
        (p) =>
          p.gameNo === openOver.gameNo &&
          p.innings === openOver.innings &&
          p.over === openOver.over
      )
    : undefined;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Screen-reader live region for wickets, boundaries & over ends */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {stream.announcement}
      </div>

      {/* Top Header */}
      <header className="border-b border-zinc-200 bg-white px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent font-black text-zinc-950 text-sm">
              K
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-black tracking-tight sm:text-base">
                KRIKBUZZ <span className="text-accent">LIVE</span>
              </h1>
              <p className="hidden text-[10px] text-zinc-500 sm:block">
                Every number has a receipt. No ball gets lost.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Link
              href="/proof"
              className="inline-flex min-h-[44px] items-center rounded-lg border border-zinc-200 px-2.5 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
            >
              Proof
            </Link>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-200 text-sm hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
              aria-label="Toggle light or dark theme"
            >
              {dark ? "☀" : "☾"}
            </button>
            {CLERK_ENABLED ? (
              <ClerkAuthBridge onTokenChange={handleClerkToken} />
            ) : user ? (
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex min-h-[44px] items-center rounded-lg bg-zinc-200 px-2.5 text-xs font-semibold hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700"
              >
                <span className="max-w-[72px] truncate">{user.name}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                className="inline-flex min-h-[44px] items-center rounded-lg bg-accent px-3 text-xs font-bold text-zinc-950 hover:bg-accent-dark"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Sticky Scoreboard */}
      <Scoreboard
        snapshot={stream.snapshot}
        status={stream.status}
        cutCountdown={stream.cutCountdown}
      />

      {/* Catch me up banner */}
      {stream.catchMeUp && (
        <div className="mx-auto mt-2 w-full max-w-3xl px-3">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-xs">
            <p className="font-medium text-zinc-900 dark:text-zinc-100">
              {stream.catchMeUp.text}
            </p>
            <button
              type="button"
              onClick={stream.dismissCatchMeUp}
              className="min-h-[36px] shrink-0 rounded-lg px-2 text-xs font-semibold text-accent hover:bg-accent/10"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <nav
        aria-label="Match centre tabs"
        className="mx-auto mt-2 w-full max-w-3xl px-3"
      >
        <div className="grid grid-cols-5 gap-1 rounded-xl border border-zinc-200 bg-zinc-100 p-1 dark:border-zinc-800 dark:bg-zinc-900">
          {(
            [
              ["live", "Live"],
              ["predict", "Predict"],
              ["chat", "Chat"],
              ["ask", "Ask"],
              ["leaderboard", "Ranks"],
            ] as Array<[Tab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`min-h-[44px] rounded-lg text-xs font-semibold transition sm:text-sm ${
                tab === id
                  ? "bg-white text-zinc-950 shadow dark:bg-zinc-950 dark:text-white"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
              aria-current={tab === id ? "page" : undefined}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      {/* Live event celebration toast (FOUR / SIX / WICKET) */}
      {eventToast && (
        <div
          key={eventToast.seq}
          className={`animate-event-toast pointer-events-none fixed left-1/2 top-20 z-50 rounded-full px-5 py-2 text-sm font-black tracking-wide shadow-xl ${eventToast.cls}`}
        >
          {eventToast.label}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-3xl flex-1 px-3 py-3 pb-10">
        {/* LIVE FEED TAB */}
        {tab === "live" && (
          <div className="animate-tab-in space-y-2">
            {highlightedSeqs.size > 0 && (
              <div className="flex items-center justify-between rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
                <span>
                  Highlighting {highlightedSeqs.size} receipt ball{highlightedSeqs.size === 1 ? "" : "s"}
                </span>
                <button
                  type="button"
                  onClick={() => setHighlightedSeqs(new Set())}
                  className="font-semibold text-amber-500 hover:underline"
                >
                  Clear
                </button>
              </div>
            )}

            {stream.balls.length === 0 ? (
              <div className="rounded-xl border border-zinc-200 p-6 text-center text-sm text-zinc-500 dark:border-zinc-800">
                Waiting for live deliveries from the simulator...
              </div>
            ) : (
              <ul className="space-y-2">
                {stream.balls.map((b) => {
                  const badge = formatBallBadge(b);
                  const comm = stream.commentary[b.seq];
                  const isHighlighted = highlightedSeqs.has(b.seq);
                  return (
                    <li
                      key={b.seq}
                      ref={(el) => {
                        if (el) ballRowRefs.current.set(b.seq, el);
                        else ballRowRefs.current.delete(b.seq);
                      }}
                      className={`animate-ball-in rounded-xl border border-l-4 p-3.5 shadow-sm transition hover:shadow-md ${
                        isHighlighted
                          ? "border-amber-400 border-l-amber-400 bg-amber-500/10 ring-2 ring-amber-400/50"
                          : b.wicket
                            ? "border-rose-500/30 border-l-rose-500 bg-rose-500/5"
                            : b.runsBat === 6
                              ? "border-amber-500/30 border-l-amber-400 bg-amber-500/5"
                              : b.runsBat === 4
                                ? "border-accent/30 border-l-accent bg-accent/5"
                                : "border-zinc-200 border-l-zinc-300 bg-white dark:border-zinc-800 dark:border-l-zinc-700 dark:bg-zinc-900/60"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-bold tabular-nums text-zinc-500">
                              {b.over - 1}.{b.legal ? b.ball : `${b.ball}*`}
                            </span>
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${badge.cls}`}>
                              {badge.text}
                            </span>
                            <span className="text-[10px] font-mono text-zinc-400">
                              #{b.seq}
                            </span>
                          </div>
                          <p className="mt-1 text-sm font-medium">
                            {b.bowler} to {b.striker}
                          </p>
                          {comm && (
                            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-300">
                              {comm.text}{" "}
                              <span className="ml-1 rounded bg-zinc-200 px-1 py-0.5 text-[9px] uppercase tracking-wider text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                                {comm.source === "template" ? "template" : "AI"}
                              </span>
                            </p>
                          )}
                        </div>
                        <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-zinc-500">
                          {b.score.runs}/{b.score.wickets}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* PREDICT TAB */}
        {tab === "predict" && (
          <div className="animate-tab-in space-y-4">
            <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold">Predict Next Over Runs</h2>
                  <p className="text-xs text-zinc-500">
                    10 pts exact · 3 pts adjacent · 0 pts otherwise · Points only
                  </p>
                </div>
                {openOver && (
                  <span className="rounded-full bg-accent/15 px-3 py-1 text-xs font-bold text-accent">
                    Inn {openOver.innings} · Over {openOver.over} ({openOver.ballsUntilLock} balls left)
                  </span>
                )}
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2">
                {(["0-5", "6-10", "11+"] as PredictionBucket[]).map((bucket) => {
                  const picked = activePick?.bucket === bucket;
                  return (
                    <button
                      key={bucket}
                      type="button"
                      disabled={predBusy || Boolean(activePick)}
                      onClick={() => handlePredict(bucket)}
                      className={`min-h-[56px] rounded-xl border text-center text-sm font-bold transition disabled:opacity-70 ${
                        picked
                          ? "border-accent bg-accent text-zinc-950"
                          : "border-zinc-300 hover:border-accent hover:bg-accent/10 dark:border-zinc-700"
                      }`}
                    >
                      {bucket}
                      <span className="block text-[10px] font-normal opacity-80">runs</span>
                    </button>
                  );
                })}
              </div>

              {!user && (
                <p className="mt-3 text-xs text-zinc-500">
                  Sign in to lock in your prediction.
                </p>
              )}

              {predMsg && (
                <p
                  className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${
                    predMsg.type === "ok"
                      ? "bg-accent/15 text-accent"
                      : "bg-rose-500/15 text-rose-500"
                  }`}
                >
                  {predMsg.text}
                </p>
              )}
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
              <h3 className="mb-2 text-sm font-bold">My Picks</h3>
              {myPredictions.length === 0 ? (
                <p className="text-xs text-zinc-500">No predictions yet.</p>
              ) : (
                <ul className="divide-y divide-zinc-200 text-xs dark:divide-zinc-800">
                  {myPredictions.map((p, i) => (
                    <li key={`${p.gameNo}-${p.innings}-${p.over}-${i}`} className="flex items-center justify-between py-2">
                      <span>
                        G{p.gameNo} · Inn {p.innings} Ov {p.over} —{" "}
                        <strong className="text-accent">{p.bucket}</strong>
                      </span>
                      <span className="tabular-nums font-semibold">
                        {p.points !== null
                          ? `${p.points} pts (actual ${p.actualRuns})`
                          : p.status === "void"
                            ? "Void"
                            : "Pending"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {/* CHAT TAB */}
        {tab === "chat" && (
          <div className="animate-tab-in rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-1 text-base font-bold">Fan Chat</h2>
            <p className="mb-3 text-xs text-zinc-500">
              Moderated in real time (English, Hindi &amp; Tamil). Limit: 5 messages / 10 s.
            </p>

            <div className="mb-3 max-h-[360px] space-y-2 overflow-y-auto rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950">
              {stream.chatMessages.length === 0 ? (
                <p className="text-center text-xs text-zinc-500">No messages yet. Say hello!</p>
              ) : (
                stream.chatMessages.map((m) => (
                  <div key={m.id} className="rounded-lg bg-white p-2 text-xs shadow-sm dark:bg-zinc-900">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-accent">
                        {m.userName}
                        {m.role === "admin" ? " (Admin)" : ""}
                      </span>
                      <span className="text-[10px] text-zinc-400">
                        {new Date(m.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                    <p className="mt-0.5 break-words text-zinc-800 dark:text-zinc-200">{m.text}</p>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleChatSend} className="flex gap-2">
              <input
                type="text"
                maxLength={200}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={user ? "Share your take..." : "Sign in to chat"}
                className="min-h-[44px] flex-1 rounded-lg border border-zinc-300 bg-transparent px-3 text-sm dark:border-zinc-700"
              />
              <button
                type="submit"
                disabled={chatBusy}
                className="min-h-[44px] rounded-lg bg-accent px-4 text-sm font-bold text-zinc-950 hover:bg-accent-dark disabled:opacity-60"
              >
                Send
              </button>
            </form>
            {chatErr && (
              <p className="mt-2 rounded-lg bg-rose-500/15 px-3 py-2 text-xs text-rose-500">
                {chatErr}
              </p>
            )}
          </div>
        )}

        {/* ASK TAB */}
        {tab === "ask" && (
          <div className="animate-tab-in space-y-3 rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div>
              <h2 className="text-base font-bold">Ask the Match</h2>
              <p className="text-xs text-zinc-500">
                Every answer is computed directly from stored balls — zero invented numbers. Tap any receipt chip to highlight the exact delivery.
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {ASK_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={askBusy}
                  onClick={() => handleAsk(chip)}
                  className="min-h-[38px] rounded-full border border-zinc-300 px-3 text-xs font-medium hover:border-accent hover:bg-accent/10 dark:border-zinc-700"
                >
                  {chip}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAsk(askInput);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                maxLength={300}
                value={askInput}
                onChange={(e) => setAskInput(e.target.value)}
                placeholder={user ? "Ask about score, stats, overs..." : "Sign in to ask"}
                className="min-h-[44px] flex-1 rounded-lg border border-zinc-300 bg-transparent px-3 text-sm dark:border-zinc-700"
              />
              <button
                type="submit"
                disabled={askBusy}
                className="min-h-[44px] rounded-lg bg-accent px-4 text-sm font-bold text-zinc-950 hover:bg-accent-dark disabled:opacity-60"
              >
                {askBusy ? "..." : "Ask"}
              </button>
            </form>

            {askErr && (
              <p className="rounded-lg bg-rose-500/15 px-3 py-2 text-xs text-rose-500">{askErr}</p>
            )}

            <div className="space-y-2">
              {askHistory.map((item, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950"
                >
                  <p className="text-xs font-semibold text-zinc-500">{item.q}</p>
                  <p className="mt-1 text-sm font-medium">{item.res.answer}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                    {item.res.asOfSeq !== undefined && (
                      <span className="rounded bg-zinc-200 px-1.5 py-0.5 font-mono dark:bg-zinc-800">
                        asOfSeq #{item.res.asOfSeq}
                      </span>
                    )}
                    {item.res.evidence && item.res.evidence.length > 0 && (
                      <button
                        type="button"
                        onClick={() => showEvidence(item.res.evidence!)}
                        className="rounded bg-accent/20 px-2 py-0.5 font-mono font-bold text-accent hover:bg-accent/30"
                      >
                        Receipt: {item.res.evidence.map((s) => `#${s}`).join(", ")} →
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* LEADERBOARD TAB */}
        {tab === "leaderboard" && (
          <div className="animate-tab-in rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-1 text-base font-bold">Leaderboard</h2>
            <p className="mb-3 text-xs text-zinc-500">
              Ranked by points, exact hits, then earliest reached. Emails are never shown.
            </p>

            {lbMe && (
              <div className="mb-3 flex items-center justify-between rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-xs">
                <span className="font-bold">
                  Your Rank: #{lbMe.rank} ({lbMe.name})
                </span>
                <span className="tabular-nums font-semibold">
                  {lbMe.points} pts · {lbMe.exact} exact
                </span>
              </div>
            )}

            {stream.leaderboard.length === 0 ? (
              <p className="py-4 text-center text-xs text-zinc-500">
                No scored predictions yet. Predict an over to climb the board!
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
                    <tr>
                      <th className="py-2 pr-2">#</th>
                      <th className="py-2 pr-2">Fan</th>
                      <th className="py-2 pr-2 text-right">Pts</th>
                      <th className="py-2 pr-2 text-right">Exact</th>
                      <th className="py-2 text-right">Played</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                    {stream.leaderboard.map((row) => (
                      <tr key={row.rank}>
                        <td className="py-2 pr-2 font-mono font-bold">{row.rank}</td>
                        <td className="py-2 pr-2 font-medium">{row.name}</td>
                        <td className="py-2 pr-2 text-right font-bold tabular-nums text-accent">
                          {row.points}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums">{row.exact}</td>
                        <td className="py-2 text-right tabular-nums text-zinc-500">{row.played}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </main>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuth={(t, u) => {
          setToken(t);
          setUser(u);
        }}
      />
    </div>
  );
}
