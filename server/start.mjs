// DueMate two-process start (v0.11.0, Phase 2 item 2g; v0.18.0:
// Postgres — the database is a managed Render Postgres, not a file,
// so the two processes share it over the network, not over a disk).
//
// ONE Render web service runs BOTH processes, because the app + the
// media bridge must read the same database:
//
//   1. Migrate + seed the database (`node prisma/seed.mjs`) —
//      idempotent: migrations skip what is already applied, the seed
//      exits at once when shops already exist, and the admin
//      bootstrap only runs when no users exist yet. The seed reads
//      DATABASE_URL, which render.yaml injects from the database
//      service. If the seed fails, the app does not start.
//   2. Start the media bridge (`node server/media-bridge.mjs`) in the
//      background — ONLY when MEDIA_STREAM_URL is set. Without it there
//      is no bridge to call, so none is started. The bridge's own port
//      is $MEDIA_BRIDGE_PORT (default 8080).
//   3. Run Next.js (`npm start`) in the foreground. If either process
//      exits, the other is stopped and this script exits with the same
//      code, so Render restarts the service instead of leaving half of
//      it running.
//
// No process manager dependency: plain node:child_process, stdio
// inherited so both processes' logs land in Render's Logs tab.
// SIGTERM/SIGINT are forwarded to both children.
//
// Honest caveat (see DEPLOY.md): Render routes public traffic only to
// the service's single public port ($PORT, the Next.js app). The
// bridge's port is reachable inside the container, not from the public
// internet — so a Twilio Media Stream pointed at wss://host:8080
// cannot reach a Render-hosted bridge. Live media-stream calls need
// the bridge on a host where its port is publicly reachable; the
// Gather-loop calls work unchanged on Render.
import { spawn } from "node:child_process";

const log = (...args) => console.log(`[start ${new Date().toISOString()}]`, ...args);

function run(command, args, opts = {}) {
  // detached: true makes each child the leader of its own process
  // group, so shutdown can SIGTERM the whole group (child + anything
  // it spawned) instead of only the direct child.
  return spawn(command, args, { stdio: "inherit", detached: true, ...opts });
}

async function runOnce(command, args) {
  const child = run(command, args);
  const code = await new Promise((resolve) => child.on("close", resolve));
  return code;
}

const children = [];
let shuttingDown = false;

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      // Kill the whole process GROUP, not just the direct child: a
      // SIGTERM to a wrapper alone leaves the real server orphaned and
      // still serving (caught live in the smoke test: killing start.mjs
      // left next-server running behind `npm start`).
      process.kill(-child.pid, "SIGTERM");
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already gone.
      }
    }
  }
  // Give the groups a moment to die gracefully, then exit with the
  // code that triggered the shutdown.
  setTimeout(() => process.exit(code), 3000);
}

process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));

// 1. Seed (idempotent — see prisma/seed.mjs).
const seedCode = await runOnce("node", ["prisma/seed.mjs"]);
if (seedCode !== 0) {
  log(`seed failed with exit code ${seedCode} — not starting the app`);
  process.exit(seedCode);
}

// 2. Media bridge, only when configured.
if ((process.env.MEDIA_STREAM_URL ?? "").trim()) {
  log("MEDIA_STREAM_URL is set — starting the media bridge");
  const bridge = run("node", ["server/media-bridge.mjs"]);
  children.push(bridge);
  bridge.on("close", (code) => {
    log(`media bridge exited with code ${code} — stopping the service`);
    shutdown(code ?? 1);
  });
} else {
  log("MEDIA_STREAM_URL is not set — media bridge not started (Gather-loop calls still work)");
}

// 3. Next.js in the foreground.
log("starting Next.js (npm start)");
const app = run("npm", ["start"]);
children.push(app);
app.on("close", (code) => {
  log(`Next.js exited with code ${code} — stopping the service`);
  shutdown(code ?? 1);
});
