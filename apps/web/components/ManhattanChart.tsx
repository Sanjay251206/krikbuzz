"use client";

import { useMemo, useState } from "react";
import type { BallMessage } from "@krikbuzz/schema";

interface ManhattanChartProps {
  balls: BallMessage[];
  innings: number;
  gameNo: number;
}

interface OverBar {
  over: number;
  runs: number;
  wickets: number;
  fours: number;
  sixes: number;
  bowler: string;
}

/**
 * Real-time Manhattan chart (runs per over + wicket markers).
 * Computed strictly from the ordered ball log — zero invented numbers.
 */
export function ManhattanChart({ balls, innings, gameNo }: ManhattanChartProps) {
  const [hovered, setHovered] = useState<OverBar | null>(null);

  const bars = useMemo<OverBar[]>(() => {
    const map = new Map<number, OverBar>();
    for (const b of balls) {
      if (b.gameNo !== gameNo || b.innings !== innings) continue;
      const existing = map.get(b.over) ?? {
        over: b.over,
        runs: 0,
        wickets: 0,
        fours: 0,
        sixes: 0,
        bowler: b.bowler,
      };
      existing.runs += b.runsBat + b.extraRuns;
      if (b.wicket) existing.wickets += 1;
      if (b.runsBat === 4) existing.fours += 1;
      if (b.runsBat === 6) existing.sixes += 1;
      map.set(b.over, existing);
    }
    return [...map.values()].sort((a, b) => a.over - b.over);
  }, [balls, gameNo, innings]);

  const maxRuns = Math.max(12, ...bars.map((b) => b.runs));
  const latestOver = bars.length > 0 ? bars[bars.length - 1].over : 0;

  if (bars.length === 0) {
    return null;
  }

  return (
    <div className="rounded-3xl border border-zinc-200/80 bg-white/95 p-4 shadow-sm dark:border-zinc-800/80 dark:bg-zinc-900/80">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-black uppercase tracking-widest text-zinc-500">
            Manhattan · Runs per Over
          </h3>
          <p className="text-[11px] text-zinc-400">
            {hovered
              ? `Over ${hovered.over} (${hovered.bowler}): ${hovered.runs} runs, ${hovered.wickets} wkt${hovered.wickets === 1 ? "" : "s"}`
              : `Innings ${innings} · ${bars.length} over${bars.length === 1 ? "" : "s"} plotted from live balls`}
          </p>
        </div>
        <div className="flex items-center gap-3 text-[10px] font-semibold text-zinc-500">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-accent" /> Over runs
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-rose-500" /> Wicket
          </span>
        </div>
      </div>

      <div className="flex h-28 items-end gap-1.5 overflow-x-auto pb-1 pt-4">
        {bars.map((bar) => {
          const heightPct = Math.max(8, Math.round((bar.runs / maxRuns) * 100));
          const isCurrent = bar.over === latestOver;
          return (
            <button
              key={bar.over}
              type="button"
              onMouseEnter={() => setHovered(bar)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(bar)}
              onBlur={() => setHovered(null)}
              className="group flex h-full min-w-[20px] flex-1 flex-col items-center justify-end gap-1 focus:outline-none"
              aria-label={`Over ${bar.over}: ${bar.runs} runs, ${bar.wickets} wickets`}
            >
              {/* Wicket dots stacked above the bar */}
              <div className="flex flex-col items-center gap-0.5">
                {Array.from({ length: Math.min(bar.wickets, 3) }).map((_, i) => (
                  <span
                    key={i}
                    className="h-2 w-2 rounded-full bg-rose-500 shadow-sm shadow-rose-500/50"
                  />
                ))}
              </div>
              <span className="text-[9px] font-mono font-bold tabular-nums text-zinc-500 opacity-0 transition group-hover:opacity-100 group-focus:opacity-100">
                {bar.runs}
              </span>
              <div
                style={{ height: `${heightPct}%` }}
                className={`w-full max-w-[28px] rounded-t-md transition-all duration-300 ${
                  isCurrent
                    ? "bg-gradient-to-t from-emerald-600 to-emerald-300 shadow-md shadow-emerald-500/30"
                    : bar.runs >= 11
                      ? "bg-gradient-to-t from-amber-500/80 to-amber-300"
                      : "bg-gradient-to-t from-emerald-700/60 to-accent/80 group-hover:from-emerald-600 group-hover:to-emerald-300"
                }`}
              />
              <span className="text-[9px] font-mono font-semibold text-zinc-500">{bar.over}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
