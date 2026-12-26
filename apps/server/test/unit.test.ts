import test from "node:test";
import assert from "node:assert/strict";
import { SlidingWindowRateLimiter } from "../src/ratelimit.js";
import { checkBlocklist } from "../src/moderation.js";
import { commentaryFactHash, templateCommentary, validateCommentary } from "../src/ai.js";
import type { BallMessage } from "@krikbuzz/schema";

const sampleBall: BallMessage = {
  type: "ball",
  matchId: "demo",
  seq: 42,
  gameNo: 1,
  innings: 1,
  over: 3,
  ball: 4,
  legal: true,
  striker: "Arjun Nair",
  nonStriker: "Kabir Menon",
  bowler: "Farhan Qureshi",
  runsBat: 4,
  extraType: null,
  extraRuns: 0,
  wicket: null,
  score: { runs: 28, wickets: 1, overs: "2.4", runRate: 10.5 },
  ts: Date.now(),
};

test("sliding window rate limiter enforces 5 per 10s and counts rejected attempts", () => {
  const rl = new SlidingWindowRateLimiter(5, 10_000, true);
  for (let i = 0; i < 5; i++) {
    assert.equal(rl.allow("u1", 1000 + i * 100).allowed, true);
  }
  // 6th call is rejected and counted
  assert.equal(rl.allow("u1", 2000).allowed, false);
  // Even at 11.1s (after the first 5 expired at 11.0..11.4), wait — 11000+400=11400
  // At 11500 the 6th rejected attempt from t=2000 is still in window, so only 4 remain available
  assert.equal(rl.allow("u1", 11500).allowed, true);
  assert.equal(rl.allow("u1", 11500).allowed, true);
  assert.equal(rl.allow("u1", 11500).allowed, true);
  assert.equal(rl.allow("u1", 11500).allowed, true);
  assert.equal(rl.allow("u1", 11500).allowed, false);
});

test("moderation catches English, Hindi, Tamil and obfuscated profanity", () => {
  assert.equal(checkBlocklist("fuck you")?.allow, false);
  assert.equal(checkBlocklist("f u c k")?.allow, false);
  assert.equal(checkBlocklist("fuuuuuck")?.allow, false);
  assert.equal(checkBlocklist("sh1t")?.allow, false);
  assert.equal(checkBlocklist("bhenchod")?.allow, false);
  assert.equal(checkBlocklist("मादरचोद")?.allow, false);
  assert.equal(checkBlocklist("thevdiya")?.allow, false);
  assert.equal(checkBlocklist("புண்டை")?.allow, false);
});

test("moderation allows normal cricket banter", () => {
  assert.equal(checkBlocklist("He murdered that bowling!"), null);
  assert.equal(checkBlocklist("What a deadly yorker, killed the chase"), null);
  assert.equal(checkBlocklist("SIX! Crushed into the stands"), null);
  assert.equal(checkBlocklist("Great match so far, come on Coastal Strikers!"), null);
});

test("AI commentary validator rejects unknown numbers, unknown names, milestones, >160 chars", () => {
  assert.equal(validateCommentary(templateCommentary(sampleBall), sampleBall).ok, true);
  assert.equal(validateCommentary("Arjun Nair smashes Farhan Qureshi for 4!", sampleBall).ok, true);

  // Unknown number (e.g. team total 28 or hallucinated 150)
  assert.equal(validateCommentary("Arjun Nair hits 4 to bring up 150!", sampleBall).ok, false);
  // Unknown spelled-out number word
  assert.equal(validateCommentary("Arjun Nair smashes twelve runs off Farhan Qureshi!", sampleBall).ok, false);
  // Milestone claim
  assert.equal(validateCommentary("What a historic century from Arjun Nair!", sampleBall).ok, false);
  // Unknown player name
  assert.equal(validateCommentary("Virat Kohli drives for 4!", sampleBall).ok, false);
  // Too long
  assert.equal(validateCommentary("A".repeat(165), sampleBall).ok, false);
});

test("commentary fact hash is stable for identical outcomes", () => {
  const b2 = { ...sampleBall, seq: 99, striker: "Other Batter" };
  assert.equal(commentaryFactHash(sampleBall), commentaryFactHash(b2));
  const b3 = { ...sampleBall, runsBat: 6 };
  assert.notEqual(commentaryFactHash(sampleBall), commentaryFactHash(b3));
});
