import { AVATAR_MAX_LEN, CHAT_MAX_LEN, ID_PATTERN, LOOK_LINES_MAX, POSE_BOUNDS, UPGRADE_LEVEL_MAX } from "./constants.js";

// The roster fields these write: the Hub's PlayerState and the Free-for-All's FfaPlayer both have them.
export interface Presence {
  area: string;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  turret: number;
  gun: number;
  speed: number;
  paint: string;
  tiers: string;
  loadout: string;
  country: string;
  avatar: string;
  emote: string;
  emoteAt: number;
}
type PlayerState = Presence;

// Shared Hub presence: what the other clients need to draw a player's tank (client remotePlayers.js).
// Relayed through the roster as sent, only bounded here: it is cosmetic, like the rest of the game
// client-authoritative. Nothing here touches the save.

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const isId = (v: unknown): v is string => typeof v === "string" && ID_PATTERN.test(v);
const AREAS = new Set(["", "hub", "ffa"]);

// `pose` { x, y, z, qx, qy, qz, qw, turret, gun, speed, area }: the hull's position and rotation, the turret
// yaw and gun elevation (rad, hull space), speed (m/s) and the area ("hub" = drawn by the others; "ffa" = in
// this Hub room's Free-for-All arena (the Launch Pad counts them); "" = somewhere they can't see: a duel,
// the Test Range, Bot Hunt). Bad numbers are dropped, not clamped to 0.
export function applyPose(p: PlayerState, msg: unknown): void {
  if (!msg || typeof msg !== "object") return;
  const m = msg as Record<string, unknown>;
  const b = POSE_BOUNDS;
  if (typeof m.area === "string" && AREAS.has(m.area)) p.area = m.area;
  if (finite(m.x)) p.x = clamp(m.x, -b.xz, b.xz);
  if (finite(m.y)) p.y = clamp(m.y, b.yMin, b.yMax);
  if (finite(m.z)) p.z = clamp(m.z, -b.xz, b.xz);
  if ([m.qx, m.qy, m.qz, m.qw].every(finite)) {
    const [qx, qy, qz, qw] = [m.qx, m.qy, m.qz, m.qw] as number[];
    const n = Math.hypot(qx, qy, qz, qw);
    if (n > 1e-6) {
      p.qx = qx / n;
      p.qy = qy / n;
      p.qz = qz / n;
      p.qw = qw / n;
    }
  }
  if (finite(m.turret)) p.turret = Math.atan2(Math.sin(m.turret), Math.cos(m.turret));
  if (finite(m.gun)) p.gun = clamp(m.gun, -1, 1);
  if (finite(m.speed)) p.speed = clamp(m.speed, -b.speed, b.speed);
}

// `look` { paint, tiers: { line: level }, loadout: { main, secondary, support }, country }: the paint id, each
// upgrade line's level (the client turns levels into Mk kits), the equipped weapons and the player's
// country (ISO 3166-1 alpha-2, lower case: the flag on their antenna; "" = the paint's pennant). Roster strings:
// tiers "line:level,...", loadout "main,secondary,support" ("" = none).
export function applyLook(p: PlayerState, msg: unknown): void {
  if (!msg || typeof msg !== "object") return;
  const m = msg as Record<string, unknown>;
  if (isId(m.paint)) p.paint = m.paint;
  if (m.tiers && typeof m.tiers === "object") {
    const parts: string[] = [];
    for (const [line, lv] of Object.entries(m.tiers as Record<string, unknown>)) {
      if (parts.length >= LOOK_LINES_MAX) break;
      if (isId(line) && finite(lv)) parts.push(`${line}:${clamp(Math.floor(lv), 1, UPGRADE_LEVEL_MAX)}`);
    }
    p.tiers = parts.join(",");
  }
  if (m.loadout && typeof m.loadout === "object") {
    const l = m.loadout as Record<string, unknown>;
    p.loadout = ["main", "secondary", "support"].map((k) => (isId(l[k]) ? l[k] : "")).join(",");
  }
  if (m.country === "" || (typeof m.country === "string" && /^[a-z]{2}$/.test(m.country))) p.country = m.country;
}

// `setAvatar` { avatar }: the Bloxity look { equipped, proportions, skin } as an opaque JSON string
// ("" = the default crew), length-capped, never parsed here.
export function applyAvatar(p: PlayerState, msg: unknown): void {
  const a = (msg as { avatar?: unknown })?.avatar;
  if (typeof a === "string" && a.length <= AVATAR_MAX_LEN) p.avatar = a;
}

// `emote` { id }: a Boxity emote id ("" = stop). `emoteAt` (server ms) changes on every play, so the
// same emote twice still restarts on everyone's screen.
export function applyEmote(p: PlayerState, msg: unknown, now = Date.now()): void {
  const id = (msg as { id?: unknown })?.id;
  if (id === "" || (typeof id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(id))) {
    p.emote = id;
    p.emoteAt = now;
  }
}

// A chat line to show over the sender's tank: trimmed, length-capped, control characters removed.
export function chatText(msg: unknown): string {
  const t = (msg as { text?: unknown })?.text;
  if (typeof t !== "string") return "";
  return t.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, CHAT_MAX_LEN);
}
