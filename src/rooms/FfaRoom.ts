import { Room, Client } from "colyseus";
import { FfaPlayer, FfaState } from "./schema/FfaState.js";
import { FFA, GUEST_ID_PREFIX, ID_PATTERN } from "../constants.js";
import { resolveIdentity, type IdentityClaim } from "../identity.js";
import { applyAvatar, applyLook, applyPose } from "../presence.js";
import { boundHit, bounded, hubOf, newBudget, pickSpawn, setBudget, spawnOf, type Budget } from "../ffa.js";

type JoinOptions = IdentityClaim & { hub?: unknown; look?: unknown; avatar?: string; stats?: unknown };

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const vec3 = (v: unknown): number[] | null => (Array.isArray(v) && v.length === 3 && v.every(finite) ? v.map((n) => Math.round(n * 1000) / 1000) : null);

/**
 * Free-for-All: a drop-in respawn deathmatch in the arena. One arena per Hub room (client
 * `joinOrCreate("ffa", { hub: <world roomId>, ... })`, filtered by `hub`), so everyone in a Hub room who
 * picks Free-for-All meets here. No lobby, no rounds: a player spawns at once, fights, dies, asks to come
 * back (`respawn`, after FFA.respawnMs) and leaves whenever. The room closes when the last one leaves.
 *
 * Authority: every client simulates its own tank and sends its pose; the others draw it as a solid
 * kinematic body. This room owns armour, deaths, kills, spawn points and spawn protection. A shooter's
 * client reports each hit it lands (`hit`), bounded here (ffa.ts boundHit: both alive, the target not
 * protected, in range, within the shooter's damage budget from its reported dps/burst). Known limit: hits
 * can be forged within those bounds, and the reported max armour / dps are the client's own (capped).
 * Shots (`fire`) are relayed so the others draw them (cosmetic).
 */
export class FfaRoom extends Room<{ state: FfaState }> {
  state = new FfaState();
  maxClients = FFA.maxPlayers;

  private budgets = new Map<string, Budget>();
  private reported = new Map<string, { hp: number; dps: number; burst: number }>();
  private userIds = new Map<string, string>();
  private fireTokens = new Map<string, { left: number; at: number }>();
  private diedAt = new Map<string, number>(); // ms
  private safeUntil = new Map<string, number>(); // ms

  messages = {
    pose: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p && p.alive) applyPose(p, msg);
    },
    look: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyLook(p, msg);
    },
    setAvatar: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyAvatar(p, msg);
    },
    // `stats` { maxHp, dps, burst, power }: the tank's own numbers (sent on join, and again if they change).
    // Armour keeps its share of the maximum, so re-sending can't heal.
    stats: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) this.applyStats(client.sessionId, p, msg);
    },
    // `hit` { target, amount }: the sender's round hit `target` (a sessionId) for `amount` armour.
    hit: (client: Client, msg: { target?: unknown; amount?: unknown }) => {
      const sid = client.sessionId;
      const target = typeof msg?.target === "string" ? msg.target : "";
      const shooter = this.state.players.get(sid);
      const victim = this.state.players.get(target);
      const budget = this.budgets.get(sid);
      if (!shooter || !victim || !budget || target === sid || !shooter.alive) return;
      shooter.safe = false; // fighting ends your own spawn protection
      this.safeUntil.delete(sid);
      const take = boundHit(budget, msg?.amount, shooter, victim, Date.now());
      if (take <= 0) return;
      victim.hp = Math.max(0, victim.hp - take);
      if (victim.hp <= 0) this.kill(target, sid);
    },
    // `respawn`: the dead sender wants back in (refused until FFA.respawnMs after its death).
    respawn: (client: Client) => {
      const sid = client.sessionId;
      const p = this.state.players.get(sid);
      if (!p || p.alive || Date.now() - (this.diedAt.get(sid) ?? 0) < FFA.respawnMs) return;
      this.spawn(sid, p);
    },
    // `fire` { w, p: [x,y,z], d: [x,y,z], v?: [x,y,z], lock? }: a shot, relayed to the others to draw.
    fire: (client: Client, msg: { w?: unknown; p?: unknown; d?: unknown; v?: unknown; lock?: unknown }) => {
      const sid = client.sessionId;
      const p = this.state.players.get(sid);
      if (!p || !p.alive) return;
      const now = Date.now();
      const tok = this.fireTokens.get(sid) ?? { left: 30, at: now };
      tok.left = Math.min(30, tok.left + ((now - tok.at) / 1000) * 30); // <= 30 shots/s (autocannon ~10)
      tok.at = now;
      this.fireTokens.set(sid, tok);
      if (tok.left < 1) return;
      tok.left--;
      const w = typeof msg?.w === "string" && ID_PATTERN.test(msg.w) ? msg.w : "";
      const pos = vec3(msg?.p);
      const dir = vec3(msg?.d);
      if (!w || !pos || !dir) return;
      const lock = typeof msg?.lock === "string" && this.state.players.has(msg.lock) ? msg.lock : "";
      this.broadcast("fire", { sid, w, p: pos, d: dir, v: vec3(msg?.v), lock }, { except: client });
    },
  };

  onCreate(options?: { hub?: unknown }) {
    this.setMetadata({ hub: hubOf(options?.hub) });
    this.clock.setInterval(() => this.tick(), FFA.tickMs);
  }

  async onJoin(client: Client, options?: JoinOptions) {
    const who = await resolveIdentity(options);
    const userId = who.userId.startsWith(GUEST_ID_PREFIX) ? "" : who.userId;
    if (userId && [...this.userIds.values()].includes(userId)) throw new Error("already in this arena");
    const sid = client.sessionId;
    const p = new FfaPlayer();
    p.username = who.username || "Player";
    p.pfp = who.pfp;
    applyLook(p, options?.look);
    applyAvatar(p, options);
    this.applyStats(sid, p, options?.stats);
    if (userId) this.userIds.set(sid, userId);
    this.spawn(sid, p);
    this.state.players.set(sid, p);
  }

  // A player who leaves is gone at once (no wreck, no reconnection).
  onLeave(client: Client) {
    const sid = client.sessionId;
    this.state.players.delete(sid);
    this.userIds.delete(sid);
    this.budgets.delete(sid);
    this.reported.delete(sid);
    this.fireTokens.delete(sid);
    this.diedAt.delete(sid);
    this.safeUntil.delete(sid);
  }

  // Full armour at the spawn point farthest from the living enemies, protected for FFA.safeMs. The pose is
  // set there (the others draw it there until the client's own arrives); `life` tells the client to move.
  private spawn(sid: string, p: FfaPlayer) {
    const others: { x: number; z: number }[] = [];
    for (const [id, o] of this.state.players) if (id !== sid && o.alive) others.push({ x: o.x, z: o.z });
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

  // Spawn protection runs out.
  private tick() {
    const now = Date.now();
    for (const [sid, until] of this.safeUntil) {
      if (now < until) continue;
      this.safeUntil.delete(sid);
      const p = this.state.players.get(sid);
      if (p) p.safe = false;
    }
  }

  // `sid` is destroyed by `killer` (a sessionId).
  private kill(sid: string, killer: string) {
    const p = this.state.players.get(sid);
    if (!p || !p.alive) return;
    p.alive = false;
    p.hp = 0;
    p.safe = false;
    p.deaths = Math.min(65535, p.deaths + 1);
    p.killedBy = killer;
    this.diedAt.set(sid, Date.now());
    this.safeUntil.delete(sid);
    const k = this.state.players.get(killer);
    if (k) k.kills = Math.min(65535, k.kills + 1);
  }
}
