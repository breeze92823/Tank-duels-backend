import assert from "assert";

import { FFA } from "../src/constants.js";
import { advanceZone, bandOf, boundHit, bounded, newBudget, newZone, nextZoneCentre, outsideZone, spawnOf, zoneDps } from "../src/ffa.js";

// Free-for-All rules without a room (ffa.ts). The room flow is checked with a scripted client run.
describe("ffa (pure)", () => {
  it("bounds reported hits by state, range and the shooter's budget", () => {
    const now = 1_000_000;
    const b = newBudget(100, 50, now); // cap = 50 x burstSlack + 2 s of dps
    const cap = 50 * FFA.burstSlack + 100 * 2;
    const a = { alive: true, x: 0, z: 0 };
    const t = { alive: true, x: 10, z: 0 };
    assert.strictEqual(boundHit(b, NaN, a, t, now), 0);
    assert.strictEqual(boundHit(b, -5, a, t, now), 0);
    assert.strictEqual(boundHit(b, "9" as unknown, a, t, now), 0);
    assert.strictEqual(boundHit(b, 40, { ...a, alive: false }, t, now), 0, "a dead shooter can't hit");
    assert.strictEqual(boundHit(b, 40, a, { ...t, alive: false }, now), 0, "a wreck takes no damage");
    assert.strictEqual(boundHit(b, 40, a, { ...t, x: FFA.hitRange + 1 }, now), 0, "out of range");
    assert.strictEqual(boundHit(b, 40, a, t, now), 40);
    assert.strictEqual(boundHit(b, 1e9, a, t, now), cap - 40, "a forged huge hit only spends the budget");
    assert.strictEqual(boundHit(b, 10, a, t, now), 0, "empty");
    // Refills at dps x slack.
    assert.ok(Math.abs(boundHit(b, 1e9, a, t, now + 1000) - 100 * FFA.dpsSlack) < 1e-6);
  });

  it("shrinks the zone in steps toward a centre inside the old circle", () => {
    const t0 = 0;
    const z = newZone(t0);
    assert.ok(advanceZone(z, t0, () => 0.5), "the first step starts at once");
    const s0 = FFA.zoneSteps[0];
    assert.strictEqual(z.step, 0);
    assert.strictEqual(z.r, FFA.zoneStart, "waits before shrinking");
    assert.strictEqual(zoneDps(z), s0.dps);
    advanceZone(z, t0 + (s0.wait + s0.shrink / 2) * 1000);
    assert.ok(Math.abs(z.r - (FFA.zoneStart + s0.r) / 2) < 1e-6, "half way through the shrink");
    advanceZone(z, t0 + (s0.wait + s0.shrink) * 1000);
    assert.strictEqual(z.step, 1, "the next step is planned when one ends");
    assert.strictEqual(z.r, s0.r);
    // Run to the end: the circle closes and the steps stop.
    let now = t0;
    for (let i = 0; i < 2000; i++) advanceZone(z, (now += 500));
    assert.strictEqual(z.step, FFA.zoneSteps.length - 1);
    assert.strictEqual(z.r, 0);
    assert.ok(outsideZone(z, z.x + 1, z.z));
  });

  it("keeps every new centre inside the old circle and the arena", () => {
    for (let i = 0; i < 500; i++) {
      const r = 10 + Math.random() * 90;
      const nr = Math.random() * r;
      const x = (Math.random() - 0.5) * 100;
      const z = (Math.random() - 0.5) * 100;
      const c = nextZoneCentre(x, z, r, nr);
      assert.ok(Math.abs(c.x) <= FFA.zoneCentreMax && Math.abs(c.z) <= FFA.zoneCentreMax);
      const inside = Math.hypot(c.x - x, c.z - z) + nr <= r + 1e-9;
      const clamped = Math.abs(c.x) === FFA.zoneCentreMax || Math.abs(c.z) === FFA.zoneCentreMax;
      assert.ok(inside || clamped);
    }
  });

  it("bounds bands, numbers and spawn slots", () => {
    assert.strictEqual(bandOf(-3), 0);
    assert.strictEqual(bandOf(2.7), 2);
    assert.strictEqual(bandOf(99), FFA.bands - 1);
    assert.strictEqual(bandOf("x"), 0);
    assert.strictEqual(bounded(Infinity, 1, 5, 3), 3);
    assert.strictEqual(bounded(9, 1, 5, 3), 5);
    const seen = new Set<string>();
    for (let i = 0; i < FFA.maxPlayers; i++) {
      const s = spawnOf(i);
      assert.ok(Math.abs(Math.hypot(s.x, s.z) - FFA.spawnRing) < 1e-9);
      // Faces the centre.
      assert.ok(Math.abs(Math.sin(s.facing) * -s.x + Math.cos(s.facing) * -s.z - FFA.spawnRing) < 1e-6);
      seen.add(`${s.x.toFixed(2)},${s.z.toFixed(2)}`);
    }
    assert.strictEqual(seen.size, FFA.maxPlayers);
  });
});
