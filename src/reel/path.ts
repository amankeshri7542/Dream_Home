// The reel's shot list, pure and deterministic. For a home, a frame shape, a
// style and a mood it gives every shot's view, light and finish, and how the
// camera moves through it. Moves are kept in orbit terms (target, turn, tilt,
// distance) and eased, so turns stay round and push-ins feel steady.
import { mainDoor } from "../domain/entrance";
import { floorForGeometry } from "../domain/core";
import { resolveFurniture } from "../domain/furniture";
import { deriveWalls } from "../domain/walls";
import { buildColliders, EYE_HEIGHT, VISITOR_RADIUS, type Segment } from "../explore/walkPhysics";
import type { Floor, Project, Room } from "../domain/types";
import { DEFAULT_VIEW } from "../editor/state";
import { aerialPose, frameBox, orbitPoint } from "../photo/framing";
import type { MoodId } from "../photo/settings";
import { nearestAngle, type Vec3 } from "../scene/camera/fit";
import { heroPose, homeBox, plotBox, roomBox, roomHeroPose, type Box, type Pose } from "../scene/camera/poses";
import { FLOOR_SURFACE, floorBase, plotOffset } from "../scene/coords";
import { visibility } from "../scene/building/visibility";
import type { SceneView } from "../scene/types";
import { REEL_FOV, REEL_MOODS, REEL_STYLES, type ReelMood, type ReelStyle } from "./settings";

const DEG = Math.PI / 180;

export type Orbit = { target: Vec3; azimuth: number; polar: number; distance: number };
export type ShotKind = "establish" | "approach" | "walk" | "look" | "reveal" | "room" | "night" | "end";
export type ReelShot = {
  kind: ShotKind;
  /** Shots with the same scene share a view and light: nothing changes between them. */
  scene: string;
  /** Seconds from the start of the reel. */
  start: number;
  duration: number;
  view: SceneView;
  hour: number;
  /** The photo finish (grade, glow, vignette) for this light. */
  finish: MoodId;
  /** Scales the lamp glow: a lamp a metre away would flood a close-up. */
  glow?: number;
  from: Orbit;
  to: Orbit;
  ease: "inOut" | "out";
  /** Seconds of crossfade from the previous shot's last frame. */
  fadeIn: number;
  /** Vertical field of view in degrees, when not REEL_FOV: wider indoors and at the door. */
  fov?: number;
  room?: { floorId: string; roomId: string; name: string; floorName?: string };
  /** What the progress screen says while filming it. */
  status: string;
};
export type ReelPath = { seconds: number; shots: ReelShot[] };
export type ReelPathOptions = {
  /** Width ÷ height of the video. */
  aspect: number;
  style: ReelStyle;
  mood: ReelMood;
  livedIn: boolean;
  /** Overrides the style's length (all shots scale with it). */
  seconds?: number;
};

const POOJA = /prayer|pooja|puja|mandir/i;
type TourRoom = { floor: Floor; room: Room };

/**
 * The rooms the tour visits: the living room, kitchen, main bedroom and the
 * pooja room if there is one (the biggest of each kind). A quick reel shows
 * two: the living room and the main bedroom (else the kitchen). The full tour
 * walks through the home in the order a guest would: living, dining, kitchen,
 * pooja, then up to three bedrooms, biggest first; six rooms at most.
 */
export function tourRooms(project: Project, style: ReelStyle): TourRoom[] {
  const all = project.floors.flatMap((floor) => floor.rooms.map((room) => ({ floor, room })));
  const area = (p: TourRoom) => p.room.bounds.w * p.room.bounds.d;
  const ranked = (test: (r: Room) => boolean) =>
    all.filter((p) => test(p.room)).sort((a, b) => area(b) - area(a) || a.room.id.localeCompare(b.room.id));
  const biggest = (test: (r: Room) => boolean) => ranked(test)[0];
  const living = biggest((r) => r.kind === "living") ?? biggest((r) => r.kind === "dining");
  const kitchen = biggest((r) => r.kind === "kitchen");
  const bedroom = biggest((r) => r.kind === "bedroom");
  const pooja = biggest((r) => POOJA.test(r.name));
  const wanted =
    style === "grand"
      ? [living, kitchen, bedroom, pooja]
      : style === "full"
        ? [living, biggest((r) => r.kind === "dining"), kitchen, pooja, ...ranked((r) => r.kind === "bedroom").slice(0, 3)]
        : [living, bedroom, kitchen];
  const picks: TourRoom[] = [];
  for (const p of wanted) if (p && !picks.some((q) => q.room.id === p.room.id)) picks.push(p);
  return picks.slice(0, style === "grand" ? 4 : style === "full" ? 6 : 2);
}

