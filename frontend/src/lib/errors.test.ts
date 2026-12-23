import { afterEach, describe, expect, it } from "vitest";
import { ruleFieldLabels, uiMessage } from "./errors";
import { i18n } from "./i18n.svelte";

describe("uiMessage", () => {
  afterEach(() => {
    i18n.lang = "de";
  });
  it("translates rule editor messages and shows the field label", () => {
    ruleFieldLabels.genre = "Genre";
    expect(uiMessage("genre: a value is required")).toBe("Genre: Bitte einen Wert angeben.");
  });
  it("fills in numbers", () => {
    expect(uiMessage("password must be 8-256 characters")).toBe("Das Passwort muss 8 bis 256 Zeichen lang sein.");
  });
  it("speaks English when the UI does", () => {
    i18n.lang = "en";
    expect(uiMessage("password must be 8-256 characters")).toBe("The password must be 8 to 256 characters long.");
  });
  it("explains why the Mix der Woche cannot be edited by hand", () => {
    const message = "the tracks of the Mix der Woche are chosen by audium and replaced every week";
    expect(uiMessage(message)).toBe("Die Titel des Mix der Woche wählt audium aus und tauscht sie jede Woche aus.");
    i18n.lang = "en";
    expect(uiMessage(message)).toBe("audium chooses the tracks of the Mix der Woche and replaces them every week.");
  });
  it("passes unknown messages through", () => {
    expect(uiMessage("something new")).toBe("something new");
  });
  it("says what to do about a cover the server cannot read or find", () => {
    expect(uiMessage("not a readable image")).toBe("Das Bild lässt sich nicht lesen. Bitte ein JPG, PNG oder WebP wählen.");
    expect(uiMessage("cover not found")).toBe("Nicht gefunden.");
    expect(uiMessage("mixes are made anew all the time and keep their own cover")).toBe("Mixe werden laufend neu erstellt und behalten ihr eigenes Cover.");
    i18n.lang = "en";
    expect(uiMessage("the cover search is not reachable")).toBe("The cover search cannot be reached. Is the server connected to the internet?");
  });
  it("explains refusals of the demo mode", () => {
    expect(uiMessage("not possible in the demo")).toBe("In der Demo ist das nicht möglich.");
    i18n.lang = "en";
    expect(uiMessage("not possible in the demo")).toBe("Not possible in the demo.");
  });
});
