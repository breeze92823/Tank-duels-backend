import { MongoClient, type Collection } from "mongodb";

import { LEADERBOARD_STATS } from "./constants.js";

// Bloxity Legion hosting injects MONGODB_URI per game+channel -- an isolated database with
// scoped credentials. A local `npm start` normally has no Mongo reachable, so a missing or
// unreachable URI must degrade to "no persistence" rather than crash the room.

// The persisted client state (what `saveProgress` carries, see sanitize.ts and the client's
// profile.js `data`). The client keeps nothing in the browser: this document is the player's save.
export interface PlayerDoc {
  _id: string; // Bloxity user id -- see WorldRoom.ts (guests are never saved)
  username?: string; // display name as of the last save
  coins?: number; // the one spendable currency
  wins?: number; // duels won (gates the Mk tiers)
  best?: number; // highest duel level won (only ever goes up)
  round?: number; // the next duel level
  levels?: Record<string, number>; // upgrade line -> level 1..25
  weapons?: string[]; // owned weapon ids
  loadout?: SavedLoadout; // equipped weapon per slot (support may be null)
  paints?: string[]; // owned paint ids
  paint?: string; // equipped paint
  hunt?: SavedHunt; // Bot Hunt progress
  tutorialDone?: boolean;
  tutorialPaid?: boolean;
  firstDuelDone?: boolean;
  boostUntil?: number; // epoch ms a Double Coins video reward runs until
  lastSeen?: number; // epoch ms of the last activity
  // Video items (videoRewards.ts): written only by the server, never by saveProgress.
  videoProgress?: Record<string, number>; // item id -> videos watched toward it
  version: number;
  updatedAt: Date;
}

export type SavedLoadout = Record<string, string | null>;
export interface SavedHunt {
  top: number; // highest unlocked stage
  stars: Record<string, number>; // stage -> best stars (1-3)
}

let client: MongoClient | null = null;
let players: Collection<PlayerDoc> | null = null;

export async function connectDb(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.warn("[db] MONGODB_URI not set -- player progress will not persist");
    return;
  }
  try {
    client = new MongoClient(uri);
    await client.connect();
    // No dbName passed to .db() -- the injected URI already points at this game+channel's database.
    players = client.db().collection<PlayerDoc>("players");
    console.log("[db] connected to MongoDB");
    // The leaderboards sort and count by these (leaderboard.ts).
    for (const stat of LEADERBOARD_STATS) {
      players.createIndex({ [stat]: -1 }).catch((err) => console.warn(`[db] index on ${stat} failed`, err));
    }
  } catch (err) {
    console.warn("[db] connect failed -- player progress will not persist:", err);
    client = null;
    players = null;
  }
}

// Null whenever Mongo is unset/unreachable -- every caller must treat that as "skip persistence".
export function getPlayers(): Collection<PlayerDoc> | null {
  return players;
}

// Test-only seam: exercise the save/load logic against an in-memory fake collection.
export function __setPlayersForTest(fake: Collection<PlayerDoc> | null): void {
  players = fake;
}
