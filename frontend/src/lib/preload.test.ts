import { describe, expect, it, vi } from "vitest";
import { whenLoaded } from "./preload";

const fake = () => {
  const img = { onload: null as ((e: Event) => unknown) | null, onerror: null as ((e: Event) => unknown) | null, src: "" };
  return img;
};

describe("whenLoaded", () => {
  it("reports once the image has loaded, not before", () => {
    const img = fake();
    const done = vi.fn();
    whenLoaded("/a.jpg", done, () => img);
    expect(img.src).toBe("/a.jpg");
    expect(done).not.toHaveBeenCalled();
    img.onload?.(new Event("load"));
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("stays silent for an image that fails, and for one cancelled meanwhile", () => {
    const bad = fake();
    const done = vi.fn();
    whenLoaded("/bad.jpg", done, () => bad);
    bad.onerror?.(new Event("error"));
    expect(done).not.toHaveBeenCalled();

    const old = fake();
    const cancel = whenLoaded("/old.jpg", done, () => old);
    const onload = old.onload;
    cancel();
    onload?.(new Event("load")); // a load that was already on its way when the next track came
    expect(done).not.toHaveBeenCalled();
    expect(old.onload).toBeNull();
  });
});
