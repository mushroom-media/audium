// What Android covers at the top of the screen, from `dumpsys window`: the status bar and the
// camera cutout, in device pixels. The two need not be equally high: the emulator puts the
// pixel_6's cutout (128) on the display after the boot, and sometimes the status bar stays at its
// height without it (63). The page has to stay clear of both.

export interface TopInsets {
  statusBar: number;
  /** 0 on a screen without a cutout at the top. */
  cutout: number;
}

/** The lowest edge of the insets sources of `type` that sit at the top of the screen. */
function bottom(dumpsys: string, type: string): number[] {
  const source = new RegExp(`type=${type} frame=\\[\\d+,0\\]\\[\\d+,(\\d+)\\]`, "g");
  return [...dumpsys.matchAll(source)].map((m) => Number(m[1]));
}

export function topInsets(dumpsys: string): TopInsets {
  const statusBar = bottom(dumpsys, "statusBars");
  if (!statusBar.length) throw new Error("no status bar in `dumpsys window`");
  return { statusBar: Math.max(...statusBar), cutout: Math.max(0, ...bottom(dumpsys, "displayCutout")) };
}

/** The height from the top edge that nothing of the app may use. */
export const covered = ({ statusBar, cutout }: TopInsets) => Math.max(statusBar, cutout);
