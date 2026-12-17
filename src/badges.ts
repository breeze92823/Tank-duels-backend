import { call, gameId, gameSlug, hosted, legionId, retryUntil } from "./bloxity.js";
import type { PlayerDoc } from "./db.js";

// Game Ribbons (badges in code): Boxity draws the popup, the game page and the profile. The game's
// server declares the list, learns what a player already has when they join, and awards a badge when
// the stored save shows the rule is met. A browser can never give one.
const BOSS_EVERY = 5; // client BOSS.every: every 5th duel level is the Warlord

interface Badge {
  key: string;
  name: string;
  description: string;
  icon: string; // an emoji (Boxity accepts one in place of a picture)
  rarity: "common" | "uncommon" | "rare" | "epic" | "legendary";
  earned: (d: Partial<PlayerDoc>) => boolean;
}

const stars = (d: Partial<PlayerDoc>) => Object.values(d.hunt?.stars ?? {}).reduce((a, n) => a + (Number(n) || 0), 0);
const maxedLines = (d: Partial<PlayerDoc>) => Object.values(d.levels ?? {}).filter((n) => n >= 25).length;

export const BADGES: Badge[] = [
  { key: "welcome", name: "Recruit", description: "Report for duty.", icon: "🎖️", rarity: "common", earned: () => true },
  { key: "boot-camp", name: "Boot Camp Graduate", description: "Finish the boot camp.", icon: "🪖", rarity: "common", earned: (d) => !!d.tutorialDone },
  { key: "first-win", name: "First Blood", description: "Win your first duel.", icon: "⚔️", rarity: "common", earned: (d) => (d.wins ?? 0) >= 1 },
  { key: "painted", name: "Fresh Paint", description: "Buy a paint job.", icon: "🎨", rarity: "common", earned: (d) => (d.paints?.length ?? 0) >= 2 },
  { key: "armed", name: "Armed to the Teeth", description: "Unlock a new weapon in the Arsenal.", icon: "🚀", rarity: "uncommon", earned: (d) => (d.weapons?.length ?? 0) >= 3 },
  { key: "hunter", name: "Bot Hunter", description: "Clear 5 Bot Hunt stages.", icon: "🤖", rarity: "uncommon", earned: (d) => Object.keys(d.hunt?.stars ?? {}).length >= 5 },
  { key: "veteran", name: "Veteran", description: "Win 25 duels.", icon: "🏅", rarity: "uncommon", earned: (d) => (d.wins ?? 0) >= 25 },
  { key: "boss-slayer", name: "Warlord Slayer", description: "Defeat the Warlord in a boss duel.", icon: "👑", rarity: "rare", earned: (d) => (d.best ?? 0) >= BOSS_EVERY },
  { key: "perfect-hunt", name: "Three-Star General", description: "Earn 30 stars in Bot Hunt.", icon: "⭐", rarity: "rare", earned: (d) => stars(d) >= 30 },
  { key: "maxed", name: "Fully Upgraded", description: "Max out an upgrade line.", icon: "🔧", rarity: "epic", earned: (d) => maxedLines(d) >= 1 },
  { key: "legend", name: "Tank Legend", description: "Win 250 duels.", icon: "🏆", rarity: "legendary", earned: (d) => (d.wins ?? 0) >= 250 },
];

const owned = new Map<string, Set<string>>(); // userId -> badge keys Boxity says it has
let declared = false;
let stopped = false; // the dev channel is refused on production: log once, stop

const base = () => `/v1/game-badges/hosted/${gameId()}`;
const withSlug = <T extends object>(b: T) => ({ gameSlug: gameSlug(), ...b });

// Once at server start (retried every 30 s until it works).
export function declareBadges(): void {
  if (!hosted()) return;
  retryUntil(async () => {
    const res = await call("POST", `${base()}/declare`, withSlug({ badges: BADGES.map(({ earned, ...b }) => b) }));
    console.log("[badges] declare", res.status);
    if (res.status === 401 || res.status === 403) {
      stopped = true;
      return true;
    }
    return (declared = res.ok);
  });
}

// A player joined: learn what they own (this also counts them as a player), then award what their
// save already reaches.
export async function syncBadges(userId: string, doc: Partial<PlayerDoc>): Promise<void> {
  const lid = legionId(userId);
  if (!hosted() || stopped || !declared || !lid) return;
  const res = await call("POST", `${base()}/owned`, withSlug({ userIds: [lid] }));
  const keys: string[] | undefined = res.body?.owned?.[lid] ?? res.body?.owned?.[lid.replace(/^legion_/, "")];
  if (!res.ok) return;
  owned.set(userId, new Set(keys ?? []));
  await awardBadges(userId, doc);
}

// After a save: award any badge whose rule is now met and not yet held.
export async function awardBadges(userId: string, doc: Partial<PlayerDoc>): Promise<void> {
  const lid = legionId(userId);
  const have = owned.get(userId);
  if (!hosted() || stopped || !lid || !have) return;
  const fresh = BADGES.filter((b) => !have.has(b.key) && b.earned(doc));
  if (!fresh.length) return;
  for (const b of fresh) have.add(b.key); // sent once ...
  const res = await call("POST", `${base()}/award`, withSlug({ awards: fresh.map((b) => ({ userId: lid, key: b.key })) }));
  if (!res.ok) for (const b of fresh) have.delete(b.key); // ... retried on the next save when it failed
  else console.log("[badges] awarded", fresh.map((b) => b.key).join(","), "->", userId);
}

export const forgetBadges = (userId: string) => owned.delete(userId);
