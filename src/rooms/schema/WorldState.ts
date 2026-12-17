import { schema, t, type SchemaType } from "@colyseus/schema";
import { FfaPlayer } from "./FfaPlayer.js";

// The live roster: who is in the room and what the others draw of them in the shared Hub
// (presence.ts). Durable progress lives in Mongo (src/db.ts).
export const PlayerState = schema(
  {
    username: t.string().default(""), // verified Bloxity name (or the guest's), not the save's
    signedIn: t.boolean().default(false), // has a Bloxity id: only signed-in players are saved
    pfp: t.string().default(""), // Bloxity profile picture URL ("" = none)
    // Presence (`pose`): "hub" = drawn in the shared Hub; "" = in a duel / range / Bot Hunt (hidden).
    area: t.string().default(""),
    x: t.float32().default(0),
    y: t.float32().default(0),
    z: t.float32().default(0),
    qx: t.float32().default(0), // hull rotation (unit quaternion)
    qy: t.float32().default(0),
    qz: t.float32().default(0),
    qw: t.float32().default(1),
    turret: t.float32().default(0), // turret yaw, rad, hull space
    gun: t.float32().default(0), // gun elevation, rad
    speed: t.float32().default(0), // m/s, signed (track spin, dust)
    // Look (`look`): paint id, "line:level,..." and "main,secondary,support" weapon ids, country.
    paint: t.string().default(""),
    tiers: t.string().default(""),
    loadout: t.string().default(""),
    country: t.string().default(""), // ISO alpha-2, lower case: the antenna flag ("" = the paint's pennant)
    avatar: t.string().default(""), // Bloxity look JSON { equipped, proportions, skin }, "" = default crew
    emote: t.string().default(""), // Boxity emote id playing ("" = none)
    emoteAt: t.float64().default(0), // server ms the emote started (restarts it)
  },
  "PlayerState",
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const WorldState = schema(
  {
    players: t.map(PlayerState), // keyed by sessionId
    ffa: t.map(FfaPlayer), // this room's Free-for-All arena (ffaArena.ts), keyed by sessionId
  },
  "WorldState",
);
export type WorldState = SchemaType<typeof WorldState>;
