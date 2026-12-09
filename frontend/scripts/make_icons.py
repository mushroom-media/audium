"""Renders the PWA icons (PNG) and the Android app's icons from the same shape as favicon.svg.
Run in the dev container:
   docker compose -f docker-compose.dev.yml run --rm -v ./frontend:/frontend -v ./app:/app dev \
     python /frontend/scripts/make_icons.py
The Android icons go to app/src-tauri/icons/android (copied into the generated Android project by
scripts/android-icons.mjs) and, for the notification, into the plugin (app/plugin).
"""

from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "public"
APP = Path("/app") if Path("/app/src-tauri").is_dir() else Path(__file__).resolve().parents[2] / "app"
ANDROID = APP / "src-tauri" / "icons" / "android"
PLUGIN_RES = APP / "plugin" / "android" / "src" / "main" / "res"
BG = (17, 18, 20)
FG = (233, 184, 114)
# Bars in a 64x64 grid: (x, y, w, h), like favicon.svg
BARS = [(14, 26, 6, 12), (24, 18, 6, 28), (34, 12, 6, 40), (44, 22, 6, 20)]
# Android's launcher icon sizes (48 dp) per density
DENSITIES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}


def render(size: int, maskable: bool, shape: str = "square") -> Image.Image:
    scale = 4  # draw large, then downsample for smooth edges
    s = size * scale
    img = Image.new("RGB", (s, s), BG) if maskable else Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if not maskable:
        if shape == "circle":
            d.ellipse((0, 0, s - 1, s - 1), fill=BG)
        else:
            d.rounded_rectangle((0, 0, s - 1, s - 1), radius=int(s * 0.22), fill=BG)
    # Maskable icons must keep their content inside the central 80 % "safe zone".
    content = 0.62 if maskable else 0.86
    unit = s * content / 64
    off = (s - 64 * unit) / 2
    for x, y, w, h in BARS:
        d.rounded_rectangle(
            (off + x * unit, off + y * unit, off + (x + w) * unit, off + (y + h) * unit),
            radius=w * unit / 2,
            fill=FG,
        )
    return img.resize((size, size), Image.Resampling.LANCZOS)


def vector(size_dp: int, content: float, color: str) -> str:
    """The bars as an Android vector drawable: size_dp square, the bars filling content of it."""
    unit = size_dp * content / 64
    off = (size_dp - 64 * unit) / 2

    def n(v: float) -> str:
        return f"{v:.2f}".rstrip("0").rstrip(".")

    paths = []
    for x, y, w, h in BARS:
        x0, y0, x1, y1, r = off + x * unit, off + y * unit, off + (x + w) * unit, off + (y + h) * unit, w * unit / 2
        # A pill: the top half circle, down the right side, the bottom half circle, up again.
        arc = f"A{n(r)},{n(r)} 0 0 1"
        data = f"M{n(x0)},{n(y0 + r)} {arc} {n(x1)},{n(y0 + r)} L{n(x1)},{n(y1 - r)} {arc} {n(x0)},{n(y1 - r)} Z"
        paths.append(f'    <path android:fillColor="{color}" android:pathData="{data}" />')
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!-- Made by frontend/scripts/make_icons.py, do not edit. -->\n"
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
        f'    android:width="{size_dp}dp"\n    android:height="{size_dp}dp"\n'
        f'    android:viewportWidth="{size_dp}"\n    android:viewportHeight="{size_dp}">\n'
        + "\n".join(paths)
        + "\n</vector>\n"
    )


ADAPTIVE = """<?xml version="1.0" encoding="utf-8"?>
<!-- Made by frontend/scripts/make_icons.py, do not edit. Background and foreground apart, so the
     phone's mask (circle, squircle, square) cuts only the background; monochrome for themed icons. -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
    <monochrome android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
"""

BACKGROUND = f"""<?xml version="1.0" encoding="utf-8"?>
<!-- Made by frontend/scripts/make_icons.py, do not edit. -->
<resources>
    <color name="ic_launcher_background">#{BG[0]:02X}{BG[1]:02X}{BG[2]:02X}</color>
</resources>
"""


def write(path: Path, content: str | Image.Image) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(content, str):
        path.write_text(content, encoding="utf-8", newline="\n")
    else:
        content.save(path, optimize=True)
    print("wrote", path)


for name, size, maskable in [
    ("icon-192.png", 192, False),
    ("icon-512.png", 512, False),
    ("icon-maskable-512.png", 512, True),
    ("apple-touch-icon.png", 180, True),
]:
    write(OUT / name, render(size, maskable))

if APP.is_dir():
    for density, size in DENSITIES.items():
        # Phones before Android 8 show these pictures as they are.
        write(ANDROID / f"mipmap-{density}" / "ic_launcher.png", render(size, False))
        write(ANDROID / f"mipmap-{density}" / "ic_launcher_round.png", render(size, False, "circle"))
    # 108 dp, of which the mask shows at least the middle 66 dp: the bars as in the maskable PWA icon.
    gold = f"#FF{FG[0]:02X}{FG[1]:02X}{FG[2]:02X}"
    write(ANDROID / "drawable" / "ic_launcher_foreground.xml", vector(108, 0.62, gold))
    write(ANDROID / "values" / "ic_launcher_background.xml", BACKGROUND)
    write(ANDROID / "mipmap-anydpi-v26" / "ic_launcher.xml", ADAPTIVE)
    write(ANDROID / "mipmap-anydpi-v26" / "ic_launcher_round.xml", ADAPTIVE)
    # Status bar and media notification: Android uses only the alpha, so white on transparent;
    # the bars fill the 20 dp of the 24 that such icons may use.
    write(PLUGIN_RES / "drawable" / "audium_notification.xml", vector(24, 1.1, "#FFFFFFFF"))
