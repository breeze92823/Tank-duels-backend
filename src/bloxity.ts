// Boxity hosting: the pod gets BLOXITY_API_URL / BLOXITY_GAME_ID / BLOXITY_GAME_SLUG /
// BLOXITY_REPORT_TOKEN. Every server-side Boxity call (token check, stats, leaderboards, badges,
// events, video rewards) goes through here and never throws: without those variables (local dev)
// `hosted()` is false and everything is a no-op.
const REQUEST_TIMEOUT_MS = 8000;

export const apiUrl = () => (process.env.BLOXITY_API_URL || "https://api.bloxity.io").replace(/\/$/, "");
export const gameId = () => process.env.BLOXITY_GAME_ID || "";
export const gameSlug = () => process.env.BLOXITY_GAME_SLUG || "tank-duels";
const reportToken = () => process.env.BLOXITY_REPORT_TOKEN || "";

// True on Boxity hosting (the report credentials exist), false on a dev machine.
export const hosted = () => !!(gameId() && reportToken());

export interface CallResult<T = any> {
  ok: boolean;
  status: number;
  body: T | null;
}

// JSON request with a timeout. `bearer` = the credential to send (default: the game's report token).
export async function call<T = any>(method: "GET" | "POST", path: string, body?: unknown, bearer: string = reportToken()): Promise<CallResult<T>> {
  try {
    const res = await fetch(`${apiUrl()}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(bearer && { Authorization: `Bearer ${bearer}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    let parsed: T | null = null;
    try {
      parsed = (await res.json()) as T;
    } catch {
      // No JSON body.
    }
    return { ok: res.ok, status: res.status, body: parsed };
  } catch (err) {
    console.warn(`[bloxity] ${method} ${path} failed:`, (err as Error)?.message ?? err);
    return { ok: false, status: 0, body: null };
  }
}

// The Boxity identity reports use: "legion_<id>" (any "#m..." mode suffix stripped). Guests and
// anything else have no Boxity account: null.
export function legionId(userId: string | undefined): string | null {
  if (!userId || userId.startsWith("guest-")) return null;
  const id = userId.split("#")[0];
  return id.startsWith("legion_") ? id : `legion_${id}`;
}

export interface VerifiedUser {
  id: string; // user._id: the account id for saves
  username: string;
  pfp: string;
}

// Checks a Legion.SDK.auth.getToken() token with Boxity. null = no valid account (a guest).
export async function verifyGameToken(token: unknown): Promise<VerifiedUser | null> {
  if (typeof token !== "string" || !token || token.length > 4096) return null;
  const res = await call<{ valid?: boolean; user?: { _id?: string; username?: string; displayName?: string; pfp?: string } }>(
    "POST",
    "/v1/auth/game-token/verify",
    { gameSlug: gameSlug() },
    token,
  );
  const u = res.body?.user;
  if (!res.ok || !res.body?.valid || !u?._id) return null;
  return { id: String(u._id), username: String(u.displayName || u.username || "Player"), pfp: typeof u.pfp === "string" ? u.pfp : "" };
}

// Repeats `fn` every `ms` until it returns true (declarations: retried every 30 s).
export function retryUntil(fn: () => Promise<boolean>, ms = 30_000): void {
  const tick = async () => {
    try {
      if (await fn()) return;
    } catch {
      // Try again.
    }
    setTimeout(tick, ms).unref?.();
  };
  void tick();
}
