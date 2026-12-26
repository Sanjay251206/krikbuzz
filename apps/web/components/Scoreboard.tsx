"use client";

import type { BallMessage, MatchStateSnapshot } from "@krikbuzz/schema";
import type { ConnectionStatus } from "../lib/useMatchStream";

interface ScoreboardProps {
  snapshot: MatchStateSnapshot | null;
  status: ConnectionStatus;
  cutCountdown: number;
}

function ballChip(b: BallMessage) {
  if (b.wicket) {
    return {
      label: "W",
      title: "WICKET",
      cls: "bg-rose-600 text-white border-rose-500 shadow-sm shadow-rose-500/30 font-bold",
    };
  }
  if (b.runsBat === 6) {
    return {
      label: "6",
      title: "SIX",
      cls: "bg-amber-400 text-zinc-950 border-amber-300 shadow-sm shadow-amber-400/30 font-bold",
    };
  }
  if (b.runsBat === 4) {
    return {
      label: "4",
      title: "FOUR",
      cls: "bg-accent text-zinc-950 border-accent-light shadow-sm shadow-emerald-500/30 font-bold",
    };
  }
  if (b.extraType === "wide") {
    return { label: `${b.extraRuns}wd`, title: "Wide", cls: "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/35 font-medium" };
  }
  if (b.extraType === "noball") {
    return { label: `${b.runsBat}+nb`, title: "No-ball", cls: "bg-purple-500/15 text-purple-600 dark:text-purple-300 border-purple-500/35 font-medium" };
  }
  if (b.extraType === "bye") {
    return { label: `${b.extraRuns}b`, title: "Bye", cls: "bg-zinc-200 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700" };
  }
  if (b.extraType === "legbye") {
    return { label: `${b.extraRuns}lb`, title: "Leg bye", cls: "bg-zinc-200 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700" };
  }
  return {
    label: b.runsBat === 0 ? "•" : String(b.runsBat),
    title: `${b.runsBat} run${b.runsBat === 1 ? "" : "s"}`,
    cls: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800/90 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700",
  };
}

export function Scoreboard({ snapshot, status, cutCountdown }: ScoreboardProps) {
  const statusBadge =
    status === "live"
      ? { text: "LIVE", cls: "bg-accent/15 text-accent border-accent/30", dot: true }
      : status === "simulated_cut"
        ? { text: `CUT ${cutCountdown}s`, cls: "bg-amber-500/15 text-amber-500 border-amber-500/30", dot: false }
        : status === "offline"
          ? { text: "OFFLINE", cls: "bg-rose-500/15 text-rose-500 border-rose-500/30", dot: false }
          : { text: "RECONNECTING", cls: "bg-amber-500/15 text-amber-500 border-amber-500/30", dot: false };

  if (!snapshot) {
    return (
      <div className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/95 px-3 py-4 backdrop-blur dark:border-zinc-800/80 dark:bg-zinc-950/95">
        <div className="mx-auto max-w-3xl animate-pulse space-y-3">
          <div className="flex items-center justify-between">
            <div className="h-5 w-44 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
            <div className="h-8 w-24 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
          </div>
          <div className="h-8 w-full rounded-xl bg-zinc-200 dark:bg-zinc-800" />
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Live scoreboard"
      className="scoreboard-surface sticky top-0 z-30 border-b border-zinc-200/80 bg-white/95 px-3 py-3.5 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/95"
    >
      <div className="mx-auto max-w-3xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-wider ${statusBadge.cls}`}
              >
                {statusBadge.dot && (
                  <span className="relative flex h-2 w-2">
                    <span className="animate-live-ring absolute inline-flex h-full w-full rounded-full bg-accent" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
                  </span>
                )}
                {statusBadge.text}
              </span>
              <span className="truncate text-[11px] font-medium text-zinc-500">
                Match #{snapshot.gameNo} · Innings {snapshot.innings}
                {snapshot.freeHit && (
                  <span className="ml-1.5 rounded bg-purple-500/20 px-1.5 py-0.5 text-[9px] font-bold text-purple-500">
                    FREE HIT
                  </span>
                )}
              </span>
            </div>
            <p className="mt-1 truncate text-sm font-bold tracking-tight sm:text-base">
              {snapshot.battingTeam}{" "}
              <span className="font-normal text-zinc-500">vs {snapshot.bowlingTeam}</span>
            </p>
          </div>

          <div className="text-right">
            <div
              key={`${snapshot.score.runs}-${snapshot.score.wickets}-${snapshot.score.overs}`}
              className="animate-score-pop inline-block text-3xl font-black tracking-tight tabular-nums leading-none"
            >
              {snapshot.score.runs}
              <span className="text-zinc-400">/{snapshot.score.wickets}</span>
              <span className="ml-2 text-sm font-semibold text-zinc-500">
                {snapshot.score.overs} ov
              </span>
            </div>
            <div className="mt-1 text-[11px] font-medium text-zinc-500 tabular-nums">
              CRR{" "}
              <strong className="font-bold text-zinc-900 dark:text-zinc-100">
                {snapshot.score.runRate.toFixed(2)}
              </strong>
              {snapshot.target !== null && (
                <>
                  {" · "}Target <strong className="font-bold text-accent">{snapshot.target}</strong>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-zinc-200/70 bg-zinc-50/90 px-3 py-2 dark:border-zinc-800/80 dark:bg-zinc-900/70">
            {snapshot.striker && (
              <span className="font-bold text-zinc-900 dark:text-white">
                {snapshot.striker.name}*{" "}
                <span className="tabular-nums font-semibold text-accent">
                  {snapshot.striker.runs}
                  <span className="text-zinc-500">({snapshot.striker.balls})</span>
                </span>
              </span>
            )}
            {snapshot.nonStriker && (
              <span className="text-zinc-600 dark:text-zinc-400">
                {snapshot.nonStriker.name}{" "}
                <span className="tabular-nums">
                  {snapshot.nonStriker.runs}({snapshot.nonStriker.balls})
                </span>
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/70 bg-zinc-50/90 px-3 py-2 dark:border-zinc-800/80 dark:bg-zinc-900/70">
            {snapshot.bowler && (
              <span className="truncate">
                <span className="text-[11px] uppercase tracking-wider text-zinc-500">Bowl</span>{" "}
                <strong className="font-semibold text-zinc-900 dark:text-white">
                  {snapshot.bowler.name}
                </strong>{" "}
                <span className="tabular-nums text-zinc-500">
                  {snapshot.bowler.wickets}/{snapshot.bowler.runsConceded} ({snapshot.bowler.overs})
                </span>
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
            Recent
          </span>
          {snapshot.lastSixBalls.length === 0 ? (
            <span className="text-xs text-zinc-500">Waiting for first ball...</span>
          ) : (
            snapshot.lastSixBalls.map((b) => {
              const chip = ballChip(b);
              return (
                <span
                  key={b.seq}
                  title={`Seq #${b.seq}: ${chip.title}`}
                  className={`inline-flex h-7 min-w-[28px] shrink-0 items-center justify-center rounded-full border px-1.5 text-[11px] tabular-nums ${chip.cls}`}
                >
                  {chip.label}
                </span>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
