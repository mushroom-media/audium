#!/usr/bin/env node
// `npm run e2e:android`: the e2e tests in the real Android app, the same command locally and in CI
// (.github/workflows/android-e2e.yml). In order: the test server (server.mjs, Docker), the
// emulator (started here unless one is running already, as in CI), the debug build of the app
// (debuggable WebView), its install, and Playwright (playwright.config.ts next to this file).
//
//   npm run e2e:android                    everything
//   npm run e2e:android -- --skip-build    the APK built last time
//   npm run e2e:android -- --keep          leave server and emulator running afterwards
//   npm run e2e:android -- -g "offline"    anything else goes to Playwright
//
// Determinism: one system image and API level (below; CI uses the same), one screen size and
// density, animations off. docs/development.md, "Tests in the Android app".
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer, stopServer } from "./server.mjs";

export const API_LEVEL = "37.0";
export const SYSTEM_IMAGE = `system-images;android-${API_LEVEL};google_apis_playstore;x86_64`;
const AVD = "audium-e2e";
const PROFILE = "pixel_6";
const SCREEN = { size: "1080x2400", density: "420" };
const PKG = "io.github.mushroommedia.audium";

const windows = process.platform === "win32";
const FRONTEND = fileURLToPath(new URL("../..", import.meta.url));
const APP = fileURLToPath(new URL("../../../app", import.meta.url));
const GEN = join(APP, "src-tauri", "gen", "android");
const APK = join(GEN, "app", "build", "outputs", "apk", "universal", "debug", "app-universal-debug.apk");

const argv = process.argv.slice(2);
const skipBuild = argv.includes("--skip-build");
const keep = argv.includes("--keep");
const playwrightArgs = argv.filter((a) => a !== "--skip-build" && a !== "--keep");

const SDK =
  process.env.ANDROID_HOME ??
  process.env.ANDROID_SDK_ROOT ??
  (windows
    ? join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk")
    : process.platform === "darwin"
      ? join(homedir(), "Library", "Android", "sdk")
      : join(homedir(), "Android", "Sdk"));
const exe = (...parts) => join(SDK, ...parts) + (windows ? ".exe" : "");
const ADB = exe("platform-tools", "adb");
const EMULATOR = exe("emulator", "emulator");

/** Ends the run with a message that says what to do; the cleanup below still runs. */
function fail(message) {
  throw new Error(message);
}

/** Runs a command with its output shown; fails the run if it fails. */
function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: "inherit", shell: windows && /\.(cmd|bat)$|^npx$/.test(cmd), ...opts });
  if (res.status !== 0) fail(`${cmd} ${args.join(" ")} failed (exit ${res.status})`);
}

const adb = (...args) => execFileSync(ADB, args, { encoding: "utf8" }).trim();
const shell = (...args) => adb("-s", serial, "shell", ...args);

async function until(what, check, ms) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

function runningDevices() {
  return adb("devices")
    .split("\n")
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter(([s, state]) => s && state === "device")
    .map(([s]) => s);
}

/** Java for Gradle and avdmanager: JAVA_HOME, else the one of Android Studio. */
function javaHome() {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME;
  const studio = windows
    ? "C:\\Program Files\\Android\\Android Studio\\jbr"
    : process.platform === "darwin"
      ? "/Applications/Android Studio.app/Contents/jbr/Contents/Home"
      : join(homedir(), "android-studio", "jbr");
  if (existsSync(studio)) return studio;
  fail("no Java: set JAVA_HOME (Android Studio brings one, in its folder jbr)");
}

