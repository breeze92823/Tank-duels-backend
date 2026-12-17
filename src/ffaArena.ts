import type { Client } from "colyseus";
import type { MapSchema } from "@colyseus/schema";
import { FfaPlayer } from "./rooms/schema/FfaPlayer.js";
import type { PlayerState } from "./rooms/schema/WorldState.js";
import { FFA, ID_PATTERN } from "./constants.js";
import { applyAvatar, applyLook, applyPose } from "./presence.js";
import { boundHit, bounded, newBudget, pickSpawn, setBudget, spawnOf, type Budget } from "./ffa.js";

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const vec3 = (v: unknown): number[] | null => (Array.isArray(v) && v.length === 3 && v.every(finite) ? v.map((n) => Math.round(n * 1000) / 1000) : null);

/**
 * Free-for-All: a drop-in respawn deathmatch in the arena, run INSIDE the world room (WorldRoom.ts
 * `ffa*` messages, roster `WorldState.ffa`), so everyone in a Hub room who picks Free-for-All meets
 * here. It used to be a second Colyseus room, but Bloxity's matchmaker pins each player to one room and
 * steers joins there, so a second room's join never completed on hosting.
 *
 * No lobby, no rounds: `ffaJoin` spawns at once, the player fights, dies, asks to come back
 * (`ffaRespawn`, after FFA.respawnMs) and leaves whenever (`ffaLeave`, or leaving the world room).
 *
 * Authority: every client simulates its own tank and sends its pose (`ffaPose`); the others draw it as a
 * solid kinematic body. This arena owns armour, deaths, kills, spawn points and spawn protection. A
 * shooter's client reports each hit it lands (`ffaHit`), bounded here (ffa.ts boundHit: both alive, the
 * target not protected, in range, within the shooter's damage budget from its reported dps/burst).
 * Known limit: hits can be forged within those bounds, and the reported max armour / dps are the
 * client's own (capped). Shots (`ffaFire`) are relayed to the others in the arena so they draw them.
 */
export class FfaArena {
  private budgets = new Map<string, Budget>();
  private reported = new Map<string, { hp: number; dps: number; burst: number }>();
  private fireTokens = new Map<string, { left: number; at: number }>();
  private diedAt = new Map<string, number>(); // ms
  private safeUntil = new Map<string, number>(); // ms

  constructor(
    private players: MapSchema<FfaPlayer>,
    private clientsIn: () => Client[],
  ) {}

  has(sid: string) {
    return this.players.has(sid);
  }

  // Into the arena: name, look and crew from the Hub roster entry, stats from the message.
  join(sid: string, from: PlayerState, msg: { stats?: unknown; look?: unknown } | undefined) {
    if (this.players.has(sid) || this.players.size >= FFA.maxPlayers) return;
    const p = new FfaPlayer();
    p.username = from.username || "Player";
    p.pfp = from.pfp;
    p.paint = from.paint;
    p.tiers = from.tiers;
    p.loadout = from.loadout;
    p.country = from.country;
    p.avatar = from.avatar;
    applyLook(p, msg?.look);
    this.applyStats(sid, p, msg?.stats);
    this.spawn(sid, p);
    this.players.set(sid, p);
  }

  // Out of the arena (left it, or left the world room): gone at once, no wreck.
  leave(sid: string) {
    this.players.delete(sid);
    this.budgets.delete(sid);
    this.reported.delete(sid);
    this.fireTokens.delete(sid);
    this.diedAt.delete(sid);
    this.safeUntil.delete(sid);
  }

  pose(sid: string, msg: unknown) {
    const p = this.players.get(sid);
    if (p && p.alive) applyPose(p, msg);
  }
  look(sid: string, msg: unknown) {
    const p = this.players.get(sid);
    if (p) applyLook(p, msg);
  }
  avatar(sid: string, msg: unknown) {
    const p = this.players.get(sid);
    if (p) applyAvatar(p, msg);
  }

  // `ffaStats` { maxHp, dps, burst, power }: the tank's own numbers. Armour keeps its share of the
  // maximum, so re-sending can't heal.
  stats(sid: string, msg: unknown) {
    const p = this.players.get(sid);
    if (p) this.applyStats(sid, p, msg);
  }

  // `ffaHit` { target, amount }: the sender's round hit `target` (a sessionId) for `amount` armour.
  hit(sid: string, msg: { target?: unknown; amount?: unknown } | undefined) {
    const target = typeof msg?.target === "string" ? msg.target : "";
    const shooter = this.players.get(sid);
    const victim = this.players.get(target);
    const budget = this.budgets.get(sid);
    if (!shooter || !victim || !budget || target === sid || !shooter.alive) return;
    shooter.safe = false; // fighting ends your own spawn protection
    this.safeUntil.delete(sid);
    const take = boundHit(budget, msg?.amount, shooter, victim, Date.now());
    if (take <= 0) return;
    victim.hp = Math.max(0, victim.hp - take);
    if (victim.hp <= 0) this.kill(target, sid);
  }

