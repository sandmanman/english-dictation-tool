"""生成桌面应用的图标（不依赖任何外部素材）。

用法:
    python desktop/tools/make-icon.py

输出:
    build/icon.ico            安装包与快捷方式图标（16-256 多尺寸）
    build/icon.png            512x512 预览
    desktop/assets/icon.png   窗口图标
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
FONT_CANDIDATES = [
    Path("C:/Windows/Fonts/georgiab.ttf"),
    Path("C:/Windows/Fonts/segoeuib.ttf"),
    Path("C:/Windows/Fonts/arialbd.ttf"),
]

PRIMARY = (18, 105, 92)
PRIMARY_DARK = (11, 76, 67)
CREAM = (247, 243, 234)
CREAM_SOFT = (214, 232, 226)

SUPERSAMPLE = 4


def load_font(size: int) -> ImageFont.FreeTypeFont:
    for candidate in FONT_CANDIDATES:
        if candidate.exists():
            return ImageFont.truetype(str(candidate), size)
    return ImageFont.load_default()


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def build_icon(size: int = 1024) -> Image.Image:
    scale = size / 1024

    # 背景：自左上到右下的深绿渐变
    ys = np.linspace(0.0, 1.0, size, dtype=np.float32)[:, None]
    xs = np.linspace(0.0, 1.0, size, dtype=np.float32)[None, :]
    t = xs * 0.45 + ys * 0.55
    gradient = np.zeros((size, size, 4), dtype=np.uint8)
    for channel, (start, end) in enumerate(zip(PRIMARY, PRIMARY_DARK)):
        gradient[:, :, channel] = np.clip(start + (end - start) * t, 0, 255).astype(np.uint8)
    gradient[:, :, 3] = 255

    canvas = Image.fromarray(gradient, mode="RGBA")
    canvas.putalpha(rounded_mask(size, round(225 * scale)))

    # 左上角柔和高光，增加一点纸感
    highlight = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(highlight).ellipse(
        (-size * 0.4, -size * 0.5, size * 0.7, size * 0.5),
        fill=(255, 255, 255, 22),
    )
    canvas = Image.alpha_composite(canvas, highlight.filter(ImageFilter.GaussianBlur(size * 0.09)))

    # “Aa” 字样
    font = load_font(round(560 * scale))
    draw = ImageDraw.Draw(canvas)
    text = "Aa"
    left, top, right, bottom = draw.textbbox((0, 0), text, font=font)
    text_width = right - left
    text_height = bottom - top
    draw.text(
        ((size - text_width) / 2 - left, (size - text_height) / 2 - top - 40 * scale),
        text,
        font=font,
        fill=CREAM,
    )

    # 下方短横线，呼应界面里的品牌标记
    rule_width = 200 * scale
    rule_height = max(2, round(22 * scale))
    rule_y = size * 0.5 + text_height / 2 - 40 * scale + 60 * scale
    draw.rounded_rectangle(
        ((size - rule_width) / 2, rule_y, (size + rule_width) / 2, rule_y + rule_height),
        radius=rule_height / 2,
        fill=CREAM_SOFT,
    )

    return canvas


def main() -> None:
    master = build_icon(1024)

    ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    ico_frames = [master.resize(size, Image.LANCZOS) for size in ico_sizes]

    build_dir = ROOT / "build"
    build_dir.mkdir(parents=True, exist_ok=True)
    ico_frames[-1].save(build_dir / "icon.ico", format="ICO", sizes=ico_sizes, append_images=ico_frames[:-1])
    master.resize((512, 512), Image.LANCZOS).save(build_dir / "icon.png")

    assets_dir = ROOT / "desktop" / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    master.resize((512, 512), Image.LANCZOS).save(assets_dir / "icon.png")

    print("icon.ico / icon.png 已生成")


if __name__ == "__main__":
    main()
