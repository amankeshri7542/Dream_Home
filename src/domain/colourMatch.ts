// "Match my real things" (v6 P3.3): a photo of a paint card, a cushion or the
// sofa becomes its main colours, and each colour its nearest paints. All on
// the phone: the photo is shrunk to a few thousand pixels and never sent or
// saved. Pure: the screen hands in the pixels.
import { WALL_PAINTS, type WallPaintId } from "./materials";

export type Rgb = [number, number, number];
export type Lab = [number, number, number];

export function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.replace("#", "").slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (rgb: Rgb) => `#${rgb.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, "0")).join("")}`;

/** sRGB (0–255) to CIELAB, D65 white. */
export function rgbToLab([r, g, b]: Rgb): Lab {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const DEG = Math.PI / 180;
/** CIEDE2000: how different two colours look to a person (about 2 is just noticeable). */
export function deltaE([L1, a1, b1]: Lab, [L2, a2, b2]: Lab): number {
  const C1 = Math.hypot(a1, b1),
    C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1,
    a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1),
    C2p = Math.hypot(a2p, b2);
  const hue = (b: number, a: number) => (b === 0 && a === 0 ? 0 : (Math.atan2(b, a) / DEG + 360) % 360);
  const h1p = hue(b1, a1p),
    h2p = hue(b2, a2p);
  const dLp = L2 - L1,
    dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * DEG);
  const Lbarp = (L1 + L2) / 2,
    Cbarp = (C1p + C2p) / 2;
  let hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
    else hbarp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  }
  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * DEG) +
    0.24 * Math.cos(2 * hbarp * DEG) +
    0.32 * Math.cos((3 * hbarp + 6) * DEG) -
    0.2 * Math.cos((4 * hbarp - 63) * DEG);
  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbarp ** 7 / (Cbarp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbarp - 50) ** 2) / Math.sqrt(20 + (Lbarp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbarp,
    Sh = 1 + 0.015 * Cbarp * T;
  const Rt = -Math.sin(2 * dTheta * DEG) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

export type PhotoColour = { rgb: Rgb; hex: string; share: number };

/**
 * The photo's main colours, biggest share first. `data` is RGBA, as a canvas
 * gives it. The middle of the picture counts more than the edges (people put
 * the thing they mean in the middle), see-through pixels not at all, and
 * colours too alike to tell apart are merged. Deterministic.
 */
export function dominantColours(data: ArrayLike<number>, width: number, height: number, k = 5): PhotoColour[] {
  const labs: Lab[] = [],
    weights: number[] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      const dx = (x + 0.5) / width - 0.5,
        dy = (y + 0.5) / height - 0.5;
      const r = Math.min(1, Math.hypot(dx, dy) / 0.5);
      labs.push(rgbToLab([data[i], data[i + 1], data[i + 2]]));
      weights.push(1 + 2 * (1 - r));
    }
  if (!labs.length) return [];
  const total = weights.reduce((s, w) => s + w, 0);
  const d2 = (a: Lab, b: Lab) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  // Start from the weighted mean, then repeatedly the pixel farthest from every centre.
  const mean: Lab = [0, 0, 0];
  labs.forEach((l, i) => l.forEach((v, c) => (mean[c] += (v * weights[i]) / total)));
  const centres: Lab[] = [mean];
  while (centres.length < Math.min(k, labs.length)) {
    let best = -1,
      far = -1;
    labs.forEach((l, i) => {
      const d = Math.min(...centres.map((c) => d2(l, c))) * weights[i];
      if (d > far) [far, best] = [d, i];
    });
    if (far <= 0) break;
    centres.push([...labs[best]] as Lab);
  }
  const owner = new Array<number>(labs.length).fill(0);
  for (let pass = 0; pass < 12; pass++) {
    labs.forEach((l, i) => {
      let bestC = 0,
        bestD = Infinity;
      centres.forEach((c, j) => {
        const d = d2(l, c);
        if (d < bestD) [bestD, bestC] = [d, j];
      });
      owner[i] = bestC;
    });
    const sums = centres.map(() => [0, 0, 0, 0]);
    labs.forEach((l, i) => {
      const s = sums[owner[i]];
      for (let c = 0; c < 3; c++) s[c] += l[c] * weights[i];
      s[3] += weights[i];
    });
    centres.forEach((c, j) => {
      if (sums[j][3] > 0) for (let n = 0; n < 3; n++) c[n] = sums[j][n] / sums[j][3];
    });
  }
  // Each colour is the average of its pixels' own colours, so it's a colour that was there.
  const groups = centres.map(() => ({ rgb: [0, 0, 0] as Rgb, lab: [0, 0, 0] as Lab, w: 0 }));
  let index = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      const g = groups[owner[index]],
        w = weights[index];
      for (let c = 0; c < 3; c++) {
        g.rgb[c] += data[i + c] * w;
        g.lab[c] += labs[index][c] * w;
      }
      g.w += w;
      index++;
    }
  const found = groups
    .filter((g) => g.w > 0)
    .map((g) => ({ rgb: g.rgb.map((v) => v / g.w) as Rgb, lab: g.lab.map((v) => v / g.w) as Lab, w: g.w }))
    .sort((a, b) => b.w - a.w);
  const merged: typeof found = [];
  for (const g of found) {
    const twin = merged.find((m) => deltaE(m.lab, g.lab) < 7);
    if (twin) twin.w += g.w;
    else merged.push(g);
  }
  return merged
    .sort((a, b) => b.w - a.w)
    .map((g) => {
      const rgb = g.rgb.map(Math.round) as Rgb;
      return { rgb, hex: rgbToHex(rgb), share: g.w / total };
    });
}

/** At or under this, we call a paint a close match. */
export const CLOSE_MATCH = 10;
export type PaintMatch = { id: WallPaintId; label: string; color: string; deltaE: number; close: boolean };

/** The paints nearest a colour, nearest first. */
export function nearestPaints(rgb: Rgb, n = 2): PaintMatch[] {
  const lab = rgbToLab(rgb);
  return (Object.entries(WALL_PAINTS) as [WallPaintId, { label: string; color: string }][])
    .map(([id, p]) => {
      const d = deltaE(lab, rgbToLab(hexToRgb(p.color)));
      return { id, label: p.label, color: p.color, deltaE: Math.round(d * 10) / 10, close: d <= CLOSE_MATCH };
    })
    .sort((a, b) => a.deltaE - b.deltaE)
    .slice(0, n);
}

export type ColourMatch = { colour: PhotoColour; paint: PaintMatch };

/**
 * What to offer for a photo: up to three of its main colours (each at least
 * 6% of the picture), each with its nearest paint, never the same paint twice.
 * The family taps the one they mean: a paint card held up in front of a big
 * wall is rarely the biggest colour, so it's never chosen for them.
 */
export function matchPhoto(data: ArrayLike<number>, width: number, height: number): ColourMatch[] {
  const out: ColourMatch[] = [];
  for (const colour of dominantColours(data, width, height)) {
    if (colour.share < 0.06 || out.length >= 3) continue;
    const paint = nearestPaints(colour.rgb, 1)[0];
    if (out.some((m) => m.paint.id === paint.id)) continue;
    out.push({ colour, paint });
  }
  return out;
}