function startEmulator() {
  if (!existsSync(EMULATOR)) fail(`no emulator in ${SDK}: install it in Android Studio (SDK Manager > SDK Tools) or set ANDROID_HOME`);
  if (!existsSync(join(SDK, ...SYSTEM_IMAGE.split(";")))) {
    fail(`system image missing: \`sdkmanager "${SYSTEM_IMAGE}"\` (or Android Studio > SDK Manager > SDK Platforms, Android ${API_LEVEL}, "Google Play Intel x86_64 Atom System Image")`);
  }
  const avds = execFileSync(EMULATOR, ["-list-avds"], { encoding: "utf8" }).split(/\r?\n/);
  if (!avds.includes(AVD)) {
    const cmdline = join(SDK, "cmdline-tools", "latest", "bin", "avdmanager" + (windows ? ".bat" : ""));
    if (!existsSync(cmdline)) fail("avdmanager missing: install \"Android SDK Command-line Tools\" in Android Studio's SDK Manager");
    console.log(`creating the emulator ${AVD} (${SYSTEM_IMAGE}, ${PROFILE})`);
    run(cmdline, ["create", "avd", "--force", "-n", AVD, "-k", SYSTEM_IMAGE, "-d", PROFILE], {
      input: "no\n",
      stdio: ["pipe", "inherit", "inherit"],
      env: { ...process.env, JAVA_HOME: javaHome() },
    });
  }
  console.log(`starting the emulator ${AVD}`);
  // The same options as CI (android-e2e.yml): no window, a cold boot, software rendering.
  const emulator = spawn(EMULATOR, ["-avd", AVD, "-no-window", "-no-snapshot", "-no-boot-anim", "-no-audio", "-gpu", "swiftshader_indirect"], {
    stdio: "ignore",
    detached: true,
    windowsHide: true,
  });
  emulator.unref();
}

/** The fixed screen, animations off, awake and online: the same device every run. */
function prepareDevice() {
  const sdk = shell("getprop", "ro.build.version.sdk");
  if (sdk !== API_LEVEL.split(".")[0]) fail(`the device has API ${sdk}, the tests are made for ${API_LEVEL} (${SYSTEM_IMAGE})`);
  shell("wm", "size", SCREEN.size);
  shell("wm", "density", SCREEN.density);
  for (const s of ["window_animation_scale", "transition_animation_scale", "animator_duration_scale"]) shell("settings", "put", "global", s, "0");
  // A slow emulator's system apps (the launcher) can hit "isn't responding": that dialog would
  // cover the app and take the taps.
  shell("settings", "put", "global", "hide_error_dialogs", "1");
  shell("am", "broadcast", "-a", "android.intent.action.CLOSE_SYSTEM_DIALOGS");
  shell("svc", "power", "stayon", "true");
  shell("input", "keyevent", "KEYCODE_WAKEUP");
  shell("wm", "dismiss-keyguard");
  shell("cmd", "connectivity", "airplane-mode", "disable");
}

/** Waits until the system has laid out the status bar for the screen set above: the new size and
 * density make it lay out everything again (and relaunch running activities), and an app started
 * before that is told another status bar height first. Two reads in a row have to agree. */
async function waitForSystemBars() {
  let last = "";
  await until("the status bar to be laid out for the test screen", () => {
    try {
      const size = shell("wm", "size");
      const bars = [...shell("dumpsys", "window").matchAll(/type=statusBars frame=\[\d+,\d+\]\[(\d+),(\d+)\]/g)].map((m) => `${m[1]}x${m[2]}`);
      const now = `${size}|${[...new Set(bars)].sort()}`;
      const settled = now === last && bars.length > 0 && size.includes(`Override size: ${SCREEN.size}`) && bars.every((b) => b.startsWith(`${SCREEN.size.split("x")[0]}x`));
      last = now;
      return settled;
    } catch {
      return false;
    }
  }, 120_000);
}

/** The debug build for the emulator (x86_64): its WebView can be debugged, which Playwright needs. */
function build() {
  const env = { ...process.env, JAVA_HOME: javaHome(), ANDROID_HOME: SDK };
  if (!env.NDK_HOME) {
    env.NDK_HOME = process.env.ANDROID_NDK_LATEST_HOME;
    const ndks = existsSync(join(SDK, "ndk")) ? readdirSync(join(SDK, "ndk")).sort() : [];
    if (!env.NDK_HOME && ndks.length) env.NDK_HOME = join(SDK, "ndk", ndks[ndks.length - 1]);
    if (!env.NDK_HOME) fail("no NDK: install it in Android Studio (SDK Manager > SDK Tools > NDK) or set NDK_HOME");
  }
  if (!existsSync(GEN)) {
    // Generated, not in the repository (app/README.md, Android).
    run("npx", ["tauri", "android", "init", "--ci"], { cwd: APP, env });
    run("node", ["../scripts/android-icons.mjs", "apply", "src-tauri/gen/android"], { cwd: APP, env });
  }
  run("npx", ["tauri", "android", "build", "--ci", "--debug", "--apk", "--target", "x86_64"], { cwd: APP, env });
}

