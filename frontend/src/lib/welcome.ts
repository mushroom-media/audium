// The welcome assistant of the apps (routes/Welcome.svelte): what it shows and when. Kept apart
// from the component so the order of the steps and the decision to show it at the first start can
// be tested without rendering anything. The state it drives is in welcome.svelte.ts.
import { ApiError } from "./api";
import { t } from "./i18n.svelte";

/** The steps: a welcome, the choice, then one of the two ways. Never more than three screens. */
export type Step = "welcome" | "choose" | "device" | "server";
export type Choice = "device" | "server";

export const STEP_TOTAL = 3;

/** Which of the three screens a step is (the way the user chose is the third). */
export function stepNumber(step: Step): number {
  return step === "welcome" ? 1 : step === "choose" ? 2 : 3;
}

/** The step before, or null at the first one (there "skip" is the way out). */
export function previousStep(step: Step): Step | null {
  if (step === "welcome") return null;
  return step === "choose" ? "welcome" : "choose";
}

/** The step after the welcome; the choice leads to its own step (`choice`). */
export function nextStep(step: Step): Step {
  return step === "welcome" ? "choose" : step;
}

/** The headline of each step, also what is announced when the step changes. */
export function stepTitle(step: Step): string {
  switch (step) {
    case "welcome":
      return t("Willkommen bei audium");
    case "choose":
      return t("Wie möchtest du starten?");
    case "device":
      return t("Ordner mit Musik wählen");
    default:
      return t("Mit deinem Server verbinden");
  }
}

// --- when to show it -------------------------------------------------------------------------

/** Set once the assistant was finished or skipped. On the device, not on a server: whoever sets
 * up a second phone sees it there again, and a server never learns about it. */
const SEEN_KEY = "audium.welcomeSeen";

type Store = Pick<Storage, "getItem" | "setItem">;

function store(): Store | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function welcomeSeen(storage: Store | undefined = store()): boolean {
  try {
    return storage?.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function markWelcomeSeen(storage: Store | undefined = store()) {
  try {
    storage?.setItem(SEEN_KEY, "1");
  } catch {
    /* private mode: it shows again at the next start, nothing is lost */
  }
}

export interface Start {
  /** The app, not the browser. */
  app: boolean;
  /** Logged in to a server from an earlier start. */
  loggedIn: boolean;
  /** The app plays the device's own music. */
  device: boolean;
  /** The assistant was finished or skipped before. */
  seen: boolean;
}

/** The very first start: an app that has no session, is not on the device's music and never ran the
 * assistant. Everyone who set the app up before gets the sign-in as they know it. */
export function isFirstStart(s: Start): boolean {
  return s.app && !s.loggedIn && !s.device && !s.seen;
}

/** An app that was set up already must never see the assistant, not even after logging out. */
export function alreadySetUp(s: Start): boolean {
  return s.app && (s.loggedIn || s.device) && !s.seen;
}

// --- connecting ------------------------------------------------------------------------------

/** What to tell the user when the connection to the server failed, with what to do about it. */
export function connectProblem(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 429) return t("Zu viele Versuche. Bitte in {s} Sekunden erneut versuchen.", { s: e.retryAfter ?? 60 });
    if (e.status === 401) return t("Benutzername oder Passwort falsch. Prüfe beides und versuch es noch einmal.");
    if (e.code === "unreachable") {
      return t(
        "Der Server antwortet nicht. Prüfe die Adresse (mit Port, z. B. 192.168.1.5:8091) und ob dieses Gerät im selben Netz wie der Server ist. Von unterwegs braucht es HTTPS oder ein VPN.",
      );
    }
    if (e.code === "not_audium") return t("Unter dieser Adresse läuft kein audium. Prüfe Adresse und Port (audium nutzt meist 8091).");
    return e.message; // e.g. the hint about the permission for the home network
  }
  return t("Keine Verbindung zum Server. Stimmt die Adresse, und ist der Server erreichbar?");
}

/** The place to read how to get a server. */
export const SERVER_GUIDE = "https://github.com/mushroom-media/audium#quickstart";
