import { describe, expect, it } from "vitest";
import { validateProjectIssues } from "./model";
import {
  drawnSize,
  ownPieceFit,
  ownPiecesFor,
  parseLength,
  placeOwnPiece,
} from "./ownPiece";
import type {
  EditResult,
  FurnitureItem,
  Project,
  Rect,
  Room,
  RoomKind,
} from "./types";

const room = (
  id: string,
  bounds: Rect,
  kind: RoomKind,
  furniture?: FurnitureItem[],
): Room => ({
  id,
  name: id,
  kind,
  bounds,
  unitId: null,
  ...(furniture ? { furniture } : {}),
});
function sketch(rooms: Room[]): Project {
  return {
    schemaVersion: 2,
    name: "Sketch",
    plot: { width: 2000, depth: 2200, north: 0, road: "south", setback: 100 },
    floors: [
      {
        id: "f0",
        name: "Ground floor",
        elevation: 0,
        height: 300,
        footprint: { x: 500, z: 500, w: 1000, d: 1000 },
        rooms,
        balconies: [],
        unitAreas: [],
      },
    ],
    units: [],
    verticalSpaces: [],
    garden: false,
    parking: false,
  };
}
const home = () =>
  sketch([
    room("living", { x: 500, z: 500, w: 600, d: 400 }, "living"),
    room("bed", { x: 1100, z: 500, w: 400, d: 400 }, "bedroom"),
    room("kitchen", { x: 500, z: 900, w: 1000, d: 600 }, "kitchen"),
  ]);
const ok = (r: EditResult): Project => {
  if (!r.ok) throw new Error(r.error);
  return r.project;
};
const errors = (p: Project) =>
  validateProjectIssues(p).filter((i) => i.severity === "error");
const roomOf = (p: Project, id: string) =>
  p.floors[0].rooms.find((r) => r.id === id)!;

describe("reading a typed size", () => {
  it("reads sizes the way people say them", () => {
    const cases: Array<[string, "ft" | "m", number]> = [
      ["6 ft", "ft", 183],
      ["6'3", "ft", 191],
      ["6' 3\"", "ft", 191],
      ["6 ft 3 in", "ft", 191],
      ["6.5", "ft", 198],
      ["75 in", "ft", 191],
      ['75"', "m", 191],
      ["190 cm", "ft", 190],
      ["190", "m", 190],
      ["1.9", "m", 190],
      ["1,9 m", "ft", 190],
      ["2 metres", "ft", 200],
      ["1900 mm", "m", 190],
    ];
    for (const [text, unit, cm] of cases)
      expect(parseLength(text, unit), text).toEqual({ cm });
  });
  it("asks instead of guessing, and says what to do", () => {
    expect(parseLength("75", "ft")).toEqual({
      error: "Is 75 in inches or cm? Add “in” or “cm”.",
    });
    expect(parseLength("", "ft")).toHaveProperty("error");
    expect(parseLength("six feet", "ft")).toHaveProperty("error");
    expect(parseLength("6 ft 14 in", "ft")).toHaveProperty("error");
    expect(parseLength("9 m", "m")).toHaveProperty("error");
    expect(parseLength("5 cm", "m")).toHaveProperty("error");
  });
});

