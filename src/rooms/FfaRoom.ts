import { Room, Client } from "colyseus";
import { FfaPlayer, FfaState } from "./schema/FfaState.js";
import { FFA, GUEST_ID_PREFIX, ID_PATTERN } from "../constants.js";
import { resolveIdentity, type IdentityClaim } from "../identity.js";
import { applyAvatar, applyLook, applyPose } from "../presence.js";
import { advanceZone, bandOf, boundHit, bounded, newBudget, newZone, outsideZone, spawnOf, zoneDps, type Budget, type Zone } from "../ffa.js";

type JoinOptions = IdentityClaim & { band?: unknown; look?: unknown; avatar?: string; stats?: unknown };

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const vec3 = (v: unknown): number[] | null => (Array.isArray(v) && v.length === 3 && v.every(finite) ? v.map((n) => Math.round(n * 1000) / 1000) : null);

/**
 * Free-for-All: last tank standing, 2-8 real players (client `joinOrCreate("ffa", { band, ... })`,
 * rooms filtered by Power band). Phases lobby -> playing -> results, then the room closes.
 *
 * Authority: every client simulates its own tank and sends its pose; the others draw it as a solid
 * kinematic body. This room owns armour, deaths, kills, the shrinking zone and the placings. A shooter's
 * client reports each hit it lands (`hit`), bounded here (ffa.ts boundHit: both alive, in range, within
 * the shooter's damage budget from its reported dps/burst). Known limit: hits can be forged within those
 * bounds, and the reported max armour / dps are the client's own (capped); a fully server-simulated match
 * would need the physics on the server. Shots (`fire`) are relayed so the others draw them (cosmetic).
 */
export class FfaRoom extends Room<{ state: FfaState }> {
  state = new FfaState();
  maxClients = FFA.maxPlayers;

  private band = 0;
  private zone: Zone = newZone(Date.now());
  private budgets = new Map<string, Budget>();
  private reported = new Map<string, { hp: number; dps: number; burst: number }>();
  private userIds = new Map<string, string>();
  private fireTokens = new Map<string, { left: number; at: number }>();

