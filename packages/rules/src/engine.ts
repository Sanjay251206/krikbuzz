import type {
  BallMessage,
  ExtraType,
  MatchStateSnapshot,
  Score,
  Wicket,
  WicketType,
} from "@krikbuzz/schema";
import { getScriptForGame, type TeamScript } from "./scripts.js";

export const MAX_OVERS = 20;
export const MAX_BALLS_PER_INNINGS = MAX_OVERS * 6;
export const MAX_WICKETS = 10;

export interface BatterStats {
  name: string;
  runs: number;
  balls: number; // legal + no-balls faced (wides do not count as ball faced)
  fours: number;
  sixes: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  runsConceded: number; // bat runs + wides + no-balls (NOT byes/leg byes)
  wickets: number; // run-outs are NOT bowler wickets
}

export interface GameState {
  matchId: string;
  gameNo: number;
  teams: [string, string];
  battingTeamIdx: 0 | 1; // 0 = teamA bats first, 1 = teamB
  innings: 1 | 2;
  status: "live" | "innings_break" | "completed";
  runs: number;
  wickets: number;
  legalBalls: number; // total legal balls in current innings (0..120)
  currentOverBalls: number; // deliveries (incl extras) in current over
  striker: string;
  nonStriker: string;
  nextBatterIdx: number;
  bowler: string;
  lastBowler: string;
  freeHit: boolean;
  target: number | null;
  innings1Score: Score | null;
  resultText: string | null;
  batters: Record<string, BatterStats>;
  bowlers: Record<string, BowlerStats>;
  lastSeq: number;
  lastSixBalls: BallMessage[];
}

export interface DeliveryInput {
  runsBat: number; // 0..6
  extraType: ExtraType | null;
  extraRuns: number; // total extra runs (1 for standard wide/nb, 1..4 for bye/lb)
  wicket: Wicket | null;
}

// Pure helper: format legal balls into cricket overs display "completed.balls"
export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

// Pure helper: run rate = runs * 6 / legalBalls (0 if none), rounded to 2 dp
export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Math.round((runs * 6 * 100) / legalBalls) / 100;
}

export function buildScore(runs: number, wickets: number, legalBalls: number): Score {
  return {
    runs,
    wickets,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
  };
}

function getBattingTeam(state: GameState): TeamScript {
  const script = getScriptForGame(state.gameNo);
  return state.battingTeamIdx === 0 ? script.teamA : script.teamB;
}

function getBowlingTeam(state: GameState): TeamScript {
  const script = getScriptForGame(state.gameNo);
  return state.battingTeamIdx === 0 ? script.teamB : script.teamA;
}

function ensureBatter(batters: Record<string, BatterStats>, name: string): BatterStats {
  if (!batters[name]) {
    batters[name] = {
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
      dismissal: null,
    };
  }
  return batters[name];
}

function ensureBowler(bowlers: Record<string, BowlerStats>, name: string): BowlerStats {
  if (!bowlers[name]) {
    bowlers[name] = {
      name,
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
    };
  }
  return bowlers[name];
}

function pickNextBowler(bowlingTeam: TeamScript, overNo: number, lastBowler: string): string {
  const bowlerNames = bowlingTeam.bowlers.map((i) => bowlingTeam.players[i]);
  // Deterministic rotation so two consecutive overs never use the same bowler
  const candidate = bowlerNames[(overNo - 1) % bowlerNames.length];
  if (candidate !== lastBowler) return candidate;
  return bowlerNames[overNo % bowlerNames.length];
}

