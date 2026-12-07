// "Will it fit?": a family types the size of a piece they already own (or are
// about to buy) and learns whether it fits the room, and where. Their piece
// takes the place of the drawn one of its kind, because that is the question
// they are asking ("will *my* sofa fit here?"), not "can I add a second sofa".
import { roomDoorApproaches } from "./details";
import { finalizeEdit } from "./edit";
import {
  FURNITURE_WALL_GAP,
  findRoom,
  furnitureCatalogItem,
  furnitureFootprint,
  furnitureIdSeed,
  furnitureMisfit,
  materializeFurniture,
  replaceRoom,
  roomWalls,
} from "./furniture";
import { findFurnitureSpot } from "./furnitureCommands";
import { allocateId, componentIds, overlaps } from "./geometry";
import { LIMITS } from "./limits";
import type { Unit } from "./display";
import type {
  EditResult,
  FurnitureItem,
  Project,
  QuarterTurn,
  Rect,
  Room,
} from "./types";

/** The pieces families most often ask about, in the order the picker shows them. */
export const OWN_PIECES = [
  "sofa-3",
  "diwan",
  "bed-double",
  "bed-single",
  "wardrobe",
  "dining-table",
  "sideboard",
  "desk",
  "tv-panel",
] as const;

/** What each piece replaces in the room, nearest match first. */
const REPLACES: Record<string, readonly string[]> = {
  "sofa-3": ["sofa-3", "sofa-2"],
  diwan: ["diwan"],
  "bed-double": ["bed-double", "bed-single"],
  "bed-single": ["bed-single"],
  wardrobe: ["wardrobe"],
  "dining-table": ["dining-table", "dining-table-round"],
  sideboard: ["sideboard"],
  desk: ["desk"],
  "tv-panel": ["tv-panel", "media-unit"],
};

/** The pieces that can go in a kind of room. */
export function ownPiecesFor(kind: Room["kind"]): string[] {
  return OWN_PIECES.filter((id) => !furnitureMisfit(id, kind));
}

// ---------------------------------------------------------------------------
// Reading a typed size
// ---------------------------------------------------------------------------
const NUM = String.raw`(\d+(?:\.\d+)?)`;
const FEET = String.raw`(?:'|’|ft\.?|feet|foot)`;
const INCH = String.raw`(?:"|”|''|in\.?|inch|inches)`;

export type ParsedLength = { cm: number } | { error: string };

/**
 * A length as people say it in India: "6 ft", "6'3", "6 ft 3 in", "75 in",
 * "190 cm", "1.9 m". A bare number takes the app's unit; in metres a number
 * over 10 must be centimetres, and in feet a bare number over 20 is
 * ambiguous (inches or centimetres?), so we ask.
 */
export function parseLength(text: string, unit: Unit): ParsedLength {
  const t = text.trim().toLowerCase().replace(/\s+/g, " ").replace(/,/g, ".");
  if (!t) return { error: "Type a size." };
  let cm: number | null = null;
  let m: RegExpMatchArray | null;
  if (
    (m = t.match(new RegExp(`^${NUM} ?(?:cm|cms|centimetres?|centimeters?)$`)))
  )
    cm = Number(m[1]);
  else if ((m = t.match(new RegExp(`^${NUM} ?mm$`)))) cm = Number(m[1]) / 10;
  else if (
    (m = t.match(new RegExp(`^${NUM} ?(?:m|mtr|mtrs|metres?|meters?)$`)))
  )
    cm = Number(m[1]) * 100;
  else if ((m = t.match(new RegExp(`^${NUM} ?${INCH}$`))))
    cm = Number(m[1]) * 2.54;
  else if (
    (m = t.match(new RegExp(`^${NUM} ?${FEET}(?: ?${NUM} ?(?:${INCH})?)?$`)))
  ) {
    const inches = m[2] ? Number(m[2]) : 0;
    if (inches >= 12) return { error: "Inches go up to 11, like 6 ft 3 in." };
    cm = Number(m[1]) * 30.48 + inches * 2.54;
  } else if ((m = t.match(new RegExp(`^${NUM}$`)))) {
    const n = Number(m[1]);
    if (unit === "m") cm = n <= 10 ? n * 100 : n;
    else if (n <= 20) cm = n * 30.48;
    else return { error: `Is ${m[1]} in inches or cm? Add “in” or “cm”.` };
  } else return { error: "Try a size like 6 ft 3 in, 75 in or 190 cm." };
  const rounded = Math.round(cm);
  if (rounded < 20) return { error: "That's very small. Check the size." };
  if (rounded > 600)
    return { error: "That's longer than 6 metres. Check the size." };
  return { cm: rounded };
}

