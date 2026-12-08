// M4 reel: the shot list is deterministic, visits the chosen rooms, keeps the
// camera on the diorama and never inside the house; the music is the right
// length and never clips; the QR code is well formed.
import { describe, expect, it } from "vitest";
import { buildHome } from "../ai/buildHome";
import { plannerHomePlan } from "../ai/planner";
import type { HomeBrief } from "../ai/brief";
import { createBlueprint } from "../domain/blueprints";
import { createPreset } from "../domain/model";
import type { EditResult, Project } from "../domain/types";
import { TEMPLATES, buildTemplate } from "../onboarding/templates";
import { heroPose, homeBox, plotBox, roomBox, roomHeroPose } from "../scene/camera/poses";
import { PEAK, SAMPLE_RATE, makeMusic, swara } from "./music";
import { INDOOR_FOV, LOOK_TURN, ROOM_POLARS, WALK_DOOR, WALK_TOP, entryWalk, insideBox, overlayAlpha, reelPath, roomSeen, scrimAt, shotCamera, tourRooms, type ReelPath } from "./path";
import { INDIAN_HOMES, buildIndianHome } from "../onboarding/regional";
import { VISITOR_RADIUS, buildColliders } from "../explore/walkPhysics";
import { mainDoor } from "../domain/entrance";
import { qrModules } from "./qr";
import { MOOD_ORDER, MUSIC_ORDER, REEL_STYLES, reelCaption, reelQuality, type ReelStyle } from "./settings";

const ok = (r: EditResult): Project => {
  if (!r.ok) throw new Error(r.error);
  return r.project;
};
const STORY = 9 / 16;

/** Every template on one and two floors, roads on every side, and AI homes with a pooja room. */
function homes(): Project[] {
  const out: Project[] = [];
  for (const t of TEMPLATES)
    for (const floors of [1, 2]) {
      const r = buildTemplate(t, { floors });
      if (r.ok) out.push(r.project);
    }
  for (const road of ["north", "east", "west"] as const)
    out.push(ok(createBlueprint({ widthCm: 1219, depthCm: 1829, marginCm: 60, road, kind: "home", floors: 2, bedrooms: 3, unitsPerFloor: 2, bedroomsPerUnit: 2, shopsPerFloor: 2 })));
  for (const facing of ["east", "west"] as const) {
    const brief: HomeBrief = {
      plot: { w: 30, d: 50 },
      facing,
      family: "young-family",
      bedrooms: 3,
      floors: "auto",
      musts: ["ensuite", "pooja", "parking", "garden"],
      vibe: "indian-modern",
    };
    out.push(buildHome(brief, plannerHomePlan(brief))!.project);
  }
  out.push(createPreset("family"), createPreset("compact"), createPreset("courtyard"));
  return out;
}
const HOMES = homes();
const paths = (style: ReelStyle) => HOMES.map((p) => ({ project: p, path: reelPath(p, { aspect: STORY, style, mood: "golden", livedIn: true }) }));

/** Where in the walk's time (0–1) it crosses the doorway, for the eased walk. */
const doorAt = (route: { door: number }) => Math.acos(1 - 2 * route.door) / Math.PI;

/** Camera samples through every shot. */
function* samples(path: ReelPath) {
  for (const shot of path.shots) for (let i = 0; i <= 10; i++) yield { shot, ...shotCamera(shot, i / 10) };
}