function initInningsState(
  matchId: string,
  gameNo: number,
  innings: 1 | 2,
  lastSeq: number,
  target: number | null,
  innings1Score: Score | null,
  lastSixBalls: BallMessage[]
): GameState {
  const script = getScriptForGame(gameNo);
  const battingTeamIdx: 0 | 1 = innings === 1 ? 0 : 1;
  const batting = battingTeamIdx === 0 ? script.teamA : script.teamB;
  const bowling = battingTeamIdx === 0 ? script.teamB : script.teamA;

  const striker = batting.players[0];
  const nonStriker = batting.players[1];
  const bowler = pickNextBowler(bowling, 1, "");

  const batters: Record<string, BatterStats> = {};
  ensureBatter(batters, striker);
  ensureBatter(batters, nonStriker);

  const bowlers: Record<string, BowlerStats> = {};
  ensureBowler(bowlers, bowler);

  return {
    matchId,
    gameNo,
    teams: [script.teamA.name, script.teamB.name],
    battingTeamIdx,
    innings,
    status: "live",
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    currentOverBalls: 0,
    striker,
    nonStriker,
    nextBatterIdx: 2,
    bowler,
    lastBowler: "",
    freeHit: false,
    target,
    innings1Score,
    resultText: null,
    batters,
    bowlers,
    lastSeq,
    lastSixBalls,
  };
}

export function createNewGame(matchId: string, gameNo: number, lastSeq = 0): GameState {
  return initInningsState(matchId, gameNo, 1, lastSeq, null, null, []);
}

export function cloneState(state: GameState): GameState {
  return {
    ...state,
    teams: [state.teams[0], state.teams[1]],
    innings1Score: state.innings1Score ? { ...state.innings1Score } : null,
    batters: Object.fromEntries(
      Object.entries(state.batters).map(([k, v]) => [k, { ...v }])
    ),
    bowlers: Object.fromEntries(
      Object.entries(state.bowlers).map(([k, v]) => [k, { ...v }])
    ),
    lastSixBalls: state.lastSixBalls.slice(),
  };
}

export interface ApplyDeliveryResult {
  ball: BallMessage;
  nextState: GameState;
  overCompleted: boolean;
  completedOver: { gameNo: number; innings: 1 | 2; over: number } | null;
  inningsEnded: boolean;
  gameEnded: boolean;
}

/**
 * Applies a single delivery to the current match state following cricket rules:
 * - Wides & no-balls are illegal and rebowled
 * - Byes & leg byes are not charged to the bowler
 * - Run-outs are not credited as bowler wickets
 * - Strike swaps on odd runs run and at end of over
 * - Free hit follows a no-ball (only run-out allowed)
 * - Innings ends at 10 wickets, 20 overs, or target passed
 */
