import test from "node:test";
import assert from "node:assert/strict";
import {
  applyDelivery,
  computeCatchMeUp,
  computeRunRate,
  createNewGame,
  formatOvers,
  getOpenOver,
  runsToBucket,
  scorePrediction,
  answerFromBalls,
} from "../src/index.js";

test("formatOvers displays completed.balls", () => {
  assert.equal(formatOvers(0), "0.0");
  assert.equal(formatOvers(5), "0.5");
  assert.equal(formatOvers(6), "1.0");
  assert.equal(formatOvers(40), "6.4");
  assert.equal(formatOvers(120), "20.0");
});

test("computeRunRate handles zero legal balls and rounds to 2 decimals", () => {
  assert.equal(computeRunRate(0, 0), 0);
  assert.equal(computeRunRate(10, 0), 0);
  assert.equal(computeRunRate(61, 40), 9.15);
  assert.equal(computeRunRate(6, 6), 6);
});

test("wides and no-balls are not legal balls and are rebowled", () => {
  const s0 = createNewGame("demo", 1);
  const r1 = applyDelivery(s0, { runsBat: 0, extraType: "wide", extraRuns: 1, wicket: null }, 1, 1000);
  assert.equal(r1.ball.legal, false);
  assert.equal(r1.nextState.legalBalls, 0);
  assert.equal(r1.nextState.runs, 1);
  assert.equal(formatOvers(r1.nextState.legalBalls), "0.0");
  assert.equal(r1.nextState.batters[s0.striker].balls, 0);

  const r2 = applyDelivery(
    r1.nextState,
    { runsBat: 2, extraType: "noball", extraRuns: 1, wicket: null },
    2,
    2000
  );
  assert.equal(r2.ball.legal, false);
  assert.equal(r2.nextState.legalBalls, 0);
  assert.equal(r2.nextState.runs, 4);
  assert.equal(r2.nextState.freeHit, true);
  assert.equal(r2.nextState.batters[s0.striker].runs, 2);
  assert.equal(r2.nextState.batters[s0.striker].balls, 1);
});

test("byes and leg byes are not charged to the bowler", () => {
  const s0 = createNewGame("demo", 1);
  const r1 = applyDelivery(s0, { runsBat: 0, extraType: "bye", extraRuns: 2, wicket: null }, 1, 1000);
  assert.equal(r1.nextState.runs, 2);
  assert.equal(r1.nextState.bowlers[s0.bowler].runsConceded, 0);

  const r2 = applyDelivery(
    r1.nextState,
    { runsBat: 0, extraType: "legbye", extraRuns: 1, wicket: null },
    2,
    2000
  );
  assert.equal(r2.nextState.runs, 3);
  assert.equal(r2.nextState.bowlers[s0.bowler].runsConceded, 0);
  // Odd leg bye swaps strike
  assert.equal(r2.nextState.striker, s0.nonStriker);
});

test("run-outs are not credited as bowler wickets", () => {
  const s0 = createNewGame("demo", 1);
  const r1 = applyDelivery(
    s0,
    {
      runsBat: 0,
      extraType: null,
      extraRuns: 0,
      wicket: { type: "run_out", playerOut: s0.striker, fielder: "Aarav Gill" },
    },
    1,
    1000
  );
  assert.equal(r1.nextState.wickets, 1);
  assert.equal(r1.nextState.bowlers[s0.bowler].wickets, 0);
});

test("free hit after no-ball prevents bowled/caught wickets, allows run_out", () => {
  const s0 = createNewGame("demo", 1);
  const nb = applyDelivery(s0, { runsBat: 0, extraType: "noball", extraRuns: 1, wicket: null }, 1, 1000);
  assert.equal(nb.nextState.freeHit, true);

  const caught = applyDelivery(
    nb.nextState,
    { runsBat: 0, extraType: null, extraRuns: 0, wicket: { type: "bowled", playerOut: nb.nextState.striker } },
    2,
    2000
  );
  assert.equal(caught.ball.wicket, null);
  assert.equal(caught.nextState.wickets, 0);
  assert.equal(caught.nextState.freeHit, false);

  const nb2 = applyDelivery(caught.nextState, { runsBat: 0, extraType: "noball", extraRuns: 1, wicket: null }, 3, 3000);
  const runOut = applyDelivery(
    nb2.nextState,
    { runsBat: 0, extraType: null, extraRuns: 0, wicket: { type: "run_out", playerOut: nb2.nextState.striker } },
    4,
    4000
  );
  assert.equal(runOut.ball.wicket?.type, "run_out");
  assert.equal(runOut.nextState.wickets, 1);
});

