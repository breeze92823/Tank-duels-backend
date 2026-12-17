import { COINS_MAX, WINS_MAX, LEVEL_MAX, UPGRADE_LEVEL_MAX, LINES_MAX, OWNED_MAX, HUNT_STAGE_MAX, HUNT_STARS_MAX, HUNT_STAGES_SAVED_MAX, ID_PATTERN } from "./constants.js";
import type { PlayerDoc, SavedHunt, SavedLoadout } from "./db.js";

export function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
export function clampInt(v: number, max: number, min = 0): number {
  return Math.min(max, Math.max(min, Math.floor(v)));
}
function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
const isId = (v: unknown): v is string => typeof v === "string" && ID_PATTERN.test(v);

// Catalog ids (weapons, paints): slug strings, no duplicates, bounded count.
export function sanitizeIds(raw: unknown, max = OWNED_MAX): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isId))].slice(0, max);
}

// Upgrade levels { line: 1..UPGRADE_LEVEL_MAX }.
function sanitizeLevels(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObject(raw)) return out;
  for (const [line, n] of Object.entries(raw)) {
    if (Object.keys(out).length >= LINES_MAX) break;
    if (isId(line) && finite(n)) out[line] = clampInt(n, UPGRADE_LEVEL_MAX, 1);
  }
  return out;
}

// Equipped weapon per slot; a slot id is a slug, null = nothing (support starts empty).
function sanitizeLoadout(raw: unknown): SavedLoadout {
  const out: SavedLoadout = {};
  if (!isObject(raw)) return out;
  for (const [slot, id] of Object.entries(raw)) {
    if (Object.keys(out).length >= LINES_MAX) break;
    if (isId(slot) && (id === null || isId(id))) out[slot] = id as string | null;
  }
  return out;
}

// Bot Hunt: the highest unlocked stage and the best stars (1-3) per cleared stage.
function sanitizeHunt(raw: unknown): SavedHunt | undefined {
  if (!isObject(raw)) return undefined;
  const stars: Record<string, number> = {};
  if (isObject(raw.stars)) {
    for (const [k, v] of Object.entries(raw.stars)) {
      if (Object.keys(stars).length >= HUNT_STAGES_SAVED_MAX) break;
      const stage = Number(k);
      if (Number.isInteger(stage) && stage >= 1 && stage <= HUNT_STAGE_MAX && finite(v) && v >= 1) stars[String(stage)] = clampInt(v, HUNT_STARS_MAX, 1);
    }
  }
  return { top: finite(raw.top) ? clampInt(raw.top, HUNT_STAGE_MAX, 1) : 1, stars };
}

// The game is client-authoritative -- no server-side gameplay validation. What IS enforced:
// shape and bounds, so a malformed payload can never corrupt this player's own Mongo document.
// A forged number can only ever affect the sender's own save. Only the fields present are returned.
export function sanitizeProgress(raw: unknown): Partial<PlayerDoc> | null {
  if (!isObject(raw)) return null;
  const out: Partial<PlayerDoc> = {};

  if (finite(raw.coins)) out.coins = clampInt(raw.coins, COINS_MAX);
  if (finite(raw.wins)) out.wins = clampInt(raw.wins, WINS_MAX);
  if (finite(raw.best)) out.best = clampInt(raw.best, LEVEL_MAX);
  if (finite(raw.round)) out.round = clampInt(raw.round, LEVEL_MAX, 1);
  if (raw.levels !== undefined) out.levels = sanitizeLevels(raw.levels);
  if (raw.weapons !== undefined) out.weapons = sanitizeIds(raw.weapons);
  if (raw.loadout !== undefined) out.loadout = sanitizeLoadout(raw.loadout);
  if (raw.paints !== undefined) out.paints = sanitizeIds(raw.paints);
  if (isId(raw.paint)) out.paint = raw.paint;
  if (raw.hunt !== undefined) {
    const hunt = sanitizeHunt(raw.hunt);
    if (hunt) out.hunt = hunt;
  }
  if (typeof raw.tutorialDone === "boolean") out.tutorialDone = raw.tutorialDone;
  if (typeof raw.tutorialPaid === "boolean") out.tutorialPaid = raw.tutorialPaid;
  if (typeof raw.firstDuelDone === "boolean") out.firstDuelDone = raw.firstDuelDone;
  if (finite(raw.boostUntil)) out.boostUntil = clampInt(raw.boostUntil, Date.now() + 24 * 3600 * 1000);
  if (finite(raw.lastSeen)) out.lastSeen = clampInt(raw.lastSeen, Date.now() + 10 * 60 * 1000);
  return out;
}
