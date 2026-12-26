import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { createDatabase } from "../src/db/index.js";
import { buildApp } from "../src/server.js";

test("full contract and concurrency suite", async () => {
  const config = loadConfig({
    nodeEnv: "test",
    jwtSecret: "test-secret-key-at-least-32-chars-long-123456",
    useEmbeddedDb: true,
    databaseUrl: "",
    simulatorEnabled: false,
    adminEmail: "admin@test.local",
    adminPassword: "admin-password-123",
    demoFanEmail: "fan@test.local",
    demoFanPassword: "fan-password-123",
    aiCommentaryEnabled: false,
  });

  const db = await createDatabase(config);
  const ctx = await buildApp(db, config);

  try {
    // 1. Health
    const health = await ctx.app.inject({ method: "GET", url: "/api/health" });
    assert.equal(health.statusCode, 200);
    assert.deepEqual(health.json(), { status: "ok" });

    // 2. Auth signup ignores role escalation
    const signup = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { email: "newfan@test.local", password: "password123", name: "Alice", role: "admin" },
    });
    assert.equal(signup.statusCode, 201);
    const fanData = signup.json();
    assert.equal(fanData.user.role, "fan");
    const fanToken = fanData.token as string;

    // Duplicate signup -> 409
    const dupSignup = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { email: "newfan@test.local", password: "password123", name: "Alice" },
    });
    assert.equal(dupSignup.statusCode, 409);

    // Bad login -> 401
    const badLogin = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "newfan@test.local", password: "wrong" },
    });
    assert.equal(badLogin.statusCode, 401);

    // Admin login
    const adminLogin = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "admin@test.local", password: "admin-password-123" },
    });
    assert.equal(adminLogin.statusCode, 200);
    const adminToken = adminLogin.json().token as string;

    // 3. Matches list
    const matchesRes = await ctx.app.inject({ method: "GET", url: "/api/matches" });
    assert.equal(matchesRes.statusCode, 200);
    assert.equal(matchesRes.json().matches[0].id, "demo");

    // Unknown match -> 404
    const missing = await ctx.app.inject({ method: "GET", url: "/api/matches/nope/balls?since=0" });
    assert.equal(missing.statusCode, 404);

    // 4. Simulate authz: no token -> 401, fan -> 403, admin -> 200
    const simNoAuth = await ctx.app.inject({ method: "POST", url: "/api/matches/demo/simulate", payload: { count: 1 } });
    assert.equal(simNoAuth.statusCode, 401);

    const simFan = await ctx.app.inject({
      method: "POST",
      url: "/api/matches/demo/simulate",
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { count: 1 },
    });
    assert.equal(simFan.statusCode, 403);

    const simAdmin = await ctx.app.inject({
      method: "POST",
      url: "/api/matches/demo/simulate",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { count: 1 },
    });
    assert.equal(simAdmin.statusCode, 200);
    assert.equal(simAdmin.json().balls.length, 1);

    // 5. Balls replay ordered after since=0
    const ballsRes = await ctx.app.inject({ method: "GET", url: "/api/matches/demo/balls?since=0" });
    assert.equal(ballsRes.statusCode, 200);
    assert.equal(ballsRes.json().balls.length, 1);
    assert.equal(ballsRes.json().balls[0].seq, 1);

    // 6. Concurrency: 20 identical predictions at once -> exactly 1 succeeds (201), 19 return 409
    const predCalls = Array.from({ length: 20 }, () =>
      ctx.app.inject({
        method: "POST",
        url: "/api/matches/demo/predictions",
        headers: { authorization: `Bearer ${fanToken}` },
        payload: { innings: 1, over: 2, bucket: "6-10" },
      })
    );
    const predResults = await Promise.all(predCalls);
    const created = predResults.filter((r) => r.statusCode === 201).length;
    const conflicts = predResults.filter((r) => r.statusCode === 409).length;
    assert.equal(created, 1);
    assert.equal(conflicts, 19);

    // Predicting a locked/current over (over 1) -> 409
    const lockedPred = await ctx.app.inject({
      method: "POST",
      url: "/api/matches/demo/predictions",
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { innings: 1, over: 1, bucket: "0-5" },
    });
    assert.equal(lockedPred.statusCode, 409);

    // 7. Leaderboard never exposes emails
    const lbRes = await ctx.app.inject({ method: "GET", url: "/api/matches/demo/leaderboard" });
    assert.equal(lbRes.statusCode, 200);
    assert.ok(!lbRes.body.includes("@test.local"));

    // 8. Chat: valid -> 201, abusive -> 422, rate limit -> 429
    const chatOk = await ctx.app.inject({
      method: "POST",
      url: "/api/matches/demo/chat",
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { text: "He murdered that bowling!" },
    });
    assert.equal(chatOk.statusCode, 201);

    const chatBad = await ctx.app.inject({
      method: "POST",
      url: "/api/matches/demo/chat",
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { text: "f u c k you" },
    });
    assert.equal(chatBad.statusCode, 422);

    // Send 3 more to hit 5/10s limit, next should be 429
    for (let i = 0; i < 3; i++) {
      await ctx.app.inject({
        method: "POST",
        url: "/api/matches/demo/chat",
        headers: { authorization: `Bearer ${fanToken}` },
        payload: { text: `Great shot ${i}` },
      });
    }
    const chatRl = await ctx.app.inject({
      method: "POST",
      url: "/api/matches/demo/chat",
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { text: "One too many" },
    });
    assert.equal(chatRl.statusCode, 429);

    // 9. Ask endpoint requires auth & returns receipt
    const askNoAuth = await ctx.app.inject({
      method: "POST",
      url: "/api/matches/demo/ask",
      payload: { question: "What is the score?" },
    });
    assert.equal(askNoAuth.statusCode, 401);

    const askOk = await ctx.app.inject({
      method: "POST",
      url: "/api/matches/demo/ask",
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { question: "What is the score?" },
    });
    assert.equal(askOk.statusCode, 200);
    const askJson = askOk.json();
    assert.ok(typeof askJson.answer === "string");
    assert.ok(Array.isArray(askJson.evidence));
    assert.equal(typeof askJson.asOfSeq, "number");
  } finally {
    await ctx.close();
  }
});
