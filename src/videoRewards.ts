import { call, gameId, gameSlug, hosted, legionId, retryUntil } from "./bloxity.js";
import { COINS_MAX } from "./constants.js";

// Video rewards: the revive video (client src/deathUi.js) and the video ITEMS (client src/videoItems.js).
// Boxity plays and checks every video; the game keeps the progress and gives the reward. This server
// declares what the game can give, verifies each video's token (single use, for this game, <= 5 min
// old, placement "item-<id>"), adds exactly 1 to that item's saved progress and, when the count is
// reached, answers with the grant and resets the progress in the same save. Boxity's admins decide
// which items are on, how many videos each costs and their order (read back every 60 s); the numbers
// below are only the declared defaults. Nothing here is ever priced in Gems.

export type Grant = { type: "coins" } | { type: "boost"; minutes: number } | { type: "paint"; paint: string };

export interface VideoItem {
  id: string; // lowercase a-z, 0-9, - (max 32), permanent
  name: string;
  description: string;
  videos: number; // 1-20
  kind: "permanent" | "repeatable" | "timed";
  best: boolean;
  grant: Grant;
}

// Client paints `videogold` / `platinum` (config.js PAINTS, `video: true`) are only earned here.
export const VIDEO_ITEMS: VideoItem[] = [
  { id: "coin-pouch", name: "Coin Pouch", description: "A pouch of Coins, sized to your duel level.", videos: 1, kind: "repeatable", best: false, grant: { type: "coins" } },
  { id: "double-coins", name: "Double Coins", description: "Every Coin you earn is doubled for 30 minutes.", videos: 2, kind: "timed", best: false, grant: { type: "boost", minutes: 30 } },
  { id: "paint-gold", name: "Golden Tank", description: "An exclusive gold paint job for your tank.", videos: 3, kind: "permanent", best: false, grant: { type: "paint", paint: "videogold" } },
  { id: "paint-platinum", name: "Platinum Tank", description: "The rarest paint in the game.", videos: 6, kind: "permanent", best: true, grant: { type: "paint", paint: "platinum" } },
];

// Client ECONOMY.duelWin / growth: a Coin Pouch pays this many duel wins at the player's duel level.
const POUCH_DUELS = 3;
const DUEL_WIN = 40;
const DUEL_GROWTH = 1.06;

interface ConfigItem {
  id: string;
  videos?: number;
  enabled?: boolean;
}
let liveItems: ConfigItem[] | null = null; // Boxity's current config (admins' changes), null = not read yet

const clampVideos = (n: unknown, fallback: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(20, Math.max(1, Math.floor(n))) : fallback);

// What Boxity currently asks of `item`: its video count and whether it is on.
export function itemRule(item: VideoItem): { videos: number; enabled: boolean } {
  const c = liveItems?.find((i) => i.id === item.id);
  return { videos: clampVideos(c?.videos, item.videos), enabled: c?.enabled !== false };
}

export function declareVideoRewards(): void {
  if (!hosted()) return;
  retryUntil(async () => {
    const items = VIDEO_ITEMS.map(({ grant, ...i }) => i);
    const res = await call("POST", `/v1/video-rewards/hosted/${gameId()}/declare`, { gameSlug: gameSlug(), revive: true, items });
    console.log("[video-rewards] declare", res.status, JSON.stringify(res.body?.rejected ?? []));
    if (res.ok) void pollConfig();
    return res.ok || res.status === 401 || res.status === 403;
  });
}

// The admins' settings, every 60 s; the last good answer is kept when a read fails.
async function pollConfig(): Promise<void> {
  const res = await call("GET", `/v1/video-rewards/${encodeURIComponent(gameSlug())}`);
  const items = res.body?.config?.items;
  if (res.ok && Array.isArray(items)) liveItems = items;
  setTimeout(() => void pollConfig(), 60_000).unref?.();
}

export interface EarnResult {
  ok: boolean;
  reason?: "unknown" | "disabled" | "token" | "wrong-user";
  id?: string;
  progress?: number; // after this video (0 right after a grant)
  videos?: number;
  grant?: { type: "coins"; coins: number } | { type: "boost"; remainingMs: number } | { type: "paint"; paint: string };
}

// Pure rules (tested): one more video for `item`. Returns the new progress and the grant, if the count is reached.
export function addVideo(progress: Record<string, number>, item: VideoItem, videos: number, round: number): { progress: number; grant?: NonNullable<EarnResult["grant"]> } {
  const next = Math.min(videos, Math.max(0, Math.floor(progress[item.id] ?? 0)) + 1);
  if (next < videos) return { progress: next };
  const g = item.grant;
  if (g.type === "coins") return { progress: 0, grant: { type: "coins", coins: Math.min(COINS_MAX, Math.round(POUCH_DUELS * DUEL_WIN * DUEL_GROWTH ** Math.max(0, Math.min(500, round) - 1))) } };
  if (g.type === "boost") return { progress: 0, grant: { type: "boost", remainingMs: g.minutes * 60_000 } };
  return { progress: 0, grant: { type: "paint", paint: g.paint } };
}

// Checks the video's token with Boxity (hosting only; a dev machine has no credentials and no ads).
async function verifyVideo(id: string, rewardToken: unknown, userId: string | undefined): Promise<EarnResult["reason"] | null> {
  if (!hosted()) return null;
  if (typeof rewardToken !== "string" || !rewardToken || rewardToken.length > 2048) return "token";
  const res = await call("POST", "/v1/ads/reward/verify", { gameSlug: gameSlug(), rewardToken }, "");
  const v = res.body;
  if (!res.ok || !v?.valid || v.placement !== `item-${id}`) return "token";
  // A signed-in player's video must be their own; a guest's userId can be null or unknown here.
  const mine = legionId(userId);
  if (mine && v.userId && legionId(String(v.userId)) !== mine) return "wrong-user";
  return null;
}

// One watched video for item `id`: verify it, add 1, grant at the count. `progress` is mutated only on success.
export async function earnVideo(progress: Record<string, number>, id: unknown, rewardToken: unknown, userId: string | undefined, round: number): Promise<EarnResult> {
  const item = typeof id === "string" ? VIDEO_ITEMS.find((i) => i.id === id) : undefined;
  if (!item) return { ok: false, reason: "unknown" };
  const rule = itemRule(item);
  if (!rule.enabled) return { ok: false, reason: "disabled", id: item.id };
  const bad = await verifyVideo(item.id, rewardToken, userId);
  if (bad) return { ok: false, reason: bad, id: item.id };
  const r = addVideo(progress, item, rule.videos, round);
  return { ok: true, id: item.id, progress: r.progress, videos: rule.videos, grant: r.grant };
}