describe("will it fit?", () => {
  it("offers only the pieces that belong in the room", () => {
    expect(ownPiecesFor("living")).toContain("sofa-3");
    expect(ownPiecesFor("living")).not.toContain("bed-double");
    expect(ownPiecesFor("bedroom")).toContain("wardrobe");
    expect(ownPiecesFor("kitchen")).not.toContain("sofa-3");
  });

  it("puts the family's sofa in place of the drawn one, in one valid edit", () => {
    const p = home();
    const before = JSON.stringify(p);
    const fit = ownPieceFit(p, "f0", "living", "sofa-3", { w: 230, d: 95 })!;
    expect(JSON.stringify(p)).toBe(before);
    expect(fit.kind).toBe("fits");
    if (fit.kind !== "fits") return;
    expect(fit.exact).toBe(true);
    expect(["sofa-3", "sofa-2"]).toContain(fit.replaces?.catalogId);
    const placed = ok(
      placeOwnPiece(p, "f0", "living", "sofa-3", { w: 230, d: 95 }),
    );
    expect(errors(placed)).toEqual([]);
    const sofas = roomOf(placed, "living").furniture!.filter((i) =>
      i.catalogId.startsWith("sofa"),
    );
    expect(sofas).toHaveLength(1);
    expect(sofas[0]).toMatchObject({ catalogId: "sofa-3", w: 230, d: 95 });
  });

  it("stays where the replaced piece stood, keeping its colour", () => {
    const p = sketch([
      room("living", { x: 500, z: 500, w: 600, d: 400 }, "living", [
        {
          id: "s",
          catalogId: "sofa-3",
          x: 300,
          z: 55,
          rotation: 0,
          finish: "peacock",
        },
      ]),
    ]);
    expect(
      ownPieceFit(p, "f0", "living", "sofa-3", { w: 200, d: 85 }),
    ).toMatchObject({ kind: "fits", moved: false });
    const placed = ok(
      placeOwnPiece(p, "f0", "living", "sofa-3", { w: 200, d: 85 }),
    );
    const [sofa] = roomOf(placed, "living").furniture!;
    expect(sofa).toMatchObject({
      id: "s",
      catalogId: "sofa-3",
      w: 200,
      d: 85,
      finish: "peacock",
    });
  });

  it("says when a piece is too big for the room, with the room's inside size", () => {
    const p = sketch([
      room("small", { x: 500, z: 500, w: 300, d: 300 }, "bedroom"),
    ]);
    const fit = ownPieceFit(p, "f0", "small", "bed-double", {
      w: 290,
      d: 210,
    })!;
    expect(fit).toMatchObject({ kind: "too-big", inside: { w: 280, d: 280 } });
    expect(
      placeOwnPiece(p, "f0", "small", "bed-double", { w: 290, d: 210 }).ok,
    ).toBe(false);
  });

  it("tells crowded from too big", () => {
    const p = sketch([
      room("lounge", { x: 500, z: 500, w: 300, d: 250 }, "living", [
        {
          id: "t",
          catalogId: "dining-table",
          x: 150,
          z: 125,
          rotation: 0,
          w: 240,
          d: 110,
        },
      ]),
    ]);
    expect(
      ownPieceFit(p, "f0", "lounge", "sofa-3", { w: 200, d: 90 })?.kind,
    ).toBe("crowded");
  });

  it("says when a piece doesn't belong in the room", () => {
    const fit = ownPieceFit(home(), "f0", "kitchen", "bed-double", {
      w: 160,
      d: 210,
    })!;
    expect(fit.kind).toBe("misfit");
    expect(
      placeOwnPiece(home(), "f0", "kitchen", "bed-double", { w: 160, d: 210 })
        .ok,
    ).toBe(false);
  });

  it("draws sizes outside the catalog's range at the nearest size it can", () => {
    expect(drawnSize("sofa-3", { w: 280, d: 60 })).toEqual({ w: 260, d: 70 });
    expect(drawnSize("wardrobe", { w: 150, d: 55 })).toEqual({ w: 150, d: 60 });
    const fit = ownPieceFit(home(), "f0", "living", "sofa-3", {
      w: 280,
      d: 95,
    })!;
    expect(fit).toMatchObject({
      kind: "fits",
      exact: false,
      drawn: { w: 260, d: 95 },
    });
    const placed = ok(
      placeOwnPiece(home(), "f0", "living", "sofa-3", { w: 280, d: 95 }),
    );
    expect(
      roomOf(placed, "living").furniture!.find((i) => i.catalogId === "sofa-3"),
    ).toMatchObject({ w: 260 });
    expect(errors(placed)).toEqual([]);
  });

  it("works for every piece in a roomy room of its kind", () => {
    const p = sketch([
      room("living", { x: 500, z: 500, w: 600, d: 450 }, "living"),
      room("bed", { x: 1100, z: 500, w: 400, d: 450 }, "bedroom"),
      room("dining", { x: 500, z: 950, w: 500, d: 400 }, "dining"),
    ]);
    for (const r of p.floors[0].rooms)
      for (const id of ownPiecesFor(r.kind)) {
        const fit = ownPieceFit(
          p,
          "f0",
          r.id,
          id,
          drawnSize(id, { w: 0, d: 0 }),
        )!;
        expect(fit.kind, `${id} in ${r.id}`).toBe("fits");
        expect(
          errors(
            ok(placeOwnPiece(p, "f0", r.id, id, drawnSize(id, { w: 0, d: 0 }))),
          ),
        ).toEqual([]);
      }
  });
});

describe("saying a piece's size", () => {
  it("says it like a carpenter", async () => {
    const { pieceLength, pieceSize } = await import("./ownPiece");
    expect(pieceLength(221, "ft")).toBe("7 ft 3 in");
    expect(pieceLength(183, "ft")).toBe("6 ft");
    expect(pieceLength(25, "ft")).toBe("10 in");
    expect(pieceLength(221.4, "m")).toBe("221 cm");
    expect(pieceSize({ w: 220, d: 90 }, "ft")).toBe("7 ft 3 in × 2 ft 11 in");
    // Every length we say reads back as itself, to the inch.
    for (let cm = 30; cm <= 600; cm += 7)
      expect(
        Math.abs(
          (parseLength(pieceLength(cm, "ft"), "ft") as { cm: number }).cm - cm,
        ),
      ).toBeLessThanOrEqual(2);
  });
});