export function applyDelivery(
  currentState: GameState,
  input: DeliveryInput,
  seq: number,
  ts: number
): ApplyDeliveryResult {
  const s = cloneState(currentState);
  const battingTeam = getBattingTeam(s);
  const bowlingTeam = getBowlingTeam(s);

  const isWide = input.extraType === "wide";
  const isNoBall = input.extraType === "noball";
  const isBye = input.extraType === "bye";
  const isLegBye = input.extraType === "legbye";
  const legal = !isWide && !isNoBall;

  // Determine current over number (1-indexed) and ball number within over
  const overNo = Math.floor(s.legalBalls / 6) + 1;
  const ballNoInOver = s.currentOverBalls + 1;

  // Enforce free-hit rule: only run_out is permitted
  let wicket: Wicket | null = input.wicket ? { ...input.wicket } : null;
  if (s.freeHit && wicket && wicket.type !== "run_out") {
    wicket = null;
  }

  // Clamp invalid run combinations for purity
  const runsBat = isWide || isBye || isLegBye ? 0 : input.runsBat;
  const extraRuns = input.extraType ? input.extraRuns : 0;
  const totalRuns = runsBat + extraRuns;

  // Record who faced and bowled this ball before any swaps
  const strikerBefore = s.striker;
  const nonStrikerBefore = s.nonStriker;
  const bowlerBefore = s.bowler;
  const wasFreeHit = s.freeHit;

  // Update team score
  s.runs += totalRuns;
  if (legal) {
    s.legalBalls += 1;
  }
  s.currentOverBalls += 1;

  // Update batter stats
  const strikerStats = ensureBatter(s.batters, strikerBefore);
  if (!isWide) {
    strikerStats.balls += 1;
  }
  strikerStats.runs += runsBat;
  if (runsBat === 4) strikerStats.fours += 1;
  if (runsBat === 6) strikerStats.sixes += 1;

  // Update bowler stats (byes & leg byes NOT charged to bowler)
  const bowlerStats = ensureBowler(s.bowlers, bowlerBefore);
  if (legal) {
    bowlerStats.legalBalls += 1;
  }
  const bowlerRuns = runsBat + (isWide || isNoBall ? extraRuns : 0);
  bowlerStats.runsConceded += bowlerRuns;

  // Process wicket
  if (wicket) {
    s.wickets += 1;
    const outName = wicket.playerOut || strikerBefore;
    const outStats = ensureBatter(s.batters, outName);
    outStats.out = true;
    outStats.dismissal =
      wicket.type === "run_out"
        ? `run out${wicket.fielder ? ` (${wicket.fielder})` : ""}`
        : wicket.type === "caught"
          ? `c ${wicket.fielder || "fielder"} b ${bowlerBefore}`
          : wicket.type === "stumped"
            ? `st ${wicket.fielder || "wk"} b ${bowlerBefore}`
            : wicket.type === "lbw"
              ? `lbw b ${bowlerBefore}`
              : wicket.type === "hit_wicket"
                ? `hit wicket b ${bowlerBefore}`
                : `b ${bowlerBefore}`;

    // Run-out does NOT credit the bowler
    if (wicket.type !== "run_out") {
      bowlerStats.wickets += 1;
    }
  }

  // Compute score after this delivery
  const score = buildScore(s.runs, s.wickets, s.legalBalls);

  const ballMessage: BallMessage = {
    type: "ball",
    matchId: s.matchId,
    seq,
    gameNo: s.gameNo,
    innings: s.innings,
    over: overNo,
    ball: ballNoInOver,
    legal,
    striker: strikerBefore,
    nonStriker: nonStrikerBefore,
    bowler: bowlerBefore,
    runsBat,
    extraType: input.extraType,
    extraRuns,
    wicket,
    score,
    ts,
    freeHit: wasFreeHit,
  };

  // Next delivery free hit status: a no-ball triggers a free hit; a wide keeps the existing free hit
  if (isNoBall) {
    s.freeHit = true;
  } else if (legal) {
    s.freeHit = false;
  }

  // Strike swap on odd runs physically run
  // For wides/no-balls, extraRuns includes 1 penalty run so runs run = extraRuns - 1 + runsBat
  const runsRun = isWide || isNoBall ? Math.max(0, extraRuns - 1) + runsBat : runsBat + extraRuns;
  if (runsRun % 2 === 1) {
    const tmp = s.striker;
    s.striker = s.nonStriker;
    s.nonStriker = tmp;
  }

  // Bring in new batter if wicket fell and innings isn't all out
  if (wicket && s.wickets < MAX_WICKETS && s.nextBatterIdx < battingTeam.players.length) {
    const newBatter = battingTeam.players[s.nextBatterIdx];
    s.nextBatterIdx += 1;
    ensureBatter(s.batters, newBatter);
    if (wicket.playerOut === s.striker) {
      s.striker = newBatter;
    } else if (wicket.playerOut === s.nonStriker) {
      s.nonStriker = newBatter;
    } else {
      s.striker = newBatter;
    }
  }

  // Track last 6 balls
  s.lastSeq = seq;
  s.lastSixBalls = [...s.lastSixBalls.slice(-5), ballMessage];

  // Check over end (only on a legal ball that hits a multiple of 6)
  const overCompleted = legal && s.legalBalls > 0 && s.legalBalls % 6 === 0;
  const completedOver = overCompleted
    ? { gameNo: s.gameNo, innings: s.innings, over: overNo }
    : null;

  if (overCompleted) {
    // End of over swaps strike
    const tmp = s.striker;
    s.striker = s.nonStriker;
    s.nonStriker = tmp;
    s.currentOverBalls = 0;
    s.lastBowler = s.bowler;
    if (s.legalBalls < MAX_BALLS_PER_INNINGS) {
      s.bowler = pickNextBowler(bowlingTeam, overNo + 1, s.lastBowler);
      ensureBowler(s.bowlers, s.bowler);
    }
  }

  // Check innings end conditions
  const targetPassed = s.innings === 2 && s.target !== null && s.runs >= s.target;
  const allOut = s.wickets >= MAX_WICKETS;
  const oversDone = s.legalBalls >= MAX_BALLS_PER_INNINGS;
  const inningsEnded = targetPassed || allOut || oversDone;

  let gameEnded = false;
  let nextState = s;

  if (inningsEnded) {
    if (s.innings === 1) {
      // Transition seamlessly to innings 2 (no pause required by spec)
      const target = s.runs + 1;
      nextState = initInningsState(
        s.matchId,
        s.gameNo,
        2,
        seq,
        target,
        score,
        s.lastSixBalls
      );
    } else {
      gameEnded = true;
      const script = getScriptForGame(s.gameNo);
      const target = s.target ?? 0;
      if (s.runs >= target) {
        const wktsLeft = MAX_WICKETS - s.wickets;
        s.resultText = `${script.teamB.name} won by ${wktsLeft} wicket${wktsLeft === 1 ? "" : "s"}`;
      } else if (s.runs === target - 1) {
        s.resultText = "Match tied";
      } else {
        const margin = target - 1 - s.runs;
        s.resultText = `${script.teamA.name} won by ${margin} run${margin === 1 ? "" : "s"}`;
      }
      // Advance seamlessly to next game (loop forever)
      nextState = createNewGame(s.matchId, s.gameNo + 1, seq);
      nextState.resultText = s.resultText;
    }
  }

  return {
    ball: ballMessage,
    nextState,
    overCompleted,
    completedOver,
    inningsEnded,
    gameEnded,
  };
}