/** Relative lengths of the shots around the rooms (they share what the rooms leave). */
const WEIGHTS: Record<ReelStyle, Partial<Record<ShotKind, number>>> = {
  grand: { establish: 2.5, approach: 1.9, reveal: 1.9, night: 1.8, end: 2.4 },
  full: { establish: 2.5, approach: 1.9, reveal: 1.9, night: 1.8, end: 2.4 },
  quick: { establish: 2.2, reveal: 1.6, end: 2.0 },
};
/**
 * Seconds per room: 2 s each for a short tour, a little less for four rooms.
 * The full tour lingers: about 3 s, long enough to take a room in.
 */
const roomSeconds = (style: ReelStyle, count: number) =>
  style === "quick" ? 1.5 : style === "full" ? (count <= 4 ? 3.2 : count === 5 ? 3 : 2.8) : [2, 2, 2, 1.8, 1.6][count];
/**
 * The shots around the rooms (outside, the reveal, night, the end card) share
 * at least this many seconds, so the walk in and the rooms never squeeze them.
 */
const AROUND: Record<ReelStyle, number> = { grand: 8.5, full: 11, quick: 0 };
const CROSSFADE = 0.35;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Smoothstep from 0 at `a` to 1 at `b`. */
export const ramp = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / Math.max(1e-6, b - a));
  return t * t * (3 - 2 * t);
};

function toOrbit({ position, target }: { position: Vec3; target: Vec3 }): Orbit {
  const dx = position[0] - target[0],
    dy = position[1] - target[1],
    dz = position[2] - target[2];
  const distance = Math.hypot(dx, dy, dz);
  return { target, azimuth: Math.atan2(dx, dz), polar: Math.acos(Math.max(-1, Math.min(1, dy / distance))), distance };
}
const framed = (box: Box, pose: Pose, aspect: number, margin?: number) => toOrbit(frameBox(box, pose, REEL_FOV, aspect, 1, margin));
const further = (o: Orbit, k: number): Orbit => ({ ...o, distance: o.distance * k });

/** Where the camera is a fraction `u` (0–1) of the way through a shot. */
export function shotCamera(shot: Pick<ReelShot, "from" | "to" | "ease">, u: number): { position: Vec3; target: Vec3 } {
  const t = clamp01(u);
  const e = shot.ease === "out" ? 1 - (1 - t) ** 3 : 0.5 - 0.5 * Math.cos(Math.PI * t);
  const a = shot.from,
    b = shot.to;
  const target: Vec3 = [lerp(a.target[0], b.target[0], e), lerp(a.target[1], b.target[1], e), lerp(a.target[2], b.target[2], e)];
  const azimuth = lerp(a.azimuth, nearestAngle(a.azimuth, b.azimuth), e);
  const polar = lerp(a.polar, b.polar, e);
  // Distances change by ratios (a push-in from 13 m to 5 m), so ease them in log space.
  const distance = Math.exp(lerp(Math.log(a.distance), Math.log(b.distance), e));
  return { target, position: orbitPoint(target, azimuth, polar, distance) };
}

/** Is a point inside a box grown by `pad` metres? */
export const insideBox = (p: Vec3, box: Box, pad = 0) =>
  p.every((v, i) => v > box.min[i] - pad && v < box.max[i] + pad);

