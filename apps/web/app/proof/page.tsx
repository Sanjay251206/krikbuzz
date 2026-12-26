"use client";

import Link from "next/link";
import { MATCH_ID } from "../../lib/api";
import { useMatchStream } from "../../lib/useMatchStream";

export default function ProofPage() {
  const stream = useMatchStream(MATCH_ID);

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-[#090d11] dark:text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/85 backdrop-blur-xl dark:border-zinc-800/80 dark:bg-[#090d11]/85">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-accent font-black text-zinc-950 shadow-lg shadow-emerald-500/25">
              K
            </span>
            <div>
              <h1 className="text-base font-black tracking-tight">
                KRIKBUZZ <span className="text-accent">PROOF</span>
              </h1>
              <p className="text-[11px] text-zinc-500">
                Every number has a receipt · No ball gets lost
              </p>
            </div>
          </div>
          <Link
            href="/"
            className="inline-flex min-h-[40px] items-center rounded-xl border border-zinc-200 bg-white px-3.5 text-xs font-bold shadow-sm transition hover:border-accent hover:text-accent dark:border-zinc-800 dark:bg-zinc-900"
          >
            ← Back to Live
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6">
        {/* Hero Replay Control Card */}
        <section className="scoreboard-surface rounded-3xl border border-zinc-200/80 bg-white p-6 shadow-xl shadow-black/5 dark:border-zinc-800/80 dark:bg-zinc-900/85">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-xl">
              <span className="rounded-full bg-amber-500/15 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-amber-400">
                Live Reconnect Test
              </span>
              <h2 className="mt-2 text-2xl font-black tracking-tight">
                Cut my network for 10 seconds
              </h2>
              <p className="mt-1 text-sm text-zinc-500">
                Closes this WebSocket while the server keeps bowling. On reconnect, your exact{" "}
                <code className="rounded bg-zinc-200 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800">
                  since
                </code>{" "}
                cursor replays every missed ball in strict order with zero gaps or duplicates.
              </p>
            </div>

            <button
              type="button"
              onClick={stream.cutNetworkFor10s}
              disabled={stream.status === "simulated_cut"}
              className="min-h-[54px] shrink-0 rounded-2xl bg-gradient-to-r from-amber-400 to-amber-500 px-6 text-sm font-black text-zinc-950 shadow-lg shadow-amber-500/25 transition hover:brightness-110 active:scale-95 disabled:opacity-60"
            >
              {stream.status === "simulated_cut"
                ? `Reconnecting in ${stream.cutCountdown}s...`
                : "Cut my network (10 s)"}
            </button>
          </div>

          {stream.catchMeUp && (
            <div className="animate-ball-in mt-4 rounded-2xl border border-accent/40 bg-emerald-500/10 p-3.5 text-sm font-bold text-emerald-600 dark:text-emerald-300">
              {stream.catchMeUp.text} ({stream.catchMeUp.fours} fours, {stream.catchMeUp.sixes} sixes)
            </div>
          )}
        </section>

        {/* Live Telemetry Grid */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <StatCard label="Connection" value={stream.status.toUpperCase()} accent={stream.status === "live"} />
          <StatCard label="Connected Fans" value={String(stream.metrics.connectedFans)} />
          <StatCard label="Latest Seq" value={`#${stream.metrics.latestSeq}`} />
          <StatCard label="Delay p50 (client)" value={`${stream.metrics.p50Ms} ms`} accent={stream.metrics.p50Ms < 1000} />
          <StatCard label="Delay p99 (client)" value={`${stream.metrics.p99Ms} ms`} accent={stream.metrics.p99Ms < 1000} />
          <StatCard label="Clock Offset" value={`${stream.metrics.clockOffsetMs} ms`} />
          <StatCard label="Gaps Detected" value={String(stream.metrics.gapsDetected)} />
          <StatCard label="Gaps Repaired" value={String(stream.metrics.gapsRepaired)} />
          <StatCard label="Duplicates Dropped" value={String(stream.metrics.duplicatesDropped)} />
        </div>

        {/* Recent Sequence Log */}
        <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-sm dark:border-zinc-800/80 dark:bg-zinc-900/85">
          <h2 className="mb-3 text-sm font-black tracking-tight">Recent Sequences Received</h2>
          <div className="flex flex-wrap gap-1.5">
            {stream.balls.slice(0, 30).map((b) => (
              <span
                key={b.seq}
                className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums dark:border-zinc-800 dark:bg-zinc-950"
              >
                #{b.seq}
              </span>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

function StatCard({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-sm dark:border-zinc-800/80 dark:bg-zinc-900/85">
      <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">{label}</p>
      <p className={`mt-1.5 text-2xl font-black tabular-nums tracking-tight ${accent ? "text-accent" : ""}`}>
        {value}
      </p>
    </div>
  );
}
