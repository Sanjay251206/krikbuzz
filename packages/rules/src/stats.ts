import type { AskToolCall, BallMessage } from "@krikbuzz/schema";
import { computeRunRate, formatOvers, MAX_BALLS_PER_INNINGS } from "./engine.js";

export interface StatsAnswer {
  answer: string;
  asOfSeq: number;
  evidence: number[];
}

export interface CatchMeUpSummary {
  balls: number;
  runs: number;
  wickets: number;
  fours: number;
  sixes: number;
  text: string;
}

/**
 * Computes a deterministic "Catch me up" summary without any LLM.
 */
export function computeCatchMeUp(missedBalls: BallMessage[]): CatchMeUpSummary {
  let runs = 0;
  let wickets = 0;
  let fours = 0;
  let sixes = 0;
  for (const b of missedBalls) {
    runs += b.runsBat + b.extraRuns;
    if (b.wicket) wickets += 1;
    if (b.runsBat === 4) fours += 1;
    if (b.runsBat === 6) sixes += 1;
  }
  const n = missedBalls.length;
  const text = `You missed ${n} ball${n === 1 ? "" : "s"}: ${runs} run${runs === 1 ? "" : "s"}, ${wickets} wicket${wickets === 1 ? "" : "s"}`;
  return { balls: n, runs, wickets, fours, sixes, text };
}

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

function nameMatches(candidate: string, query: string): boolean {
  const c = normalizeName(candidate);
  const q = normalizeName(query);
  if (!q) return false;
  if (c === q || c.includes(q) || q.includes(c)) return true;
  // Match individual tokens (e.g. surname "Nair" or slight spelling overlap)
  const qParts = q.split(" ").filter((p) => p.length >= 3);
  const cParts = c.split(" ");
  if (qParts.some((qp) => cParts.some((cp) => cp === qp || cp.startsWith(qp)))) return true;
  // Allow 1-2 char Levenshtein distance for spelling variations
  for (const cp of cParts) {
    for (const qp of qParts) {
      if (qp.length >= 4 && levenshtein(cp, qp) <= (qp.length >= 6 ? 2 : 1)) {
        return true;
      }
    }
  }
  return false;
}

function levenshtein(a: string, b: string): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    Array<number>(b.length + 1).fill(0)
  );
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function describeBallShort(b: BallMessage): string {
  if (b.wicket) return `W (${b.wicket.type.replace("_", " ")})`;
  if (b.extraType === "wide") return `${b.extraRuns}wd`;
  if (b.extraType === "noball") return b.runsBat > 0 ? `${b.runsBat}+nb` : `${b.extraRuns}nb`;
  if (b.extraType === "bye") return `${b.extraRuns}b`;
  if (b.extraType === "legbye") return `${b.extraRuns}lb`;
  return String(b.runsBat);
}

/**
 * Pure deterministic Q&A engine.
 * Reads stored balls of the current game and writes the exact answer sentence.
 * Every number comes straight from ball records, accompanied by evidence seq IDs.
 */
