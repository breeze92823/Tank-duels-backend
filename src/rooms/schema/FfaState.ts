import { schema, t, type SchemaType } from "@colyseus/schema";

// Free-for-All roster (rooms/FfaRoom.ts). Presence fields use the same names as the Hub's PlayerState so
// presence.ts bounds them the same way; the rest (armour, alive, kills, lives) is owned by the server.
export const FfaPlayer = schema(
  {
    username: t.string().default(""),
    pfp: t.string().default(""),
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
    country: t.string().default(""), // ISO alpha-2, lower case: the antenna flag ("" = the paint's pennant)
    avatar: t.string().default(""),
    emote: t.string().default(""),
    emoteAt: t.float64().default(0),
    // Match (server-owned).
    power: t.float64().default(0), // shown on the name tag
    hp: t.float64().default(0),
    maxHp: t.float64().default(0),
    alive: t.boolean().default(true),
    safe: t.boolean().default(true), // spawn protection: takes no damage
    life: t.uint16().default(0), // bumps on every (re)spawn: clients put the tank at its new spawn pose
    kills: t.uint16().default(0),
    deaths: t.uint16().default(0),
    killedBy: t.string().default(""), // sessionId of the last killer
  },
  "FfaPlayer",
);
export type FfaPlayer = SchemaType<typeof FfaPlayer>;

export const FfaState = schema(
  {
    players: t.map(FfaPlayer), // keyed by sessionId
  },
  "FfaState",
);
export type FfaState = SchemaType<typeof FfaState>;
