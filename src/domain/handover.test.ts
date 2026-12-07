// v6 P3.4: the handover sheet lists what the 3D shows, room by room, and the
// whole home's paints and floors, safely escaped, numbered as on the plan.
import { describe, expect, it } from "vitest";
import { buildPlanSvg } from "./export";
import { buildFinishesSvg, finishSchedule, shoppingList } from "./handover";
import {
  CEILING_FINISHES,
  FLOOR_MATERIALS,
  WALL_PAINTS,
  roomCeiling,
  roomFloorMaterial,
  roomWallPaint,
  setRoomAccentWall,
  setRoomFalseCeiling,
  setRoomFloorMaterial,
  setRoomWallColor,
  stylePreset,
} from "./materials";
import { createPreset, floorForGeometry } from "./model";
import type { EditResult, Project } from "./types";
import { TEMPLATES, buildTemplate } from "../onboarding/templates";

const ok = (r: EditResult): Project => {
  if (!r.ok) throw new Error(r.error);
  return r.project;
};

describe("the handover sheet", () => {
  it("lists every room with the paint, floor and ceiling the 3D draws", () => {
    for (const t of TEMPLATES) {
      const built = buildTemplate(t, { floors: 2 });
      if (!built.ok) continue;
      const p = built.project;
      for (const floor of p.floors) {
        const rows = finishSchedule(p, "ft", floor.id);
        const rooms = floorForGeometry(p, floor.id).rooms;
        expect(rows.map((r) => r.roomId)).toEqual(rooms.map((r) => r.id));
        rows.forEach((row, i) => {
          const room = rooms[i];
          expect(row.number).toBe(i + 1);
          expect(row.walls.label).toBe(WALL_PAINTS[roomWallPaint(room, stylePreset(p))].label);
          expect(row.floor.label).toBe(FLOOR_MATERIALS[roomFloorMaterial(room, stylePreset(p))].label);
          expect(row.ceiling.label).toBe(CEILING_FINISHES[roomCeiling(room, stylePreset(p))].label);
        });
      }
    }
  });

  it("follows the family's own choices: paint, accent wall, floor and false ceiling", () => {
    let p = createPreset("family");
    const floor = p.floors[0],
      room = floor.rooms.find((r) => r.kind === "bedroom") ?? floor.rooms[0];
    p = ok(setRoomWallColor(p, floor.id, room.id, "sage"));
    p = ok(setRoomAccentWall(p, floor.id, room.id, "north", "navy"));
    p = ok(setRoomFloorMaterial(p, floor.id, room.id, "kota"));
    p = ok(setRoomFalseCeiling(p, floor.id, room.id, true));
    const row = finishSchedule(p, "ft", floor.id).find((r) => r.roomId === room.id)!;
    expect(row.walls.label).toBe("Sage");
    expect(row.accent).toMatchObject({ label: "Deep navy" });
    expect(row.accent!.wall).toMatch(/wall$/);
    expect(row.floor.label).toBe("Kota stone");
    expect(row.falseCeiling).toBe(true);
    expect(row.ceiling.label).toBe("Smooth POP");
    const svg = buildFinishesSvg(p, "ft", floor.id);
    expect(svg).toContain("Kota stone");
    expect(svg).toContain("False ceiling, cove light");
    expect(svg).toContain('data-swatch="accent" data-finish="navy"');
    // The shopping list names the room under both its paints.
    const { paints, floors } = shoppingList(p);
    expect(paints.find((l) => l.id === "sage")!.rooms).toContain(room.name);
    expect(paints.find((l) => l.id === "navy")!.rooms.some((r) => r.startsWith(room.name))).toBe(true);
    expect(floors.find((l) => l.id === "kota")!.rooms).toEqual([room.name]);
  });

  it("numbers rooms as the plan image does, in feet or metres", () => {
    const p = createPreset("family");
    const plan = buildPlanSvg(p, "ft");
    const rows = finishSchedule(p, "ft");
    // The plan numbers rooms in the same order.
    for (const row of rows) expect(plan).toContain(`data-room="${row.roomId}"`);
    const room = floorForGeometry(p, p.floors[0].id).rooms[0];
    expect(rows[0].size).toContain("ft");
    expect(rows[0].size).toContain("sq ft");
    expect(finishSchedule(p, "m")[0].size).toMatch(/ m · .* m²$/);
    expect(rows[0].name).toBe(room.name);
  });

  it("puts the whole home's list on the ground floor's page only, with upper rooms named by floor", () => {
    const built = buildTemplate(TEMPLATES.find((t) => t.id === "duplex") ?? TEMPLATES[0], { floors: 2 });
    if (!built.ok) throw new Error(built.error);
    const p = built.project;
    expect(buildFinishesSvg(p, "ft", p.floors[0].id)).toContain("PAINTS FOR THE WHOLE HOME");
    expect(buildFinishesSvg(p, "ft", p.floors[1].id)).not.toContain("PAINTS FOR THE WHOLE HOME");
    const { paints } = shoppingList(p);
    expect(paints.flatMap((l) => l.rooms).some((r) => r.endsWith("(Floor 1)"))).toBe(true);
    // Most used first.
    for (let i = 1; i < paints.length; i++) expect(paints[i - 1].rooms.length).toBeGreaterThanOrEqual(paints[i].rooms.length);
  });

  it("escapes names and stays a bounded, well-formed page", () => {
    const p = createPreset("compact");
    p.name = 'Home <script> & "family"';
    p.floors[0].rooms[0].name = '<img onerror="x">&';
    p.floors[0].rooms[0].id = 'room" onload="x';
    const svg = buildFinishesSvg(p, "ft");
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain("<img");
    expect(svg).toContain("&lt;img onerror=&quot;x&quot;&gt;&amp;");
    const height = Number(svg.match(/height="(\d+)"/)![1]);
    expect(height).toBeGreaterThan(400);
    expect(height).toBeLessThan(6000);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
    expect(() => buildFinishesSvg(p, "ft", "missing-floor")).toThrow();
  });
});