describe("reelPath", () => {
  it("is the same every time for the same home", () => {
    const p = createPreset("family");
    const options = { aspect: STORY, style: "grand" as const, mood: "diwali" as const, livedIn: true };
    expect(reelPath(p, options)).toEqual(reelPath(p, options));
  });

  it("runs 15 s or a little more for the grand tour, 8 for the quick one and about 30 for every room, shots back to back", () => {
    for (const style of ["grand", "quick"] as const)
      for (const { path } of paths(style)) {
        // The grand tour grows past 15 s only as far as its walk in and rooms need.
        if (style === "grand") {
          expect(path.seconds).toBeGreaterThanOrEqual(15 - 1e-6);
          expect(path.seconds).toBeLessThanOrEqual(22);
        } else expect(path.seconds).toBeCloseTo(REEL_STYLES[style].seconds, 6);
        let t = 0;
        for (const shot of path.shots) {
          expect(shot.start).toBeCloseTo(t, 6);
          expect(shot.duration).toBeGreaterThan(1);
          t += shot.duration;
        }
      }
    // The full tour runs as long as its walk in and rooms need: about 3 s a room, about half a minute at most.
    for (const { project, path } of paths("full")) {
      const rooms = path.shots.filter((s) => s.kind === "room");
      expect(rooms.length).toBe(tourRooms(project, "full").length);
      expect(path.seconds).toBeGreaterThanOrEqual(15 - 1e-6);
      expect(path.seconds).toBeLessThanOrEqual(34);
      for (const room of rooms) expect(room.duration).toBeGreaterThanOrEqual(2.8);
      let t = 0;
      for (const shot of path.shots) {
        expect(shot.start).toBeCloseTo(t, 6);
        t += shot.duration;
      }
    }
    // Tests can ask for a one-second reel; everything scales.
    const short = reelPath(createPreset("compact"), { aspect: STORY, style: "quick", mood: "day", livedIn: false, seconds: 1 });
    expect(short.seconds).toBeCloseTo(1, 6);
  });

  it("tells the story in order: outside, the door, the dollhouse, the rooms, night, the end card", () => {
    const { path } = paths("grand")[0];
    const kinds = path.shots.map((s) => s.kind);
    expect(kinds[0]).toBe("establish");
    expect(kinds.at(-1)).toBe("end");
    expect(kinds.at(-2)).toBe("night");
    expect(kinds).toContain("reveal");
    expect(kinds.indexOf("reveal")).toBeLessThan(kinds.indexOf("room"));
    // The end card carries straight on from the night shot; every other cut dissolves.
    for (const [i, shot] of path.shots.entries()) expect(shot.fadeIn === 0).toBe(i === 0 || shot.kind === "end" || shot.kind === "look");
    // The grand tour goes in at the front door (or up to it, when the way in is blocked).
    expect(kinds[1] === "walk" || kinds[1] === "approach").toBe(true);
    // The quick reel: no approach and no night shot.
    const quick = paths("quick")[0].path.shots.map((s) => s.kind);
    expect(quick).toEqual(["establish", "reveal", "room", "room", "end"]);
  });

  it("visits the living room, kitchen, main bedroom and the pooja room, each as the hero", () => {
    let pooja = 0;
    for (const { project, path } of paths("grand")) {
      const chosen = tourRooms(project, "grand");
      const kinds = chosen.map((c) => c.room.kind);
      if (project.floors.some((f) => f.rooms.some((r) => r.kind === "living"))) expect(kinds[0]).toBe("living");
      if (project.floors.some((f) => f.rooms.some((r) => r.kind === "kitchen"))) expect(kinds).toContain("kitchen");
      if (project.floors.some((f) => f.rooms.some((r) => r.kind === "bedroom"))) expect(kinds).toContain("bedroom");
      if (chosen.some((c) => /pooja|puja|mandir|prayer/i.test(c.room.name))) pooja++;
      expect(chosen.length).toBeLessThanOrEqual(4);
      // Each chosen room has its own shot, with the dollhouse focus on it and its name.
      const rooms = path.shots.filter((s) => s.kind === "room");
      expect(rooms.map((s) => s.room!.roomId)).toEqual(chosen.map((c) => c.room.id));
      for (const shot of rooms) {
        expect(shot.view.focus).toEqual({ floorId: shot.room!.floorId, roomId: shot.room!.roomId });
        expect(shot.view.floor).toBe(shot.room!.floorId);
        expect(shot.duration).toBeGreaterThanOrEqual(1.6);
        expect(shot.duration).toBeLessThanOrEqual(2);
      }
    }
    // The full tour: in a guest's order, every bedroom up to three, six rooms at most.
    for (const { project } of paths("full")) {
      const chosen = tourRooms(project, "full");
      expect(chosen.length).toBeLessThanOrEqual(6);
      const bedrooms = project.floors.flatMap((f) => f.rooms).filter((r) => r.kind === "bedroom").length;
      expect(chosen.filter((c) => c.room.kind === "bedroom").length).toBe(Math.min(3, bedrooms));
      const firstBed = chosen.findIndex((c) => c.room.kind === "bedroom");
      if (firstBed >= 0) expect(chosen.slice(firstBed).every((c) => c.room.kind === "bedroom")).toBe(true);
    }
    // The AI homes asked for a pooja room, and the tour finds it.
    expect(pooja).toBeGreaterThanOrEqual(2);
  });

  it("keeps the camera looking at the plot, above ground, and never inside the house", () => {
    for (const style of ["grand", "full", "quick"] as const)
      for (const { project, path } of paths(style)) {
        const plot = plotBox(project);
        for (const { shot, position, target } of samples(path)) {
          // What the camera looks at is on the diorama.
          expect(insideBox(target, { min: [plot.min[0], -1, plot.min[2]], max: [plot.max[0], plot.max[1] + 12, plot.max[2]] }, 0.5)).toBe(true);
          expect(position[1]).toBeGreaterThan(0.5);
          // Never inside the walls (or, in a room shot, below the cut). The walk
          // in is the one shot that goes through the front door, and has its own test.
          if (shot.kind === "walk" || shot.kind === "look") continue;
          expect(insideBox(position, homeBox(project, shot.view), 0.2)).toBe(false);
          if (shot.kind === "room") {
            const room = roomBox(project, shot.view, shot.room!.floorId, shot.room!.roomId)!;
            expect(position[1]).toBeGreaterThan(room.max[1]);
          }
        }
      }
  });

  it("after walking in, stops and turns in place to the room instead of facing a bare wall", () => {
    const indian = INDIAN_HOMES.map((h) => buildIndianHome(h)).flatMap((r) => (r.ok ? [r.project] : []));
    let turned = 0;
    for (const project of [...HOMES, ...indian]) {
      const path = reelPath(project, { aspect: STORY, style: "grand", mood: "golden", livedIn: true });
      const i = path.shots.findIndex((s) => s.kind === "look");
      if (i < 0) continue;
      turned++;
      const look = path.shots[i];
      const walk = path.shots[i - 1];
      // Straight on from the walk: same scene, same lens, no dissolve, the same picture to start.
      expect(walk.kind).toBe("walk");
      expect(look.scene).toBe(walk.scene);
      expect(look.fov).toBe(INDOOR_FOV);
      expect(walk.fov).toBe(INDOOR_FOV);
      expect(look.fadeIn).toBe(0);
      const end = shotCamera(walk, 1);
      const start = shotCamera(look, 0);
      for (let k = 0; k < 3; k++) expect(start.position[k]).toBeCloseTo(end.position[k], 6);
      // It turns in place, at eye level, never past 75° and never faster than LOOK_TURN.
      const turn = Math.abs(look.to.azimuth - look.from.azimuth);
      expect(turn).toBeGreaterThan(0);
      expect(turn).toBeLessThanOrEqual((75 * Math.PI) / 180 + 1e-9);
      const steps = 60;
      let last = start;
      for (let s = 1; s <= steps; s++) {
        const now = shotCamera(look, s / steps);
        expect(Math.hypot(now.position[0] - start.position[0], now.position[2] - start.position[2])).toBeLessThan(0.02);
        expect(now.position[1]).toBeCloseTo(start.position[1], 3);
        const heading = (c: typeof now) => Math.atan2(c.target[0] - c.position[0], c.target[2] - c.position[2]);
        let d = Math.abs(heading(now) - heading(last));
        if (d > Math.PI) d = 2 * Math.PI - d;
        expect(((d * 180) / Math.PI) / (look.duration / steps)).toBeLessThanOrEqual(LOOK_TURN * 1.02);
        last = now;
      }
    }
    // Most doors open onto a wall: the look round is what shows the room.
    expect(turned).toBeGreaterThanOrEqual(4);
  });

  it("walks in through the front door like a calm cameraman: eye height, no turning, slow at the door, clear of walls", () => {
    const indian = INDIAN_HOMES.map((h) => buildIndianHome(h)).flatMap((r) => (r.ok ? [r.project] : []));
    let walks = 0;
    for (const project of [...HOMES, ...indian]) {
      const path = reelPath(project, { aspect: STORY, style: "grand", mood: "golden", livedIn: true });
      expect(path.seconds).toBeGreaterThanOrEqual(15 - 1e-6);
      const walk = path.shots.find((s) => s.kind === "walk");
      const route = entryWalk(project);
      // A walk exactly when there's a clear way in; otherwise the push-in to the door.
      expect(!!walk).toBe(!!route);
      expect(path.shots.some((s) => s.kind === "approach")).toBe(!route);
      if (!walk || !route) continue;
      walks++;
      expect(walk.view.walkFloorId).toBe(route.floorId);
      expect(walk.from.azimuth).toBe(walk.to.azimuth);
      expect(walk.from.polar).toBe(walk.to.polar);
      const { segments } = buildColliders(project, route.floorId, [], { furniture: true });
      const clear = (x: number, z: number) => {
        // Back to plot centimetres.
        const cx = (x + project.plot.width / 200) * 100,
          cz = (z + project.plot.depth / 200) * 100;
        let best = Infinity;
        for (const s of segments) {
          const dx = s.bx - s.ax,
            dz = s.bz - s.az;
          const t = Math.max(0, Math.min(1, ((cx - s.ax) * dx + (cz - s.az) * dz) / (dx * dx + dz * dz || 1)));
          best = Math.min(best, Math.hypot(cx - (s.ax + dx * t), cz - (s.az + dz * t)) - s.half);
        }
        return best;
      };
      const steps = 100;
      const at = (i: number) => shotCamera(walk, i / steps).position;
      const eye = at(0)[1];
      for (let i = 0; i <= steps; i++) {
        const p = at(i);
        // Eye height, with no bob.
        expect(p[1]).toBeCloseTo(eye, 9);
        expect(clear(p[0], p[2])).toBeGreaterThanOrEqual(VISITOR_RADIUS);
        if (i === 0) continue;
        const q = at(i - 1);
        const speed = Math.hypot(p[0] - q[0], p[2] - q[2]) / (walk.duration / steps);
        expect(speed).toBeLessThanOrEqual(WALK_TOP * 1.01);
      }
      // Through the doorway, slower still.
      const u = doorAt(route),
        e = 1e-4;
      const [a, b] = [shotCamera(walk, u - e).position, shotCamera(walk, u + e).position];
      const doorSpeed = Math.hypot(b[0] - a[0], b[2] - a[2]) / (2 * e * walk.duration);
      expect(doorSpeed).toBeLessThanOrEqual(WALK_DOOR * 1.01);
      // It starts outside the front wall (on the porch) and ends at least 70 cm inside.
      const door = mainDoor(project)!;
      const outside = (p: number[]) => {
        const cm = door.axis === "x" ? (p[2] + project.plot.depth / 200) * 100 : (p[0] + project.plot.width / 200) * 100;
        return (cm - door.line) * door.out;
      };
      expect(outside(at(0))).toBeGreaterThan(10);
      expect(outside(at(steps))).toBeLessThanOrEqual(-70);
    }
    expect(walks).toBeGreaterThan(HOMES.length / 2);
  });

  it("the room shots frame their room: it sits in the middle of the picture", () => {
    for (const { project, path } of paths("grand").slice(0, 6))
      for (const shot of path.shots.filter((s) => s.kind === "room")) {
        const box = roomBox(project, shot.view, shot.room!.floorId, shot.room!.roomId)!;
        const middle = [(box.min[0] + box.max[0]) / 2, (box.min[2] + box.max[2]) / 2];
        const { target } = shotCamera(shot, 0.5);
        expect(Math.hypot(target[0] - middle[0], target[2] - middle[1])).toBeLessThan(3);
      }
  });

  it("films each room from where its floor and furniture show, not the back of its own walls", () => {
    let moved = 0,
      higher = 0;
    for (const { project, path } of paths("full"))
      for (const shot of path.shots.filter((s) => s.kind === "room")) {
        const floor = project.floors.find((f) => f.id === shot.room!.floorId)!;
        const room = floor.rooms.find((r) => r.id === shot.room!.roomId)!;
        const middle = roomSeen(project, shot.view, floor, room, shotCamera(shot, 0.5).position);
        const end = roomSeen(project, shot.view, floor, room, shotCamera(shot, 1).position);
        // Half the floor at least, even in a small pooja room, and most of what's in it.
        expect(middle.floor).toBeGreaterThanOrEqual(0.5);
        expect(middle.furniture).toBeGreaterThanOrEqual(0.75);
        expect(end.furniture).toBeGreaterThanOrEqual(0.75);
        const usual = roomHeroPose(heroPose(project.plot.road)).azimuth;
        if (Math.abs(Math.atan2(Math.sin(shot.to.azimuth - usual), Math.cos(shot.to.azimuth - usual))) > Math.PI / 4) moved++;
        if (shot.to.polar < (ROOM_POLARS[0][1] - 1) * (Math.PI / 180)) higher++;
      }
    // Some rooms (kitchens with counters along the near walls) turn to another corner, and small ones look from higher up.
    expect(moved).toBeGreaterThan(0);
    expect(higher).toBeGreaterThan(0);
  });

  it("uses the mood's light, with night falling for the grand tour's ending", () => {
    const p = createPreset("family");
    for (const mood of MOOD_ORDER) {
      const path = reelPath(p, { aspect: STORY, style: "grand", mood, livedIn: true });
      const first = path.shots[0],
        night = path.shots.find((s) => s.kind === "night")!;
      expect(night.hour).toBeGreaterThanOrEqual(21);
      expect(path.shots.every((s) => !!s.view.festive === (mood === "diwali"))).toBe(true);
      if (mood === "day") expect(first.hour).toBeLessThan(12);
      if (mood === "golden") expect(first.finish).toBe("golden");
    }
  });

  it("shows the title, room names and end card only while their shots play", () => {
    const { path } = paths("grand")[0];
    for (const shot of path.shots) {
      const mid = overlayAlpha(shot, shot.duration / 2);
      expect(mid > 0.5).toBe(shot.kind === "establish" || shot.kind === "room" || shot.kind === "end");
      expect(overlayAlpha(shot, 0)).toBe(0);
      expect(scrimAt(shot, shot.duration) > 0).toBe(shot.kind === "end");
    }
  });
});

