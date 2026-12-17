import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { FFA } from "../src/constants.js";
import { boundHit, bounded, hubOf, newBudget, pickSpawn, spawnOf } from "../src/ffa.js";
import type { FfaState } from "../src/rooms/schema/FfaState.js";
import { sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

// Free-for-All rules without a room (ffa.ts).
describe("ffa (pure)", () => {
  it("bounds reported hits by state, protection, range and the shooter's budget", () => {
    const now = 1_000_000;
    const b = newBudget(100, 50, now); // cap = 50 x burstSlack + 2 s of dps
    const cap = 50 * FFA.burstSlack + 100 * 2;
    const a = { alive: true, x: 0, z: 0 };
    const t = { alive: true, safe: false, x: 10, z: 0 };
    assert.strictEqual(boundHit(b, NaN, a, t, now), 0);
    assert.strictEqual(boundHit(b, -5, a, t, now), 0);
    assert.strictEqual(boundHit(b, "9" as unknown, a, t, now), 0);
    assert.strictEqual(boundHit(b, 40, { ...a, alive: false }, t, now), 0, "a dead shooter can't hit");
    assert.strictEqual(boundHit(b, 40, a, { ...t, alive: false }, now), 0, "a wreck takes no damage");
    assert.strictEqual(boundHit(b, 40, a, { ...t, safe: true }, now), 0, "spawn protection");
    assert.strictEqual(boundHit(b, 40, a, { ...t, x: FFA.hitRange + 1 }, now), 0, "out of range");
    assert.strictEqual(boundHit(b, 40, a, t, now), 40);
    assert.strictEqual(boundHit(b, 1e9, a, t, now), cap - 40, "a forged huge hit only spends the budget");
    assert.strictEqual(boundHit(b, 10, a, t, now), 0, "empty");
    // Refills at dps x slack.
    assert.ok(Math.abs(boundHit(b, 1e9, a, t, now + 1000) - 100 * FFA.dpsSlack) < 1e-6);
  });

  it("puts spawn points on the ring facing the centre, and spawns away from enemies", () => {
    const seen = new Set<string>();
    for (let i = 0; i < FFA.spawnPoints; i++) {
      const s = spawnOf(i);
      assert.ok(Math.abs(Math.hypot(s.x, s.z) - FFA.spawnRing) < 1e-9);
      assert.ok(Math.abs(Math.sin(s.facing) * -s.x + Math.cos(s.facing) * -s.z - FFA.spawnRing) < 1e-6, "faces the centre");
      seen.add(`${s.x.toFixed(2)},${s.z.toFixed(2)}`);
    }
    assert.strictEqual(seen.size, FFA.spawnPoints);
    // An enemy sitting on spawn 0: the spawn picked is the one opposite.
    const e = spawnOf(0);
    assert.strictEqual(pickSpawn([e]), FFA.spawnPoints / 2);
    // No enemies: any point (the random pick decides).
    assert.strictEqual(pickSpawn([], () => 0), 0);
    assert.strictEqual(pickSpawn([], () => 0.999), FFA.spawnPoints - 1);
  });

  it("bounds numbers and hub ids", () => {
    assert.strictEqual(bounded(Infinity, 1, 5, 3), 3);
    assert.strictEqual(bounded(9, 1, 5, 3), 5);
    assert.strictEqual(hubOf("AbC_12-x"), "AbC_12-x");
    assert.strictEqual(hubOf("a b"), "");
    assert.strictEqual(hubOf(7), "");
  });
});

describe("ffa (room)", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());

  const stats = { maxHp: 100, dps: 1000, burst: 1000, power: 1000 };

  it("drops players straight in, counts kills, respawns after the delay", async () => {
    const room = await colyseus.createRoom<FfaState>("ffa", { hub: "h1" });
    const a = await colyseus.connectTo(room, { userId: "guest-a", username: "Ann", stats });
    const b = await colyseus.connectTo(room, { userId: "guest-b", username: "Bo", stats });
    await sleep(50);
    const pa = room.state.players.get(a.sessionId)!;
    const pb = room.state.players.get(b.sessionId)!;
    assert.ok(pa.alive && pb.alive, "alive at once: no lobby");
    assert.strictEqual(pb.life, 1);
    assert.ok(Math.hypot(pa.x - pb.x, pa.z - pb.z) > FFA.spawnRing, "Bo spawned away from Ann");

    // Bo is protected just after spawning.
    a.send("hit", { target: b.sessionId, amount: 50 });
    await sleep(50);
    assert.strictEqual(pb.hp, 100, "spawn protection");
    assert.strictEqual(pa.safe, false, "Ann's own protection ended when she fired");

    await sleep(FFA.safeMs + 150);
    assert.strictEqual(pb.safe, false);
    a.send("hit", { target: b.sessionId, amount: 60 });
    a.send("hit", { target: b.sessionId, amount: 60 });
    await sleep(60);
    assert.strictEqual(pb.alive, false);
    assert.strictEqual(pb.deaths, 1);
    assert.strictEqual(pb.killedBy, a.sessionId);
    assert.strictEqual(pa.kills, 1);

    // Too early: refused. After the delay: back with full armour and a new life.
    b.send("respawn");
    await sleep(50);
    assert.strictEqual(pb.alive, false);
    await sleep(FFA.respawnMs);
    b.send("respawn");
    await sleep(50);
    assert.ok(pb.alive);
    assert.strictEqual(pb.hp, 100);
    assert.strictEqual(pb.life, 2);
    assert.ok(pb.safe);

    // Leaving takes the tank away at once.
    await b.leave();
    await sleep(50);
    assert.strictEqual(room.state.players.has(b.sessionId), false);
  });

  it("re-sending stats can't heal", async () => {
    const room = await colyseus.createRoom<FfaState>("ffa", { hub: "h2" });
    const a = await colyseus.connectTo(room, { userId: "guest-a", username: "Ann", stats });
    const b = await colyseus.connectTo(room, { userId: "guest-b", username: "Bo", stats });
    await sleep(FFA.safeMs + 150);
    a.send("hit", { target: b.sessionId, amount: 50 });
    await sleep(50);
    b.send("stats", { ...stats, maxHp: 200 });
    await sleep(50);
    assert.strictEqual(room.state.players.get(b.sessionId)!.hp, 100, "half of the new maximum");
  });
});
