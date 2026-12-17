import { call, gameId, gameSlug, hosted, retryUntil } from "./bloxity.js";

// Boxity events (Double Coins weekends, ...): the server declares the knobs it can honour, then
// follows the values Boxity sets while an event runs, and tells every client. The game draws no
// event UI (Boxity shows the banner); it only applies the values.
export const KNOBS = [
  {
    key: "coinsMultiplier", kind: "multiplier", group: "reward", role: "coins", label: "Coins",
    describe: "Multiplies every Coin a player earns from duels, kills and Bot Hunt stages.",
    min: 1, max: 3, step: 0.5, tags: ["generous", "any", "weekend"], visible: true,
  },
  {
    key: "timeOfDay", kind: "choice", group: "look", role: "timeOfDay", label: "Time of day",
    describe: "Whether the arenas are lit by day or by night.",
    choices: ["day", "night"], default: "day", tags: ["cozy", "spooky", "halloween", "any"], visible: false,
  },
] as const;

export interface KnobMessage {
  knobs: Record<string, number | string | boolean>;
  events: { id: string; name: string; emoji?: string; endsAt?: string | number }[];
}

const DEFAULTS: KnobMessage["knobs"] = { coinsMultiplier: 1, timeOfDay: "day" };
let current: KnobMessage = { knobs: { ...DEFAULTS }, events: [] };
let version = "";
const listeners = new Set<(m: KnobMessage) => void>();

export const knobMessage = (): KnobMessage => current;
export function onKnobsChange(fn: (m: KnobMessage) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Boxity may pick any value in a declared range; anything else falls back to the default.
function sanitizeKnobs(raw: unknown): KnobMessage["knobs"] {
  const k = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const m = k.coinsMultiplier;
  const t = k.timeOfDay;
  return {
    coinsMultiplier: typeof m === "number" && Number.isFinite(m) ? Math.min(3, Math.max(1, m)) : 1,
    timeOfDay: t === "night" ? "night" : "day",
  };
}

// Once at server start: declare (retried every 30 s; stops on 401/403), then poll the live values.
export function installEvents(): void {
  if (!hosted()) return;
  const base = `/v1/game-events/hosted/${gameId()}`;
  retryUntil(async () => {
    const res = await call("POST", `${base}/declare`, { gameSlug: gameSlug(), knobs: KNOBS });
    console.log("[events] declare", res.status, JSON.stringify(res.body?.rejected ?? []));
    if (res.status === 401 || res.status === 403) return true;
    if (res.ok) void poll();
    return res.ok;
  });
}

async function poll(): Promise<void> {
  let wait = 60;
  try {
    const res = await call("GET", `${base()}/active?gameSlug=${encodeURIComponent(gameSlug())}`);
    if (res.ok && res.body) {
      wait = Math.max(15, Number(res.body.pollSeconds) || 60);
      if (res.body.version !== version) {
        version = String(res.body.version ?? "");
        current = {
          knobs: sanitizeKnobs(res.body.knobs),
          events: Array.isArray(res.body.events) ? res.body.events.slice(0, 5).map((e: any) => ({ id: String(e.id), name: String(e.name ?? ""), emoji: e.emoji, endsAt: e.endsAt })) : [],
        };
        for (const fn of listeners) fn(current);
      }
    }
  } catch (err) {
    console.warn("[events] poll failed", err);
  }
  setTimeout(() => void poll(), wait * 1000).unref?.();
}
const base = () => `/v1/game-events/hosted/${gameId()}`;
