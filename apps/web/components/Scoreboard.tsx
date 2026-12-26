"use client";

import type { BallMessage, MatchStateSnapshot } from "@krikbuzz/schema";
import type { ConnectionStatus } from "../lib/useMatchStream";

interface ScoreboardProps {
  snapshot: MatchStateSnapshot | null;
  status: ConnectionStatus;
  cutCountdown: number;
}

function teamInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

function ballChip(b: BallMessage) {
  if (b.wicket) {
    return {
      label: "W",
      title: "WICKET",
      cls: "bg-gradient-to-br from-rose-500 to-rose-700 text-white border-rose-400/60 shadow-lg shadow-rose-500/30 font-black",
    };
  }
  if (b.runsBat === 6) {
    return {
      label: "6",
      title: "SIX",
      cls: "bg-gradient-to-br from-amber-300 to-amber-500 text-zinc-950 border-amber-200 shadow-lg shadow-amber-400/30 font-black",
    };
  }
  if (b.runsBat === 4) {
    return {
      label: "4",
      title: "FOUR",
      cls: "bg-gradient-to-br from-emerald-400 to-accent text-zinc-950 border-emerald-200 shadow-lg shadow-emerald-500/30 font-black",
    };
  }
  if (b.extraType === "wide") {
    return {
      label: `${b.extraRuns}wd`,
      title: "Wide",
      cls: "bg-sky-500/20 text-sky-600 dark:text-sky-300 border-sky-400/40 font-bold",
    };
  }
  if (b.extraType === "noball") {
    return {
      label: `${b.runsBat}+nb`,
      title: "No-ball",
      cls: "bg-violet-500/20 text-violet-600 dark:text-violet-300 border-violet-400/40 font-bold",
    };
  }
  if (b.extraType === "bye") {
    return { label: `${b.extraRuns}b`, title: "Bye", cls: "bg-zinc-200 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 font-semibold" };
  }
  if (b.extraType === "legbye") {
    return { label: `${b.extraRuns}lb`, title: "Leg bye", cls: "bg-zinc-200 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 font-semibold" };
  }
  return {
    label: b.runsBat === 0 ? "•" : String(b.runsBat),
    title: `${b.runsBat} run${b.runsBat === 1 ? "" : "s"}`,
    cls: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700/80 font-semibold",
  };
}

