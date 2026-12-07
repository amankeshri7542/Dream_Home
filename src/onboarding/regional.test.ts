import { describe, expect, it } from "vitest";
import { homeChecks } from "../domain/advice";
import { validateProject } from "../domain/model";
import { vastuReport } from "../insights/vastu";
import { PLOT_SIZES } from "./templates";
import { INDIAN_HOMES, buildIndianHome } from "./regional";

const rooms = (p: { floors: { rooms: { kind: string; name: string }[] }[] }) => p.floors.flatMap((f) => f.rooms);

describe("homes from across India", () => {
  it.each(INDIAN_HOMES.map((h) => [h.id, h] as const))("%s builds furnished, valid and passing its checklist", (_id, home) => {
    const r = buildIndianHome(home);
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    if (!r.ok) return;
    const p = r.project;
    expect(validateProject(p)).toEqual([]);
    expect(homeChecks(p).essentials.filter((c) => !c.done).map((c) => c.id)).toEqual([]);
    expect(p.floors).toHaveLength(home.floors);
    expect(rooms(p).filter((x) => x.kind === "bedroom")).toHaveLength(home.bedrooms);
    expect(p.style?.preset).toBeTruthy();
    expect(p.name).toBe(home.name);
    if (home.musts.includes("pooja")) expect(rooms(p).some((x) => x.name === "Pooja room")).toBe(true);
    if (home.layout === "courtyard") expect(p.verticalSpaces.some((v) => v.kind === "courtyard")).toBe(true);
    if (home.musts.includes("vastu")) expect(vastuReport(p)?.score ?? 0).toBeGreaterThanOrEqual(50);
    // Furnished: every bedroom has a bed.
    for (const f of p.floors)
      for (const room of f.rooms.filter((x) => x.kind === "bedroom"))
        expect(JSON.stringify(room.furniture ?? []), `${home.id} ${room.name}`).toMatch(/bed/);
    if (home.compact) expect(p.garden ?? false).toBe(false);
  });
  it("is the same home every time", () => {
    const home = INDIAN_HOMES[0];
    const a = buildIndianHome(home), b = buildIndianHome(home);
    expect(a.ok && b.ok && JSON.stringify(a.project) === JSON.stringify(b.project)).toBe(true);
  });
  it("every tweak builds a valid home that passes its checklist", () => {
    for (const home of INDIAN_HOMES)
      for (const bedrooms of home.tweak.bedrooms)
        for (const floors of home.tweak.floors) {
          const r = buildIndianHome(home, { bedrooms, floors });
          expect(r.ok, `${home.id} ${bedrooms} bd ${floors} fl`).toBe(true);
          if (!r.ok) continue;
          expect(validateProject(r.project), `${home.id} ${bedrooms} bd ${floors} fl`).toEqual([]);
          expect(homeChecks(r.project).essentials.filter((c) => !c.done).map((c) => c.id), `${home.id} ${bedrooms} bd ${floors} fl`).toEqual([]);
        }
  }, 120_000);
  it("any plot size gives a valid home, or says plainly that it doesn't fit", () => {
    for (const home of INDIAN_HOMES)
      for (const plot of PLOT_SIZES) {
        const r = buildIndianHome(home, { plot });
        if (!r.ok) {
          expect(r.error).toMatch(/bigger plot/);
          continue;
        }
        expect(validateProject(r.project), `${home.id} ${plot.label}`).toEqual([]);
        expect(homeChecks(r.project).essentials.filter((c) => !c.done).map((c) => c.id), `${home.id} ${plot.label}`).toEqual([]);
      }
  }, 180_000);
});
