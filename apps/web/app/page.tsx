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
import { ManhattanChart } from "../components/ManhattanChart";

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
    return { text: "WICKET", cls: "bg-rose-600 text-white shadow-sm shadow-rose-500/30" };
  }
  if (b.runsBat === 6) {
    return { text: "SIX", cls: "bg-amber-400 text-zinc-950 shadow-sm shadow-amber-400/30" };
  }
  if (b.runsBat === 4) {
    return { text: "FOUR", cls: "bg-accent text-zinc-950 shadow-sm shadow-emerald-500/30" };
  }
  if (b.extraType) {
    return {
      text: `${b.extraType.toUpperCase()} +${b.extraRuns}`,
      cls: "bg-sky-500/15 text-sky-600 dark:text-sky-300",
    };
  }
  return {
    text: b.runsBat === 0 ? "DOT" : `${b.runsBat} RUN${b.runsBat === 1 ? "" : "S"}`,
    cls: "bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  };
}

export default function MatchCentrePage() {
  const stream = useMatchStream(MATCH_ID);
  const [tab, setTab] = useState<Tab>("live");
  const [dark, setDark] = useState(true);
  const [authOpen, setAuthOpen] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);

  const [highlightedSeqs, setHighlightedSeqs] = useState<Set<number>>(new Set());
  const ballRowRefs = useRef<Map<number, HTMLLIElement>>(new Map());

  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [predBusy, setPredBusy] = useState(false);
  const [predMsg, setPredMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatErr, setChatErr] = useState<string | null>(null);

  const [askInput, setAskInput] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [askErr, setAskErr] = useState<string | null>(null);
  const [askHistory, setAskHistory] = useState<Array<{ q: string; res: AskResponse }>>([]);

  const [lbMe, setLbMe] = useState<{
    rank: number;
    name: string;
    points: number;
    exact: number;
    played: number;
  } | null>(null);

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
        cls: "bg-gradient-to-r from-rose-600 to-rose-500 text-white shadow-rose-500/40",
      });
    } else if (newest.runsBat === 6) {
      setEventToast({
        seq: newest.seq,
        label: `SIX! ${newest.striker}`,
        cls: "bg-gradient-to-r from-amber-300 to-amber-500 text-zinc-950 shadow-amber-400/40",
      });
    } else if (newest.runsBat === 4) {
      setEventToast({
        seq: newest.seq,
        label: `FOUR! ${newest.striker}`,
        cls: "bg-gradient-to-r from-emerald-400 to-accent text-zinc-950 shadow-emerald-500/40",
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

  // Register PWA service worker for offline scorecard support (Bonus feature)
  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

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
        text: `Locked in ${bucket} runs for Innings ${openOver.innings}, Over ${openOver.over}!`,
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
      ballRowRefs.current.get(firstSeq)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 120);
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

  const renderChatCard = (compact = false) => (
    <div className="rounded-3xl border border-zinc-200/80 bg-white/95 p-4 shadow-lg shadow-black/5 dark:border-zinc-800/80 dark:bg-zinc-900/80 dark:shadow-black/30">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-black tracking-tight sm:text-base">Fan Lounge</h2>
          <p className="text-[11px] text-zinc-500">AI moderated · EN / HI / TA · 5/10 s</p>
        </div>
        <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-500">
          LIVE CHAT
        </span>
      </div>

      <div
        className={`mb-3 space-y-2 overflow-y-auto rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-950/70 ${
          compact ? "h-[360px]" : "max-h-[400px]"
        }`}
      >
        {stream.chatMessages.length === 0 ? (
          <div className="flex h-full min-h-[120px] flex-col items-center justify-center text-center text-xs text-zinc-500">
            <p className="font-semibold">No messages yet</p>
            <p className="mt-0.5 text-[11px]">Be the first to react to the match!</p>
          </div>
        ) : (
          stream.chatMessages.map((m) => (
            <div
              key={m.id}
              className="flex items-start gap-2.5 rounded-xl bg-white p-2.5 text-xs shadow-sm dark:bg-zinc-900"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-[10px] font-black text-accent">
                {m.userName.slice(0, 2).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-bold text-zinc-900 dark:text-white">
                    {m.userName}
                    {m.role === "admin" && (
                      <span className="ml-1 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold text-amber-400">
                        ADMIN
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-[10px] text-zinc-400">
                    {new Date(m.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
                <p className="mt-0.5 break-words text-zinc-700 dark:text-zinc-300">{m.text}</p>
              </div>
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
          placeholder={user ? "Say something about the over..." : "Sign in to join chat"}
          className="min-h-[44px] flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-sm transition focus:border-accent dark:border-zinc-700 dark:bg-zinc-950"
        />
        <button
          type="submit"
          disabled={chatBusy}
          className="min-h-[44px] rounded-xl bg-accent px-4 text-sm font-black text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-accent-dark disabled:opacity-60"
        >
          Send
        </button>
      </form>
      {chatErr && (
        <p className="mt-2 rounded-xl bg-rose-500/15 px-3 py-2 text-xs font-medium text-rose-500">
          {chatErr}
        </p>
      )}
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 text-zinc-900 dark:bg-[#090d11] dark:text-zinc-100">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {stream.announcement}
      </div>

      {/* Live celebration toast */}
      {eventToast && (
        <div
          key={eventToast.seq}
          className={`animate-event-toast pointer-events-none fixed left-1/2 top-20 z-50 rounded-full px-5 py-2.5 text-sm font-black tracking-wide shadow-2xl ${eventToast.cls}`}
        >
          {eventToast.label}
        </div>
      )}

      {/* Sleek Sticky Header */}
      <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-white/85 backdrop-blur-xl dark:border-zinc-800/80 dark:bg-[#090d11]/85">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-accent font-black text-zinc-950 shadow-lg shadow-emerald-500/25">
              K
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-black tracking-tight sm:text-base">
                KRIKBUZZ <span className="text-accent">LIVE</span>
              </h1>
              <p className="hidden text-[10px] font-medium text-zinc-500 sm:block">
                Every number has a receipt · No ball gets lost
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Link
              href="/proof"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-bold shadow-sm transition hover:border-accent hover:text-accent dark:border-zinc-800 dark:bg-zinc-900"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              Proof
            </Link>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 bg-white text-sm shadow-sm transition hover:border-accent dark:border-zinc-800 dark:bg-zinc-900"
              aria-label="Toggle theme"
            >
              {dark ? "☀" : "☾"}
            </button>
            {CLERK_ENABLED ? (
              <ClerkAuthBridge onTokenChange={handleClerkToken} />
            ) : user ? (
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex min-h-[40px] items-center rounded-xl bg-zinc-200 px-3 text-xs font-bold hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700"
              >
                <span className="max-w-[72px] truncate">{user.name}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                className="inline-flex min-h-[40px] items-center rounded-xl bg-accent px-3.5 text-xs font-black text-zinc-950 shadow-md shadow-emerald-500/20 hover:bg-accent-dark"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Hero Scoreboard */}
      <Scoreboard
        snapshot={stream.snapshot}
        status={stream.status}
        cutCountdown={stream.cutCountdown}
      />

      {/* Catch me up banner */}
      {stream.catchMeUp && (
        <div className="mx-auto mt-3 w-full max-w-6xl px-3 sm:px-4">
          <div className="animate-ball-in flex items-center justify-between gap-2 rounded-2xl border border-accent/40 bg-emerald-500/10 px-4 py-2.5 text-xs">
            <p className="font-semibold text-zinc-900 dark:text-emerald-200">
              {stream.catchMeUp.text}
            </p>
            <button
              type="button"
              onClick={stream.dismissCatchMeUp}
              className="rounded-lg px-2.5 py-1 font-bold text-accent hover:bg-accent/15"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Navigation Pill Tabs */}
      <nav aria-label="Match centre tabs" className="mx-auto mt-4 w-full max-w-6xl px-3 sm:px-4">
        <div className="flex w-full items-center gap-1 rounded-2xl border border-zinc-200/80 bg-zinc-100/90 p-1.5 dark:border-zinc-800/80 dark:bg-zinc-900/90 lg:max-w-xl">
          {(
            [
              ["live", "Live"],
              ["predict", "Predict"],
              ["chat", "Chat"],
              ["ask", "Ask AI"],
              ["leaderboard", "Ranks"],
            ] as Array<[Tab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`min-h-[44px] flex-1 whitespace-nowrap rounded-xl px-1.5 text-[11px] font-bold transition-all active:scale-95 sm:px-3 sm:text-sm ${
                tab === id
                  ? "bg-white text-zinc-950 shadow-md dark:bg-accent dark:text-zinc-950 dark:shadow-emerald-500/25"
                  : "text-zinc-600 hover:bg-white/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-white"
              }`}
              aria-current={tab === id ? "page" : undefined}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      {/* Main Content + Desktop Side Rail */}
      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-start gap-4 px-3 py-4 pb-8 sm:px-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          {/* LIVE FEED */}
          {tab === "live" && (
            <div className="animate-tab-in space-y-3">
              {stream.snapshot && (
                <ManhattanChart
                  balls={stream.balls}
                  innings={stream.snapshot.innings}
                  gameNo={stream.snapshot.gameNo}
                />
              )}
              {highlightedSeqs.size > 0 && (
                <div className="flex items-center justify-between rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs">
                  <span className="font-semibold">
                    Highlighting {highlightedSeqs.size} receipt ball{highlightedSeqs.size === 1 ? "" : "s"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHighlightedSeqs(new Set())}
                    className="font-bold text-amber-400 hover:underline"
                  >
                    Clear
                  </button>
                </div>
              )}

              {stream.balls.length === 0 ? (
                <div className="rounded-3xl border border-zinc-200 bg-white p-10 text-center text-sm text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/60">
                  Waiting for live deliveries from Supabase Postgres...
                </div>
              ) : (
                <ul className="space-y-2.5">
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
                        className={`animate-ball-in rounded-2xl border border-l-4 p-4 shadow-sm transition-all hover:shadow-md ${
                          isHighlighted
                            ? "border-amber-400 border-l-amber-400 bg-amber-500/10 ring-2 ring-amber-400/50"
                            : b.wicket
                              ? "border-rose-500/30 border-l-rose-500 bg-rose-500/5"
                              : b.runsBat === 6
                                ? "border-amber-500/30 border-l-amber-400 bg-amber-500/5"
                                : b.runsBat === 4
                                  ? "border-emerald-500/30 border-l-accent bg-emerald-500/5"
                                  : "border-zinc-200/80 border-l-zinc-300 bg-white dark:border-zinc-800/80 dark:border-l-zinc-700 dark:bg-zinc-900/75"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-lg bg-zinc-100 px-2 py-0.5 font-mono text-xs font-black tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                                {b.over - 1}.{b.legal ? b.ball : `${b.ball}*`}
                              </span>
                              <span className={`rounded-lg px-2 py-0.5 text-[10px] font-black tracking-wider ${badge.cls}`}>
                                {badge.text}
                              </span>
                              <span className="font-mono text-[10px] text-zinc-400">#{b.seq}</span>
                            </div>
                            <p className="mt-2 text-sm font-bold text-zinc-900 dark:text-white">
                              {b.bowler} <span className="font-normal text-zinc-500">to</span> {b.striker}
                            </p>
                            {comm && (
                              <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                                {comm.text}
                                <span className="ml-2 inline-block rounded-md bg-zinc-200/80 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                                  {comm.source === "template" ? "template" : "AI"}
                                </span>
                              </p>
                            )}
                          </div>
                          <div className="shrink-0 rounded-xl bg-zinc-100 px-2.5 py-1.5 text-center font-mono text-xs font-black tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                            {b.score.runs}/{b.score.wickets}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* PREDICT */}
          {tab === "predict" && (
            <div className="animate-tab-in space-y-4">
              <div className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-lg shadow-black/5 dark:border-zinc-800/80 dark:bg-zinc-900/85">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-black tracking-tight">Predict Next Over</h2>
                    <p className="text-xs text-zinc-500">
                      10 pts exact · 3 pts adjacent · Points only (no money)
                    </p>
                  </div>
                  {openOver && (
                    <span className="rounded-full bg-emerald-500/15 px-3 py-1.5 text-xs font-black text-accent ring-1 ring-emerald-500/30">
                      Inn {openOver.innings} · Over {openOver.over} · {openOver.ballsUntilLock} balls left
                    </span>
                  )}
                </div>

                {openOver && (
                  <div className="mt-3">
                    <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-zinc-500">
                      <span>Window closes before Over {openOver.over} begins</span>
                      <span className={openOver.ballsUntilLock <= 2 ? "font-bold text-amber-400" : ""}>
                        {openOver.ballsUntilLock <= 2 ? "Closing soon!" : `${openOver.ballsUntilLock}/6 balls open`}
                      </span>
                    </div>
                    <div className="grid grid-cols-6 gap-1">
                      {[0, 1, 2, 3, 4, 5].map((i) => (
                        <span
                          key={i}
                          className={`h-1.5 rounded-full transition-all duration-300 ${
                            i < 6 - openOver.ballsUntilLock
                              ? openOver.ballsUntilLock <= 2
                                ? "bg-amber-400"
                                : "bg-accent"
                              : "bg-zinc-200 dark:bg-zinc-800"
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-5 grid grid-cols-3 gap-3">
                  {(["0-5", "6-10", "11+"] as PredictionBucket[]).map((bucket) => {
                    const picked = activePick?.bucket === bucket;
                    return (
                      <button
                        key={bucket}
                        type="button"
                        disabled={predBusy || Boolean(activePick)}
                        onClick={() => handlePredict(bucket)}
                        className={`min-h-[82px] rounded-2xl border-2 text-center transition-all active:scale-95 disabled:opacity-75 ${
                          picked
                            ? "border-accent bg-accent text-zinc-950 shadow-lg shadow-emerald-500/30"
                            : "border-zinc-200 bg-zinc-50 hover:-translate-y-0.5 hover:border-accent hover:bg-emerald-500/10 dark:border-zinc-700 dark:bg-zinc-950/70"
                        }`}
                      >
                        <span className="block text-xl font-black tabular-nums">{bucket}</span>
                        <span className="block text-[11px] font-semibold opacity-75">runs</span>
                      </button>
                    );
                  })}
                </div>

                {!user && (
                  <p className="mt-3 text-center text-xs text-zinc-500">
                    Sign in to lock in your prediction.
                  </p>
                )}

                {predMsg && (
                  <p
                    className={`mt-4 rounded-xl px-4 py-2.5 text-xs font-bold ${
                      predMsg.type === "ok"
                        ? "bg-emerald-500/15 text-accent"
                        : "bg-rose-500/15 text-rose-400"
                    }`}
                  >
                    {predMsg.text}
                  </p>
                )}
              </div>

              <div className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-sm dark:border-zinc-800/80 dark:bg-zinc-900/85">
                <h3 className="mb-3 text-sm font-black tracking-tight">My Recent Picks</h3>
                {myPredictions.length === 0 ? (
                  <p className="text-xs text-zinc-500">No predictions yet. Pick your first over above!</p>
                ) : (
                  <ul className="divide-y divide-zinc-200/70 text-xs dark:divide-zinc-800/70">
                    {myPredictions.map((p, i) => (
                      <li key={`${p.gameNo}-${p.innings}-${p.over}-${i}`} className="flex items-center justify-between py-2.5">
                        <span className="font-medium">
                          G{p.gameNo} · Inn {p.innings} Ov {p.over} —{" "}
                          <strong className="font-black text-accent">{p.bucket}</strong>
                        </span>
                        <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 font-mono font-bold tabular-nums dark:bg-zinc-800">
                          {p.points !== null
                            ? `${p.points} pts (${p.actualRuns} runs)`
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

          {/* MOBILE CHAT TAB */}
          {tab === "chat" && <div className="animate-tab-in">{renderChatCard(false)}</div>}

          {/* ASK AI */}
          {tab === "ask" && (
            <div className="animate-tab-in space-y-4 rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-lg shadow-black/5 dark:border-zinc-800/80 dark:bg-zinc-900/85">
              <div>
                <h2 className="text-lg font-black tracking-tight">Ask the Match</h2>
                <p className="text-xs text-zinc-500">
                  Zero hallucinated numbers. Every answer is computed directly from stored balls with clickable receipt IDs.
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {ASK_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={askBusy}
                    onClick={() => handleAsk(chip)}
                    className="min-h-[38px] rounded-full border border-zinc-200 bg-zinc-50 px-3 text-xs font-semibold transition hover:border-accent hover:bg-emerald-500/10 hover:text-accent dark:border-zinc-700 dark:bg-zinc-950"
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
                  placeholder={user ? "Ask about score, stats, overs..." : "Sign in to ask AI"}
                  className="min-h-[46px] flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 text-sm transition focus:border-accent dark:border-zinc-700 dark:bg-zinc-950"
                />
                <button
                  type="submit"
                  disabled={askBusy}
                  className="min-h-[46px] rounded-xl bg-accent px-5 text-sm font-black text-zinc-950 shadow-md shadow-emerald-500/20 hover:bg-accent-dark disabled:opacity-60"
                >
                  {askBusy ? "..." : "Ask"}
                </button>
              </form>

              {askErr && (
                <p className="rounded-xl bg-rose-500/15 px-3 py-2 text-xs font-medium text-rose-400">
                  {askErr}
                </p>
              )}

              <div className="space-y-3">
                {askHistory.map((item, idx) => (
                  <div
                    key={idx}
                    className="animate-ball-in rounded-2xl border border-zinc-200/80 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/70"
                  >
                    <p className="text-xs font-semibold text-zinc-500">{item.q}</p>
                    <p className="mt-1.5 text-sm font-bold leading-relaxed text-zinc-900 dark:text-white">
                      {item.res.answer}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-[10px]">
                      {item.res.asOfSeq !== undefined && (
                        <span className="rounded-lg bg-zinc-200/80 px-2 py-1 font-mono font-semibold dark:bg-zinc-800">
                          asOfSeq #{item.res.asOfSeq}
                        </span>
                      )}
                      {item.res.evidence && item.res.evidence.length > 0 && (
                        <button
                          type="button"
                          onClick={() => showEvidence(item.res.evidence!)}
                          className="rounded-lg bg-accent px-2.5 py-1 font-mono font-black text-zinc-950 shadow-sm shadow-emerald-500/25 transition hover:bg-accent-dark"
                        >
                          View receipt: {item.res.evidence.map((s) => `#${s}`).join(", ")} →
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* LEADERBOARD */}
          {tab === "leaderboard" && (
            <div className="animate-tab-in rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-lg shadow-black/5 dark:border-zinc-800/80 dark:bg-zinc-900/85">
              <h2 className="mb-1 text-lg font-black tracking-tight">Leaderboard</h2>
              <p className="mb-4 text-xs text-zinc-500">
                Ranked by points, exact hits, then earliest reached. Emails are never exposed.
              </p>

              {lbMe && (
                <div className="mb-4 flex items-center justify-between rounded-2xl border border-accent/40 bg-emerald-500/10 px-4 py-3 text-xs">
                  <span className="font-black">
                    Your Rank: #{lbMe.rank} · {lbMe.name}
                  </span>
                  <span className="font-mono font-black text-accent tabular-nums">
                    {lbMe.points} pts · {lbMe.exact} exact
                  </span>
                </div>
              )}

              {stream.leaderboard.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-500">
                  No scored predictions yet. Lock in an over pick to take #1!
                </p>
              ) : (
                <div className="space-y-2">
                  {stream.leaderboard.map((row) => (
                    <div
                      key={row.rank}
                      className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-xs ${
                        row.rank === 1
                          ? "border-amber-400/50 bg-amber-500/10"
                          : row.rank === 2
                            ? "border-zinc-300 bg-zinc-100/70 dark:border-zinc-700 dark:bg-zinc-800/50"
                            : row.rank === 3
                              ? "border-orange-500/30 bg-orange-500/5"
                              : "border-zinc-200/70 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-950/50"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-zinc-900 font-mono text-xs font-black text-white dark:bg-zinc-800">
                          {row.rank}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-bold text-zinc-900 dark:text-white">{row.name}</p>
                          <p className="text-[10px] text-zinc-500">
                            {row.exact} exact · {row.played} played
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-base font-black tabular-nums text-accent">
                        {row.points} <span className="text-[10px] font-semibold text-zinc-500">pts</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Persistent Desktop Side Rail (Fan Chat) */}
        <aside className="hidden lg:block">
          <div className="sticky top-[84px] space-y-4">
            {renderChatCard(true)}
            <div className="rounded-3xl border border-zinc-200/80 bg-white/90 p-4 text-xs shadow-sm dark:border-zinc-800/80 dark:bg-zinc-900/75">
              <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                Realtime Telemetry
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2 font-mono tabular-nums">
                <div className="rounded-xl bg-zinc-100 p-2.5 dark:bg-zinc-950">
                  <p className="text-[10px] text-zinc-500">Delay p50</p>
                  <p className="text-sm font-black text-accent">{stream.metrics.p50Ms} ms</p>
                </div>
                <div className="rounded-xl bg-zinc-100 p-2.5 dark:bg-zinc-950">
                  <p className="text-[10px] text-zinc-500">Gaps</p>
                  <p className="text-sm font-black">{stream.metrics.gapsDetected}</p>
                </div>
              </div>
              <Link
                href="/proof"
                className="mt-3 block rounded-xl border border-zinc-200 py-2 text-center font-bold transition hover:border-accent hover:text-accent dark:border-zinc-800"
              >
                Open Live Proof Console →
              </Link>
            </div>
          </div>
        </aside>
      </main>

      <footer className="mt-auto border-t border-zinc-200/70 py-5 text-center text-[11px] text-zinc-500 dark:border-zinc-800/70">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4">
          <span className="font-semibold">
            Krikbuzz Live · Every number has a receipt. No ball gets lost.
          </span>
          <span>Points only — no real money or wagering</span>
        </div>
      </footer>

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
