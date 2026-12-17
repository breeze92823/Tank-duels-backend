import { ColyseusTestServer, boot } from "@colyseus/testing";

import appConfig from "../src/app.config.js";

// One test server for every test file: booting appConfig twice in one mocha run breaks the second
// boot. Mocha's --exit tears it down at the end. `boot` always listens on 2568 for a Server instance;
// TEST_PORT picks another port when that one is taken.
let server: Promise<ColyseusTestServer<typeof appConfig>> | null = null;
async function start() {
  const port = Number(process.env.TEST_PORT) || 0;
  if (!port) return boot(appConfig);
  await appConfig.listen(port);
  return new ColyseusTestServer(appConfig);
}
export const testServer = () => (server ??= start());
