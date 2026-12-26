"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BallMessage,
  ChatMessage,
  LeaderboardEntry,
  MatchStateSnapshot,
  WsMessage,
} from "@krikbuzz/schema";
import { computeCatchMeUp, type CatchMeUpSummary } from "@krikbuzz/rules";
import { api, MATCH_ID, WS_BASE } from "./api";

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "offline" | "simulated_cut";

export interface CommentaryItem {
  seq: number;
  text: string;
  source: "gemini" | "groq" | "template" | "cache";
  ts: number;
}

export interface StreamMetrics {
  connectedFans: number;
  latestSeq: number;
  gapsDetected: number;
  gapsRepaired: number;
  duplicatesDropped: number;
  latenciesMs: number[];
  p50Ms: number;
  p99Ms: number;
  clockOffsetMs: number;
  lastReplayCount: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

export function useMatchStream(matchId = MATCH_ID) {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [snapshot, setSnapshot] = useState<MatchStateSnapshot | null>(null);
  const [balls, setBalls] = useState<BallMessage[]>([]);
  const [commentary, setCommentary] = useState<Record<number, CommentaryItem>>({});
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [announcement, setAnnouncement] = useState<string>("");
  const [catchMeUp, setCatchMeUp] = useState<CatchMeUpSummary | null>(null);
  const [cutCountdown, setCutCountdown] = useState<number>(0);
  const [metrics, setMetrics] = useState<StreamMetrics>({
    connectedFans: 0,
    latestSeq: 0,
    gapsDetected: 0,
    gapsRepaired: 0,
    duplicatesDropped: 0,
    latenciesMs: [],
    p50Ms: 0,
    p99Ms: 0,
    clockOffsetMs: 0,
    lastReplayCount: 0,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const seenSeqRef = useRef<Set<number>>(new Set());
  const lastSeqRef = useRef<number>(0);
  const retryCountRef = useRef<number>(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cutRef = useRef<boolean>(false);
  const clockOffsetRef = useRef<number>(0);
  const latenciesRef = useRef<number[]>([]);
  const gapsDetectedRef = useRef<number>(0);
  const gapsRepairedRef = useRef<number>(0);
  const dupesRef = useRef<number>(0);
  const missedBufferRef = useRef<BallMessage[]>([]);
  const isReconnectingWithCursorRef = useRef<boolean>(false);

  const pushLatency = useCallback((serverTs: number) => {
    const correctedNow = Date.now() + clockOffsetRef.current;
    const delay = Math.max(0, Math.round(correctedNow - serverTs));
    if (delay > 30_000) return; // ignore replayed historical balls from skewing live delay
    latenciesRef.current = [...latenciesRef.current.slice(-199), delay];
    const sorted = [...latenciesRef.current].sort((a, b) => a - b);
    setMetrics((m) => ({
      ...m,
      latenciesMs: latenciesRef.current,
      p50Ms: percentile(sorted, 50),
      p99Ms: percentile(sorted, 99),
      clockOffsetMs: Math.round(clockOffsetRef.current),
    }));
  }, []);

  const announceBall = useCallback((ball: BallMessage) => {
    if (ball.wicket) {
      setAnnouncement(
        `Wicket! ${ball.wicket.playerOut} out ${ball.wicket.type.replace("_", " ")}. Score ${ball.score.runs} for ${ball.score.wickets}.`
      );
    } else if (ball.runsBat === 6) {
      setAnnouncement(`Six by ${ball.striker}! Score ${ball.score.runs} for ${ball.score.wickets}.`);
    } else if (ball.runsBat === 4) {
      setAnnouncement(`Four by ${ball.striker}! Score ${ball.score.runs} for ${ball.score.wickets}.`);
    } else if (ball.legal && ball.score.overs.endsWith(".0")) {
      setAnnouncement(`End of over ${ball.over}. Score ${ball.score.runs} for ${ball.score.wickets}.`);
    }
  }, []);

  const ingestBall = useCallback(
    (ball: BallMessage, isReplay = false) => {
      if (seenSeqRef.current.has(ball.seq)) {
        dupesRef.current += 1;
        setMetrics((m) => ({ ...m, duplicatesDropped: dupesRef.current }));
        return;
      }

      // Detect seq gap and repair via REST
      if (lastSeqRef.current > 0 && ball.seq > lastSeqRef.current + 1 && !isReplay) {
        const missingFrom = lastSeqRef.current;
        gapsDetectedRef.current += ball.seq - missingFrom - 1;
        setMetrics((m) => ({ ...m, gapsDetected: gapsDetectedRef.current }));
        void api.getBalls(missingFrom, matchId).then((res) => {
          let repaired = 0;
          for (const mb of res.balls) {
            if (!seenSeqRef.current.has(mb.seq)) {
              seenSeqRef.current.add(mb.seq);
              repaired += 1;
            }
          }
          if (repaired > 0) {
            gapsRepairedRef.current += repaired;
            setBalls((prev) => {
              const map = new Map<number, BallMessage>();
              for (const b of prev) map.set(b.seq, b);
              for (const b of res.balls) map.set(b.seq, b);
              return [...map.values()].sort((a, b) => b.seq - a.seq).slice(0, 180);
            });
            setMetrics((m) => ({ ...m, gapsRepaired: gapsRepairedRef.current }));
          }
        }).catch(() => {});
      }

      seenSeqRef.current.add(ball.seq);
      lastSeqRef.current = Math.max(lastSeqRef.current, ball.seq);
      if (isReplay) {
        missedBufferRef.current.push(ball);
      } else {
        pushLatency(ball.ts);
        announceBall(ball);
      }

      setBalls((prev) => {
        const next = [ball, ...prev.filter((b) => b.seq !== ball.seq)];
        next.sort((a, b) => b.seq - a.seq);
        return next.slice(0, 180);
      });

      setSnapshot((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          lastSeq: Math.max(prev.lastSeq, ball.seq),
          score: ball.score,
          lastSixBalls: [...prev.lastSixBalls.filter((b) => b.seq !== ball.seq), ball]
            .sort((a, b) => a.seq - b.seq)
            .slice(-6),
        };
      });

      setMetrics((m) => ({ ...m, latestSeq: lastSeqRef.current }));

      // Refresh full rich snapshot occasionally (every legal over end or wicket)
      if (!isReplay && (ball.wicket || (ball.legal && ball.score.overs.endsWith(".0")))) {
        void api.getState(matchId).then((r) => setSnapshot(r.state)).catch(() => {});
      }
    },
    [announceBall, matchId, pushLatency]
  );

  const connect = useCallback(
    (useCursor = false) => {
      if (cutRef.current) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setStatus("offline");
        return;
      }

      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      const cursor = useCursor && lastSeqRef.current > 0 ? lastSeqRef.current : null;
      isReconnectingWithCursorRef.current = cursor !== null;
      missedBufferRef.current = [];
      setStatus(cursor !== null ? "reconnecting" : "connecting");

      const qs = cursor !== null ? `matchId=${matchId}&since=${cursor}` : `matchId=${matchId}`;
      const ws = new WebSocket(`${WS_BASE}?${qs}`);
      wsRef.current = ws;

      ws.onopen = () => {
        retryCountRef.current = 0;
        setStatus("live");
        // Immediate ping to estimate clock offset
        ws.send(JSON.stringify({ type: "ping", ts: Date.now() }));
        if (cursor !== null) {
          // After short grace window for replayed frames, summarize catch-me-up
          setTimeout(() => {
            if (missedBufferRef.current.length > 0) {
              const missed = missedBufferRef.current;
              setCatchMeUp(computeCatchMeUp(missed));
              setMetrics((m) => ({ ...m, lastReplayCount: missed.length }));
            }
            isReconnectingWithCursorRef.current = false;
          }, 600);
        }
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string) as WsMessage;
          switch (msg.type) {
            case "state":
              setSnapshot(msg.state);
              lastSeqRef.current = Math.max(lastSeqRef.current, msg.state.lastSeq);
              setMetrics((m) => ({
                ...m,
                connectedFans: msg.state.connectedFans ?? m.connectedFans,
                latestSeq: lastSeqRef.current,
              }));
              break;
            case "reset":
              setSnapshot(msg.state);
              seenSeqRef.current.clear();
              lastSeqRef.current = msg.state.lastSeq;
              setBalls([]);
              setMetrics((m) => ({
                ...m,
                connectedFans: msg.state.connectedFans ?? m.connectedFans,
                latestSeq: lastSeqRef.current,
              }));
              break;
            case "ball":
              ingestBall(msg, isReconnectingWithCursorRef.current);
              break;
            case "commentary":
              setCommentary((prev) => ({
                ...prev,
                [msg.seq]: { seq: msg.seq, text: msg.text, source: msg.source, ts: msg.ts },
              }));
              break;
            case "chat":
              setChatMessages((prev) =>
                prev.some((c) => c.id === msg.id) ? prev : [...prev.slice(-99), msg]
              );
              break;
            case "leaderboard":
              setLeaderboard(msg.leaderboard);
              break;
            case "pong": {
              const rtt = Date.now() - msg.ts;
              const estimatedServerNow = msg.serverTs + rtt / 2;
              clockOffsetRef.current = estimatedServerNow - Date.now();
              setMetrics((m) => ({ ...m, clockOffsetMs: Math.round(clockOffsetRef.current) }));
              break;
            }
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (cutRef.current) return;
        setStatus(navigator.onLine ? "reconnecting" : "offline");
        const exp = Math.min(10_000, 500 * Math.pow(2, retryCountRef.current));
        const jitter = Math.random() * 400;
        retryCountRef.current += 1;
        retryTimerRef.current = setTimeout(() => connect(true), exp + jitter);
      };

      ws.onerror = () => {
        // onclose handles retry
      };
    },
    [ingestBall, matchId]
  );

  // Initial HTTP hydration + WS connect
  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      try {
        const [st, bl, ch, cm, lb] = await Promise.all([
          api.getState(matchId),
          api.getBalls(0, matchId),
          api.getChat(matchId),
          api.getCommentary(matchId),
          api.getLeaderboard(null, matchId),
        ]);
        if (cancelled) return;
        setSnapshot(st.state);
        const recent = bl.balls.slice(-180);
        for (const b of recent) seenSeqRef.current.add(b.seq);
        if (recent.length > 0) {
          lastSeqRef.current = recent[recent.length - 1].seq;
        } else {
          lastSeqRef.current = st.state.lastSeq;
        }
        setBalls([...recent].reverse());
        setChatMessages(ch.messages);
        const cmap: Record<number, CommentaryItem> = {};
        for (const c of cm.commentary) {
          cmap[c.seq] = { seq: c.seq, text: c.text, source: c.source, ts: c.ts };
        }
        setCommentary(cmap);
        setLeaderboard(lb.leaderboard);
        setMetrics((m) => ({
          ...m,
          connectedFans: st.state.connectedFans ?? 0,
          latestSeq: lastSeqRef.current,
        }));
      } catch {
        // WS reconnect handles offline recovery
      }
      if (!cancelled) connect(true);
    }

    void hydrate();

    const pingInterval = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "ping", ts: Date.now() }));
      }
    }, 15_000);

    const onVisibility = () => {
      if (document.visibilityState === "visible" && !cutRef.current) {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          connect(true);
        }
      }
    };
    const onOnline = () => {
      if (!cutRef.current) connect(true);
    };
    const onOffline = () => setStatus("offline");

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      cancelled = true;
      clearInterval(pingInterval);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      wsRef.current?.close();
    };
  }, [connect, matchId]);

  // "Cut my network for 10 s" proof simulator
  const cutNetworkFor10s = useCallback(() => {
    if (cutRef.current) return;
    cutRef.current = true;
    setCatchMeUp(null);
    setStatus("simulated_cut");
    setCutCountdown(10);
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    wsRef.current?.close();

    let remaining = 10;
    const iv = setInterval(() => {
      remaining -= 1;
      setCutCountdown(remaining);
      if (remaining <= 0) {
        clearInterval(iv);
        cutRef.current = false;
        connect(true);
      }
    }, 1000);
  }, [connect]);

  const dismissCatchMeUp = useCallback(() => setCatchMeUp(null), []);

  return {
    status,
    snapshot,
    balls,
    commentary,
    chatMessages,
    leaderboard,
    announcement,
    catchMeUp,
    dismissCatchMeUp,
    metrics,
    cutCountdown,
    cutNetworkFor10s,
    setLeaderboard,
  };
}
