import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { PlayerState, WorldState } from "../src/rooms/schema/WorldState.js";
import { applyAvatar, applyEmote, applyLook, applyPose, chatText } from "../src/presence.js";
import { AVATAR_MAX_LEN, CHAT_MAX_LEN, POSE_BOUNDS } from "../src/constants.js";
import { sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

describe("presence (pure)", () => {
  it("bounds the pose and normalises the rotation", () => {
    const p = new PlayerState();
    applyPose(p, { x: 1e9, y: -1e9, z: 12.5, qx: 0, qy: 2, qz: 0, qw: 0, turret: 7, gun: 5, speed: 1e6, area: "hub" });
    assert.strictEqual(p.x, POSE_BOUNDS.xz);
    assert.strictEqual(p.y, POSE_BOUNDS.yMin);
    assert.strictEqual(p.z, 12.5);
    assert.ok(Math.abs(p.qy - 1) < 1e-6);
    assert.ok(Math.abs(p.turret - (7 - 2 * Math.PI)) < 1e-5);
    assert.strictEqual(p.gun, 1);
    assert.strictEqual(p.speed, POSE_BOUNDS.speed);
    assert.strictEqual(p.area, "hub");
    applyPose(p, { x: NaN, area: "mars" });
    assert.strictEqual(p.x, POSE_BOUNDS.xz, "a bad number is dropped");
    assert.strictEqual(p.area, "hub", "unknown areas are ignored");
  });

  it("bounds the look, avatar, emote and chat", () => {
    const p = new PlayerState();
    applyLook(p, { paint: "crimson", tiers: { armor: 99, "bad id": 3, main: 0 }, loadout: { main: "railgun", secondary: "x y", support: null } });
    assert.strictEqual(p.paint, "crimson");
    assert.strictEqual(p.tiers, "armor:25,main:1");
    assert.strictEqual(p.loadout, "railgun,,");
    assert.strictEqual(p.country, "");
    applyLook(p, { country: "lk" });
    assert.strictEqual(p.country, "lk");
    applyLook(p, { country: "<script>" });
    assert.strictEqual(p.country, "lk", "a bad country is ignored");
    applyAvatar(p, { avatar: "x".repeat(AVATAR_MAX_LEN + 1) });
    assert.strictEqual(p.avatar, "");
    applyEmote(p, { id: "000000000000000000000e01" }, 5);
    assert.strictEqual(p.emote, "000000000000000000000e01");
    assert.strictEqual(p.emoteAt, 5);
    assert.strictEqual(chatText({ text: "  hi\u0007there " + "y".repeat(500) }).length, CHAT_MAX_LEN);
    assert.strictEqual(chatText({ text: 4 }), "");
  });
});

describe("presence (room)", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());

  it("relays poses and Hub chat to the others", async () => {
    const room = await colyseus.createRoom<WorldState>("world", {});
    const a = await colyseus.connectTo(room, { userId: "guest-a", username: "Ann" });
    const b = await colyseus.connectTo(room, { userId: "guest-b", username: "Bo" });
    const heard: any[] = [];
    b.onMessage("chat", (m) => heard.push(m));
    a.onMessage("chat", () => assert.fail("the sender does not get its own line"));
    a.send("pose", { x: 3, y: 1, z: 4, qx: 0, qy: 0, qz: 0, qw: 1, area: "hub" });
    await sleep(80);
    a.send("chat", { text: "hello" });
    a.send("chat", { text: "spam" }); // too soon
    await sleep(120);
    assert.strictEqual(room.state.players.get(a.sessionId)!.x, 3);
    assert.deepStrictEqual(heard, [{ sessionId: a.sessionId, text: "hello" }]);
  });
});