describe("music", () => {
  it("is the right length, never clips, and fades in and out", () => {
    for (const kind of MUSIC_ORDER.filter((m) => m !== "none")) {
      const track = makeMusic(kind, 15);
      expect(track.sampleRate).toBe(SAMPLE_RATE);
      expect(track.left.length).toBe(15 * SAMPLE_RATE);
      expect(track.right.length).toBe(15 * SAMPLE_RATE);
      let peak = 0,
        energy = 0;
      for (const channel of [track.left, track.right])
        for (const v of channel) {
          peak = Math.max(peak, Math.abs(v));
          energy += v * v;
        }
      expect(peak).toBeLessThanOrEqual(0.98);
      expect(peak).toBeCloseTo(PEAK, 3);
      // Actually audible, not silence.
      expect(Math.sqrt(energy / (2 * track.left.length))).toBeGreaterThan(0.02);
      expect(Math.abs(track.left[0])).toBeLessThan(1e-3);
      expect(Math.abs(track.left.at(-1)!)).toBeLessThan(1e-3);
      expect(Number.isFinite(energy)).toBe(true);
    }
  });

  it("is the same every time (seeded) and silence when there's no music", () => {
    const a = makeMusic("festive", 2),
      b = makeMusic("festive", 2);
    expect(a.left).toEqual(b.left);
    expect(a.right).toEqual(b.right);
    const none = makeMusic("none", 8);
    expect(none.left.length).toBe(8 * SAMPLE_RATE);
    expect(none.left.every((v) => v === 0)).toBe(true);
    // A one-second test reel still gets its full second.
    expect(makeMusic("morning", 1).left.length).toBe(SAMPLE_RATE);
  });

  it("plays raag Bhupali's notes from Sa", () => {
    expect(swara(0)).toBeCloseTo(146.83, 2);
    expect(swara(5)).toBeCloseTo(2 * 146.83, 2);
    expect(swara(3) / swara(0)).toBeCloseTo(2 ** (7 / 12), 6);
    expect(swara(-5)).toBeCloseTo(146.83 / 2, 2);
  });
});

