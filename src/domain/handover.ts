// The handover sheet (v6 P3.4): what the painter, tiler and false-ceiling team
// need, room by room: each room's size, wall paint (and accent wall), floor and
// ceiling, numbered as on the plan image, plus a list of every paint and floor
// in the home. Pure: it reads the same resolvers the 3D uses, so the sheet
// always matches what the family sees. No costs or quantities, by the owner's
// rule: it's a finishes list, not an estimate.
import { sideName } from "./compass";
import { area, areaLabel, floorName, length, roomName, unitLabel, type Unit } from "./display";
import { escape, fit, wrap } from "./export";
import { STYLE_PRESET_INFO } from "./looks";
import {
  CEILING_FINISHES,
  FLOOR_MATERIALS,
  WALL_PAINTS,
  roomAccentWall,
  roomCeiling,
  roomFalseCeiling,
  roomFloorMaterial,
  roomWallPaint,
  stylePreset,
} from "./materials";
import { floorForGeometry } from "./model";
import { ROOM_META, type Project } from "./types";

export type Swatch = { id: string; label: string; color: string };
export type FinishRow = {
  /** As numbered on the plan image. */
  number: number;
  roomId: string;
  name: string;
  /** "12 × 14 ft · 168 sq ft". */
  size: string;
  walls: Swatch;
  accent: (Swatch & { wall: string }) | null;
  floor: Swatch;
  ceiling: Swatch;
  falseCeiling: boolean;
};

const paint = (id: keyof typeof WALL_PAINTS): Swatch => ({ id, ...WALL_PAINTS[id] });

/** Each room on one floor, in the plan image's order. */
export function finishSchedule(project: Project, unit: Unit, floorId = project.floors[0].id): FinishRow[] {
  const floor = floorForGeometry(project, floorId);
  const look = stylePreset(project);
  return floor.rooms.map((room, i) => {
    const { w, d } = room.bounds;
    const accent = roomAccentWall(room);
    const floorId = roomFloorMaterial(room, look),
      ceilingId = roomCeiling(room, look);
    return {
      number: i + 1,
      roomId: room.id,
      name: roomName(room),
      size: `${length(w, unit)} × ${length(d, unit)} ${unitLabel(unit)} · ${area((w * d) / 10_000, unit)} ${areaLabel(unit)}`,
      walls: paint(roomWallPaint(room, look)),
      accent: accent ? { ...paint(accent.color), wall: `${sideName(project.plot, accent.edge)} wall` } : null,
      floor: { id: floorId, label: FLOOR_MATERIALS[floorId].label, color: FLOOR_MATERIALS[floorId].color },
      ceiling: { id: ceilingId, label: CEILING_FINISHES[ceilingId].label, color: CEILING_FINISHES[ceilingId].color },
      falseCeiling: roomFalseCeiling(room, look),
    };
  });
}

export type ShoppingLine = Swatch & { rooms: string[] };

/**
 * Every paint and floor in the whole home, with the rooms that use it, most
 * used first: what to ask for at the paint and tile shops. Rooms on upper
 * floors say which floor, so two "Bedroom 2"s can't be confused.
 */
export function shoppingList(project: Project, unit: Unit = "ft"): { paints: ShoppingLine[]; floors: ShoppingLine[] } {
  const paints = new Map<string, ShoppingLine>(),
    floors = new Map<string, ShoppingLine>();
  const add = (into: Map<string, ShoppingLine>, swatch: Swatch, room: string) => {
    const line = into.get(swatch.id) ?? { ...swatch, rooms: [] };
    if (!line.rooms.includes(room)) line.rooms.push(room);
    into.set(swatch.id, line);
  };
  project.floors.forEach((floor, index) => {
    for (const row of finishSchedule(project, unit, floor.id)) {
      const where = project.floors.length > 1 && index > 0 ? `${row.name} (${floorName(index)})` : row.name;
      add(paints, row.walls, where);
      if (row.accent) add(paints, row.accent, `${where}, ${row.accent.wall.toLowerCase()}`);
      add(floors, row.floor, where);
    }
  });
  const order = (lines: Map<string, ShoppingLine>) => [...lines.values()].sort((a, b) => b.rooms.length - a.rooms.length || a.label.localeCompare(b.label));
  return { paints: order(paints), floors: order(floors) };
}

const swatchSvg = (x: number, y: number, s: Swatch, kind: string) =>
  `<rect data-swatch="${kind}" data-finish="${escape(s.id)}" x="${x}" y="${y - 18}" width="26" height="26" rx="6" fill="${s.color}" stroke="#b9c4b6" stroke-width="1.5"/>`;

