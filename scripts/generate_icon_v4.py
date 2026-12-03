#!/usr/bin/env python3
"""
PolicyBuddy 图标 v4：全新设计
主题：农业农村政策校准 — 绿色田野 + 政策文件 + 精准校准感
配色：深绿渐变背景 (#1a5c2e → #0f3d1e)，白色文件图形，金色印章/校准圆环
风格：扁平 2D，专业政务感，与 HR Buddy（蓝色机器人）完全区分
"""
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import math

OUT_DIR = Path(__file__).resolve().parent.parent / "assets"
ICONSET = OUT_DIR / "AppIcon.iconset"
SIZE = 1024


def make_squircle_mask(size: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    radius = int(size * 0.2237)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def draw_icon(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    s = size / 1024  # 缩放系数

    # ── 背景渐变（深绿 → 更深绿）
    for y in range(size):
        t = y / size
        # #1e6b35 → #0d3d1c
        r = int(30 + (13 - 30) * t)
        g = int(107 + (61 - 107) * t)
        b = int(53 + (28 - 53) * t)
        draw.line([(0, y), (size, y)], fill=(r, g, b, 255))

    # ── 微妙纹理：左下角浅色光晕（增加层次感）
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow)
    glow_draw.ellipse(
        (-int(200 * s), int(600 * s), int(500 * s), size + int(200 * s)),
        fill=(255, 255, 255, 18),
    )
    img = Image.alpha_composite(img, glow)
    draw = ImageDraw.Draw(img)

    # ── 主体：政策文书图形（白色卡片，居中，缩小到画布 55%）
    # 卡片居中，宽高约 480/1024 ≈ 47%，左上起点 (270,190)
    card_x1, card_y1 = int(270 * s), int(190 * s)
    card_x2, card_y2 = int(660 * s), int(690 * s)
    card_r = int(44 * s)
    draw.rounded_rectangle(
        (card_x1, card_y1, card_x2, card_y2),
        radius=card_r,
        fill=(255, 255, 255, 250),
    )

    # 文件折角（右上角）
    fold = int(72 * s)
    fold_pts = [
        (card_x2 - fold, card_y1),
        (card_x2, card_y1 + fold),
        (card_x2 - fold, card_y1 + fold),
    ]
    draw.polygon(fold_pts, fill=(195, 228, 207, 255))
    draw.line([(card_x2 - fold, card_y1), (card_x2, card_y1 + fold)],
              fill=(155, 198, 170, 255), width=max(2, int(3 * s)))

    # ── 文件内容：标题 + 正文行
    line_x1 = int(316 * s)
    line_x2 = int(628 * s)

    # 标题粗线
    ty = int(278 * s)
    draw.rounded_rectangle(
        (line_x1, ty, int(590 * s), ty + int(26 * s)),
        radius=int(5 * s),
        fill=(22, 84, 42, 210),
    )

    # 正文行
    row_y_starts = [int(332 * s), int(374 * s), int(416 * s)]
    for ry in row_y_starts:
        draw.rounded_rectangle(
            (line_x1, ry, line_x2, ry + int(15 * s)),
            radius=int(4 * s),
            fill=(22, 84, 42, 75),
        )

    # 短行
    short_rows = [int(460 * s), int(498 * s)]
    for ry in short_rows:
        draw.rounded_rectangle(
            (line_x1, ry, int(555 * s), ry + int(15 * s)),
            radius=int(4 * s),
            fill=(22, 84, 42, 55),
        )

    # ── 校准圆环 + 勾（右下角，部分压在卡片上）
    cx, cy = int(640 * s), int(660 * s)
    outer_r = int(110 * s)
    inner_r = int(80 * s)

    # 阴影
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow)
    shadow_draw.ellipse(
        (cx - outer_r + int(8 * s), cy - outer_r + int(8 * s),
         cx + outer_r + int(8 * s), cy + outer_r + int(8 * s)),
        fill=(0, 0, 0, 60),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(int(10 * s)))
    img = Image.alpha_composite(img, shadow)
    draw = ImageDraw.Draw(img)

    # 外圆（金色）
    gold = (242, 185, 60, 255)
    draw.ellipse((cx - outer_r, cy - outer_r, cx + outer_r, cy + outer_r), fill=gold)
    # 内圆（白色）
    draw.ellipse((cx - inner_r, cy - inner_r, cx + inner_r, cy + inner_r), fill=(255, 255, 255, 255))

    # 校准十字刻度（金色，细线）
    tick_len = int(22 * s)
    tick_w = max(3, int(5 * s))
    for angle_deg in [0, 90, 180, 270]:
        angle = math.radians(angle_deg)
        x1 = cx + int((inner_r - 4 * s) * math.cos(angle))
        y1 = cy + int((inner_r - 4 * s) * math.sin(angle))
        x2 = cx + int((inner_r - tick_len) * math.cos(angle))
        y2 = cy + int((inner_r - tick_len) * math.sin(angle))
        draw.line([(x1, y1), (x2, y2)], fill=gold, width=tick_w)

    # 圆内勾（深绿）
    check_color = (22, 84, 42, 255)
    lw = max(6, int(11 * s))
    # 勾的坐标（相对圆心）
    p1 = (cx - int(38 * s), cy + int(2 * s))
    p2 = (cx - int(10 * s), cy + int(32 * s))
    p3 = (cx + int(44 * s), cy - int(34 * s))
    draw.line([p1, p2], fill=check_color, width=lw)
    draw.line([p2, p3], fill=check_color, width=lw)

    # ── 左下角：两片麦穗叶（白色半透明，增加农业感）
    leaf_color = (255, 255, 255, 120)
    lx, ly = int(175 * s), int(680 * s)
    leaf_pts_l = [
        (lx, ly),
        (lx - int(36 * s), ly + int(50 * s)),
        (lx + int(9 * s), ly + int(72 * s)),
        (lx + int(44 * s), ly + int(36 * s)),
    ]
    draw.polygon(leaf_pts_l, fill=leaf_color)
    leaf_pts_r = [
        (lx + int(68 * s), ly),
        (lx + int(104 * s), ly + int(50 * s)),
        (lx + int(59 * s), ly + int(72 * s)),
        (lx + int(24 * s), ly + int(36 * s)),
    ]
    draw.polygon(leaf_pts_r, fill=leaf_color)
    draw.line(
        [(lx + int(34 * s), ly + int(12 * s)), (lx + int(34 * s), ly + int(76 * s))],
        fill=(255, 255, 255, 150),
        width=max(3, int(4 * s)),
    )

    return img


