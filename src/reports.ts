import { call, gameId, hosted, legionId } from "./bloxity.js";
import type { PlayerDoc } from "./db.js";

// What Boxity ranks and shows: leaderboards (their trophy button + the game page) and the profile's
// "Only in this game" stats. Both are reported from the server, from the save it holds (never from
// a message). Without Boxity hosting everything here does nothing.

// Boards (the first declaration creates them; after that the Boxity dashboard owns them). Ids match
// the client's `leaderboard.define` (src/net.js BOARDS).
export const BOARDS = [
  { id: "wins", label: "Wins", order: "desc", mode: "best", format: "compact", reset: "none" },
  { id: "best-duel", label: "Best Duel", order: "desc", mode: "best", format: "number", reset: "none" },
  { id: "weekly-wins", label: "Wins this week", order: "desc", mode: "sum", format: "compact", reset: "weekly" },
] as const;

export const STATS = [
  { key: "wins", label: "Wins", type: "number", sortOrder: 1 },
  { key: "best_duel", label: "Best Duel", type: "number", sortOrder: 2 },
  { key: "hunt_stage", label: "Bot Hunt Stage", type: "number", sortOrder: 3 },
  { key: "hunt_stars", label: "Bot Hunt Stars", type: "number", sortOrder: 4 },
  { key: "coins", label: "Coins", type: "currency", sortOrder: 5 },
] as const;
const STAT_CEILING = { number: 1e9, currency: 1e12 } as const;

interface Tracked {
  doc: Partial<PlayerDoc>;
  prevWins: number; // wins already counted into the weekly board
}
const tracked = new Map<string, Tracked>(); // userId -> its latest saved state
const dirtyBoards = new Set<string>(); // userIds whose scores changed since the last flush
const pendingWeekly = new Map<string, number>(); // userId -> wins gained, not yet reported

// Called with a player's stored state after a load and after every save.
export function track(userId: string, doc: Partial<PlayerDoc>, isLoad: boolean): void {
  if (!legionId(userId)) return;
  const wins = Math.max(0, Math.floor(Number(doc.wins) || 0));
  const prev = tracked.get(userId);
  const merged = { ...(prev?.doc ?? {}), ...doc };
  const base = isLoad ? wins : prev?.prevWins ?? wins; // a load counts what's already won as seen
  tracked.set(userId, { doc: merged, prevWins: wins });
  if (wins > base) pendingWeekly.set(userId, (pendingWeekly.get(userId) ?? 0) + (wins - base));
  dirtyBoards.add(userId);
}
export function untrack(userId: string): void {
  void flushBoards(userId);
  void flushStats(userId);
  setTimeout(() => tracked.delete(userId), 1000).unref?.();
}

function boardScores(userId: string) {
  const t = tracked.get(userId);
  const lid = legionId(userId);
  if (!t || !lid) return [];
  const out: { board: string; userId: string; score: number }[] = [];
  const wins = Number(t.doc.wins) || 0;
  const best = Number(t.doc.best) || 0;
  if (wins > 0) out.push({ board: "wins", userId: lid, score: Math.floor(wins) });
  if (best > 0) out.push({ board: "best-duel", userId: lid, score: Math.floor(best) });
  const gained = pendingWeekly.get(userId) ?? 0;
  if (gained > 0) out.push({ board: "weekly-wins", userId: lid, score: gained });
  return out;
}

// Max 200 scores per call. A player's weekly gain is cleared only once Boxity accepted it.
export async function flushBoards(only?: string): Promise<void> {
  if (!hosted()) return;
  const ids = only ? [only] : [...dirtyBoards];
  const rows = ids.flatMap((id) => boardScores(id).map((score) => ({ id, score })));
  for (const id of ids) dirtyBoards.delete(id);
  for (let i = 0; i < rows.length; i += 200) {
    const batch = rows.slice(i, i + 200);
    const res = await call("POST", `/v1/leaderboards/hosted/${gameId()}/report`, { boards: BOARDS, scores: batch.map((r) => r.score) });
    console.log("[reports] leaderboards", res.status, JSON.stringify(res.body?.dropped ?? res.body));
    if (res.ok) {
      for (const r of batch) if (r.score.board === "weekly-wins") pendingWeekly.delete(r.id);
    } else {
      for (const r of batch) dirtyBoards.add(r.id); // try again next time
    }
  }
}

const finiteIn = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null);

function statValues(userId: string) {
  const d = tracked.get(userId)?.doc;
  if (!d) return null;
  const stars = Object.values(d.hunt?.stars ?? {}).reduce((a, n) => a + (Number(n) || 0), 0);
  const raw: Record<string, number | null> = {
    wins: finiteIn(d.wins, STAT_CEILING.number),
    best_duel: finiteIn(d.best, STAT_CEILING.number),
    hunt_stage: finiteIn(d.hunt?.top, STAT_CEILING.number),
    hunt_stars: finiteIn(stars, STAT_CEILING.number),
    coins: finiteIn(d.coins, STAT_CEILING.currency),
  };
  const values: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) if (v !== null) values[k] = v;
  return Object.keys(values).length ? values : null;
}

// The profile's game stats: the CURRENT values, batches of 200 players.
export async function flushStats(only?: string): Promise<void> {
  if (!hosted()) return;
  const players = (only ? [only] : [...tracked.keys()])
    .map((id) => ({ userId: legionId(id), values: statValues(id) }))
    .filter((p): p is { userId: string; values: Record<string, number> } => !!p.userId && !!p.values);
  if (!players.length && only) return;
  for (let i = 0; i < Math.max(1, players.length); i += 200) {
    const res = await call("POST", `/v1/games/${gameId()}/stats`, { definitions: STATS, players: players.slice(i, i + 200) });
    console.log("[reports] stats", res.status, JSON.stringify(res.body));
    if (!players.length) break;
  }
}

let installed = false;
// Once at server start: boards flush every 20 s, stats every 60 s, both once more on shutdown.
export function installReporters(): void {
  if (installed || !hosted()) return;
  installed = true;
  setInterval(() => void flushBoards(), 20_000).unref?.();
  setInterval(() => void flushStats(), 60_000).unref?.();
  const drain = (): void => {
    void Promise.allSettled([flushBoards(), flushStats()]);
  };
  process.once("SIGTERM", drain);
  process.once("SIGINT", drain);
}
