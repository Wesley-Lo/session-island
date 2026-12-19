"""Draws the app icon, and the island animations as fonts.

Needs: pip install fonttools shapely pillow

iOS freezes animations in Live Activities but keeps timer text ticking. Each
font draws the digits 0-9 as ten animation frames, so showing only the last
digit of a running timer plays one frame per second.
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from shapely import affinity
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

OUT = Path(__file__).resolve().parent.parent / "Fonts"
ICON = OUT.parent / "App/Assets.xcassets/AppIcon.appiconset/icon.png"
C = (500, 300)  # centre of the 1000-unit square, which spans y -200 to 800


def line(points, width):
    return LineString(points).buffer(width / 2)


def prompt(step):
    """The app's logo: a terminal prompt in an island. step moves the cursor, -1 to 1."""
    island = line([(280, C[1]), (720, C[1])], 420)
    chevron = line([(285, 400), (400, 300), (285, 200)], 70)
    x = 625 + 85 * step
    cursor = line([(x - 60, 215), (x + 60, 215)], 70)
    return island.difference(chevron).difference(cursor)


def slide():
    """The cursor goes from one side to the other and back over ten frames."""
    return [prompt(step / 5) for step in [-5, -3, -1, 1, 3, 5, 3, 1, -1, -3]]


def question():
    arc = [(C[0] + 120 * math.cos(math.radians(a)), 400 + 120 * math.sin(math.radians(a)))
           for a in range(180, -75, -5)]
    mark = unary_union([line(arc + [(500, 250), (500, 205)], 80), Point(500, 75).buffer(52)])
    return Point(C).buffer(430).difference(mark)


def warning():
    triangle = Polygon([(500, 650), (110, -30), (890, -30)]).buffer(60)
    mark = unary_union([line([(500, 440), (500, 220)], 85), Point(500, 80).buffer(52)])
    return triangle.difference(mark)


def alternate(a, b):
    return [a, b] * 5


def tilt(shape, degrees):
    return alternate(affinity.rotate(shape, degrees, origin=C), affinity.rotate(shape, -degrees, origin=C))


ANIMATIONS = {
    "IslandRunning": slide(),
    "IslandQuestion": alternate(question(), affinity.scale(question(), 0.78, 0.78, origin=C)),
    "IslandFailed": tilt(affinity.scale(warning(), 0.97, 0.97, origin=C), 11),
}


def glyph(shape):
    pen = TTGlyphPen(None)
    shape = shape.simplify(1.5)
    for polygon in shape.geoms if isinstance(shape, MultiPolygon) else [shape]:
        polygon = orient(polygon, sign=-1)  # TrueType outlines run clockwise
        for ring in [polygon.exterior, *polygon.interiors]:
            points = [(round(x), round(y)) for x, y in ring.coords[:-1]]
            pen.moveTo(points[0])
            for point in points[1:]:
                pen.lineTo(point)
            pen.closePath()
    return pen.glyph()


def build(name, frames):
    digits = [f"frame{i}" for i in range(10)]
    order = [".notdef", "colon", *digits]
    empty = TTGlyphPen(None).glyph()
    font = FontBuilder(1000, isTTF=True)
    font.setupGlyphOrder(order)
    font.setupCharacterMap({ord(":"): "colon", **{ord("0") + i: d for i, d in enumerate(digits)}})
    glyphs = {".notdef": empty, "colon": empty, **{d: glyph(f) for d, f in zip(digits, frames)}}
    font.setupGlyf(glyphs)
    table = font.font["glyf"]
    font.setupHorizontalMetrics({g: (1000, getattr(table[g], "xMin", 0)) for g in order})
    font.setupHorizontalHeader(ascent=800, descent=-200)
    font.setupNameTable({"familyName": name, "styleName": "Regular", "uniqueFontIdentifier": name,
                         "fullName": name, "psName": name, "version": "Version 1.0"})
    font.setupOS2(sTypoAscender=800, sTypoDescender=-200, sTypoLineGap=0, usWinAscent=800, usWinDescent=200)
    font.setupPost()
    font.font["head"].created = font.font["head"].modified = 0  # same bytes on every run
    font.font.recalcTimestamp = False
    font.save(OUT / f"{name}.ttf")


def draw_icon():
    size, inner, smooth = 1024, 800, 4
    top, bottom = (59, 47, 208), (138, 75, 240)
    icon = Image.new("RGB", (size, size))
    draw = ImageDraw.Draw(icon)
    for y in range(size):
        draw.line([(0, y), (size, y)], fill=tuple(round(a + (b - a) * y / size) for a, b in zip(top, bottom)))
    logo = Image.new("L", (inner * smooth, inner * smooth))
    draw = ImageDraw.Draw(logo)
    shape = prompt(0.6)
    for polygon in shape.geoms if isinstance(shape, MultiPolygon) else [shape]:
        for ring, fill in [(polygon.exterior, 255), *((hole, 0) for hole in polygon.interiors)]:
            draw.polygon([(x / 1000 * inner * smooth, (800 - y) / 1000 * inner * smooth) for x, y in ring.coords], fill=fill)
    logo = logo.resize((inner, inner), Image.LANCZOS)
    icon.paste((255, 255, 255), ((size - inner) // 2, (size - inner) // 2), logo)
    icon.save(ICON, optimize=True)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    for name, frames in ANIMATIONS.items():
        build(name, frames)
    draw_icon()