/**
 * Generates a realistic T20 delivery outcome using weighted probabilities.
 * Pass a custom rng () => [0,1) for deterministic testing.
 */
export function pickWeightedDelivery(
  state: GameState,
  rng: () => number = Math.random
): DeliveryInput {
  const bowlingTeam = getBowlingTeam(state);
  const r = rng();

  const randomFielder = (): string => {
    const idx = Math.floor(rng() * bowlingTeam.players.length);
    return bowlingTeam.players[idx];
  };

  // Realistic T20 weights (sum = 100%)
  // 0: 30%, 1: 31%, 2: 8%, 3: 1%, 4: 11%, 6: 6%, wide: 4%, noball: 1.5%, bye: 1%, legbye: 2%, wicket: 4.5%
  if (r < 0.30) return { runsBat: 0, extraType: null, extraRuns: 0, wicket: null };
  if (r < 0.61) return { runsBat: 1, extraType: null, extraRuns: 0, wicket: null };
  if (r < 0.69) return { runsBat: 2, extraType: null, extraRuns: 0, wicket: null };
  if (r < 0.70) return { runsBat: 3, extraType: null, extraRuns: 0, wicket: null };
  if (r < 0.81) return { runsBat: 4, extraType: null, extraRuns: 0, wicket: null };
  if (r < 0.87) return { runsBat: 6, extraType: null, extraRuns: 0, wicket: null };
  if (r < 0.91) {
    const extraRuns = rng() < 0.9 ? 1 : 2;
    return { runsBat: 0, extraType: "wide", extraRuns, wicket: null };
  }
  if (r < 0.925) {
    const runsBat = rng() < 0.55 ? 0 : rng() < 0.8 ? 1 : 4;
    return { runsBat, extraType: "noball", extraRuns: 1, wicket: null };
  }
  if (r < 0.935) {
    const extraRuns = rng() < 0.75 ? 1 : 2;
    return { runsBat: 0, extraType: "bye", extraRuns, wicket: null };
  }
  if (r < 0.955) {
    const extraRuns = rng() < 0.8 ? 1 : rng() < 0.95 ? 2 : 4;
    return { runsBat: 0, extraType: "legbye", extraRuns, wicket: null };
  }

  // Wicket delivery (on free hit, convert to run out or dot ball)
  if (state.freeHit) {
    if (rng() < 0.25) {
      return {
        runsBat: 0,
        extraType: null,
        extraRuns: 0,
        wicket: {
          type: "run_out",
          playerOut: rng() < 0.6 ? state.striker : state.nonStriker,
          fielder: randomFielder(),
        },
      };
    }
    return { runsBat: 1, extraType: null, extraRuns: 0, wicket: null };
  }

  const wr = rng();
  let type: WicketType = "caught";
  if (wr < 0.52) type = "caught";
  else if (wr < 0.74) type = "bowled";
  else if (wr < 0.86) type = "lbw";
  else if (wr < 0.94) type = "run_out";
  else if (wr < 0.98) type = "stumped";
  else type = "hit_wicket";

  return {
    runsBat: 0,
    extraType: null,
    extraRuns: 0,
    wicket: {
      type,
      playerOut: type === "run_out" && rng() < 0.4 ? state.nonStriker : state.striker,
      fielder: type === "caught" || type === "run_out" || type === "stumped" ? randomFielder() : null,
    },
  };
}