  // `ffaRespawn`: the dead sender wants back in (refused until FFA.respawnMs after its death).
  respawn(sid: string) {
    const p = this.players.get(sid);
    if (!p || p.alive || Date.now() - (this.diedAt.get(sid) ?? 0) < FFA.respawnMs) return;
    this.spawn(sid, p);
  }

  // `ffaFire` { w, p: [x,y,z], d: [x,y,z], v?: [x,y,z], lock? }: a shot, relayed as `ffaFire` { sid, ... }
  // to the others in the arena (<= 30 shots/s).
  fire(sid: string, msg: { w?: unknown; p?: unknown; d?: unknown; v?: unknown; lock?: unknown } | undefined) {
    const p = this.players.get(sid);
    if (!p || !p.alive) return;
    const now = Date.now();
    const tok = this.fireTokens.get(sid) ?? { left: 30, at: now };
    tok.left = Math.min(30, tok.left + ((now - tok.at) / 1000) * 30);
    tok.at = now;
    this.fireTokens.set(sid, tok);
    if (tok.left < 1) return;
    tok.left--;
    const w = typeof msg?.w === "string" && ID_PATTERN.test(msg.w) ? msg.w : "";
    const pos = vec3(msg?.p);
    const dir = vec3(msg?.d);
    if (!w || !pos || !dir) return;
    const lock = typeof msg?.lock === "string" && this.players.has(msg.lock) ? msg.lock : "";
    const out = { sid, w, p: pos, d: dir, v: vec3(msg?.v), lock };
    for (const c of this.clientsIn()) {
      if (c.sessionId === sid || !this.players.has(c.sessionId)) continue;
      try {
        c.send("ffaFire", out);
      } catch {
        // Gone meanwhile.
      }
    }
  }

  // Spawn protection runs out (called every FFA.tickMs).
  tick() {
    const now = Date.now();
    for (const [sid, until] of this.safeUntil) {
      if (now < until) continue;
      this.safeUntil.delete(sid);
      const p = this.players.get(sid);
      if (p) p.safe = false;
    }
  }

  // Full armour at the spawn point farthest from the living enemies, protected for FFA.safeMs. The pose is
  // set there (the others draw it there until the client's own arrives); `life` tells the client to move.
  private spawn(sid: string, p: FfaPlayer) {
    const others: { x: number; z: number }[] = [];
    for (const [id, o] of this.players) if (id !== sid && o.alive) others.push({ x: o.x, z: o.z });
    const sp = spawnOf(pickSpawn(others));
    p.x = sp.x;
    p.y = FFA.spawnY;
    p.z = sp.z;
    p.qx = 0;
    p.qy = Math.sin(sp.facing / 2);
    p.qz = 0;
    p.qw = Math.cos(sp.facing / 2);
    p.turret = 0;
    p.gun = 0;
    p.speed = 0;
    p.hp = p.maxHp;
    p.alive = true;
    p.safe = true;
    p.life = (p.life + 1) % 65536;
    const now = Date.now();
    this.safeUntil.set(sid, now + FFA.safeMs);
    this.diedAt.delete(sid);
    const r = this.reported.get(sid) ?? { hp: p.maxHp, dps: 0, burst: 0 };
    this.budgets.set(sid, newBudget(r.dps, r.burst, now));
  }

  private applyStats(sid: string, p: FfaPlayer, msg: unknown) {
    const m = (msg && typeof msg === "object" ? msg : {}) as Record<string, unknown>;
    const hp = bounded(m.maxHp, FFA.minHp, FFA.maxHpCap, 400);
    const dps = bounded(m.dps, 0, hp * 10, 0);
    const burst = bounded(m.burst, 0, hp * 10, 0);
    this.reported.set(sid, { hp, dps, burst });
    const share = p.maxHp > 0 ? p.hp / p.maxHp : 1;
    p.maxHp = hp;
    p.hp = p.alive ? hp * Math.min(1, Math.max(0, share)) : 0;
    p.power = bounded(m.power, 0, 1e30, 0);
    const b = this.budgets.get(sid);
    if (b) setBudget(b, dps, burst, Date.now());
  }

  // `sid` is destroyed by `killer` (a sessionId).
  private kill(sid: string, killer: string) {
    const p = this.players.get(sid);
    if (!p || !p.alive) return;
    p.alive = false;
    p.hp = 0;
    p.safe = false;
    p.deaths = Math.min(65535, p.deaths + 1);
    p.killedBy = killer;
    this.diedAt.set(sid, Date.now());
    this.safeUntil.delete(sid);
    const k = this.players.get(killer);
    if (k) k.kills = Math.min(65535, k.kills + 1);
  }
}