def main():
    print("绘制 PolicyBuddy 图标 v4（农业政策校准主题）...")

    icon = draw_icon(SIZE)

    # 套 macOS squircle mask
    mask = make_squircle_mask(SIZE)
    final = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    final.paste(icon, (0, 0), mask)

    out_1024 = OUT_DIR / "logo-1024.png"
    final.save(out_1024, "PNG")
    print(f"✓ 已保存 1024: {out_1024}")

    # 生成 iconset
    ICONSET.mkdir(exist_ok=True)
    sizes = [
        (16,   "icon_16x16.png"),
        (32,   "icon_16x16@2x.png"),
        (32,   "icon_32x32.png"),
        (64,   "icon_32x32@2x.png"),
        (128,  "icon_128x128.png"),
        (256,  "icon_128x128@2x.png"),
        (256,  "icon_256x256.png"),
        (512,  "icon_256x256@2x.png"),
        (512,  "icon_512x512.png"),
        (1024, "icon_512x512@2x.png"),
    ]
    for size, name in sizes:
        small_icon = draw_icon(size)
        small_mask = make_squircle_mask(size)
        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.paste(small_icon, (0, 0), small_mask)
        out.save(ICONSET / name, "PNG")
        print(f"  {name} ({size}x{size}) ✓")

    # 生成 .icns
    icns_out = OUT_DIR / "app-icon.icns"
    if icns_out.exists():
        icns_out.unlink()
    result = subprocess.run(
        ["iconutil", "-c", "icns", str(ICONSET), "-o", str(icns_out)],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        print(f"iconutil 失败: {result.stderr}")
        return
    print(f"✓ 已生成 .icns: {icns_out}")
    print("✅ 完成")


if __name__ == "__main__":
    main()