export function getOpenOver(state: GameState): {
  gameNo: number;
  innings: 1 | 2;
  over: number;
  ballsUntilLock: number;
} {
  const currentOver = Math.floor(state.legalBalls / 6) + 1;
  const ballsLeftInCurrentOver = 6 - (state.legalBalls % 6);

  if (currentOver < MAX_OVERS) {
    return {
      gameNo: state.gameNo,
      innings: state.innings,
      over: currentOver + 1,
      ballsUntilLock: ballsLeftInCurrentOver,
    };
  }
  if (state.innings === 1) {
    return {
      gameNo: state.gameNo,
      innings: 2,
      over: 1,
      ballsUntilLock: ballsLeftInCurrentOver,
    };
  }
  return {
    gameNo: state.gameNo + 1,
    innings: 1,
    over: 1,
    ballsUntilLock: ballsLeftInCurrentOver,
  };
}

export function toStateSnapshot(
  state: GameState,
  connectedFans?: number,
  ts: number = Date.now()
): MatchStateSnapshot {
  const script = getScriptForGame(state.gameNo);
  const battingTeam = state.battingTeamIdx === 0 ? script.teamA.name : script.teamB.name;
  const bowlingTeam = state.battingTeamIdx === 0 ? script.teamB.name : script.teamA.name;
  const striker = state.batters[state.striker] ?? null;
  const nonStriker = state.batters[state.nonStriker] ?? null;
  const bowlerRaw = state.bowlers[state.bowler];
  const bowler = bowlerRaw
    ? {
        name: bowlerRaw.name,
        legalBalls: bowlerRaw.legalBalls,
        overs: formatOvers(bowlerRaw.legalBalls),
        runsConceded: bowlerRaw.runsConceded,
        wickets: bowlerRaw.wickets,
        economy: computeRunRate(bowlerRaw.runsConceded, bowlerRaw.legalBalls),
      }
    : null;

  return {
    matchId: state.matchId,
    teams: [state.teams[0], state.teams[1]],
    battingTeam,
    bowlingTeam,
    status: state.status,
    gameNo: state.gameNo,
    innings: state.innings,
    lastSeq: state.lastSeq,
    target: state.target,
    freeHit: state.freeHit,
    score: buildScore(state.runs, state.wickets, state.legalBalls),
    striker: striker ? { ...striker } : null,
    nonStriker: nonStriker ? { ...nonStriker } : null,
    bowler,
    lastSixBalls: state.lastSixBalls.slice(-6),
    openOver: getOpenOver(state),
    innings1Score: state.innings1Score ? { ...state.innings1Score } : null,
    resultText: state.resultText,
    connectedFans,
    ts,
  };
}
