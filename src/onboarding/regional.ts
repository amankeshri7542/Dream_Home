// Homes from across India: the kinds of house families really build in each
// region, ready to open furnished. Each is a fixed brief for the built-in
// designer (no AI, no network), so its rooms get names, colours, a pooja room
// where families usually want one, and the region's own Look.
import { buildHome } from "../ai/buildHome";
import { plannerHomePlan } from "../ai/planner";
import type { Family, HomeBrief, Layout, Must, Vibe } from "../ai/brief";
import { setGarden, setParking } from "../domain/materials";
import type { EditResult, Project } from "../domain/types";

export type IndianHome = {
  id: string;
  name: string;
  /** Where this kind of home is common, as people say it. */
  region: string;
  tagline: string;
  /** One or two sentences on what makes it that region's home, shown when chosen. */
  story: string;
  plot: { w: number; d: number };
  bedrooms: number;
  floors: number;
  tweak: { bedrooms: [number, number]; floors: [number, number] };
  family: Family;
  musts: Must[];
  vibe: Vibe;
  layout?: Layout;
  /** A city home on a tight plot: no lawn or car porch to draw. */
  compact?: boolean;
};

export const INDIAN_HOMES: IndianHome[] = [
  {
    id: "kerala-nalukettu",
    name: "Kerala nalukettu",
    region: "Kerala",
    tagline: "Rooms around an open nadumuttam",
    story:
      "Rooms sit around an open courtyard that lets in light and monsoon rain, under a sloping clay-tile roof, with white lime walls and red-oxide floors.",
    plot: { w: 40, d: 60 },
    bedrooms: 3,
    floors: 1,
    tweak: { bedrooms: [2, 3], floors: [1, 2] },
    family: "young-family",
    musts: ["pooja", "garden"],
    vibe: "kerala",
    layout: "courtyard",
  },
  {
    id: "chettinad-house",
    name: "Chettinad house",
    region: "Tamil Nadu",
    tagline: "A wide courtyard home with Athangudi floors",
    story:
      "A big single-storey family home round an open courtyard, with egg-white plaster, arched windows and patterned Athangudi tile floors.",
    plot: { w: 50, d: 80 },
    bedrooms: 4,
    floors: 1,
    tweak: { bedrooms: [3, 4], floors: [1, 2] },
    family: "big-family",
    musts: ["pooja", "garden", "ensuite"],
    vibe: "chettinad",
    layout: "courtyard",
  },
  {
    id: "rajasthani-haveli",
    name: "Rajasthani haveli",
    region: "Rajasthan",
    tagline: "Sandstone rooms round a chowk",
    story:
      "A joint family's home on two floors around a central chowk, in golden sandstone with jaali balconies and cool Kota stone floors, laid out to Vastu.",
    plot: { w: 40, d: 60 },
    bedrooms: 4,
    floors: 2,
    tweak: { bedrooms: [3, 5], floors: [2, 2] },
    family: "joint-family",
    musts: ["pooja", "vastu"],
    vibe: "rajasthani",
    layout: "courtyard",
  },
  {
    id: "angan-home",
    name: "Angan family home",
    region: "Bihar and UP",
    tagline: "A joint family home with an angan",
    story:
      "Two floors for a joint family around an open angan for sun, washing and festivals, a pooja room, and grandparents on the ground floor. Laid out to Vastu.",
    plot: { w: 30, d: 60 },
    bedrooms: 4,
    floors: 2,
    tweak: { bedrooms: [3, 5], floors: [2, 2] },
    family: "joint-family",
    musts: ["pooja", "vastu"],
    vibe: "indian-classic",
    layout: "courtyard",
  },
  {
    id: "punjabi-kothi",
    name: "Punjabi kothi",
    region: "Punjab and Delhi",
    tagline: "A big two-storey house with a front lawn",
    story:
      "A large two-storey family house with a front lawn and a car porch, an attached bath for the main bedroom and a family lounge upstairs.",
    plot: { w: 50, d: 90 },
    bedrooms: 5,
    floors: 2,
    tweak: { bedrooms: [4, 6], floors: [2, 3] },
    family: "big-family",
    musts: ["pooja", "parking", "garden", "ensuite"],
    vibe: "indian-modern",
  },
  {
    id: "bengaluru-30x40",
    name: "Bengaluru 30×40",
    region: "Karnataka",
    tagline: "The classic 30×40 site, on two floors",
    story:
      "The most common site size in Bengaluru: living and kitchen below, bedrooms above, in exposed brick and concrete with plenty of green.",
    plot: { w: 30, d: 40 },
    bedrooms: 3,
    floors: 2,
    tweak: { bedrooms: [2, 4], floors: [2, 3] },
    family: "young-family",
    musts: ["pooja", "parking", "ensuite"],
    vibe: "bengaluru-contemporary",
  },
  {
    id: "goan-villa",
    name: "Goan villa",
    region: "Goa",
    tagline: "Bright walls, tiled roof, a garden",
    story:
      "A single-storey home in a garden, with bright painted walls, white trims, arched windows and a clay-tile roof.",
    plot: { w: 40, d: 60 },
    bedrooms: 3,
    floors: 1,
    tweak: { bedrooms: [2, 4], floors: [1, 2] },
    family: "couple",
    musts: ["garden", "ensuite"],
    vibe: "goan",
    layout: "open",
  },
  {
    id: "city-2bhk",
    name: "City 2BHK",
    region: "Mumbai and Pune",
    tagline: "Two bedrooms on a small city plot",
    story:
      "A compact two-bedroom home for a small family on a 25 × 40 ft city plot, with glossy vitrified floors and grey and white walls, and no lawn to look after.",
    plot: { w: 25, d: 40 },
    bedrooms: 2,
    floors: 1,
    tweak: { bedrooms: [1, 2], floors: [1, 2] },
    family: "couple",
    // A small plot is filled wall to wall, which leaves no space for a pooja room.
    musts: [],
    vibe: "mumbai-modern",
    compact: true,
  },
];

export type IndianHomeOptions = { plot?: { w: number; d: number }; bedrooms?: number; floors?: number };

/** The brief the built-in designer works from. Facing south, like every starting home. */
export function indianHomeBrief(home: IndianHome, options: IndianHomeOptions = {}): HomeBrief {
  return {
    plot: options.plot ?? home.plot,
    facing: "south",
    family: home.family,
    bedrooms: options.bedrooms ?? home.bedrooms,
    floors: options.floors ?? home.floors,
    musts: home.musts,
    vibe: home.vibe,
  };
}

/**
 * Builds a furnished home of this kind, with the notes the designer wrote
 * (a room left out on a small plot, say). The same choices always give the
 * same home. Fails only when nothing fits the plot.
 */
export function buildIndianHome(home: IndianHome, options: IndianHomeOptions = {}): EditResult & { notes?: string[] } {
  const brief = indianHomeBrief(home, options);
  const planned = plannerHomePlan(brief);
  const plan = { ...planned, name: home.name, ...(home.layout ? { layout: home.layout } : {}) };
  const built = buildHome(brief, plan);
  if (!built) return { ok: false, error: "This home doesn't fit on this plot. Try a bigger plot or fewer bedrooms." };
  let project: Project = built.project;
  if (home.compact) {
    const lawnless = setGarden(project, false);
    if (lawnless.ok) project = lawnless.project;
    const porchless = setParking(project, false);
    if (porchless.ok) project = porchless.project;
  }
  // Only what changed from the brief is worth saying on the card.
  const notes = built.notes.filter((n) => /wasn’t|too snug|We used|need/.test(n));
  return { ok: true, project, notes };
}
