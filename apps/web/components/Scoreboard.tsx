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
      cls: "bg-rose-600 text-white border-rose-500",
    };
  }
  if (b.runsBat === 6) {
    return {
      label: "6",
      title: "SIX",
      cls: "bg-amber-500 text-zinc-950 border-amber-400 font-bold",
    };
  }
  if (b.runsBat === 4) {
    return {
      label: "4",
      title: "FOUR",
      cls: "bg-accent text-zinc-950 border-accent-light font-bold",
    };
  }
  if (b.extraType === "wide") {
    return { label: `${b.extraRuns}wd`, title: "Wide", cls: "bg-sky-500/20 text-sky-600 dark:text-sky-300 border-sky-500/40" };
  }
  if (b.extraType === "noball") {
    return { label: `${b.runsBat}+nb`, title: "No-ball", cls: "bg-purple-500/20 text-purple-600 dark:text-purple-300 border-purple-500/40" };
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
    cls: "bg-zinc-100 dark:bg-zinc-800/80 border-zinc-200 dark:border-zinc-700",
  };
}

export function Scoreboard({ snapshot, status, cutCountdown }: ScoreboardProps) {
  const statusBadge =
    status === "live"
      ? { text: "LIVE", cls: "bg-accent/20 text-accent" }
      : status === "simulated_cut"
        ? { text: `CUT ${cutCountdown}s`, cls: "bg-amber-500/20 text-amber-500" }
        : status === "offline"
          ? { text: "OFFLINE", cls: "bg-rose-500/20 text-rose-500" }
          : { text: "RECONNECTING", cls: "bg-amber-500/20 text-amber-500" };

  if (!snapshot) {
    return (
      <div className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 px-3 py-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="mx-auto max-w-3xl animate-pulse space-y-2">
          <div className="h-6 w-48 rounded bg-zinc-200 dark:bg-zinc-800" />
          <div className="h-4 w-full rounded bg-zinc-200 dark:bg-zinc-800" />
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Live scoreboard"
      className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 px-3 py-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95"
    >
      <div className="mx-auto max-w-3xl space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wider ${statusBadge.cls}`}>
                {statusBadge.text}
              </span>
              <span className="truncate text-xs text-zinc-500">
                Game #{snapshot.gameNo} · Inn {snapshot.innings}
                {snapshot.freeHit ? " · FREE HIT" : ""}
              </span>
            </div>
            <p className="mt-0.5 truncate text-sm font-semibold">
              {snapshot.battingTeam}{" "}
              <span className="font-normal text-zinc-500">vs {snapshot.bowlingTeam}</span>
            </p>
          </div>
          <div className="text-right">
            <div className="text-2xl font-extrabold tabular-nums leading-none">
              {snapshot.score.runs}/{snapshot.score.wickets}
              <span className="ml-1.5 text-sm font-medium text-zinc-500">
                ({snapshot.score.overs})
              </span>
            </div>
            <div className="mt-0.5 text-xs text-zinc-500 tabular-nums">
              CRR <strong className="text-zinc-800 dark:text-zinc-200">{snapshot.score.runRate.toFixed(2)}</strong>
              {snapshot.target !== null && (
                <>
                  {" · "}Target <strong className="text-accent">{snapshot.target}</strong>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg bg-zinc-100/80 px-2.5 py-1.5 dark:bg-zinc-900">
            {snapshot.striker && (
              <span className="font-semibold">
                {snapshot.striker.name}*{" "}
                <span className="tabular-nums text-zinc-500">
                  {snapshot.striker.runs}({snapshot.striker.balls})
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
          <div className="flex items-center justify-between gap-2 rounded-lg bg-zinc-100/80 px-2.5 py-1.5 dark:bg-zinc-900">
            {snapshot.bowler && (
              <span className="truncate">
                <span className="text-zinc-500">Bowl:</span>{" "}
                <strong className="font-medium">{snapshot.bowler.name}</strong>{" "}
                <span className="tabular-nums text-zinc-500">
                  {snapshot.bowler.wickets}/{snapshot.bowler.runsConceded} ({snapshot.bowler.overs})
                </span>
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
            Last 6:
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
                  className={`inline-flex h-7 min-w-[28px] shrink-0 items-center justify-center rounded-full border px-1.5 text-xs tabular-nums ${chip.cls}`}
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