// ---------------------------------------------------------------------------
// The fit
// ---------------------------------------------------------------------------
export type Size = { w: number; d: number };
type Spot = { x: number; z: number; rotation: QuarterTurn };

export type OwnPieceFit = {
  /** The size we can draw: the typed size, held to the catalog's range. */
  drawn: Size;
  /** The typed size is exactly what will be drawn. */
  exact: boolean;
} & (
  | { kind: "misfit"; message: string }
  /** Even an empty room can't hold it; `inside` is the room inside the wall gap. */
  | { kind: "too-big"; inside: Size }
  /** It fits the empty room, but not around today's furniture. */
  | { kind: "crowded" }
  | {
      kind: "fits";
      spot: Spot;
      /** The drawn piece it takes the place of, if any. */
      replaces: FurnitureItem | null;
      /** It goes somewhere other than where the replaced piece stood. */
      moved: boolean;
      /** The only free spot is in front of a door. */
      blocksDoor: boolean;
    }
);

/** The typed size held to what the catalog can draw (fixed sides stay fixed). */
export function drawnSize(catalogId: string, size: Size): Size {
  const entry = furnitureCatalogItem(catalogId);
  if (!entry) return size;
  const hold = (key: "w" | "d") => {
    const range = entry.stretch?.[key] ?? [entry.size[key], entry.size[key]];
    return Math.min(range[1], Math.max(range[0], Math.round(size[key])));
  };
  return { w: hold("w"), d: hold("d") };
}

function doorsOf(room: Room, project: Project, floorId: string | null): Rect[] {
  return roomDoorApproaches(room, roomWalls(project, floorId)).map((d) => ({
    ...d,
    x: d.x - room.bounds.x,
    z: d.z - room.bounds.z,
  }));
}

type Plan = {
  project: Project;
  room: Room;
  items: FurnitureItem[];
  replaces: FurnitureItem | null;
  spot: Spot;
  blocksDoor: boolean;
};

/**
 * Where a piece of `size` would go: in place of the drawn piece of its kind if
 * there is one, otherwise in a free spot; door-clear spots first.
 */
function planFor(
  project: Project,
  floorId: string | null,
  roomId: string,
  catalogId: string,
  size: Size,
): Plan | "crowded" | "too-big" | null {
  const { project: p } = materializeFurniture(project, floorId, roomId);
  const room = findRoom(p, floorId, roomId);
  const entry = furnitureCatalogItem(catalogId);
  if (!room || !entry) return null;
  const walls = roomWalls(p, floorId);
  const doors = doorsOf(room, p, floorId);
  const items = room.furniture ?? [];
  const group = REPLACES[catalogId] ?? [catalogId];
  const old =
    group
      .map((id) => items.find((i) => i.catalogId === id))
      .find((i): i is FurnitureItem => !!i) ?? null;
  const rest = old ? items.filter((i) => i.id !== old.id) : items;
  const spot = findFurnitureSpot(
    { ...room, furniture: rest },
    catalogId,
    undefined,
    {
      walls,
      w: size.w,
      d: size.d,
      ...(old ? { near: { x: old.x, z: old.z } } : {}),
    },
  );
  if (spot) {
    const footprint = furnitureFootprint({ catalogId, ...size, ...spot });
    const blocksDoor =
      !!entry.blocksWalk && doors.some((door) => overlaps(footprint, door));
    return { project: p, room, items: rest, replaces: old, spot, blocksDoor };
  }
  const empty = findFurnitureSpot(
    { ...room, furniture: [] },
    catalogId,
    undefined,
    {
      w: size.w,
      d: size.d,
    },
  );
  return empty ? "crowded" : "too-big";
}