test("strike swaps on odd runs and at over end", () => {
  let s = createNewGame("demo", 1);
  const opener1 = s.striker;
  const opener2 = s.nonStriker;

  // 1 run swaps strike
  s = applyDelivery(s, { runsBat: 1, extraType: null, extraRuns: 0, wicket: null }, 1, 1000).nextState;
  assert.equal(s.striker, opener2);
  // 5 more dot balls complete the over and swap strike back
  for (let i = 2; i <= 6; i++) {
    s = applyDelivery(s, { runsBat: 0, extraType: null, extraRuns: 0, wicket: null }, i, i * 1000).nextState;
  }
  assert.equal(s.legalBalls, 6);
  assert.equal(s.striker, opener1);
});

test("innings ends at 10 wickets and transitions to innings 2", () => {
  let s = createNewGame("demo", 1);
  for (let i = 1; i <= 10; i++) {
    const res = applyDelivery(
      s,
      { runsBat: 0, extraType: null, extraRuns: 0, wicket: { type: "bowled", playerOut: s.striker } },
      i,
      i * 1000
    );
    s = res.nextState;
    if (i === 10) {
      assert.equal(res.inningsEnded, true);
      assert.equal(s.innings, 2);
      assert.equal(s.target, 1);
    }
  }
});

test("innings 2 ends when target is passed and starts next game", () => {
  let s = createNewGame("demo", 1);
  // Get 10 wickets quickly -> target 1
  for (let i = 1; i <= 10; i++) {
    s = applyDelivery(
      s,
      { runsBat: 0, extraType: null, extraRuns: 0, wicket: { type: "bowled", playerOut: s.striker } },
      i,
      i * 1000
    ).nextState;
  }
  const win = applyDelivery(s, { runsBat: 4, extraType: null, extraRuns: 0, wicket: null }, 11, 11000);
  assert.equal(win.gameEnded, true);
  assert.equal(win.nextState.gameNo, 2);
  assert.equal(win.nextState.innings, 1);
});

test("prediction bucket edge values 5/6/10/11 and scoring", () => {
  assert.equal(runsToBucket(0), "0-5");
  assert.equal(runsToBucket(5), "0-5");
  assert.equal(runsToBucket(6), "6-10");
  assert.equal(runsToBucket(10), "6-10");
  assert.equal(runsToBucket(11), "11+");
  assert.equal(runsToBucket(36), "11+");

  assert.deepEqual(scorePrediction("0-5", 5), { points: 10, actualBucket: "0-5", exact: true });
  assert.deepEqual(scorePrediction("0-5", 6), { points: 3, actualBucket: "6-10", exact: false });
  assert.deepEqual(scorePrediction("0-5", 11), { points: 0, actualBucket: "11+", exact: false });
  assert.deepEqual(scorePrediction("6-10", 10), { points: 10, actualBucket: "6-10", exact: true });
  assert.deepEqual(scorePrediction("11+", 8), { points: 3, actualBucket: "6-10", exact: false });
  assert.deepEqual(scorePrediction("11+", 2), { points: 0, actualBucket: "0-5", exact: false });
});

test("getOpenOver handles over 20 -> innings 2 over 1 -> next game", () => {
  const s = createNewGame("demo", 1);
  assert.deepEqual(getOpenOver(s), { gameNo: 1, innings: 1, over: 2, ballsUntilLock: 6 });

  s.legalBalls = 19 * 6 + 2; // in over 20
  assert.deepEqual(getOpenOver(s), { gameNo: 1, innings: 2, over: 1, ballsUntilLock: 4 });

  s.innings = 2;
  assert.deepEqual(getOpenOver(s), { gameNo: 2, innings: 1, over: 1, ballsUntilLock: 4 });
});

test("catch me up and answerFromBalls produce receipts", () => {
  let s = createNewGame("demo", 1);
  const balls = [];
  for (let i = 1; i <= 3; i++) {
    const res = applyDelivery(s, { runsBat: i === 1 ? 4 : 1, extraType: null, extraRuns: 0, wicket: null }, i, i * 1000);
    balls.push(res.ball);
    s = res.nextState;
  }
  const cmu = computeCatchMeUp(balls);
  assert.equal(cmu.balls, 3);
  assert.equal(cmu.runs, 6);
  assert.equal(cmu.wickets, 0);

  const ans = answerFromBalls(balls, { tool: "score" }, s.teams, null);
  assert.ok(ans.answer.includes("6/0"));
  assert.equal(ans.asOfSeq, 3);
  assert.deepEqual(ans.evidence, [3]);
});
