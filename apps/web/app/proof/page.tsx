"use client";

import Link from "next/link";
import { MATCH_ID } from "../../lib/api";
import { useMatchStream } from "../../lib/useMatchStream";

export default function ProofPage() {
  const stream = useMatchStream(MATCH_ID);

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="border-b border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950">
        <div className="mx-auto flex max-w-3xl items-center justify-between">
          <div>
            <h1 className="text-base font-black tracking-tight">
              KRIKBUZZ <span className="text-accent">PROOF</span>
            </h1>
            <p className="text-[11px] text-zinc-500">
              Every number has a receipt. No ball gets lost.
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex min-h-[44px] items-center rounded-lg border border-zinc-200 px-3 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            ← Back to Live
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        {/* Live Telemetry Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <StatCard label="Status" value={stream.status.toUpperCase()} accent={stream.status === "live"} />
          <StatCard label="Connected Fans" value={String(stream.metrics.connectedFans)} />
          <StatCard label="Latest Seq" value={`#${stream.metrics.latestSeq}`} />
          <StatCard label="Delay p50" value={`${stream.metrics.p50Ms} ms`} accent={stream.metrics.p50Ms < 1000} />
          <StatCard label="Delay p99" value={`${stream.metrics.p99Ms} ms`} accent={stream.metrics.p99Ms < 1000} />
          <StatCard label="Clock Offset" value={`${stream.metrics.clockOffsetMs} ms`} />
          <StatCard label="Gaps Detected" value={String(stream.metrics.gapsDetected)} />
          <StatCard label="Gaps Repaired" value={String(stream.metrics.gapsRepaired)} />
          <StatCard label="Duplicates Dropped" value={String(stream.metrics.duplicatesDropped)} />
        </div>

        {/* Interactive Reconnect Proof */}
        <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="text-lg font-bold">Live Reconnect Replay Test</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Click below to forcibly close this browser&apos;s WebSocket for 10 seconds while the server keeps bowling. When it reconnects with your exact <code className="rounded bg-zinc-200 px-1 font-mono text-xs dark:bg-zinc-800">since</code> cursor, every missed ball is replayed in order with zero gaps or duplicates.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={stream.cutNetworkFor10s}
              disabled={stream.status === "simulated_cut"}
              className="min-h-[48px] rounded-xl bg-amber-500 px-5 text-sm font-bold text-zinc-950 transition hover:bg-amber-400 disabled:opacity-60"
            >
              {stream.status === "simulated_cut"
                ? `Network cut — reconnecting in ${stream.cutCountdown}s...`
                : "Cut my network for 10 s"}
            </button>

            {stream.metrics.lastReplayCount > 0 && (
              <span className="rounded-full bg-accent/15 px-3 py-1 text-xs font-bold text-accent">
                Last reconnect replayed {stream.metrics.lastReplayCount} missed ball
                {stream.metrics.lastReplayCount === 1 ? "" : "s"}
              </span>
            )}
          </div>

          {stream.catchMeUp && (
            <div className="mt-4 rounded-xl border border-accent/40 bg-accent/10 p-3 text-sm font-medium">
              {stream.catchMeUp.text} ({stream.catchMeUp.fours} fours, {stream.catchMeUp.sixes} sixes)
            </div>
          )}
        </section>

        {/* Recent Delivered Sequences */}
        <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="mb-2 text-sm font-bold">Recent Sequences Received</h2>
          <div className="flex flex-wrap gap-1.5">
            {stream.balls.slice(0, 24).map((b) => (
              <span
                key={b.seq}
                className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 font-mono text-xs tabular-nums dark:border-zinc-800 dark:bg-zinc-950"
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
    <div className="rounded-xl border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900">
      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">{label}</p>
      <p className={`mt-1 text-xl font-extrabold tabular-nums ${accent ? "text-accent" : ""}`}>
        {value}
      </p>
    </div>
  );
}