/** Moves both ends of a shot out until the camera never passes through the box. */
function keepClear<T extends Pick<ReelShot, "from" | "to" | "ease">>(shot: T, box: Box): T {
  let out = shot;
  for (let tries = 0; tries < 12; tries++) {
    let blocked = false;
    for (let i = 0; i <= 12 && !blocked; i++) blocked = insideBox(shotCamera(out, i / 12).position, box, 0.3);
    if (!blocked) return out;
    out = { ...out, from: further(out.from, 1.12), to: further(out.to, 1.12) };
  }
  return out;
}

/** The text "your living room" from a room's name (first letter lowered, unless it's an acronym). */
const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toLowerCase() ? s[0].toLowerCase() + s.slice(1) : s);

// ---------------------------------------------------------------------------
// The walk in: from the porch, through the front door, into the first room at
// eye level. The rules are a calm cameraman's: eye height, no bob, no turning,
// at most WALK_TOP m/s, and slower still through the door.
// ---------------------------------------------------------------------------
/** Metres per second: the top walking speed, and the speed through the doorway. */
export const WALK_TOP = 1.0;
export const WALK_DOOR = 0.7;
/** Centimetres: where the walk starts outside the wall line (on the porch), and the most it goes in. */
const WALK_OUTSIDE = 20;
const WALK_IN_MAX = 100;
const WALK_IN_MIN = 70;
/** The camera keeps this far (cm) from walls, door jambs and large furniture. */
export const WALK_CLEARANCE = VISITOR_RADIUS + 6;
/** Looks this far ahead (m), a few degrees down, as people do walking into a room. */
const LOOK_AHEAD = 3;
const LOOK_DOWN = 5 * DEG;

/** Distance (cm) from a point to the nearest collider's surface. */
function clearance(segments: Segment[], x: number, z: number): number {
  let best = Infinity;
  for (const s of segments) {
    const dx = s.bx - s.ax,
      dz = s.bz - s.az;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t)) - s.half);
  }
  return best;
}

export type EntryWalk = {
  floorId: string;
  /** Plot centimetres, at floor level. */
  from: { x: number; z: number };
  to: { x: number; z: number };
  /** Where along the walk (0–1) the doorway is. */
  door: number;
};

/**
 * The straight walk in through the main door, or null when there's no clear
 * way in (no door, or furniture right behind it). Stops before anything it
 * would come too close to.
 */
export function entryWalk(project: Project): EntryWalk | null {
  const door = mainDoor(project);
  if (!door) return null;
  const segments = buildColliders(project, door.floorId, [], { furniture: true }).segments;
  // Inward is away from the outside side of the wall.
  const n = door.axis === "x" ? { x: 0, z: -door.out } : { x: -door.out, z: 0 };
  const centre = door.axis === "x" ? { x: door.along, z: door.line } : { x: door.line, z: door.along };
  const at = (k: number) => ({ x: centre.x + n.x * k, z: centre.z + n.z * k });
  for (let k = -WALK_OUTSIDE; k <= 0; k += 5) if (clearance(segments, at(k).x, at(k).z) < WALK_CLEARANCE) return null;
  let inward = 0;
  for (let k = 5; k <= WALK_IN_MAX; k += 5) {
    if (clearance(segments, at(k).x, at(k).z) < WALK_CLEARANCE) break;
    inward = k;
  }
  if (inward < WALK_IN_MIN) return null;
  return { floorId: door.floorId, from: at(-WALK_OUTSIDE), to: at(inward), door: WALK_OUTSIDE / (WALK_OUTSIDE + inward) };
}

/**
 * Seconds the walk takes so that, with the shot's smooth start and stop, it
 * never passes WALK_TOP and crosses the doorway at WALK_DOOR at most.
 */
export function walkSeconds(walk: EntryWalk): number {
  const metres = Math.hypot(walk.to.x - walk.from.x, walk.to.z - walk.from.z) / 100;
  // The eased walk's speed is (π/2)·sin(πt) times the average; the doorway is crossed at t.
  const t = Math.acos(1 - 2 * walk.door) / Math.PI;
  const average = Math.min(WALK_TOP / (Math.PI / 2), WALK_DOOR / ((Math.PI / 2) * Math.sin(Math.PI * t)));
  return metres / average;
}

