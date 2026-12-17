import { NAME_MAX, PFP_MAX_LEN } from "./constants.js";
import { hosted, verifyGameToken } from "./bloxity.js";

export function sanitizeName(raw: unknown): string {
  return typeof raw === "string" ? raw.slice(0, NAME_MAX) : "";
}

export function sanitizePfp(raw: unknown): string {
  return typeof raw === "string" && raw.length <= PFP_MAX_LEN && /^https?:\/\//i.test(raw) ? raw : "";
}

export interface IdentityClaim {
  username?: string;
  userId?: string;
  pfp?: string;
  token?: string;
}

// Who a connection is (every room uses this). On Boxity hosting only a token Boxity verifies counts
// (never an id the client claims); without a token the player is a guest. Local development (no Boxity
// credentials) trusts the claimed id so the game can be tried without a portal.
export async function resolveIdentity(o?: IdentityClaim): Promise<{ userId: string; username: string; pfp: string }> {
  if (hosted()) {
    const user = await verifyGameToken(o?.token);
    return user ? { userId: user.id, username: sanitizeName(user.username), pfp: sanitizePfp(user.pfp) } : { userId: "", username: sanitizeName(o?.username) || "Guest", pfp: sanitizePfp(o?.pfp) };
  }
  return { userId: typeof o?.userId === "string" ? o.userId : "", username: sanitizeName(o?.username), pfp: sanitizePfp(o?.pfp) };
}
