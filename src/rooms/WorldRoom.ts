import { Room, Client, CloseCode } from "colyseus";
import { WorldState, PlayerState } from "./schema/WorldState.js";
import { CHAT_MIN_GAP_MS, FFA, GUEST_ID_PREFIX, LEADERBOARD_EVERY_MS, RECONNECT_SECONDS, ROOM_MAX_CLIENTS } from "../constants.js";
import { getPlayers, type PlayerDoc } from "../db.js";
import { sanitizeProgress } from "../sanitize.js";
import { ranksOf, topBoards } from "../leaderboard.js";
import { resolveIdentity, type IdentityClaim } from "../identity.js";
import { awardBadges, forgetBadges, syncBadges } from "../badges.js";
import { knobMessage, onKnobsChange } from "../events.js";
import { track, untrack } from "../reports.js";
import { earnVideo } from "../videoRewards.js";
import { applyAvatar, applyEmote, applyLook, applyPose, chatText } from "../presence.js";
import { FfaArena } from "../ffaArena.js";

/**
 * Room every client joins via `client.joinOrCreate("world", { userId, username })`. Loads and
 * saves each signed-in player's progress (MongoDB, see db.ts) -- the client keeps no save of its
 * own, so this is the only place progress lives. The game is client-authoritative: no gameplay
 * rules live here, saves are only bounded (sanitize.ts). Full rooms spill into a fresh one
 * automatically (maxClients).
 */
export class WorldRoom extends Room<{ state: WorldState }> {
  state = new WorldState();
  maxClients = ROOM_MAX_CLIENTS;

  // sessionId -> user id (Bloxity id). Deliberately NOT part of WorldState: it only gates this
  // room's own Mongo reads/writes. Guests have no entry.
  userIds = new Map<string, string>();

  // sessionIds that already got a progress/noProgress answer for their current identity.
  private identified = new Set<string>();
  // sessionId -> the player's stored save as last read / written (what reports and badges use).
  private stored = new Map<string, Partial<PlayerDoc>>();
  // sessionId -> videos watched per item (videoRewards.ts), read with the save; kept for guests for the connection.
  private videoProgress = new Map<string, Record<string, number>>();
  // sessionId -> when its last chat line went out (rate limit).
  private lastChat = new Map<string, number>();
  // sessionIds whose current identity's save has been read: only these may write. A save sent
  // before the load answered would overwrite the stored progress with a fresh player's defaults.
  private loaded = new Set<string>();
  // This room's Free-for-All arena (roster `state.ffa`).
  private arena = new FfaArena(this.state.ffa, () => this.clients);

