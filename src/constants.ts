// Keep in step with the client's src/config.js by hand (ECONOMY, UPGRADES, HUNT).
export const ROOM_MAX_CLIENTS = 50;

// Longest accepted strings.
export const NAME_MAX = 64;
// Profile picture URL (Bloxity `pfp`), relayed so other players can see it.
export const PFP_MAX_LEN = 512;

// Shared Hub presence (presence.ts): what the others draw of a player. Pose bounds in metres (the Hub is
// at client HUB.origin, ~1000 m from the arena), the Bloxity avatar JSON relayed as-is, chat lines.
export const POSE_BOUNDS = { xz: 5000, yMin: -100, yMax: 500, speed: 200 };
export const AVATAR_MAX_LEN = 3000;
export const CHAT_MAX_LEN = 120;
export const CHAT_MIN_GAP_MS = 800; // one chat line per player at most this often
export const LOOK_LINES_MAX = 12; // upgrade lines in a look (client UPGRADES.lines)

// Colyseus drops the whole connection for a WebSocket message above this (default 4 KB).
export const MAX_PAYLOAD_BYTES = 128 * 1024;

// How long a dropped connection (WiFi blip, backgrounded tab) may reconnect with the same session.
export const RECONNECT_SECONDS = 20;

// Upper bounds for saved values, so a forged payload cannot store a bogus number. Generous
// ceilings, not game rules.
export const COINS_MAX = 1e12; // client ECONOMY.maxCoins
export const WINS_MAX = 1e9;
export const LEVEL_MAX = 1e6; // best / round (duel level)
export const UPGRADE_LEVEL_MAX = 25; // client UPGRADES.maxLevel
export const LINES_MAX = 32; // upgrade lines (client UPGRADES.lines: armour, engine, tracks, main, secondary, support...)
export const OWNED_MAX = 256; // owned weapon / paint ids
export const HUNT_STAGE_MAX = 1e6;
export const HUNT_STARS_MAX = 3;
export const HUNT_STAGES_SAVED_MAX = 1000;
export const PLAY_SECONDS_MAX = 31_536_000; // ~1 year

// Leaderboards (leaderboard.ts): the saved doc fields ranked, rows per board and how often the
// lists are re-read and re-sent.
export const LEADERBOARD_STATS = ["wins", "best"] as const;
export type LeaderboardStat = (typeof LEADERBOARD_STATS)[number];
export const LEADERBOARD_SIZE = 10;
export const LEADERBOARD_EVERY_MS = 60 * 1000;

// Ids from the client's catalogs (upgrade lines, weapons, paints): camelCase slugs.
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

// The client's per-browser fallback id for players who are not signed in to Bloxity.
// Guests are never persisted.
export const GUEST_ID_PREFIX = "guest-";

// Free-for-All (rooms/FfaRoom.ts, ffa.ts; client config.js FFA: keep the shared numbers in step).
// A drop-in respawn deathmatch in the arena (client ARENA.half = 70 m), real players only: one arena per
// Hub room (client `joinOrCreate("ffa", { hub: <world roomId> })`, filtered by `hub`), open all the time,
// join and leave whenever. The server owns armour, deaths, kills and respawns; each shooter's client
// reports its hits and they are bounded here (hitBudget).
export const FFA = {
  maxPlayers: ROOM_MAX_CLIENTS, // everyone in a Hub room fits in its arena
  tickMs: 100,
  respawnMs: 3000, // dead for at least this long; the client asks (`respawn`) when its death screen is done
  safeMs: 2000, // spawn protection: no damage taken (ends early when the player lands a hit)
  arenaHalf: 70,
  spawnRing: 46, // m from the centre: spawnPoints points on the ring, facing the centre
  spawnPoints: 12,
  spawnY: 0.9, // hull height over the arena floor at rest (the pose until the client's own arrives)
  // Reported numbers (the client's own stats) and the bounds on reported hits.
  maxHpCap: 1e31, // armour (client hp grows ~x1.07 per level; generous)
  minHp: 50,
  dpsSlack: 2.5, // budget refill = reported dps x this (armour zones, splash on several tanks, burns)
  burstSlack: 2, // budget size = reported burst x this + 2 s of dps
  hitRange: 200, // m between shooter and target (the arena's diagonal is ~198)
} as const;
