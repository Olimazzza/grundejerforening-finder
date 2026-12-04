import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeLokalplanText } from "./lokalplan-text.ts";

test("detects mandatory membership", () => {
  const a = analyzeLokalplanText("§ 11 Grundejerforening. 11.1 Der skal oprettes en grundejerforening med medlemspligt for samtlige grundejere.");
  assert.equal(a.membershipRequired, true);
  assert.equal(a.snippets.length, 1);
});

test("old spelling 'vejlav' counts", () => {
  assert.equal(analyzeLokalplanText("13.1. Der skal oprettes et vejlav for delområde A.").membershipRequired, true);
});

test("deklaration mention survives dates with dots", () => {
  const a = analyzeLokalplanText("Samt deklaration tinglyst d. 8/10-2001 om vej, grundejerforening og bebyggelse.");
  assert.equal(a.mentionsDeklaration, true);
});

test("extracts association names, ignores generic words", () => {
  const a = analyzeLokalplanText(
    "Medlemskab af Grundejerforeningen Kildebakken er obligatorisk. Grundejerforeningen skal vedligeholde vejene. Kildebakkens Grundejerforening blev stiftet 1972.",
  );
  assert.ok(a.nameCandidates.includes("Kildebakken"));
  assert.ok(!a.nameCandidates.some((n) => n.startsWith("skal")));
});

test("skips table-of-contents lines", () => {
  const a = analyzeLokalplanText("§ 10 Grundejerforening ............................ 12");
  assert.equal(a.snippets.length, 0);
});

test("plan without association", () => {
  const a = analyzeLokalplanText("Bebyggelsen må opføres i højst 2 etager. ".repeat(10), 1);
  assert.deepEqual(a, { membershipRequired: false, mentionsExisting: false, mentionsDeklaration: false, nameCandidates: [], snippets: [], readable: true });
});

test("a scan without text layer is not readable", () => {
  assert.equal(analyzeLokalplanText("  \n 3 \n  ", 12).readable, false);
  // ~200 words per page, like a normal plan
  assert.equal(analyzeLokalplanText("Lokalplanens bestemmelser om bebyggelse og veje. ".repeat(300), 6).readable, true);
});