export function Scoreboard({ snapshot, status, cutCountdown }: ScoreboardProps) {
  const statusBadge =
    status === "live"
      ? { text: "LIVE", cls: "bg-emerald-500/15 text-emerald-500 border-emerald-500/35", dot: true }
      : status === "simulated_cut"
        ? { text: `REPLAY TEST ${cutCountdown}s`, cls: "bg-amber-500/15 text-amber-400 border-amber-500/35", dot: false }
        : status === "offline"
          ? { text: "OFFLINE", cls: "bg-rose-500/15 text-rose-400 border-rose-500/35", dot: false }
          : { text: "SYNCING", cls: "bg-amber-500/15 text-amber-400 border-amber-500/35", dot: false };

  if (!snapshot) {
    return (
      <div className="mx-auto max-w-6xl px-3 pt-4 sm:px-4">
        <div className="h-44 animate-pulse rounded-3xl border border-zinc-200 bg-white/80 p-5 dark:border-zinc-800/80 dark:bg-zinc-900/70" />
      </div>
    );
  }

  const strikerSr =
    snapshot.striker && snapshot.striker.balls > 0
      ? ((snapshot.striker.runs * 100) / snapshot.striker.balls).toFixed(1)
      : "0.0";

  const ballsInCurrentOver = snapshot.openOver ? 6 - snapshot.openOver.ballsUntilLock : 0;

  return (
    <section
      aria-label="Live scoreboard"
      className="mx-auto w-full max-w-6xl px-3 pt-4 sm:px-4"
    >
      <div className="scoreboard-surface relative overflow-hidden rounded-3xl border border-zinc-200/80 bg-white/95 p-4 shadow-xl shadow-black/5 backdrop-blur-xl dark:border-zinc-800/80 dark:bg-zinc-900/85 dark:shadow-black/40 sm:p-6">
        {/* Animated broadcast top shimmer line */}
        <div className="accent-shimmer-line absolute inset-x-0 top-0 h-[3px] opacity-90" />
        {/* Top bar: status & match info */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/70 pb-3 dark:border-zinc-800/70">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-black tracking-widest ${statusBadge.cls}`}
            >
              {statusBadge.dot && (
                <span className="relative flex h-2 w-2">
                  <span className="animate-live-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
              )}
              {statusBadge.text}
            </span>
            <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] font-semibold text-zinc-600 dark:bg-zinc-800/90 dark:text-zinc-300">
              T20 · Game #{snapshot.gameNo} · Innings {snapshot.innings}
            </span>
            {snapshot.freeHit && (
              <span className="animate-pulse rounded-full bg-violet-500/20 px-2.5 py-1 text-[10px] font-black tracking-wider text-violet-400 ring-1 ring-violet-500/40">
                FREE HIT
              </span>
            )}
          </div>
          <span className="font-mono text-[11px] font-semibold text-zinc-400">
            SEQ #{snapshot.lastSeq}
          </span>
        </div>

        {/* Center Hero: Matchup & Big Score */}
        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-sm font-black text-zinc-950 shadow-lg shadow-emerald-500/25 sm:h-14 sm:w-14 sm:text-base">
              {teamInitials(snapshot.battingTeam)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-black tracking-tight sm:text-2xl">
                {snapshot.battingTeam}
              </p>
              <p className="truncate text-xs font-medium text-zinc-500 sm:text-sm">
                vs <span className="text-zinc-700 dark:text-zinc-300">{snapshot.bowlingTeam}</span>
                {snapshot.target !== null && (
                  <span className="ml-2 font-bold text-accent">Target {snapshot.target}</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-baseline justify-between gap-3 sm:flex-col sm:items-end sm:gap-1.5">
            <div
              key={`${snapshot.score.runs}-${snapshot.score.wickets}-${snapshot.score.overs}`}
              className="animate-score-pop text-4xl font-black tracking-tight tabular-nums leading-none sm:text-5xl"
            >
              {snapshot.score.runs}
              <span className="text-zinc-400 dark:text-zinc-500">/{snapshot.score.wickets}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-2 sm:justify-end">
              <span className="rounded-lg bg-zinc-100 px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                {snapshot.score.overs} ov
              </span>
              <span className="rounded-lg bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                CRR {snapshot.score.runRate.toFixed(2)}
              </span>
            </div>
          </div>
        </div>

        {/* Crease & Bowler cards */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="rounded-2xl border border-zinc-200/70 bg-zinc-50/90 p-3 dark:border-zinc-800/80 dark:bg-zinc-950/60">
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              At the Crease
            </p>
            <div className="space-y-1 text-xs sm:text-sm">
              {snapshot.striker && (
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-bold text-zinc-900 dark:text-white">
                    {snapshot.striker.name} <span className="text-accent">●</span>
                  </span>
                  <span className="shrink-0 font-mono text-xs font-bold tabular-nums">
                    {snapshot.striker.runs}
                    <span className="font-normal text-zinc-500">({snapshot.striker.balls})</span>
                    <span className="ml-2 rounded bg-zinc-200/80 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                      SR {strikerSr}
                    </span>
                  </span>
                </div>
              )}
              {snapshot.nonStriker && (
                <div className="flex items-center justify-between gap-2 text-zinc-500 dark:text-zinc-400">
                  <span className="truncate">{snapshot.nonStriker.name}</span>
                  <span className="shrink-0 font-mono text-xs tabular-nums">
                    {snapshot.nonStriker.runs}({snapshot.nonStriker.balls})
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200/70 bg-zinc-50/90 p-3 dark:border-zinc-800/80 dark:bg-zinc-950/60">
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Bowling Attack
            </p>
            {snapshot.bowler && (
              <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                <div className="min-w-0">
                  <p className="truncate font-bold text-zinc-900 dark:text-white">
                    {snapshot.bowler.name}
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Economy <span className="font-mono font-semibold">{snapshot.bowler.economy.toFixed(2)}</span>
                  </p>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <p className="text-base font-black text-accent">
                    {snapshot.bowler.wickets}/{snapshot.bowler.runsConceded}
                  </p>
                  <p className="text-[10px] text-zinc-500">{snapshot.bowler.overs} ov</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Bottom strip: Recent balls + Over progress dots */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200/70 pt-3 dark:border-zinc-800/70">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="mr-1 shrink-0 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Last 6
            </span>
            {snapshot.lastSixBalls.length === 0 ? (
              <span className="text-xs text-zinc-500">Waiting for delivery...</span>
            ) : (
              snapshot.lastSixBalls.map((b) => {
                const chip = ballChip(b);
                return (
                  <span
                    key={b.seq}
                    title={`Seq #${b.seq}: ${chip.title}`}
                    className={`inline-flex h-8 min-w-[32px] shrink-0 items-center justify-center rounded-xl border px-2 text-xs tabular-nums transition-transform hover:scale-105 ${chip.cls}`}
                  >
                    {chip.label}
                  </span>
                );
              })
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Over
            </span>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <span
                key={i}
                className={`h-2 w-2 rounded-full transition-all ${
                  i < ballsInCurrentOver
                    ? "bg-accent shadow-sm shadow-emerald-500/60"
                    : "bg-zinc-200 dark:bg-zinc-700"
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