  messages = {
    pose: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p && p.alive && this.state.phase !== "results") applyPose(p, msg);
    },
    look: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyLook(p, msg);
    },
    setAvatar: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyAvatar(p, msg);
    },
    // `stats` { maxHp, dps, burst, power }: the tank's own numbers. Only in the lobby (armour is fixed once it starts).
    stats: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p && this.state.phase === "lobby") this.applyStats(client.sessionId, p, msg);
    },
    // `hit` { target, amount }: the sender's round hit `target` (a sessionId) for `amount` armour.
    hit: (client: Client, msg: { target?: unknown; amount?: unknown }) => {
      if (this.state.phase !== "playing" || this.state.countdown > 0) return;
      const sid = client.sessionId;
      const target = typeof msg?.target === "string" ? msg.target : "";
      const shooter = this.state.players.get(sid);
      const victim = this.state.players.get(target);
      const budget = this.budgets.get(sid);
      if (!shooter || !victim || !budget || target === sid) return;
      const take = boundHit(budget, msg?.amount, shooter, victim, Date.now());
      if (take <= 0) return;
      victim.hp = Math.max(0, victim.hp - take);
      if (victim.hp <= 0) this.eliminate(target, sid);
    },
    // `fire` { w, p: [x,y,z], d: [x,y,z], v?: [x,y,z], lock? }: a shot, relayed to the others to draw.
    fire: (client: Client, msg: { w?: unknown; p?: unknown; d?: unknown; v?: unknown; lock?: unknown }) => {
      const sid = client.sessionId;
      const p = this.state.players.get(sid);
      if (!p || !p.alive || this.state.phase !== "playing") return;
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

  onCreate(options?: { band?: unknown }) {
    this.band = bandOf(options?.band);
    this.setMetadata({ band: this.band });
    this.clock.setInterval(() => this.tick(FFA.tickMs / 1000), FFA.tickMs);
  }

  async onJoin(client: Client, options?: JoinOptions) {
    if (this.state.phase !== "lobby") throw new Error("match already started");
    const who = await resolveIdentity(options);
    const userId = who.userId.startsWith(GUEST_ID_PREFIX) ? "" : who.userId;
    if (userId && [...this.userIds.values()].includes(userId)) throw new Error("already in this match");
    if (this.state.phase !== "lobby") throw new Error("match already started"); // started while verifying
    const p = new FfaPlayer();
    p.username = who.username || "Player";
    p.pfp = who.pfp;
    p.slot = this.freeSlot();
    this.placeAtSpawn(p);
    applyLook(p, options?.look);
    applyAvatar(p, options);
    this.applyStats(client.sessionId, p, options?.stats);
    p.hp = p.maxHp;
    this.state.players.set(client.sessionId, p);
    if (userId) this.userIds.set(client.sessionId, userId);
    this.state.aliveCount = this.state.players.size;
  }

  // Nobody waits for a dropped player: in the lobby they leave the list, in a match they count as dead.
  onLeave(client: Client) {
    const sid = client.sessionId;
    const p = this.state.players.get(sid);
    this.userIds.delete(sid);
    this.budgets.delete(sid);
    this.fireTokens.delete(sid);
    if (!p) return;
    if (this.state.phase === "lobby") {
      this.state.players.delete(sid);
      this.reported.delete(sid);
      this.state.aliveCount = this.state.players.size;
    } else if (this.state.phase === "playing") {
      p.gone = true;
      if (p.alive) this.eliminate(sid, "");
    }
  }

  // The pose until the client's own arrives (the others draw it there, not at the arena's centre).
  private placeAtSpawn(p: FfaPlayer) {
    const sp = spawnOf(p.slot);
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
  }

  private freeSlot(): number {
    const used = new Set([...this.state.players.values()].map((p) => p.slot));
    for (let i = 0; i < FFA.maxPlayers; i++) if (!used.has(i)) return i;
    return 0;
  }

  private applyStats(sid: string, p: FfaPlayer, msg: unknown) {
    const m = (msg && typeof msg === "object" ? msg : {}) as Record<string, unknown>;
    const hp = bounded(m.maxHp, FFA.minHp, FFA.maxHpCap, 400);
    const dps = bounded(m.dps, 0, hp * 10, 0);
    const burst = bounded(m.burst, 0, hp * 10, 0);
    this.reported.set(sid, { hp, dps, burst });
    p.maxHp = hp;
    p.hp = hp;
    p.power = bounded(m.power, 0, 1e30, 0);
  }

  private tick(dt: number) {
    const s = this.state;
    if (s.phase === "lobby") {
      const n = s.players.size;
      if (n < FFA.minPlayers) s.countdown = 0;
      else {
        if (s.countdown <= 0) s.countdown = FFA.lobbyCountdown;
        if (n >= FFA.maxPlayers) s.countdown = Math.min(s.countdown, FFA.fullCountdown);
        s.countdown = Math.max(0.001, s.countdown - dt);
        if (s.countdown <= 0.001) this.start();
      }
      return;
    }
    if (s.phase !== "playing") return;
    const now = Date.now();
    if (s.countdown > 0) s.countdown = Math.max(0, s.countdown - dt);
    advanceZone(this.zone, now);
    const z = this.zone;
    s.zoneX = z.x;
    s.zoneZ = z.z;
    s.zoneR = z.r;
    s.zoneToX = z.toX;
    s.zoneToZ = z.toZ;
    s.zoneToR = z.toR;
    s.zoneStep = z.step;
    s.zoneShrinkIn = Math.max(0, (z.shrinkStart - now) / 1000);
    s.zoneDps = zoneDps(z);
    if (s.countdown > 0) return;
    for (const [sid, p] of s.players) {
      if (!p.alive || !outsideZone(z, p.x, p.z)) continue;
      p.hp = Math.max(0, p.hp - s.zoneDps * p.maxHp * dt);
      if (p.hp <= 0) this.eliminate(sid, "");
      if (s.phase !== "playing") return;
    }
  }

  private start() {
    const s = this.state;
    void this.lock();
    s.phase = "playing";
    s.countdown = FFA.intro;
    const now = Date.now();
    this.zone = newZone(now + FFA.intro * 1000);
    advanceZone(this.zone, now + FFA.intro * 1000);
    for (const [sid, p] of s.players) {
      const r = this.reported.get(sid) ?? { hp: p.maxHp, dps: 0, burst: 0 };
      p.alive = true;
      p.hp = p.maxHp;
      p.kills = 0;
      p.place = 0;
      p.killedBy = "";
      this.placeAtSpawn(p); // every client puts its tank back on its slot at the start
      this.budgets.set(sid, newBudget(r.dps, r.burst, now));
    }
    s.started = s.players.size;
    s.aliveCount = s.players.size;
    this.tick(0);
  }

  // `sid` is out: its place is the number still in (counting it); the killer gets the kill.
  private eliminate(sid: string, killer: string) {
    const s = this.state;
    const p = s.players.get(sid);
    if (!p || !p.alive || s.phase !== "playing") return;
    p.alive = false;
    p.hp = 0;
    p.place = s.aliveCount;
    p.killedBy = killer;
    s.aliveCount = Math.max(0, s.aliveCount - 1);
    const k = killer ? s.players.get(killer) : undefined;
    if (k) k.kills = Math.min(255, k.kills + 1);
    if (s.aliveCount <= 1) this.finish();
  }

  private finish() {
    const s = this.state;
    for (const [sid, p] of s.players) {
      if (!p.alive) continue;
      p.place = 1;
      s.winner = sid;
    }
    if (!s.winner) for (const [sid, p] of s.players) if (p.place === 1) s.winner = sid;
    s.phase = "results";
    s.countdown = FFA.resultsLinger;
    const winnerName = s.players.get(s.winner)?.username ?? "";
    for (const c of this.clients) {
      const p = s.players.get(c.sessionId);
      if (!p) continue;
      try {
        c.send("results", { place: p.place, kills: p.kills, players: s.started, winner: winnerName });
      } catch {
        // Gone meanwhile.
      }
    }
    this.clock.setTimeout((): void => {
      void this.disconnect();
    }, FFA.resultsLinger * 1000);
  }
}
