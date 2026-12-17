import assert from "assert";

import { BADGES } from "../src/badges.js";
import { legionId } from "../src/bloxity.js";
import { BOARDS, STATS } from "../src/reports.js";
import { KNOBS } from "../src/events.js";

describe("Boxity integrations", () => {
  it("builds Boxity identities and drops guests", () => {
    assert.strictEqual(legionId("abc#m2"), "legion_abc");
    assert.strictEqual(legionId("legion_abc"), "legion_abc");
    assert.strictEqual(legionId("guest-x"), null);
    assert.strictEqual(legionId(""), null);
  });

  it("awards badges from the stored save", () => {
    const by = (key: string) => BADGES.find((b) => b.key === key)!;
    assert.ok(by("welcome").earned({}));
    assert.ok(!by("first-win").earned({ wins: 0 }));
    assert.ok(by("first-win").earned({ wins: 1 }));
    assert.ok(by("boss-slayer").earned({ best: 5 }));
    assert.ok(!by("boss-slayer").earned({ best: 4 }));
    assert.ok(by("maxed").earned({ levels: { armor: 25 } }));
    assert.ok(by("perfect-hunt").earned({ hunt: { top: 11, stars: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i + 1), 3])) } }));
    assert.strictEqual(new Set(BADGES.map((b) => b.key)).size, BADGES.length, "keys are permanent and unique");
    for (const b of BADGES) assert.ok(/^[a-z0-9_-]{1,50}$/.test(b.key));
  });

  it("declares valid boards, stats and knobs", () => {
    for (const b of BOARDS) assert.ok(/^[a-z0-9_-]{1,32}$/.test(b.id));
    for (const s of STATS) assert.ok(/^[a-z0-9_]{1,32}$/.test(s.key) && s.label.length <= 40);
    assert.ok(KNOBS.find((k) => k.key === "coinsMultiplier"));
  });
});

import { VIDEO_ITEMS, addVideo } from "../src/videoRewards.js";

describe("video items", () => {
  const item = (id: string) => VIDEO_ITEMS.find((i) => i.id === id)!;
  it("adds exactly one per video and grants at the count, resetting progress", () => {
    const p: Record<string, number> = {};
    assert.deepStrictEqual(addVideo(p, item("paint-gold"), 3, 1), { progress: 1 });
    p["paint-gold"] = 2;
    assert.deepStrictEqual(addVideo(p, item("paint-gold"), 3, 1), { progress: 0, grant: { type: "paint", paint: "videogold" } });
  });
  it("follows a lowered count (progress above it still grants) and sizes the pouch by duel level", () => {
    assert.strictEqual(addVideo({ "paint-platinum": 5 }, item("paint-platinum"), 2, 1).grant?.type, "paint");
    const g1: any = addVideo({}, item("coin-pouch"), 1, 1).grant;
    const g20: any = addVideo({}, item("coin-pouch"), 1, 20).grant;
    assert.strictEqual(g1.coins, 120);
    assert.ok(g20.coins > g1.coins * 3);
    assert.deepStrictEqual(addVideo({}, item("double-coins"), 1, 1).grant, { type: "boost", remainingMs: 30 * 60_000 });
  });
  it("declares valid ids and 1-20 videos", () => {
    for (const i of VIDEO_ITEMS) assert.ok(/^[a-z0-9-]{1,32}$/.test(i.id) && i.videos >= 1 && i.videos <= 20);
    assert.ok(VIDEO_ITEMS.length <= 20 && VIDEO_ITEMS.filter((i) => i.best).length === 1);
  });
});