  messages = {
    // Debounced push of the client's whole progress. Upserts, so a first save creates the document.
    saveProgress: async (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      const patch = sanitizeProgress(msg);
      if (!p || !patch || !this.loaded.has(client.sessionId)) return;

      const userId = this.userIds.get(client.sessionId);
      if (!userId) return;
      const players = getPlayers();
      if (!players) return; // Mongo unset/unreachable -- degrade silently
      // The best duel level only ever goes up ($max), so a stale or replayed save can't lower it.
      const { best, ...rest } = patch;
      try {
        await players.updateOne(
          { _id: userId },
          {
            // Display name comes from this connection's own PlayerState, not `msg`.
            $set: { ...rest, username: p.username || "Player", updatedAt: new Date() },
            ...(best !== undefined && { $max: { best } }),
            $setOnInsert: { version: 1 },
          },
          { upsert: true },
        );
      } catch (err) {
        console.warn("[WorldRoom] saveProgress failed", err);
        return;
      }
      // What Boxity reports (stats, boards) and awards (badges) comes from the stored save.
      track(userId, patch, false);
      const stored = this.stored.get(client.sessionId);
      if (stored) Object.assign(stored, patch);
      void awardBadges(userId, stored ?? patch);
    },
    // A watched video toward a video item: `msg` { id, rewardToken }. The server verifies the token with
    // Boxity, adds 1 to the item's saved progress and answers `videoItemResult` (with the grant when the
    // count is reached; the progress resets in the same save). The client applies the grant.
    videoItem: async (client: Client, msg: { id?: unknown; rewardToken?: unknown }) => {
      const sid = client.sessionId;
      const progress = this.videoProgress.get(sid);
      if (!progress || !this.loaded.has(sid)) return client.send("videoItemResult", { ok: false, reason: "loading", id: msg?.id });
      const userId = this.userIds.get(sid);
      const round = Number(this.stored.get(sid)?.round) || 1;
      const r = await earnVideo(progress, msg?.id, msg?.rewardToken, userId, round);
      if (!r.ok || !r.id) return client.send("videoItemResult", r);
      const next = { ...progress, [r.id]: r.progress ?? 0 };
      const players = getPlayers();
      if (userId && players) {
        try {
          await players.updateOne({ _id: userId }, { $set: { videoProgress: next, updatedAt: new Date() }, $setOnInsert: { version: 1 } }, { upsert: true });
        } catch (err) {
          console.warn("[WorldRoom] videoItem save failed", err);
          return client.send("videoItemResult", { ok: false, reason: "save", id: r.id }); // not stored: not counted
        }
      }
      if (this.videoProgress.get(sid) === progress) this.videoProgress.set(sid, next);
      client.send("videoItemResult", { ...r, serverTime: Date.now() });
    },
    // Shared Hub presence (presence.ts): the sender's pose ~10x/s, its tank's look, its Bloxity avatar and
    // emote, relayed through the roster so every client in the Hub draws it.
    pose: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyPose(p, msg);
    },
    look: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyLook(p, msg);
      this.arena.look(client.sessionId, msg);
    },
    setAvatar: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyAvatar(p, msg);
      this.arena.avatar(client.sessionId, msg);
    },
    emote: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyEmote(p, msg);
    },
    // A line the player typed in Boxity's chat: shown over their tank to the others in the Hub (Boxity
    // draws the chat feed itself). Rate-limited and bounded; never stored.
    chat: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      const text = chatText(msg);
      const now = Date.now();
      if (!p || !text || p.area !== "hub" || now - (this.lastChat.get(client.sessionId) ?? 0) < CHAT_MIN_GAP_MS) return;
      this.lastChat.set(client.sessionId, now);
      this.broadcast("chat", { sessionId: client.sessionId, text }, { except: client });
    },
    // Free-for-All (ffaArena.ts): in and out of this room's arena, and what happens there.
    ffaJoin: (client: Client, msg: { stats?: unknown; look?: unknown }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      p.area = "ffa"; // the Launch Pad counts them; their Hub tank hides at once
      this.arena.join(client.sessionId, p, msg);
    },
    ffaLeave: (client: Client) => this.arena.leave(client.sessionId),
    ffaPose: (client: Client, msg: unknown) => this.arena.pose(client.sessionId, msg),
    ffaStats: (client: Client, msg: unknown) => this.arena.stats(client.sessionId, msg),
    ffaHit: (client: Client, msg: { target?: unknown; amount?: unknown }) => this.arena.hit(client.sessionId, msg),
    ffaRespawn: (client: Client) => this.arena.respawn(client.sessionId),
    ffaFire: (client: Client, msg: { w?: unknown; p?: unknown; d?: unknown; v?: unknown; lock?: unknown }) => this.arena.fire(client.sessionId, msg),
    // Re-states identity after a login/logout that happens AFTER join (a guest who signs in
    // mid-session). The server answers with progress/noProgress for the new identity.
    identify: async (client: Client, msg: { username?: string; userId?: string; pfp?: string; token?: string }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      const who = await this.resolveIdentity(msg);
      if (this.state.players.get(client.sessionId) !== p) return;
      p.username = who.username;
      p.pfp = who.pfp;
      this.setUserId(client, p, who.userId);
    },
  };

  // Leaderboards (leaderboard.ts): everyone gets the top lists + their own ranks every
  // LEADERBOARD_EVERY_MS, and once right after their save loads.
  onCreate() {
    this.clock.setInterval(() => {
      for (const c of this.clients) void this.sendLeaderboard(c);
    }, LEADERBOARD_EVERY_MS);
    // Boxity events (events.ts): every client gets the live knob values when they change.
    const off = onKnobsChange((m) => this.broadcast("knobs", m));
    this.clock.setInterval(() => this.arena.tick(), FFA.tickMs);
    this.onDispose = () => off();
  }

  // Who the connection is (identity.ts: a Boxity-verified token on hosting, the claimed id locally).
  private resolveIdentity(o?: IdentityClaim) {
    return resolveIdentity(o);
  }

  // `leaderboard` { boards: { wins|best: [{ name, value }] }, ranks: { stat: n | null } }.
  private async sendLeaderboard(client: Client) {
    const userId = this.userIds.get(client.sessionId) ?? "";
    const [boards, ranks] = await Promise.all([topBoards(), ranksOf(userId)]);
    if (!this.state.players.has(client.sessionId)) return;
    try {
      client.send("leaderboard", { boards, ranks });
    } catch {
      // Gone meanwhile.
    }
  }

  async onJoin(client: Client, options?: { username?: string; userId?: string; pfp?: string; token?: string; pose?: unknown; look?: unknown; avatar?: string }) {
    const who = await this.resolveIdentity(options);
    const p = new PlayerState();
    p.username = who.username;
    p.pfp = who.pfp;
    // Presence from the join options, so the others draw the newcomer at once.
    applyPose(p, options?.pose);
    applyLook(p, options?.look);
    applyAvatar(p, options);
    this.state.players.set(client.sessionId, p);
    this.setUserId(client, p, who.userId);
    client.send("knobs", knobMessage());
  }

  // A deliberate `room.leave()` closes with CONSENTED -- drop the player at once. Anything
  // else (WiFi blip, backgrounded tab) gets RECONNECT_SECONDS to reconnect with the same session.
  async onLeave(client: Client, code?: number) {
    if (code === CloseCode.CONSENTED) {
      void this.stampLastSeen(client.sessionId);
      this.forgetSession(client.sessionId);
      return;
    }
    // While it may still reconnect, the dropped player's tank leaves everyone's Hub (no frozen tank);
    // its next pose after a reconnect brings it back.
    const p = this.state.players.get(client.sessionId);
    if (p) p.area = "";
    this.arena.leave(client.sessionId); // no frozen tank in the arena either; the client rejoins it
    try {
      await this.allowReconnection(client, RECONNECT_SECONDS);
    } catch {
      void this.stampLastSeen(client.sessionId);
      this.forgetSession(client.sessionId);
    }
  }

  // Server-clock "last seen" for a player who has really gone. Call before forgetSession.
  private async stampLastSeen(sessionId: string) {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return;
    try {
      await players.updateOne({ _id: userId }, { $set: { lastSeen: Date.now() } });
    } catch (err) {
      console.warn("[WorldRoom] stampLastSeen failed", err);
    }
  }

  // Drops a session's per-connection bookkeeping.
  private forgetSession(sessionId: string) {
    const userId = this.userIds.get(sessionId);
    if (userId && !this.clients.some((c) => c.sessionId !== sessionId && this.userIds.get(c.sessionId) === userId)) {
      untrack(userId);
      forgetBadges(userId);
    }
    this.stored.delete(sessionId);
    this.videoProgress.delete(sessionId);
    this.lastChat.delete(sessionId);
    this.arena.leave(sessionId);
    this.state.players.delete(sessionId);
    this.userIds.delete(sessionId);
    this.identified.delete(sessionId);
    this.loaded.delete(sessionId);
  }

  // Client-trusted Bloxity user id (guest ids are dropped, see GUEST_ID_PREFIX). A forged id can
  // only read/overwrite the SENDER's own save (there is no cross-player read in `saveProgress`).
  // Called from both onJoin and `identify`; answers with progress / noProgress / serverError.
  private setUserId(client: Client, p: PlayerState, raw: string) {
    let userId = raw.slice(0, 128);
    // Guests (client-made `guest-...` ids) get no identity: nothing is loaded or saved for them.
    if (userId.startsWith(GUEST_ID_PREFIX)) userId = "";
    const prev = this.userIds.get(client.sessionId) || "";
    // No change (e.g. a username-only identify) -- but the very first call must still answer.
    if (userId === prev && this.identified.has(client.sessionId)) return;
    this.identified.add(client.sessionId);
    this.loaded.delete(client.sessionId); // no writes until the new identity's save is read
    p.signedIn = !!userId;

    if (userId) {
      // Evict any OTHER live session already claiming this account, so one account never has
      // two racing Mongo writers (a crashed tab lingers up to RECONNECT_SECONDS via
      // allowReconnection in onLeave).
      for (const [sid, uid] of this.userIds) {
        if (sid === client.sessionId || uid !== userId) continue;
        this.forgetSession(sid);
        const stale = this.clients.find((c) => c.sessionId === sid);
        if (stale) {
          try {
            stale.leave(CloseCode.CONSENTED);
          } catch {
            // Already gone -- nothing to clean up.
          }
        }
      }
      this.userIds.set(client.sessionId, userId);
    } else {
      // No identity: stop persisting for this connection. (The client flushes a final
      // saveProgress under the OLD id before sending `identify`.)
      this.userIds.delete(client.sessionId);
    }

    void this.loadProgress(client, userId, p);
  }

  // Sends the saved doc to just this client so it can hydrate its state ("progress"), or
  // "noProgress" when there is nothing to load (new account, guest, or Mongo unset). A failed read
  // sends "serverError" and keeps saving off, so a save that could not be read is never overwritten.
  private async loadProgress(client: Client, userId: string, p: PlayerState) {
    const players = getPlayers();
    let doc: PlayerDoc | null = null;
    if (userId && players) {
      try {
        doc = await players.findOne({ _id: userId });
      } catch (err) {
        console.warn("[WorldRoom] loadProgress failed", err);
        client.send("serverError", {});
        return;
      }
    }
    // The player may have left, or switched identity again, while the read was in flight.
    if (this.state.players.get(client.sessionId) !== p || (this.userIds.get(client.sessionId) ?? "") !== userId) return;

    this.loaded.add(client.sessionId);
    const now = Date.now();
    const clean = doc ? sanitizeProgress(doc) ?? {} : {};
    this.stored.set(client.sessionId, { ...clean });
    const vp = doc?.videoProgress && typeof doc.videoProgress === "object" ? doc.videoProgress : {};
    this.videoProgress.set(client.sessionId, Object.fromEntries(Object.entries(vp).filter(([, n]) => Number.isFinite(n) && n >= 0).slice(0, 32)));
    if (!doc) client.send("noProgress", { serverTime: now });
    else client.send("progress", { ...clean, serverTime: now });
    if (userId) {
      track(userId, clean, true);
      void syncBadges(userId, clean);
    }
    client.send("videoProgress", this.videoProgress.get(client.sessionId) ?? {});
    client.send("knobs", knobMessage()); // again: the client registers its handler after the join answers
    void this.sendLeaderboard(client);
  }
}
