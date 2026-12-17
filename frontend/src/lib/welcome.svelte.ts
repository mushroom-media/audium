// The state and the actions of the welcome assistant (routes/Welcome.svelte). The component only
// shows `welcome` and calls these, so what happens at each tap is tested here (welcome.test.ts).
// Going to the device's music or to a server uses the same ways as the sign-in page does: startDevice
// and login. The assistant builds no sign-in of its own.
import { currentConnection, isApp } from "./api";
import { startDevice } from "./deviceStart";
import { msg } from "./i18n.svelte";
import { usesDevice } from "./localSource";
import { navigate } from "./router.svelte";
import { login } from "./session.svelte";
import { switchTo } from "./sourceSwitch.svelte";
import {
  alreadySetUp,
  connectProblem,
  isFirstStart,
  markWelcomeSeen,
  nextStep,
  previousStep,
  welcomeSeen,
  type Choice,
  type Start,
  type Step,
} from "./welcome";

/** The user closed the folder dialog without choosing: nothing is wrong, but nothing happened. */
const NO_FOLDER = msg("Es wurde kein Ordner gewählt. Wähle einen Ordner mit Musik, um zu beginnen.");

export const welcome = $state({
  /** Shown in place of the app. */
  open: false,
  /** Opened again from the settings: closing returns to where the user was, not to the sign-in. */
  reopened: false,
  step: "welcome" as Step,
  /** A connection or the folder scan is under way. */
  busy: false,
  /** What went wrong, as a text to translate, with what to do about it. */
  problem: "",
  /** A hint that is no failure (the folder dialog was closed). */
  notice: "",
});

function currentStart(): Start {
  return { app: isApp, loggedIn: !!currentConnection()?.token, device: usesDevice(), seen: welcomeSeen() };
}

/** At the start of the app: the assistant opens only the very first time. */
export function initWelcome() {
  const start = currentStart();
  // Set up before this version had the assistant: it never comes, also after a logout.
  if (alreadySetUp(start)) markWelcomeSeen();
  welcome.open = isFirstStart(start);
}

function reset(step: Step) {
  welcome.step = step;
  welcome.busy = false;
  welcome.problem = "";
  welcome.notice = "";
}

/** From the settings: the assistant again, from its first step. */
export function reopenWelcome() {
  reset("welcome");
  welcome.reopened = true;
  welcome.open = true;
}

/** Done or skipped: it does not come by itself again. */
export function closeWelcome() {
  markWelcomeSeen();
  welcome.open = false;
  welcome.reopened = false;
  reset("welcome");
}

export function next() {
  reset(nextStep(welcome.step));
}

export function back() {
  const before = previousStep(welcome.step);
  if (before) reset(before);
}

export function choose(choice: Choice) {
  reset(choice);
}

/** The way "on this device": the permission, the folder and the scan (lib/deviceStart.ts). */
export async function chooseFolder() {
  welcome.problem = "";
  welcome.notice = "";
  welcome.busy = true;
  const result = await startDevice();
  welcome.busy = false;
  if (result.started) closeWelcome();
  else if (result.problem) welcome.problem = result.problem;
  else welcome.notice = NO_FOLDER;
}

/** The way "with my server": the same sign-in as the sign-in page (lib/session.svelte.ts). */
export async function connect(server: string, username: string, password: string) {
  welcome.problem = "";
  welcome.notice = "";
  welcome.busy = true;
  try {
    await login(username, password, server);
    closeWelcome();
    // Opened again while the app played the device's music: the server is the source from now on
    // (the page starts again with it; the folders stay saved). Else the session is the server's.
    if (usesDevice()) switchTo("server");
    else navigate("/", { replace: true });
  } catch (e) {
    welcome.problem = connectProblem(e);
  } finally {
    welcome.busy = false;
  }
}