/** One floor's finishes page, the same width and style as the plan image. */
export function buildFinishesSvg(project: Project, unit: Unit, floorId = project.floors[0].id): string {
  const floorIndex = project.floors.findIndex((f) => f.id === floorId);
  if (floorIndex < 0) throw new Error("Floor not found");
  const rows = finishSchedule(project, unit, floorId);
  const look = stylePreset(project);
  const titleLines = wrap(project.name, 64);
  const subtitleY = 112 + titleLines.length * 34;
  const tableY = subtitleY + 74;
  const columns = { walls: 470, floor: 720, ceiling: 940 };
  let y = tableY + 44;
  const body = rows
    .map((row) => {
      const names = wrap(row.name, 26);
      const wallLines = row.accent ? 2 : 1,
        ceilingLines = row.falseCeiling ? 2 : 1;
      const height = Math.max(names.length + 1, wallLines, ceilingLines) * 22 + 30;
      const top = y;
      y += height;
      const meta = ROOM_META[project.floors[floorIndex].rooms.find((r) => r.id === row.roomId)?.kind ?? "living"];
      return `<g data-room="${escape(row.roomId)}">
      <rect x="54" y="${top - 18}" width="26" height="26" rx="6" fill="${meta.color}"/><text x="67" y="${top}" text-anchor="middle" font-size="13">${row.number}</text>
      ${names.map((line, i) => `<text data-room-name="true" x="92" y="${top + i * 22}" font-size="17" font-weight="600"${fit(line, 360, 8.5)}>${escape(line)}</text>`).join("")}
      <text x="92" y="${top + names.length * 22}" font-size="14" fill="#64746b">${escape(row.size)}</text>
      ${swatchSvg(columns.walls, top, row.walls, "walls")}<text x="${columns.walls + 36}" y="${top}" font-size="16">${escape(row.walls.label)}</text>
      ${row.accent ? `${swatchSvg(columns.walls, top + 26, row.accent, "accent")}<text x="${columns.walls + 36}" y="${top + 26}" font-size="14" fill="#4d6457">${escape(`${row.accent.label}, ${row.accent.wall.toLowerCase()}`)}</text>` : ""}
      ${swatchSvg(columns.floor, top, row.floor, "floor")}<text x="${columns.floor + 36}" y="${top}" font-size="16">${escape(row.floor.label)}</text>
      ${swatchSvg(columns.ceiling, top, row.ceiling, "ceiling")}<text x="${columns.ceiling + 36}" y="${top}" font-size="16">${escape(row.ceiling.label)}</text>
      ${row.falseCeiling ? `<text data-false-ceiling="true" x="${columns.ceiling + 36}" y="${top + 24}" font-size="14" fill="#4d6457">False ceiling, cove light</text>` : ""}
      <path d="M54 ${y - 26}H1146" stroke="#e4eadf"/></g>`;
    })
    .join("");
  // The whole home's paints and floors, on the ground floor's page only, so
  // printing every floor doesn't repeat it.
  let list = "";
  if (floorIndex === 0) {
    const { paints, floors } = shoppingList(project, unit);
    const section = (title: string, lines: ShoppingLine[], kind: string) => {
      let out = `<text x="54" y="${y + 6}" font-size="17" fill="#738273">${title}</text>`;
      y += 44;
      for (const line of lines) {
        const rooms = wrap(line.rooms.join(", "), 80);
        out += `<g data-shopping="${kind}">${swatchSvg(54, y, line, kind)}<text x="92" y="${y}" font-size="16" font-weight="600">${escape(line.label)}</text>${rooms
          .map((text, i) => `<text x="300" y="${y + i * 21}" font-size="14" fill="#4d6457"${fit(text, 846, 7.2)}>${escape(text)}</text>`)
          .join("")}</g>`;
        y += Math.max(1, rooms.length) * 21 + 18;
      }
      y += 14;
      return out;
    };
    y += 10;
    list = section("PAINTS FOR THE WHOLE HOME", paints, "paint") + section("FLOORS FOR THE WHOLE HOME", floors, "floor");
  }
  const noteY = y + 10,
    height = noteY + 70;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${height}" viewBox="0 0 1200 ${height}"><rect width="1200" height="${height}" fill="#fbfcf7"/><g font-family="Arial, sans-serif" fill="#284b3b">
    <text x="54" y="64" font-size="22">dream—home</text>
    ${titleLines.map((line, i) => `<text x="54" y="${112 + i * 34}" font-size="28" font-weight="600"${fit(line, 1030, 15)}>${escape(line)}</text>`).join("")}
    <text x="54" y="${subtitleY}" font-size="19" fill="#607565">Paints, floors and ceilings · ${escape(floorName(floorIndex))}${look ? ` · ${escape(STYLE_PRESET_INFO[look].label)} look` : ""}</text>
    <text x="1146" y="${subtitleY}" font-size="16" text-anchor="end" fill="#64746b">Floor ${floorIndex + 1} of ${project.floors.length}</text>
    <g font-size="15" fill="#738273"><text x="54" y="${tableY}">ROOM</text><text x="${columns.walls}" y="${tableY}">WALLS</text><text x="${columns.floor}" y="${tableY}">FLOOR</text><text x="${columns.ceiling}" y="${tableY}">CEILING</text></g>
    <path d="M54 ${tableY + 14}H1146" stroke="#cdd8c9"/>
    ${body}
    ${list}
    <text data-footer="true" x="54" y="${noteY}" font-size="14" fill="#677a6b">Room numbers match the plan image. Colours on a screen or paper differ from real paint: match them against the shop’s shade card.</text>
    <text x="54" y="${noteY + 24}" font-size="14" fill="#677a6b">Concept only. Confirm sizes on site before ordering.</text></g></svg>`;
}