/** Will a piece of this size fit the room, and where? Pure. */
export function ownPieceFit(
  project: Project,
  floorId: string | null,
  roomId: string,
  catalogId: string,
  size: Size,
): OwnPieceFit | null {
  const room = findRoom(project, floorId, roomId);
  if (!room || !furnitureCatalogItem(catalogId)) return null;
  const drawn = drawnSize(catalogId, size);
  const exact =
    drawn.w === Math.round(size.w) && drawn.d === Math.round(size.d);
  const misfit = furnitureMisfit(catalogId, room.kind);
  if (misfit) return { drawn, exact, kind: "misfit", message: misfit };
  const plan = planFor(project, floorId, roomId, catalogId, size);
  if (!plan) return null;
  if (plan === "crowded") return { drawn, exact, kind: "crowded" };
  if (plan === "too-big")
    return {
      drawn,
      exact,
      kind: "too-big",
      inside: {
        w: room.bounds.w - 2 * FURNITURE_WALL_GAP,
        d: room.bounds.d - 2 * FURNITURE_WALL_GAP,
      },
    };
  return {
    drawn,
    exact,
    kind: "fits",
    spot: plan.spot,
    replaces: plan.replaces,
    moved:
      !!plan.replaces &&
      (plan.replaces.rotation !== plan.spot.rotation ||
        Math.hypot(
          plan.replaces.x - plan.spot.x,
          plan.replaces.z - plan.spot.z,
        ) > 60),
    blocksDoor: plan.blocksDoor,
  };
}

/**
 * Puts the family's own piece in the room at the drawn size, in place of the
 * drawn piece of its kind (keeping that piece's finish). One edit.
 */
export function placeOwnPiece(
  project: Project,
  floorId: string | null,
  roomId: string,
  catalogId: string,
  size: Size,
): EditResult {
  const room = findRoom(project, floorId, roomId);
  const entry = furnitureCatalogItem(catalogId);
  if (!room) return { ok: false, error: "Room not found." };
  if (!entry) return { ok: false, error: "Choose furniture from the catalog." };
  const misfit = furnitureMisfit(catalogId, room.kind);
  if (misfit) return { ok: false, error: misfit };
  const drawn = drawnSize(catalogId, size);
  const plan = planFor(project, floorId, roomId, catalogId, drawn);
  if (!plan || typeof plan === "string")
    return {
      ok: false,
      error: `There's no free space for your ${entry.label.toLowerCase()} in ${room.name}. Move something or choose a bigger room.`,
    };
  if (!plan.replaces) {
    const total = plan.project.floors.reduce(
      (sum, f) =>
        sum + f.rooms.reduce((n, r) => n + (r.furniture?.length ?? 0), 0),
      0,
    );
    if (plan.items.length >= LIMITS.furniturePerRoom)
      return {
        ok: false,
        error: "This room already holds 32 pieces of furniture.",
      };
    if (total >= LIMITS.furnitureTotal)
      return {
        ok: false,
        error: "This home already holds 800 pieces of furniture.",
      };
  }
  // Their piece keeps the old one's id when it is the same kind, so anything
  // pointing at "the sofa" still finds it.
  const id =
    plan.replaces?.catalogId === catalogId
      ? plan.replaces.id
      : allocateId(
          furnitureIdSeed(roomId, catalogId),
          componentIds(plan.project),
        );
  const finish =
    plan.replaces?.finish &&
    (entry.finishes ?? []).includes(plan.replaces.finish)
      ? plan.replaces.finish
      : undefined;
  const item: FurnitureItem = {
    id,
    catalogId,
    ...plan.spot,
    ...(drawn.w !== entry.size.w ? { w: drawn.w } : {}),
    ...(drawn.d !== entry.size.d ? { d: drawn.d } : {}),
    ...(finish ? { finish } : {}),
  };
  return finalizeEdit(
    project,
    replaceRoom(plan.project, floorId, {
      ...plan.room,
      furniture: [...plan.items, item],
    }),
    { focusId: id, subject: id },
  );
}

/** A piece's length the way a carpenter says it: "7 ft 3 in" or "220 cm". */
export function pieceLength(cm: number, unit: Unit): string {
  if (unit === "m") return `${Math.round(cm)} cm`;
  const inches = Math.round(cm / 2.54);
  const ft = Math.floor(inches / 12),
    rest = inches % 12;
  if (!ft) return `${rest} in`;
  return rest ? `${ft} ft ${rest} in` : `${ft} ft`;
}
/** "7 ft 3 in × 3 ft" (width × depth). */
export const pieceSize = (size: Size, unit: Unit) =>
  `${pieceLength(size.w, unit)} × ${pieceLength(size.d, unit)}`;
