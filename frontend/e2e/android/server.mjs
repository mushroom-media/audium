// The audium server the Android app tests connect to: the dev image (as the quality gate's
// browser checks) with a small library of real audio files from `gen-testlib --mode files`, so
// the app can download and play them. Fresh volumes each run: same data every time.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The app's way to the server: `adb reverse` to this port on the host, where the tests' own
 * relay (app.ts, `link`) passes it on to the container. The relay is the network the tests can
 * cut. */
export const PORT = Number(process.env.AUDIUM_E2E_ANDROID_PORT ?? 8095);
/** The container's port on the host. */
export const SERVER_PORT = PORT + 1;
/** The account of this test server only (created from AUDIUM_ADMIN_*), never a real one. */
export const USER = "e2e";
export const PASSWORD = "e2e-android-password";
/** 40 tracks in 4 albums (seed 42), see backend/audium/devtools/gen_testlib.py. */
export const TRACKS = 40;
/** The address the app is given (through the relay); the host reaches the server at SERVER_URL. */
export const SERVER = `http://localhost:${PORT}`;
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;

const NAME = "audium-e2e-android";
const DATA = `${NAME}-data`;
const MUSIC = `${NAME}-music`;
const IMAGE = "audium:dev";
const BACKEND = fileURLToPath(new URL("../../../backend", import.meta.url));

function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function quiet(...args) {
  try {
    docker(...args);
  } catch {
    /* not there */
  }
}

export function stopServer() {
  quiet("rm", "-f", NAME);
  quiet("volume", "rm", DATA, MUSIC);
}

async function api(path, init = {}, cookie = "") {
  const res = await fetch(`${SERVER_URL}/api${path}`, {
    ...init,
    headers: { "X-Requested-With": "audium", "Content-Type": "application/json", Cookie: cookie },
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res;
}

/** Polls `check` every half second until it returns true; fails after `ms`. */
async function until(what, check, ms) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`test server: timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

export async function startServer() {
  try {
    docker("image", "inspect", IMAGE);
  } catch {
    throw new Error(`Docker image ${IMAGE} is missing: build it with \`docker compose -f docker-compose.dev.yml build dev\` in the repository root.`);
  }
  stopServer();
  docker("volume", "create", DATA);
  docker("volume", "create", MUSIC);
  console.log(`test server: generating ${TRACKS} tracks`);
  docker(
    "run",
    "--rm",
    "-v",
    `${MUSIC}:/music`,
    "-v",
    `${BACKEND}:/src/backend`,
    IMAGE,
    "python",
    "-m",
    "audium",
    "gen-testlib",
    "--mode",
    "files",
    "--tracks",
    String(TRACKS),
    "--out",
    "/music/e2e",
  );
  docker(
    "run",
    "-d",
    "--name",
    NAME,
    "-p",
    `127.0.0.1:${SERVER_PORT}:8080`,
    "-v",
    `${DATA}:/data`,
    "-v",
    `${MUSIC}:/music:ro`,
    "-v",
    `${BACKEND}:/src/backend`,
    "-e",
    "AUDIUM_DATA_DIR=/data",
    "-e",
    `AUDIUM_ADMIN_USER=${USER}`,
    "-e",
    `AUDIUM_ADMIN_PASSWORD=${PASSWORD}`,
    "-e",
    "AUDIUM_ANALYSIS_ENABLED=false",
    "-e",
    "AUDIUM_SCAN_INTERVAL_MINUTES=0",
    IMAGE,
    "python",
    "-m",
    "audium",
    "serve",
  );
  await until("the server to start", async () => (await fetch(`${SERVER_URL}/api/health`)).ok, 120_000);
  const login = await api("/v1/auth/login", { method: "POST", body: JSON.stringify({ username: USER, password: PASSWORD }) });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  // The first scan, then what follows it (genres, auto-playlists): the start page shows those.
  await until(
    "the first scan",
    async () => {
      const jobs = (await (await api("/v1/admin/jobs?limit=200", {}, cookie)).json()).items;
      const roots = await (await api("/v1/admin/roots", {}, cookie)).json();
      const tracks = roots.reduce((n, r) => n + r.track_count, 0);
      return jobs.some((j) => j.type === "scan" && j.status === "done") && jobs.every((j) => !["queued", "running"].includes(j.status)) && tracks === TRACKS;
    },
    180_000,
  );
  console.log(`test server: ${SERVER_URL}, ${TRACKS} tracks`);
}
