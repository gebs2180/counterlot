/**
 * Worker entry point: the React Router server build behind the fetch handler in ./handler.ts, and the daily
 * Cron Trigger (./scheduled.ts) that deletes entrants' personal data on schedule.
 *
 * Sentry goes here when the app gets a DSN: see app/lib/observability.server.ts.
 */
import { createRequestHandler } from "react-router";

import { createFetchHandler } from "./handler";
import { scheduled } from "./scheduled";

const requestHandler = createRequestHandler(() => import("virtual:react-router/server-build"), import.meta.env.MODE);

export default {
  fetch: createFetchHandler(requestHandler),
  scheduled,
} satisfies ExportedHandler<Env>;