/**
 * Indoors the lens is wider: REEL_FOV in a tall frame is only about 23°
 * across, so walking in through a door showed little but the wall opposite.
 * 70° tall is about 43° across, like a phone's wide camera held upright.
 */
export const INDOOR_FOV = 70;
/** Horizontal field of view (radians) of a vertical field of view `fov` (degrees) at an aspect. */
export const acrossFov = (fov: number, aspect: number) => 2 * Math.atan(Math.tan((fov * DEG) / 2) * aspect);
/** How far (cm) a ray from (x, z) along (dx, dz) runs before it meets a wall, up to `max`. */
function rayToWall(segments: Segment[], x: number, z: number, dx: number, dz: number, max: number) {
  let best = max;
  for (const s of segments) {
    const ex = s.bx - s.ax,
      ez = s.bz - s.az;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((s.ax - x) * ez - (s.az - z) * ex) / den;
    const u = ((s.ax - x) * dz - (s.az - z) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1) best = Math.min(best, t - s.half);
  }
  return Math.max(0, best);
}
/** Degrees per second the camera turns at most when it looks round the room. */
export const LOOK_TURN = 40;
/**
 * After the walk in, which way to turn (radians, + is anticlockwise seen from
 * above) to show the room rather than a bare wall: the view with the most open
 * floor and furniture in it, turning as little as that allows. 0 when straight
 * ahead is already the best view.
 */
export function lookAround(project: Project, walk: EntryWalk, aspect: number): number {
  const floor = floorForGeometry(project, walk.floorId);
  const walls = deriveWalls(floor, project.plot.road);
  const segments = buildColliders(project, walk.floorId).segments;
  const pieces = floor.rooms.flatMap((room) =>
    resolveFurniture(room, walls).map((item) => ({ x: room.bounds.x + item.x, z: room.bounds.z + item.z })),
  );
  const at = walk.to;
  const ahead = Math.atan2(walk.to.x - walk.from.x, walk.to.z - walk.from.z);
  const half = acrossFov(INDOOR_FOV, aspect) / 2;
  const score = (yaw: number) => {
    // Open floor: the mean depth across the view, up to 7 m.
    let depth = 0;
    const rays = 9;
    for (let i = 0; i < rays; i++) {
      const a = yaw - half + (2 * half * i) / (rays - 1);
      depth += rayToWall(segments, at.x, at.z, Math.sin(a), Math.cos(a), 700);
    }
    depth /= rays * 100;
    // Furniture in view, in front of the nearest wall that way.
    let seen = 0;
    for (const p of pieces) {
      const dx = p.x - at.x,
        dz = p.z - at.z;
      const off = Math.atan2(Math.sin(Math.atan2(dx, dz) - yaw), Math.cos(Math.atan2(dx, dz) - yaw));
      const far = Math.hypot(dx, dz);
      if (far < 40 || Math.abs(off) > half * 0.9) continue;
      if (far <= rayToWall(segments, at.x, at.z, dx / far, dz / far, 1e5) + 30) seen++;
    }
    return depth + 0.6 * Math.min(seen, 6);
  };
  const base = score(ahead);
  let best = { turn: 0, value: base };
  for (let deg = -75; deg <= 75; deg += 5) {
    if (!deg) continue;
    // Turning costs a little, so a tie stays straight ahead.
    const value = score(ahead + deg * DEG) - 0.012 * Math.abs(deg);
    if (value > best.value + 0.25) best = { turn: deg * DEG, value };
  }
  return Math.abs(best.turn) < 10 * DEG ? 0 : best.turn;
}

/** Room shots start this high (polar, degrees) and settle lower; small rooms look from higher up. */
export const ROOM_POLARS: ReadonlyArray<readonly [number, number]> = [
  [46, 40],
  [40, 34],
  [34, 28],
  [28, 22],
];

/**
 * How much of a room a dollhouse camera sees past the room's own walls, which
 * stand to the cut height: the share of its floor (0–1) and of its furniture
 * (0–1, taken at seat height). A camera low over a small room, or on the side
 * where the counters stand, mostly sees the back of a wall.
 */