describe("the end card", () => {
  it("encodes the link as a QR code with its three finder squares", () => {
    const link = "https://home.amankeshri.com/h/AbCdEf1234";
    const m = qrModules(link);
    const n = m.length;
    expect((n - 17) % 4).toBe(0);
    expect(n).toBeGreaterThanOrEqual(25);
    expect(m.every((row) => row.length === n)).toBe(true);
    // Finder squares: a dark 7 × 7 ring around a light ring around a dark 3 × 3 heart.
    for (const [r0, c0] of [
      [0, 0],
      [0, n - 7],
      [n - 7, 0],
    ])
      for (let r = 0; r < 7; r++)
        for (let c = 0; c < 7; c++) {
          const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
          expect(m[r0 + r][c0 + c]).toBe(ring !== 2);
        }
    expect(qrModules(link)).toEqual(m);
  });

  it("the caption carries the link when there is one", () => {
    expect(reelCaption("https://x.test/h/abc")).toBe("Designed our dream home on Dream Home 🏠 https://x.test/h/abc #DreamHome #MyDreamHome");
    expect(reelCaption(null)).toBe("Designed our dream home on Dream Home 🏠 #DreamHome #MyDreamHome");
  });

  it("phones film smaller and quicker than desktops", () => {
    expect(reelQuality({ phone: true })).toMatchObject({ width: 720, height: 1280, samples: 2, budget: 90, aoHalfRes: true });
    expect(reelQuality({ phone: false })).toMatchObject({ width: 1080, height: 1920, samples: 3, budget: 30, aoHalfRes: false });
  });
});
