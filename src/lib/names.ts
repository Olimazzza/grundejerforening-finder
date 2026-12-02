// Matching of association names across sources. "Grundejerforeningen Kildebakken" (CVR),
// "Kildebakkens Grundejerforening" (lokalplan) and "GF Kildebakken" (salgsopstilling) are
// the same association. Pure functions, no I/O.

// Generic words that carry no identity. Roman numerals and other words are kept on purpose:
// "Kildebakken II" is a different association from "Kildebakken".
const GENERIC = new Set([
  "grundejerforening", "grundejerforeningen", "gf", "g/f",
  "vejlaug", "vejlauget", "vejlav", "vejlavet",
  "ejerlaug", "ejerlauget", "ejerforening", "ejerforeningen",
  "fællesforening", "fællesforeningen", "villaforening", "villaforeningen",
  "for", "af", "i", "ved", "på", "og", "the",
]);

const YEAR = /^(1[89]|20)\d\d$/;

/** Canonical key for an association name, or "" when nothing identifying is left. */
export function nameKey(name: string): string {
  const tokens = name
    .toLowerCase()
    .replace(/g\/f/g, "gf")
    .replace(/[^a-zæøåéü0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((t) => t && !GENERIC.has(t) && !YEAR.test(t))
    // Genitive: "Kildebakkens" → "kildebakken". Short words are left alone ("hus", "ås").
    .map((t) => (t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t));
  return [...new Set(tokens)].sort().join(" ");
}

export function sameAssociation(a: string, b: string): boolean {
  const ka = nameKey(a);
  return ka !== "" && ka === nameKey(b);
}
