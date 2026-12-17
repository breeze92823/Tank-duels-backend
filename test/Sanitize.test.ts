import assert from "assert";

import { COINS_MAX, UPGRADE_LEVEL_MAX } from "../src/constants.js";
import { sanitizeProgress } from "../src/sanitize.js";

describe("sanitizeProgress", () => {
  it("rejects non-objects and keeps only known, bounded fields", () => {
    assert.strictEqual(sanitizeProgress(null), null);
    assert.strictEqual(sanitizeProgress([1]), null);
    const out: any = sanitizeProgress({ coins: 1e99, wins: -4, best: 7.9, round: 0, hack: 1, tutorialDone: "yes" });
    assert.strictEqual(out.coins, COINS_MAX);
    assert.strictEqual(out.wins, 0);
    assert.strictEqual(out.best, 7);
    assert.strictEqual(out.round, 1);
    assert.ok(!("hack" in out) && !("tutorialDone" in out));
    assert.deepStrictEqual(sanitizeProgress({ coins: NaN }), {});
  });

  it("bounds upgrade levels and drops bad line ids", () => {
    const out: any = sanitizeProgress({ levels: { armor: 99, engine: 0, "bad id": 3, main: "x", tracks: 4.7 } });
    assert.deepStrictEqual(out.levels, { armor: UPGRADE_LEVEL_MAX, engine: 1, tracks: 4 });
  });

  it("keeps owned ids unique and slot loadouts well-formed (support may be null)", () => {
    const out: any = sanitizeProgress({
      weapons: ["cannon", "cannon", "napalm", "bad id", 7],
      loadout: { main: "cannon", secondary: "napalm", support: null, evil: { x: 1 } },
      paints: ["default", "red"],
      paint: "red",
    });
    assert.deepStrictEqual(out.weapons, ["cannon", "napalm"]);
    assert.deepStrictEqual(out.loadout, { main: "cannon", secondary: "napalm", support: null });
    assert.deepStrictEqual(out.paints, ["default", "red"]);
    assert.strictEqual(out.paint, "red");
    assert.strictEqual(sanitizeProgress({ paint: "no good" })!.paint, undefined);
  });

  it("bounds Bot Hunt progress", () => {
    const out: any = sanitizeProgress({ hunt: { top: 5.5, stars: { "1": 3, "2": 9, "x": 1, "3": 0 } } });
    assert.deepStrictEqual(out.hunt, { top: 5, stars: { "1": 3, "2": 3 } });
  });
});
