// v6 P3.3: the colour maths behind "Match a photo".
import { describe, expect, it } from "vitest";
import { CLOSE_MATCH, deltaE, dominantColours, hexToRgb, matchPhoto, nearestPaints, rgbToHex, rgbToLab, type Rgb } from "./colourMatch";
import { WALL_PAINTS } from "./materials";

/** An RGBA image: `paint(x, y)` gives each pixel's colour. */
function image(width: number, height: number, paint: (x: number, y: number) => Rgb | null) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const c = paint(x, y),
        i = (y * width + x) * 4;
      if (!c) continue;
      data.set([...c, 255], i);
    }
  return data;
}
/** A little camera noise, the same every run. */
const noisy = (rgb: Rgb, x: number, y: number): Rgb => rgb.map((c, i) => c + (((x * 7 + y * 13 + i * 5) % 9) - 4)) as Rgb;

describe("colour maths", () => {
  it("converts sRGB to Lab: white, black and a mid grey", () => {
    const white = rgbToLab([255, 255, 255]);
    expect(white[0]).toBeCloseTo(100, 2);
    expect(Math.abs(white[1]) + Math.abs(white[2])).toBeLessThan(0.01);
    expect(rgbToLab([0, 0, 0])[0]).toBeCloseTo(0, 5);
    expect(rgbToLab([119, 119, 119])[0]).toBeCloseTo(50, 0);
    expect(rgbToHex(hexToRgb("#c9d3c0"))).toBe("#c9d3c0");
  });

  it("measures CIEDE2000 as the published test pairs do", () => {
    // Sharma, Wu and Dalal (2005), pairs 1, 7 and 17.
    expect(deltaE([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 4);
    expect(deltaE([50, 0, 0], [50, -1, 2])).toBeCloseTo(2.3669, 4);
    expect(deltaE([50, 2.5, 0], [73, 25, -18])).toBeCloseTo(27.1492, 4);
    expect(deltaE([60, 10, 20], [60, 10, 20])).toBe(0);
  });

  it("finds every paint in the box as its own exact match", () => {
    for (const [id, p] of Object.entries(WALL_PAINTS)) {
      const [best] = nearestPaints(hexToRgb(p.color), 1);
      expect(best.id).toBe(id);
      expect(best.deltaE).toBeLessThan(0.5);
      expect(best.close).toBe(true);
    }
    // Pure red is nothing like any of our soft paints: it's offered, but not as close.
    const [red] = nearestPaints([230, 20, 20]);
    expect(red.deltaE).toBeGreaterThan(CLOSE_MATCH);
    expect(red.close).toBe(false);
  });
});

describe("a photo's main colours", () => {
  it("finds the two colours of a half-and-half picture, through camera noise", () => {
    const sage = hexToRgb(WALL_PAINTS.sage.color),
      navy = hexToRgb(WALL_PAINTS.navy.color);
    const data = image(40, 40, (x, y) => noisy(x < 20 ? sage : navy, x, y));
    const colours = dominantColours(data, 40, 40);
    expect(colours.length).toBeGreaterThanOrEqual(2);
    expect(colours[0].share + colours[1].share).toBeGreaterThan(0.9);
    const matched = matchPhoto(data, 40, 40).map((m) => m.paint.id).sort();
    expect(matched).toEqual(["navy", "sage"]);
  });

  it("offers the paint card held up in front of the wall, counting the middle of the picture more", () => {
    const card = hexToRgb(WALL_PAINTS.terracotta.color),
      room: Rgb = [235, 235, 230];
    // The card covers the middle third (11% of the pixels).
    const data = image(60, 60, (x, y) => noisy(x >= 20 && x < 40 && y >= 20 && y < 40 ? card : room, x, y));
    const cardMatch = matchPhoto(data, 60, 60).find((m) => m.paint.id === "terracotta");
    expect(cardMatch).toBeDefined();
    // 11% of the pixels, but it sits in the middle, so it counts for more.
    expect(cardMatch!.colour.share).toBeGreaterThan(0.15);
    expect(cardMatch!.paint.close).toBe(true);
  });

  it("ignores see-through pixels, and is the same every time", () => {
    const blush = hexToRgb(WALL_PAINTS.blush.color);
    const data = image(30, 30, (x, y) => (x + y < 30 ? noisy(blush, x, y) : null));
    const once = matchPhoto(data, 30, 30);
    expect(once).toEqual(matchPhoto(data, 30, 30));
    expect(once.length).toBe(1);
    expect(once[0].paint.id).toBe("blush");
    expect(dominantColours(new Uint8ClampedArray(16), 2, 2)).toEqual([]);
  });

  it("offers at most three colours and never the same paint twice", () => {
    const stripes: Rgb[] = ["sage", "navy", "terracotta", "ochre", "charcoal", "blush"].map((id) => hexToRgb(WALL_PAINTS[id as keyof typeof WALL_PAINTS].color));
    const data = image(60, 60, (x, y) => noisy(stripes[Math.floor(x / 10)], x, y));
    const matches = matchPhoto(data, 60, 60);
    expect(matches.length).toBeLessThanOrEqual(3);
    expect(new Set(matches.map((m) => m.paint.id)).size).toBe(matches.length);
    for (const m of matches) expect(m.colour.share).toBeGreaterThanOrEqual(0.06);
  });
});
