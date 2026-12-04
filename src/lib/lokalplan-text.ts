// Pure text heuristics for Danish lokalplan documents. No I/O, so it is easy to test.

/** Bump when the heuristics change so cached analyses are recomputed. */
export const ANALYSIS_VERSION = 3;

export type GfAnalysis = {
  /** The plan says a grundejerforening must be created / membership is mandatory. */
  membershipRequired: boolean;
  /** The plan refers to an already existing association. */
  mentionsExisting: boolean;
  /** The plan mentions a tinglyst deklaration about the association — check Tinglysning. */
  mentionsDeklaration: boolean;
  /** Proper names that look like association names, most frequent first. */
  nameCandidates: string[];
  /** Short excerpts around each mention, for the user to read themselves. */
  snippets: string[];
  /**
   * The PDF had enough text to read. A scan without a text layer yields (almost) nothing,
   * and "no mention found" in it means nothing — the answer must then be "ukendt".
   */
  readable: boolean;
};

// Real plans give 100–300 words per page; a scan without text layer gives ~0. Cover pages,
// maps and appendices pull the average down, so the bar is low.
const MIN_WORDS_PER_PAGE = 30;

const MENTION = /grundejerforening|vejlaug|vejlav|ejerlaug|ejerforening|andelsboligforening|medlemspligt/gi;
const REQUIRED =
  /(skal\s+(?:der\s+)?(?:op)?rettes\s+(?:en\s+|et\s+)?(?:fælles\s+)?(?:grundejerforening|vejlaug|vejlav)|medlemspligt|pligt\s+til\s+medlemskab|pligt\s+til\s+at\s+være\s+medlem|skal\s+være\s+medlem)/i;
// Not [^.] — dates like "d. 8/10-2001" contain dots.
const DEKLARATION = /deklaration.{0,100}(grundejerforening|vejlaug|vejlav)|(grundejerforening|vejlaug|vejlav).{0,100}deklaration/i;
const EXISTING = /(eksisterende|nuværende)\s+(grundejerforening|vejlaug)|grundejerforeningen\s+[A-ZÆØÅ]/;

// Capitalised word, allowing Danish letters, digits and hyphens ("Nørre-Vang", "Kildebakken II").
const W = "[A-ZÆØÅ][A-Za-zÆØÅæøåéü0-9\\-]+";
const NAME_TAIL = `(?:\\s+(?:${W}|[IVX]+|og|i|ved|på)){0,4}`;
const NAME_PATTERNS = [
  // "Grundejerforeningen Kildebakken", "Grundejerforeningen for Møllevang"
  new RegExp(`\\b(?:Grundejerforeningen|Vejlauget|Ejerlauget)\\s+(?:for\\s+)?(${W}${NAME_TAIL})`, "g"),
  // "Kildebakkens Grundejerforening", "GF Kildebakken"
  new RegExp(`\\b(${W}(?:\\s+${W}){0,2})s?\\s+(?:Grundejerforening|Vejlaug)\\b`, "g"),
  new RegExp(`\\bG/?F\\s+(${W}${NAME_TAIL})`, "g"),
];

// Words that start sentences or are generic and therefore never a real name.
const STOP = new Set(
  [
    "Der", "Den", "Det", "De", "En", "Et", "Og", "Som", "For", "Hvis", "Når", "Til", "Med", "Ved", "Af", "Lokalplanen",
    "Lokalplan", "Kommunen", "Byrådet", "Kommunalbestyrelsen", "Området", "Bestemmelser", "Bebyggelsen", "Fælles",
    "Grundejerforeningen", "Grundejerforening", "Foreningen", "Vedtægter", "Vedtægterne", "Ejendomme", "Ejerne",
    "Medlemskab", "Medlemspligt", "Stk", "Jf", "Se", "Ny", "Nye", "Eksisterende", "Samtlige", "Alle", "Opretning",
  ].map((s) => s.toLowerCase()),
);

function cleanName(raw: string): string | null {
  const words = raw.trim().split(/\s+/);
  // Drop trailing connector words picked up by NAME_TAIL.
  while (words.length && /^(og|i|ved|på)$/.test(words[words.length - 1])) words.pop();
  if (!words.length || STOP.has(words[0].toLowerCase())) return null;
  const name = words.join(" ");
  return name.length >= 3 && name.length <= 60 ? name : null;
}

export function analyzeLokalplanText(text: string, pages = 1): GfAnalysis {
  const flat = text.replace(/\s+/g, " ");
  const words = flat.split(" ").filter((w) => /[a-zæøå]{2,}/i.test(w)).length;

  const excerpts: string[] = [];
  let lastEnd = -1;
  for (const m of flat.matchAll(MENTION)) {
    const start = Math.max(0, m.index - 160);
    if (start < lastEnd) continue; // avoid overlapping excerpts
    lastEnd = m.index + 240;
    const excerpt = flat.slice(start, lastEnd).trim();
    if (/\.{8,}/.test(excerpt)) continue; // table of contents
    excerpts.push(excerpt);
  }
  // The actual provisions ("skal", "medlem") are more useful than passing mentions.
  const score = (s: string) => (/medlem/i.test(s) ? 2 : 0) + (/skal/i.test(s) ? 1 : 0);
  const snippets = excerpts.sort((a, b) => score(b) - score(a)).slice(0, 5);

  const counts = new Map<string, number>();
  for (const re of NAME_PATTERNS) {
    for (const m of flat.matchAll(re)) {
      const name = cleanName(m[1]);
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const nameCandidates = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 5);

  return {
    membershipRequired: REQUIRED.test(flat),
    mentionsExisting: EXISTING.test(flat),
    mentionsDeklaration: DEKLARATION.test(flat),
    nameCandidates,
    snippets,
    readable: words / Math.max(pages, 1) >= MIN_WORDS_PER_PAGE,
  };
}