export function roomSeen(
  project: Project,
  view: SceneView,
  floor: Floor,
  room: Room,
  camera: Vec3,
  pieces = resolveFurniture(room, deriveWalls(floorForGeometry(project, floor.id), project.plot.road)),
) {
  const [ox, , oz] = plotOffset(project);
  const x0 = room.bounds.x / 100 + ox,
    x1 = x0 + room.bounds.w / 100,
    z0 = room.bounds.z / 100 + oz,
    z1 = z0 + room.bounds.d / 100;
  const vis = visibility(project, view);
  const fy = floorBase(floor) + FLOOR_SURFACE;
  const top = vis.cutActive && vis.top?.id === floor.id ? vis.cutY : fy + floor.height / 100;
  const faces: [number, number, number, number][] = [
    [0, x0, z0, z1],
    [0, x1, z0, z1],
    [2, z0, x0, x1],
    [2, z1, x0, x1],
  ];
  const clear = (q: Vec3) => {
    for (const [axis, at, lo, hi] of faces) {
      const a = camera[axis],
        b = q[axis];
      if ((a - at) * (b - at) >= 0) continue;
      const t = (at - a) / (b - a);
      const other = axis === 0 ? 2 : 0;
      const across = camera[other] + (q[other] - camera[other]) * t;
      if (across >= lo && across <= hi && camera[1] + (q[1] - camera[1]) * t < top) return false;
    }
    return true;
  };
  let floorSeen = 0;
  const N = 12;
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++)
      if (clear([x0 + ((x1 - x0) * (i + 0.5)) / N, fy + 0.02, z0 + ((z1 - z0) * (j + 0.5)) / N])) floorSeen++;
  const seen = pieces.filter((item) => clear([(room.bounds.x + item.x) / 100 + ox, fy + 0.5, (room.bounds.z + item.z) / 100 + oz])).length;
  return { floor: floorSeen / (N * N), furniture: pieces.length ? seen / pieces.length : 1 };
}

/**
 * The corner and height a room is filmed from. The home's usual diagonal
 * unless another corner shows clearly more of the room (a kitchen's counters
 * often line the near walls), then no higher than it takes to see most of the floor.
 */
export function roomShotAngles(
  project: Project,
  view: SceneView,
  floor: Floor,
  room: Room,
  diagonal: number,
  box: Box,
  aspect: number,
): { azimuth: number; polars: readonly [number, number] } {
  const pieces = resolveFurniture(room, deriveWalls(floorForGeometry(project, floor.id), project.plot.road));
  const look = (azimuth: number, polars: readonly [number, number]) => {
    let floorSeen = 0,
      furniture = 0;
    for (const polar of polars) {
      const o = framed(box, { azimuth, polar: polar * DEG }, aspect, 0.06);
      const seen = roomSeen(project, view, floor, room, orbitPoint(o.target, o.azimuth, o.polar, o.distance), pieces);
      floorSeen += seen.floor / polars.length;
      furniture += seen.furniture / polars.length;
    }
    return { floor: floorSeen, furniture, value: furniture + 0.5 * floorSeen };
  };
  let azimuth = diagonal;
  let best = look(diagonal, ROOM_POLARS[0]).value;
  for (const turn of [90, -90, 180]) {
    const other = diagonal + turn * DEG;
    const value = look(other, ROOM_POLARS[0]).value;
    // Another corner has to earn the change: the home's diagonal keeps the tour steady.
    if (value > best + 0.15) {
      best = value;
      azimuth = Math.atan2(Math.sin(other), Math.cos(other));
    }
  }
  for (const polars of ROOM_POLARS) if (look(azimuth, polars).floor >= 0.6) return { azimuth, polars };
  return { azimuth, polars: ROOM_POLARS[ROOM_POLARS.length - 1] };
}

