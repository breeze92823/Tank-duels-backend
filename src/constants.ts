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
// Last tank standing in the arena (client ARENA.half = 70 m), real players only. The server owns armour,
// deaths, kills, the zone and the placings; each shooter's client reports its hits and they are bounded
// here (hitBudget). Matchmaking: rooms are filtered by the Power band the client computes (`band`).
export const FFA = {
  maxPlayers: 8,
  minPlayers: 2,
  lobbyCountdown: 15, // s once minPlayers are in (a full room starts after fullCountdown)
  fullCountdown: 3,
  intro: 3, // s after the start before anyone may hurt anyone (the client's FIGHT countdown)
  bands: 6, // Power bands 0..bands-1 (client FFA.bands boundaries)
  tickMs: 100,
  resultsLinger: 12, // s the room stays up after the result before it closes
  arenaHalf: 70,
  spawnRing: 46, // m from the centre; slot i at angle (i + 0.5) / maxPlayers turns
  spawnY: 0.9, // hull height over the arena floor at rest (the pose until the client's own arrives)
  // The safe zone: a circle that starts over the whole arena and shrinks in steps; each step waits, then
  // shrinks to `r` (m) over `shrink` s toward a random centre inside the old circle. `dps` = share of max
  // armour lost per second outside the zone during that step.
  zoneStart: 100, // covers the corners (70 x sqrt 2)
  zoneCentreMax: 50, // |x|, |z| of a zone centre
  zoneSteps: [
    { wait: 25, shrink: 15, r: 70, dps: 0.03 },
    { wait: 20, shrink: 15, r: 48, dps: 0.05 },
    { wait: 20, shrink: 15, r: 30, dps: 0.07 },
    { wait: 15, shrink: 12, r: 16, dps: 0.1 },
    { wait: 12, shrink: 10, r: 6, dps: 0.15 },
    { wait: 10, shrink: 10, r: 0, dps: 0.25 },
  ],
  // Reported numbers (the client's own stats) and the bounds on reported hits.
  maxHpCap: 1e31, // armour (client hp grows ~x1.07 per level; generous)
  minHp: 50,
  dpsSlack: 2.5, // budget refill = reported dps x this (armour zones, splash on several tanks, burns)
  burstSlack: 2, // budget size = reported burst x this + 2 s of dps
  hitRange: 200, // m between shooter and target (the arena's diagonal is ~198)
} as const;
