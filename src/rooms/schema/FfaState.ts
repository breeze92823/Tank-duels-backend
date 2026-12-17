import { schema, t, type SchemaType } from "@colyseus/schema";

// Free-for-All roster (rooms/FfaRoom.ts). Presence fields use the same names as the Hub's PlayerState so
// presence.ts bounds them the same way; the rest (armour, alive, kills, place) is owned by the server.
export const FfaPlayer = schema(
  {
    username: t.string().default(""),
    pfp: t.string().default(""),
    slot: t.uint8().default(0), // spawn slot on the ring (constants FFA.spawnRing)
    // Presence (`pose`, `look`, `setAvatar`; presence.ts). `area` is unused here.
    area: t.string().default(""),
    x: t.float32().default(0),
    y: t.float32().default(0),
    z: t.float32().default(0),
    qx: t.float32().default(0),
    qy: t.float32().default(0),
    qz: t.float32().default(0),
    qw: t.float32().default(1),
    turret: t.float32().default(0),
    gun: t.float32().default(0),
    speed: t.float32().default(0),
    paint: t.string().default(""),
    tiers: t.string().default(""),
    loadout: t.string().default(""),
    avatar: t.string().default(""),
    emote: t.string().default(""),
    emoteAt: t.float64().default(0),
    // Match (server-owned).
    power: t.float64().default(0), // shown on the name tag
    hp: t.float64().default(0),
    maxHp: t.float64().default(0),
    alive: t.boolean().default(true),
    kills: t.uint8().default(0),
    place: t.uint8().default(0), // 0 = still in it; 1 = winner
    killedBy: t.string().default(""), // sessionId ("" = the zone / left)
    gone: t.boolean().default(false), // left the room mid-match (the wreck stays)
  },
  "FfaPlayer",
);
export type FfaPlayer = SchemaType<typeof FfaPlayer>;

export const FfaState = schema(
  {
    players: t.map(FfaPlayer), // keyed by sessionId
    phase: t.string().default("lobby"), // lobby | playing | results
    countdown: t.float32().default(0), // lobby: s to the start (0 = waiting for players); playing: intro s left
    zoneX: t.float32().default(0),
    zoneZ: t.float32().default(0),
    zoneR: t.float32().default(100),
    zoneToX: t.float32().default(0), // where the circle is heading (drawn as the next circle)
    zoneToZ: t.float32().default(0),
    zoneToR: t.float32().default(100),
    zoneStep: t.int8().default(-1),
    zoneShrinkIn: t.float32().default(0), // s until the current step starts shrinking (0 = shrinking/done)
    zoneDps: t.float32().default(0), // share of max armour per s outside
    aliveCount: t.uint8().default(0),
    started: t.uint8().default(0), // players at the start
    winner: t.string().default(""), // sessionId
  },
  "FfaState",
);
export type FfaState = SchemaType<typeof FfaState>;