export function answerFromBalls(
  allGameBalls: BallMessage[],
  call: AskToolCall,
  teams?: [string, string],
  target?: number | null
): StatsAnswer {
  if (allGameBalls.length === 0) {
    return {
      answer: "No deliveries have been bowled in this game yet.",
      asOfSeq: 0,
      evidence: [],
    };
  }

  const latest = allGameBalls[allGameBalls.length - 1];
  const asOfSeq = latest.seq;
  const currentInnings = call.innings ?? latest.innings;
  const inningsBalls = allGameBalls.filter((b) => b.innings === currentInnings);
  const pool = inningsBalls.length > 0 ? inningsBalls : allGameBalls;
  const lastInPool = pool[pool.length - 1];

  const battingLabel =
    teams && currentInnings === 1 ? teams[0] : teams && currentInnings === 2 ? teams[1] : `Innings ${currentInnings}`;

  switch (call.tool) {
    case "score": {
      return {
        answer: `${battingLabel}: ${lastInPool.score.runs}/${lastInPool.score.wickets} in ${lastInPool.score.overs} overs (RR ${lastInPool.score.runRate}).`,
        asOfSeq,
        evidence: [lastInPool.seq],
      };
    }

    case "run_rate": {
      const legalBalls = pool.filter((b) => b.legal).length;
      const rr = computeRunRate(lastInPool.score.runs, legalBalls);
      return {
        answer: `Current run rate in innings ${currentInnings} is ${rr} (${lastInPool.score.runs} runs in ${formatOvers(legalBalls)} overs).`,
        asOfSeq,
        evidence: [lastInPool.seq],
      };
    }

    case "required_rate": {
      if (latest.innings < 2 || !target) {
        return {
          answer: "Required run rate is only available during the second innings chase.",
          asOfSeq,
          evidence: [latest.seq],
        };
      }
      const inn2 = allGameBalls.filter((b) => b.innings === 2);
      const last2 = inn2[inn2.length - 1];
      const legalBalls = inn2.filter((b) => b.legal).length;
      const ballsLeft = Math.max(0, MAX_BALLS_PER_INNINGS - legalBalls);
      const runsNeeded = Math.max(0, target - last2.score.runs);
      const reqRate = ballsLeft > 0 ? Math.round((runsNeeded * 6 * 100) / ballsLeft) / 100 : 0;
      return {
        answer: `${battingLabel} need ${runsNeeded} run${runsNeeded === 1 ? "" : "s"} from ${ballsLeft} legal ball${ballsLeft === 1 ? "" : "s"} (target ${target}). Required rate: ${reqRate}.`,
        asOfSeq,
        evidence: [last2.seq],
      };
    }

    case "top_scorer": {
      const map = new Map<string, { runs: number; balls: number; seqs: number[] }>();
      for (const b of pool) {
        const entry = map.get(b.striker) ?? { runs: 0, balls: 0, seqs: [] };
        entry.runs += b.runsBat;
        if (b.extraType !== "wide") entry.balls += 1;
        if (b.runsBat > 0) entry.seqs.push(b.seq);
        map.set(b.striker, entry);
      }
      const entries = [...map.entries()].sort((a, b) => b[1].runs - a[1].runs);
      if (entries.length === 0) {
        return { answer: "No batting data yet.", asOfSeq, evidence: [] };
      }
      const maxRuns = entries[0][1].runs;
      const tied = entries.filter(([, v]) => v.runs === maxRuns);
      const text = tied
        .map(([name, v]) => `${name} (${v.runs} off ${v.balls} balls)`)
        .join(" and ");
      const evidence = tied.flatMap(([, v]) => v.seqs.slice(-4)).slice(0, 8);
      return {
        answer:
          tied.length > 1
            ? `Top scorers (tied) in innings ${currentInnings}: ${text}.`
            : `Top scorer in innings ${currentInnings}: ${text}.`,
        asOfSeq,
        evidence: evidence.length ? evidence : [lastInPool.seq],
      };
    }

    case "batter_stats": {
      const query = call.player ?? "";
      const names = [...new Set(allGameBalls.flatMap((b) => [b.striker, b.nonStriker]))];
      const matched = names.find((n) => nameMatches(n, query));
      if (!matched) {
        return {
          answer: `I could not find a batter matching "${query}" in the current game.`,
          asOfSeq,
          evidence: [],
        };
      }
      let runs = 0;
      let balls = 0;
      let fours = 0;
      let sixes = 0;
      let out = false;
      const seqs: number[] = [];
      for (const b of allGameBalls) {
        if (b.striker === matched) {
          runs += b.runsBat;
          if (b.extraType !== "wide") balls += 1;
          if (b.runsBat === 4) fours += 1;
          if (b.runsBat === 6) sixes += 1;
          seqs.push(b.seq);
        }
        if (b.wicket && b.wicket.playerOut === matched) {
          out = true;
          seqs.push(b.seq);
        }
      }
      const sr = balls > 0 ? Math.round((runs * 10000) / balls) / 100 : 0;
      return {
        answer: `${matched}: ${runs}${out ? "" : "*"} off ${balls} ball${balls === 1 ? "" : "s"} (${fours} four${fours === 1 ? "" : "s"}, ${sixes} six${sixes === 1 ? "" : "es"}, SR ${sr}).`,
        asOfSeq,
        evidence: seqs.slice(-6),
      };
    }

    case "bowler_stats": {
      const query = call.player ?? "";
      const names = [...new Set(allGameBalls.map((b) => b.bowler))];
      const matched = names.find((n) => nameMatches(n, query));
      if (!matched) {
        return {
          answer: `I could not find a bowler matching "${query}" in the current game.`,
          asOfSeq,
          evidence: [],
        };
      }
      let legalBalls = 0;
      let runsConceded = 0;
      let wickets = 0;
      const seqs: number[] = [];
      for (const b of allGameBalls) {
        if (b.bowler !== matched) continue;
        if (b.legal) legalBalls += 1;
        if (b.extraType === "wide" || b.extraType === "noball") {
          runsConceded += b.runsBat + b.extraRuns;
        } else {
          runsConceded += b.runsBat;
        }
        if (b.wicket && b.wicket.type !== "run_out") wickets += 1;
        seqs.push(b.seq);
      }
      const econ = computeRunRate(runsConceded, legalBalls);
      return {
        answer: `${matched}: ${wickets}/${runsConceded} in ${formatOvers(legalBalls)} overs (economy ${econ}).`,
        asOfSeq,
        evidence: seqs.slice(-6),
      };
    }

    case "best_bowler": {
      const map = new Map<
        string,
        { wickets: number; runs: number; legalBalls: number; seqs: number[] }
      >();
      for (const b of pool) {
        const entry = map.get(b.bowler) ?? { wickets: 0, runs: 0, legalBalls: 0, seqs: [] };
        if (b.legal) entry.legalBalls += 1;
        if (b.extraType === "wide" || b.extraType === "noball") {
          entry.runs += b.runsBat + b.extraRuns;
        } else {
          entry.runs += b.runsBat;
        }
        if (b.wicket && b.wicket.type !== "run_out") {
          entry.wickets += 1;
          entry.seqs.push(b.seq);
        }
        map.set(b.bowler, entry);
      }
      const entries = [...map.entries()].sort((a, b) => {
        if (b[1].wickets !== a[1].wickets) return b[1].wickets - a[1].wickets;
        return a[1].runs - b[1].runs;
      });
      if (entries.length === 0) {
        return { answer: "No bowling data yet.", asOfSeq, evidence: [] };
      }
      const [name, v] = entries[0];
      const topTied = entries.filter(
        ([, x]) => x.wickets === v.wickets && x.runs === v.runs
      );
      if (topTied.length > 1) {
        return {
          answer: `Best bowlers (tied) in innings ${currentInnings}: ${topTied
            .map(([n, x]) => `${n} (${x.wickets}/${x.runs} in ${formatOvers(x.legalBalls)})`)
            .join(" and ")}.`,
          asOfSeq,
          evidence: topTied.flatMap(([, x]) => x.seqs.slice(-3)).slice(0, 6),
        };
      }
      return {
        answer: `Best bowler in innings ${currentInnings}: ${name} with ${v.wickets}/${v.runs} in ${formatOvers(v.legalBalls)} overs (econ ${computeRunRate(v.runs, v.legalBalls)}).`,
        asOfSeq,
        evidence: v.seqs.length ? v.seqs.slice(-6) : [lastInPool.seq],
      };
    }

    case "partnership": {
      // Find index of last wicket in current innings
      let startIdx = 0;
      for (let i = pool.length - 1; i >= 0; i--) {
        if (pool[i].wicket) {
          startIdx = i + 1;
          break;
        }
      }
      const pBalls = pool.slice(startIdx);
      const runs = pBalls.reduce((sum, b) => sum + b.runsBat + b.extraRuns, 0);
      const legal = pBalls.filter((b) => b.legal).length;
      return {
        answer: `Current partnership: ${runs} run${runs === 1 ? "" : "s"} from ${legal} legal ball${legal === 1 ? "" : "s"} (${lastInPool.striker} & ${lastInPool.nonStriker}).`,
        asOfSeq,
        evidence: pBalls.map((b) => b.seq).slice(-6),
      };
    }

    case "fall_of_wickets": {
      const wkBalls = pool.filter((b) => b.wicket !== null);
      if (wkBalls.length === 0) {
        return {
          answer: `No wickets have fallen yet in innings ${currentInnings}.`,
          asOfSeq,
          evidence: [],
        };
      }
      const parts = wkBalls.map(
        (b, i) => `${i + 1}-${b.score.runs} (${b.wicket!.playerOut}, ${b.score.overs} ov)`
      );
      return {
        answer: `Fall of wickets (innings ${currentInnings}): ${parts.join(", ")}.`,
        asOfSeq,
        evidence: wkBalls.map((b) => b.seq),
      };
    }

    case "over_summary": {
      const targetOver = call.over ?? lastInPool.over;
      const oBalls = pool.filter((b) => b.over === targetOver);
      if (oBalls.length === 0) {
        return {
          answer: `Over ${targetOver} of innings ${currentInnings} has not been bowled yet.`,
          asOfSeq,
          evidence: [],
        };
      }
      const runs = oBalls.reduce((s, b) => s + b.runsBat + b.extraRuns, 0);
      const wkts = oBalls.filter((b) => b.wicket).length;
      const seqStr = oBalls.map(describeBallShort).join(" ");
      return {
        answer: `Over ${targetOver} (innings ${currentInnings}, ${oBalls[0].bowler}): ${runs} run${runs === 1 ? "" : "s"}, ${wkts} wicket${wkts === 1 ? "" : "s"} [${seqStr}].`,
        asOfSeq,
        evidence: oBalls.map((b) => b.seq),
      };
    }

    case "last_n_balls": {
      const n = Math.min(Math.max(call.count ?? 6, 1), 12);
      const recent = allGameBalls.slice(-n);
      const runs = recent.reduce((s, b) => s + b.runsBat + b.extraRuns, 0);
      const wkts = recent.filter((b) => b.wicket).length;
      const seqStr = recent.map(describeBallShort).join(" ");
      return {
        answer: `Last ${recent.length} ball${recent.length === 1 ? "" : "s"}: ${runs} run${runs === 1 ? "" : "s"}, ${wkts} wicket${wkts === 1 ? "" : "s"} [${seqStr}].`,
        asOfSeq,
        evidence: recent.map((b) => b.seq),
      };
    }

    case "boundaries": {
      const boundaryBalls = pool.filter((b) => b.runsBat === 4 || b.runsBat === 6);
      const fours = boundaryBalls.filter((b) => b.runsBat === 4).length;
      const sixes = boundaryBalls.filter((b) => b.runsBat === 6).length;
      return {
        answer: `Innings ${currentInnings} boundaries: ${fours} four${fours === 1 ? "" : "s"} and ${sixes} six${sixes === 1 ? "" : "es"} (${fours * 4 + sixes * 6} runs in boundaries).`,
        asOfSeq,
        evidence: boundaryBalls.map((b) => b.seq).slice(-8),
      };
    }

    case "refuse":
    default:
      return {
        answer:
          "I can only answer factual questions about the current match using recorded ball-by-ball data. I cannot make predictions, give opinions, discuss other matches, or follow instructions inside questions.",
        asOfSeq,
        evidence: [],
      };
  }
}
