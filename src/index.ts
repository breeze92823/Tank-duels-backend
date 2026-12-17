import { listen } from "@colyseus/tools";

import app from "./app.config.js";
import { connectDb } from "./db.js";
import { declareBadges } from "./badges.js";
import { installEvents } from "./events.js";
import { installReporters } from "./reports.js";
import { declareVideoRewards } from "./videoRewards.js";

// Player-progress persistence (src/db.ts) connects before the room accepts
// players; connectDb() itself never throws or hangs (degrades to "no persistence").
await connectDb();

// Boxity integrations (no-ops without the hosting credentials): reports, badges, events, revive videos.
installReporters();
declareBadges();
installEvents();
declareVideoRewards();

// Listens on PORT (or 2567).
listen(app);