export function reelPath(project: Project, options: ReelPathOptions): ReelPath {
  const { aspect, style, mood } = options;
  const light = REEL_MOODS[mood];
  const festive = light.festive;
  const life = { livedIn: options.livedIn, festive };
  const outside: SceneView = { ...DEFAULT_VIEW, floor: "all", stage: 5, roof: true, cutaway: false, walls: true, labels: false, streetLife: true, ...life };
  const open: SceneView = { ...DEFAULT_VIEW, floor: "all", labels: false, streetLife: true, ...life };
  const night = mood === "night" || mood === "diwali" ? light : REEL_MOODS.night;
  const road = project.plot.road;
  const hero = heroPose(road);
  const aerial = aerialPose(road, aspect);
  const plot = plotBox(project, outside);
  const house = homeBox(project, outside);
  const opened = homeBox(project, open);
  const sceneKey = (name: string, hour: number) => `${name}@${hour}${festive ? ":diwali" : ""}`;

  type Draft = Omit<ReelShot, "start" | "duration" | "fadeIn"> & { weight?: number; seconds?: number };
  const drafts: Draft[] = [];
  const add = (shot: Draft, box: Box) => drafts.push(keepClear(shot, box));

  // 1. The establishing shot: an aerial turn from the road side; the title fades in.
  add(
    {
      kind: "establish",
      scene: sceneKey("outside", light.hour),
      view: outside,
      hour: light.hour,
      finish: light.finish,
      // A tall frame fits the plot's width with sky to spare: closer, the corners can go.
      from: further(framed(plot, { azimuth: aerial.azimuth - 14 * DEG, polar: aerial.polar + 5 * DEG }, aspect), 0.98),
      to: further(framed(plot, { azimuth: aerial.azimuth + 8 * DEG, polar: aerial.polar - 2 * DEG }, aspect), 0.88),
      ease: "inOut",
      status: "Filming the outside…",
      weight: WEIGHTS[style].establish,
    },
    house,
  );

  // 2. The grand tour goes in at the front door: a walk at eye level from the
  //    porch into the first room. Where the way in is blocked, it pushes in to
  //    the door from the street instead.
  const tour = style !== "quick";
  const door = tour ? mainDoor(project) : null;
  const ground = [...project.floors].sort((a, b) => a.elevation - b.elevation)[0];
  const walk = tour ? entryWalk(project) : null;
  if (walk && ground) {
    const world = (p: { x: number; z: number }, y: number): Vec3 => [p.x / 100 - project.plot.width / 200, y, p.z / 100 - project.plot.depth / 200];
    const eye = floorBase(ground) + EYE_HEIGHT / 100;
    const dir = { x: walk.to.x - walk.from.x, z: walk.to.z - walk.from.z };
    const len = Math.hypot(dir.x, dir.z);
    // The camera sits LOOK_AHEAD behind what it looks at: its azimuth points back along the walk.
    const azimuth = Math.atan2(-dir.x / len, -dir.z / len);
    const polar = Math.PI / 2 - LOOK_DOWN;
    const aim = (p: { x: number; z: number }): Orbit => {
      const camera = world(p, eye);
      const target: Vec3 = [
        camera[0] - LOOK_AHEAD * Math.sin(polar) * Math.sin(azimuth),
        camera[1] - LOOK_AHEAD * Math.cos(polar),
        camera[2] - LOOK_AHEAD * Math.sin(polar) * Math.cos(azimuth),
      ];
      return { target, azimuth, polar, distance: LOOK_AHEAD };
    };
    drafts.push({
      kind: "walk",
      scene: sceneKey("walk", light.hour),
      view: { ...outside, world: true, streetLife: false, walkFloorId: walk.floorId },
      hour: light.hour,
      finish: light.finish,
      from: aim(walk.from),
      to: aim(walk.to),
      ease: "inOut",
      glow: 0.4,
      fov: INDOOR_FOV,
      status: "Stepping inside…",
      seconds: walkSeconds(walk),
    });
    // Then stop and turn to the room, if straight ahead is a bare wall. The
    // turn is in place: the orbit is a centimetre long, so the camera stays put.
    const turn = lookAround(project, walk, aspect);
    if (turn) {
      const camera = world(walk.to, eye);
      const pivot = (az: number): Orbit => {
        const lookX = -Math.sin(az),
          lookZ = -Math.cos(az);
        const step = 0.01;
        return {
          target: [camera[0] + lookX * step * Math.sin(polar), camera[1] - step * Math.cos(polar), camera[2] + lookZ * step * Math.sin(polar)],
          azimuth: az,
          polar,
          distance: step,
        };
      };
      drafts.push({
        kind: "look",
        scene: sceneKey("walk", light.hour),
        view: { ...outside, world: true, streetLife: false, walkFloorId: walk.floorId },
        hour: light.hour,
        finish: light.finish,
        from: pivot(azimuth),
        to: pivot(azimuth + turn),
        ease: "inOut",
        glow: 0.4,
        fov: INDOOR_FOV,
        status: "Looking around…",
        // Eased, the turn peaks at π/2 times its average speed: keep that under LOOK_TURN.
        seconds: Math.max(1.4, 0.6 + ((Math.abs(turn) / DEG) * (Math.PI / 2)) / LOOK_TURN),
      });
    }
  } else if (door && ground) {
    const [x, z] = door.axis === "x" ? [door.along, door.line] : [door.line, door.along];
    const at: Vec3 = [x / 100 - project.plot.width / 200, floorBase(ground) + 1.05, z / 100 - project.plot.depth / 200];
    const facing = door.axis === "x" ? (door.out > 0 ? 0 : Math.PI) : door.out > 0 ? Math.PI / 2 : -Math.PI / 2;
    // Swing in from the side the aerial shot was on.
    const swing = Math.sign(Math.sin(hero.azimuth - facing)) || 1;
    add(
      {
        kind: "approach",
        scene: sceneKey("outside", light.hour),
        view: outside,
        hour: light.hour,
        finish: light.finish,
        from: { target: [at[0], at[1] + 0.4, at[2]], azimuth: facing + swing * 14 * DEG, polar: 72 * DEG, distance: 13 },
        // Wide enough to see the door with the front of the house around it.
        to: { target: at, azimuth: facing, polar: 84 * DEG, distance: 6.5 },
        ease: "out",
        glow: 0.4,
        fov: 55,
        status: "Walking up to the front door…",
        weight: WEIGHTS[style].approach,
      },
      house,
    );
  }

  // 3. The dollhouse reveal: the roof is off; a swoop from straight above to the 3/4 view.
  add(
    {
      kind: "reveal",
      scene: sceneKey("open", light.hour),
      view: open,
      hour: light.hour,
      finish: light.finish,
      from: further(framed(opened, { azimuth: aerial.azimuth - 40 * DEG, polar: 7 * DEG }, aspect), 1.08),
      to: framed(opened, aerial, aspect),
      ease: "inOut",
      status: "Opening up your home…",
      weight: WEIGHTS[style].reveal,
    },
    opened,
  );

  // 4. The rooms: each the hero of the dollhouse, with a slow dolly and its name.
  const rooms = tourRooms(project, style);
  const many = project.floors.length > 1;
  for (const [index, { floor, room }] of rooms.entries()) {
    const view: SceneView = {
      ...open,
      floor: floor.id,
      streetLife: false,
      focus: { floorId: floor.id, roomId: room.id },
    };
    const box = roomBox(project, view, floor.id, room.id)!;
    const { azimuth: diagonal, polars } = roomShotAngles(project, view, floor, room, roomHeroPose(hero).azimuth, box, aspect);
    // Every other room drifts the other way, so a run of rooms doesn't feel like one long pan.
    const sweep = index % 2 ? -1 : 1;
    add(
      {
        kind: "room",
        scene: sceneKey(`room:${room.id}`, light.hour),
        view,
        hour: light.hour,
        finish: light.finish,
        from: further(framed(box, { azimuth: diagonal - sweep * 9 * DEG, polar: polars[0] * DEG }, aspect, 0.06), 1.12),
        to: further(framed(box, { azimuth: diagonal + sweep * 7 * DEG, polar: polars[1] * DEG }, aspect, 0.06), 0.98),
        ease: "inOut",
        room: { floorId: floor.id, roomId: room.id, name: room.name, floorName: many ? floor.name : undefined },
        status: `Filming your ${lowerFirst(room.name)}…`,
        seconds: roomSeconds(style, rooms.length),
      },
      homeBox(project, view),
    );
  }

  // 5. The night pull-back (grand tour): windows glow and the lamps come on.
  if (tour)
    add(
      {
        kind: "night",
        scene: sceneKey("outside", night.hour),
        view: outside,
        hour: night.hour,
        finish: night.finish,
        from: further(framed(house, { azimuth: hero.azimuth + 10 * DEG, polar: 66 * DEG }, aspect), 0.85),
        to: further(framed(plot, { azimuth: hero.azimuth - 4 * DEG, polar: 56 * DEG }, aspect), 0.94),
        ease: "inOut",
        status: "Waiting for the lamps to come on…",
        weight: WEIGHTS[style].night,
      },
      house,
    );

  // 6. The end card: the title, "Designed on Dream Home", the link and its QR code,
  //    over the night view drifting on (grand) or a pull-back in the mood's light (quick).
  const last = drafts[drafts.length - 1];
  const endFrom =
    tour && last.kind === "night"
      ? last.to
      : further(framed(house, { azimuth: hero.azimuth + 6 * DEG, polar: 62 * DEG }, aspect), 0.96);
  const endLight = tour ? night : light;
  add(
    {
      kind: "end",
      scene: sceneKey("outside", endLight.hour),
      view: outside,
      hour: endLight.hour,
      finish: endLight.finish,
      from: endFrom,
      to:
        tour
          ? { ...endFrom, azimuth: endFrom.azimuth + 3 * DEG, distance: endFrom.distance * 1.03 }
          : further(framed(plot, { azimuth: hero.azimuth - 2 * DEG, polar: 56 * DEG }, aspect), 1.02),
      ease: "out",
      status: "Adding your title and link…",
      weight: WEIGHTS[style].end,
    },
    house,
  );

  // Timing: rooms keep their seconds, the other shots share what's left by weight.
  const fixed = drafts.reduce((s, d) => s + (d.seconds ?? 0), 0);
  // The grand tour is 15 s unless its walk in and rooms need more; the full tour as long as its rooms need.
  const total =
    style === "quick" ? REEL_STYLES.quick.seconds : Math.max(REEL_STYLES[style === "full" ? "grand" : style].seconds, fixed + AROUND[style]);
  const weights = drafts.reduce((s, d) => s + (d.weight ?? 0), 0);
  const scale = (options.seconds ?? total) / total;
  let start = 0;
  const shots = drafts.map((draft, i): ReelShot => {
    const { weight, seconds, ...shot } = draft;
    const duration = (seconds ?? ((weight ?? 0) / weights) * (total - fixed)) * scale;
    // A cut to a new camera dissolves from the last frame; the end card and the look round just carry on.
    const continues = i > 0 && ((shot.kind === "end" && drafts[i - 1].kind === "night") || shot.kind === "look");
    const out = { ...shot, start, duration, fadeIn: i === 0 || continues ? 0 : Math.min(CROSSFADE, duration / 3) };
    start += duration;
    return out;
  });
  return { seconds: start, shots };
}

/** How strongly a shot's words show, `tau` seconds into it. */
export function overlayAlpha(shot: ReelShot, tau: number): number {
  const d = shot.duration;
  if (shot.kind === "establish") return ramp(0.2, 0.8, tau) * (1 - ramp(d - 0.45, d - 0.05, tau));
  if (shot.kind === "room") return ramp(0.15, 0.5, tau) * (1 - ramp(d - 0.35, d - 0.05, tau));
  if (shot.kind === "end") return ramp(0.2, 0.7, tau);
  return 0;
}

/** The dark wash behind the end card's words. */
export const scrimAt = (shot: ReelShot, tau: number) => (shot.kind === "end" ? 0.55 * ramp(0, 0.5, tau) : 0);