let serial = process.env.ANDROID_SERIAL;
let startedEmulator = false;
let failed = true;
try {
  if (!existsSync(ADB)) fail(`no adb in ${SDK}: install the Android SDK (Android Studio) or set ANDROID_HOME`);
  if (!skipBuild) build();
  if (!existsSync(APK)) fail(`no APK at ${APK}: run without --skip-build`);
  await startServer();

  if (!serial) {
    if (!runningDevices().length) {
      startEmulator();
      startedEmulator = true;
    }
    execFileSync(ADB, ["wait-for-device"], { timeout: 600_000 });
    serial = runningDevices()[0];
  }
  await until("the emulator to boot", () => {
    try {
      return shell("getprop", "sys.boot_completed") === "1";
    } catch {
      return false;
    }
  }, 600_000);
  // About a minute after a boot, SystemUI applies the wallpaper's colours as theme overlays. That
  // relaunches every running activity, the app's too, and its WebView starts over mid-test. Wait
  // until SystemUI's theme controller has nothing pending and, with dynamic colours on, has its
  // colour scheme (it sets it where it applies the overlays). Whether `cmd overlay list` then
  // shows the overlays as on differs between emulators (not in CI), so that is not asked.
  let theme = "";
  try {
    await until("the system theme to settle", () => {
      try {
        theme = shell("dumpsys", "activity", "service", "com.android.systemui/.SystemUIService", "ThemeOverlayController");
        const pending = !theme.includes("mNeedsOverlayCreation=false") || !theme.includes("mDeferredThemeEvaluation=false");
        if (pending) return false;
        if (!theme.includes("mIsMonetEnabled=true")) return true;
        return theme.includes("mColorScheme=ColorScheme");
      } catch {
        return false;
      }
    }, 300_000);
  } catch (e) {
    console.error(theme.replace(/^\s+H .*\n/gm, ""));
    throw e;
  }
  prepareDevice();
  await waitForSystemBars();

  console.log(`installing ${APK} on ${serial}`);
  adb("-s", serial, "install", "-r", "-t", APK);
  // The app reaches the test server as http://localhost:8095 through `adb reverse` (set up by the
  // tests, app.ts): the same locally and in CI, unlike the emulator's 10.0.2.2.

  const res = spawnSync("npx", ["playwright", "test", "-c", "e2e/android/playwright.config.ts", ...playwrightArgs], {
    cwd: FRONTEND,
    stdio: "inherit",
    shell: windows,
    env: { ...process.env, ANDROID_SERIAL: serial, AUDIUM_E2E_ADB: ADB },
  });
  failed = res.status !== 0;
} catch (e) {
  console.error(`e2e:android: ${e instanceof Error ? e.message : e}`);
} finally {
  if (!keep) {
    if (serial) {
      try {
        adb("-s", serial, "shell", "am", "force-stop", PKG);
        adb("-s", serial, "reverse", "--remove-all");
        if (startedEmulator) adb("-s", serial, "emu", "kill");
      } catch {
        /* the emulator is gone already */
      }
      if (startedEmulator) {
        // `emu kill` returns before the emulator has quit. A run right after this one would
        // otherwise start a second emulator on the same AVD, which quits at once.
        await until(
          "the emulator to quit",
          () => !adb("devices").split("\n").some((l) => l.startsWith(serial)),
          120_000,
        ).catch((e) => console.error(`e2e:android: ${e.message}`));
      }
    }
    stopServer();
  }
}
process.exit(failed ? 1 : 0);
