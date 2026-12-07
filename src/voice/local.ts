// The commonest phrases, answered on the phone without the AI: undo, redo,
// night, day, open a room, explore, the whole home, sunlight and Vastu, and
// painting a room or changing its floor ("bedroom ko neela karo"). In English,
// Hinglish and Devanagari (what hi-IN speech recognition returns). It saves the
// daily allowance and works offline. Anything else goes to the AI.
import { FLOOR_MATERIALS, WALL_PAINTS, type FloorMaterialId, type WallPaintId } from "../domain/materials";
import type { ContextRoom, VoiceAction } from "./tools";

export type Said = { en: string; hi: string };
export type LocalAnswer = { actions: VoiceAction[]; reply: Said };

const FILLER = new Set(["please", "plz", "pls", "now", "ab", "zara", "jara", "ji", "na", "कृपया", "ज़रा", "जरा", "अब", "जी"]);
const DIGITS = "०१२३४५६७८९";
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFC")
    .replace(/[०-९]/g, (d) => String(DIGITS.indexOf(d)))
    .replace(/[.,!?।"“”‘’]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !FILLER.has(t))
    .join(" ");
}

const PHRASES: [RegExp, (m: RegExpMatchArray) => LocalAnswer][] = [
  [
    /^(undo( that| it| (the )?last (change|step))?|undo (karo|kar do)|अनडू( करो| कर दो)?|पहले जैसा (करो|कर दो)|pehle jaisa (karo|kar do))$/,
    () => ({ actions: [{ tool: "undo", input: {} }], reply: { en: "Undone.", hi: "पहले जैसा कर दिया।" } }),
  ],
  [
    /^(redo( that| it)?|redo (karo|kar do)|(रीडू|रिडू)( करो| कर दो)?)$/,
    () => ({ actions: [{ tool: "redo", input: {} }], reply: { en: "Done again.", hi: "फिर से कर दिया।" } }),
  ],
  [
    /^((show )?(me )?(the )?(house |home )?(at )?night( time| mode)?|make it night|raat( karo| kar do| dikhao)?|ghar raat (mein|me) dikhao|रात( करो| कर दो| दिखाओ)?|(घर )?रात में दिखाओ|नाइट( मोड)?)$/,
    () => ({ actions: [{ tool: "set_time", input: { hour: 20 } }], reply: { en: "Here's your home at night.", hi: "ये रहा आपका घर रात में।" } }),
  ],
  [
    /^((show )?(me )?(the )?(house |home )?(in the |during the )?day(time|light)?|make it day|din( karo| kar do| dikhao)?|दिन( करो| कर दो| दिखाओ)?|(घर )?दिन में दिखाओ)$/,
    () => ({ actions: [{ tool: "set_time", input: { hour: 10.5 } }], reply: { en: "Back to daytime.", hi: "दिन हो गया।" } }),
  ],
  [
    /^(explore( the (house|home))?|lets explore|let's explore|explore karo|ghar ghumao|ghumao|एक्सप्लोर( करो)?|घर घुमाओ|घुमाओ)$/,
    () => ({ actions: [{ tool: "explore", input: { view: "orbit" } }], reply: { en: "Let's explore!", hi: "चलिए घूमते हैं!" } }),
  ],
  [
    /^(walk (inside|around|through)( the (house|home))?|take me inside|andar chalo|अंदर चलो|घर के अंदर चलो)$/,
    () => ({ actions: [{ tool: "explore", input: { view: "walk" } }], reply: { en: "Let's walk inside.", hi: "चलिए अंदर चलते हैं।" } }),
  ],
  [
    /^((show )?(me )?(the )?vastu( score| tips| check)?|vastu (dikhao|batao)|वास्तु( दिखाओ| बताओ| स्कोर)?)$/,
    () => ({ actions: [{ tool: "show_vastu", input: {} }], reply: { en: "Here's your Home score with Vastu tips.", hi: "ये रहा आपका होम स्कोर और वास्तु सुझाव।" } }),
  ],
  [
    /^((show )?(me )?(the )?(sunlight|sun path|sun)|dhoop (dikhao|batao)|धूप( दिखाओ| बताओ)?)$/,
    () => ({ actions: [{ tool: "show_sunlight", input: {} }], reply: { en: "Here's where the sun reaches.", hi: "देखिए धूप कहाँ आती है।" } }),
  ],
  [
    /^(go (back )?home|back to (the )?(house|home)|(show )?(me )?(the )?whole (house|home)|pura ghar( dikhao)?|पूरा घर( दिखाओ)?)$/,
    () => ({ actions: [{ tool: "go_home", input: {} }], reply: { en: "Here's the whole home.", hi: "ये रहा पूरा घर।" } }),
  ],
];

/** Words for each room, as people say them; matched against what rooms are called and used for. */
const ROOM_WORDS: [RegExp, (r: ContextRoom) => boolean][] = [
  [/^(kitchen|rasoi|रसोई|किचन)$/, (r) => r.kind === "kitchen"],
  [/^(living( room)?|hall|drawing room|baithak|लिविंग( रूम)?|हॉल|बैठक|ड्राइंग रूम)$/, (r) => r.kind === "living"],
  [/^(master|main) (bedroom|bed room)$|^मास्टर बेडरूम$/, (r) => r.kind === "bedroom" && /main|master/i.test(r.name)],
  [/^(bedroom|bed room|बेडरूम|शयन ?कक्ष)$/, (r) => r.kind === "bedroom"],
  [/^(bathroom|toilet|washroom|बाथरूम|टॉयलेट|शौचालय)$/, (r) => r.kind === "bathroom"],
  [/^(dining( room)?|डाइनिंग( रूम)?)$/, (r) => r.kind === "dining"],
  [/^(pooja( room)?|puja( room)?|mandir|पूजा( घर| कक्ष)?|मंदिर)$/, (r) => /pooja|puja|prayer|mandir/i.test(r.name)],
  [/^(study|office|स्टडी)$/, (r) => /study|office/i.test(r.name)],
];
const OPEN = [
  /^(?:open|show(?: me)?|go to|go into|take me to|enter)(?: the)? (.+?)(?: room)?$/,
  /^(.+?) (?:kholo|khol do|dikhao|me chalo|mein chalo)$/,
  /^(.+?) (?:खोलो|खोल दो|दिखाओ|में चलो|में जाओ)$/,
];

/** The room a phrase names: by its own name first, then by what people call that kind of room. */
function findRoom(phrase: string, rooms: readonly ContextRoom[]): ContextRoom[] {
  const bare = (n: string) => normalize(n).replace(/ room$/, "");
  const named = rooms.filter((r) => normalize(r.name) === phrase || bare(r.name) === phrase.replace(/ room$/, ""));
  if (named.length) return named;
  for (const [words, fits] of ROOM_WORDS) if (words.test(phrase)) return rooms.filter(fits);
  return [];
}

/** Colour words, as people say them, to the nearest wall paint. Hindi adjectives in every ending. */
const PAINT_WORDS: [RegExp, WallPaintId][] = [
  [/^(navy|navy blue|dark blue|deep blue|deep navy|gehra neela|gehra nila|गहरा नीला)$/, "navy"],
  [/^(blue|light blue|sky blue|dusty blue|nee?l[aie]|नील[ाीे]|ब्लू)$/, "dusty-blue"],
  [/^(eucalyptus|dark green|gehra hara|गहरा हरा)$/, "eucalyptus"],
  [/^(green|sage|light green|olive|har[aie]|हर[ाीे]|ग्रीन)$/, "sage"],
  [/^(white|warm white|off white|saf[ae]d|सफ़ेद|सफेद|व्हाइट)$/, "warm-white"],
  [/^(cream|linen|ivory|beige|क्रीम)$/, "linen"],
  [/^(grey|gray|greige|sleti|स्लेटी|ग्रे)$/, "greige"],
  [/^(pink|blush|rose|gulabi|गुलाबी|पिंक)$/, "blush"],
  [/^(orange|terracotta|rust|narangi|नारंगी|केसरिया|kesariya)$/, "terracotta"],
  [/^(yellow|ochre|mustard|haldi|pee?l[aie]|पील[ाीे]|येलो)$/, "ochre"],
  [/^(brown|clay|tan|bhur[aie]|भूर[ाीे])$/, "clay"],
  [/^(black|charcoal|dark grey|dark gray|kal[aie]|काल[ाीे])$/, "charcoal"],
];
/** Floor words to a floor material. */
const FLOOR_WORDS: [RegExp, FloorMaterialId][] = [
  [/^(wood|wooden|oak|lakdi|lakdi ka|laminate|लकड़ी|लकड़ी का|वुडन)$/, "oak"],
  [/^(walnut|dark wood)$/, "walnut"],
  [/^(herringbone)$/, "herringbone"],
  [/^(marble|marbel|संगमरमर|मार्बल)$/, "marble"],
  [/^(tile|tiles|vitrified|vitrified tiles|टाइल|टाइल्स)$/, "vitrified"],
  [/^(terrazzo|mosaic)$/, "terrazzo"],
  [/^(kota|kota stone|कोटा)$/, "kota"],
  [/^(red oxide|red floor|लाल फ़र्श)$/, "red-oxide"],
  [/^(athangudi|athangudi tiles)$/, "athangudi"],
  [/^(stone|natural stone|patthar|पत्थर)$/, "limestone"],
  [/^(slate|granite)$/, "slate"],
  [/^(concrete|cement)$/, "concrete"],
  [/^(carpet|kaleen|कालीन)$/, "carpet"],
];
const wordFor = <T extends string>(table: [RegExp, T][], word: string): T | null => {
  for (const [pattern, id] of table) if (pattern.test(word)) return id;
  return null;
};

/** "this room", "it", "is kamre": the room you're in. */
const THIS_ROOM = /^(it|this|this room|here|is kamre|is kamra|ye kamra|yeh kamra|is room|इस कमरे|इस कमरे की|ये कमरा|यह कमरा|इसे)$/;
/** Words that only join a sentence together ("the", "ko", "ki deewar"): dropped before matching. */
const JOINERS = new Set([
  "the", "in", "to", "into", "with", "ko", "को", "ki", "की", "ka", "का", "ke", "के", "me", "mein", "में",
  "walls", "wall", "deewar", "deewaren", "deewarein", "deewaron", "diwar", "diwaren", "दीवार", "दीवारें", "दीवारों",
]);
const FLOOR_WORD = /^(floor|flooring|farsh|फ़र्श|फर्श|फ्लोर)$/;
const PAINT_START = /^(paint|colour|color|make|turn) /;
const FLOOR_START = /^(make|change|set|turn|put|lay|use) /;
const FINISH_END = / (karo|kar do|kardo|rang do|rango|paint karo|paint kar do|lagao|laga do|करो|कर दो|रंग दो|रंगो|पेंट करो|लगाओ|लगा दो)$/;

/** The one room a phrase names, or the question to ask. */
function oneRoom(phrase: string, rooms: readonly ContextRoom[], open: string | undefined): ContextRoom | LocalAnswer | null {
  const here = open ? rooms.find((r) => r.ref === open) : undefined;
  if (THIS_ROOM.test(phrase)) return here ?? null;
  const found = findRoom(phrase.replace(/ (?:ko|को)$/, ""), rooms);
  if (found.length === 1) return found[0];
  if (!found.length) return null;
  // "the bedroom" while standing in one: that one.
  if (here && found.some((r) => r.ref === here.ref)) return here;
  const names = found.slice(0, 4).map((r) => r.name).join(", ");
  return { actions: [], reply: { en: `Which one? ${names}.`, hi: `कौन सा? ${names}।` } };
}
const isAnswer = (x: ContextRoom | LocalAnswer): x is LocalAnswer => "actions" in x;

/**
 * Splits what's left of a request into a room and a finish, trying every
 * split ("living room" + "blue", "master bedroom" + "dark blue"), in either
 * order when `either` (floors: "marble in the kitchen").
 */
function splitFinish<T extends string>(
  words: string[],
  table: [RegExp, T][],
  rooms: readonly ContextRoom[],
  open: string | undefined,
  either: boolean,
): { room: ContextRoom | LocalAnswer; id: T } | null {
  for (let k = 1; k < words.length; k++) {
    const pairs = [[words.slice(0, k), words.slice(k)]];
    if (either) pairs.push([words.slice(k), words.slice(0, k)]);
    for (const [roomWords, finishWords] of pairs) {
      const id = wordFor(table, finishWords.join(" "));
      if (!id) continue;
      const room = oneRoom(roomWords.join(" "), rooms, open);
      if (room) return { room, id };
    }
  }
  return null;
}

/** "paint the bedroom blue", "bedroom ko neela karo", "kitchen floor marble karo". */
function matchFinish(said: string, rooms: readonly ContextRoom[], open: string | undefined): LocalAnswer | null {
  // A floor is named, or laid ("put", "lagao").
  const floor = said.split(" ").some((w) => FLOOR_WORD.test(w)) || /^(put|lay|use) /.test(said) || / (lagao|laga do|लगाओ|लगा दो)$/.test(said);
  const verb = floor ? FLOOR_START.test(said) || FINISH_END.test(said) : PAINT_START.test(said) || FINISH_END.test(said);
  if (!verb) return null;
  const words = said
    .replace(floor ? FLOOR_START : PAINT_START, "")
    .replace(FINISH_END, "")
    .split(" ")
    .filter((w) => !JOINERS.has(w) && !FLOOR_WORD.test(w));
  if (words.length < 2) return null;
  if (floor) {
    const hit = splitFinish(words, FLOOR_WORDS, rooms, open, true);
    if (!hit) return null;
    if (isAnswer(hit.room)) return hit.room;
    const label = FLOOR_MATERIALS[hit.id].label;
    return {
      actions: [{ tool: "set_floor", input: { room: hit.room.ref, material: hit.id } }],
      reply: { en: `${hit.room.name} now has a ${label.toLowerCase()} floor.`, hi: `${hit.room.name} में ${label} का फ़र्श लगा दिया।` },
    };
  }
  const hit = splitFinish(words, PAINT_WORDS, rooms, open, false);
  if (!hit) return null;
  if (isAnswer(hit.room)) return hit.room;
  const label = WALL_PAINTS[hit.id].label;
  return {
    actions: [{ tool: "paint_walls", input: { room: hit.room.ref, paint: hit.id } }],
    reply: { en: `Painted ${hit.room.name} ${label.toLowerCase()}.`, hi: `${hit.room.name} को ${label} रंग दिया।` },
  };
}

/**
 * A phrase the phone can answer itself, or null to ask the AI. `open` is the
 * ref of the room you're in (or have selected), for "paint this room blue".
 */
export function matchLocal(text: string, rooms: readonly ContextRoom[], open?: string): LocalAnswer | null {
  const said = normalize(text);
  if (!said) return null;
  for (const [pattern, answer] of PHRASES) {
    const m = said.match(pattern);
    if (m) return answer(m);
  }
  const finish = matchFinish(said, rooms, open);
  if (finish) return finish;
  for (const pattern of OPEN) {
    const m = said.match(pattern);
    if (!m) continue;
    const found = findRoom(m[1].trim(), rooms);
    if (found.length === 1)
      return {
        actions: [{ tool: "open_room", input: { room: found[0].ref } }],
        reply: { en: `Opening ${found[0].name}.`, hi: `${found[0].name} खोल रहे हैं।` },
      };
    if (found.length > 1) {
      const names = found.slice(0, 4).map((r) => r.name).join(", ");
      return { actions: [], reply: { en: `Which one? ${names}.`, hi: `कौन सा? ${names}।` } };
    }
  }
  return null;
}

/** Devanagari in what was said, or Hindi chosen: answer in Hindi. */
export const speaksHindi = (text: string, lang: "en" | "hi") => lang === "hi" || /[ऀ-ॿ]/.test(text);
