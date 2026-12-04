import { test } from "node:test";
import assert from "node:assert/strict";
import { identityOutcome, isVerified, parseFacit, score, wilsonLower, type FacitRow } from "./eval.ts";
import type { Tier, Verdict } from "./verdict.ts";

const HEADER = "id;adresse;pligt;navn;cvr;kilde;kilde_url;verificeret;omraade;planperiode;noter";

test("parses semicolon CSV with BOM and comments", () => {
  const rows = parseFacit(`﻿${HEADER}\n# kommentar\n1;Kildebakken 3, 3300 Frederiksværk;ja;GF Kildebakken;;salgsopstilling;;2026-12-01;land;1977-2000;\n`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].pligt, "ja");
  assert.equal(rows[0].navn, "GF Kildebakken");
});

test("empty pligt means not verified yet", () => {
  const rows = parseFacit(`${HEADER}
1;Kildebakken 3, 3300 Frederiksværk;;;;;;;by;1977-2000;Lokalplan 12
`);
  assert.equal(rows[0].pligt, "");
  assert.equal(isVerified(rows[0]), false);
});

test("rejects bad pligt values and missing columns", () => {
  assert.throws(() => parseFacit(`${HEADER}\n1;x;måske;;;;;;;;`), /pligt/);
  assert.throws(() => parseFacit("id;adresse\n1;x"), /mangler kolonner/);
});

const row = (navn: string, pligt: FacitRow["pligt"] = "ja", cvr = ""): FacitRow => ({
  id: "1", adresse: "x", pligt, navn, cvr, kilde: "", omraade: "", planperiode: "",
});
const verdict = (tier: Tier, name: string | null, duty: Verdict["duty"]["value"] = "påkrævet", cvr: string | null = null): Verdict => ({
  duty: { value: duty, evidence: [], deklaration: false },
  identity: { tier, name, cvr, ambiguous: false, evidence: [], others: [] },
});

test("identity outcome uses CVR when both sides have it, else the name", () => {
  assert.equal(identityOutcome(row("GF Kildebakken", "ja", "111"), verdict("A", "Noget andet", "påkrævet", "111")), "rigtig");
  assert.equal(identityOutcome(row("GF Kildebakken"), verdict("B", "Kildebakkens Grundejerforening")), "rigtig");
  assert.equal(identityOutcome(row(""), verdict("B", "GF Kildebakken")), "forkert");
  assert.equal(identityOutcome(row("GF Kildebakken"), verdict("D", null)), "intet svar");
});

test("score counts confident-wrong answers and duty errors", () => {
  const r = score([
    { row: row("GF Kildebakken"), verdict: verdict("A", "GF Kildebakken") },
    { row: row("GF Kildebakken"), verdict: verdict("B", "GF Møllevang") },
    { row: row("", "nej"), verdict: verdict("D", null, "påkrævet") },
    { row: row("GF Vang", "ukendt"), verdict: verdict("C", "GF Vang", "ukendt") },
  ]);
  assert.equal(r.tiers.A.correct, 1);
  assert.equal(r.confidentWrong, 1);
  assert.equal(r.duty.answered, 3);
  assert.equal(r.duty.falseRequired, 1);
  assert.equal(r.recallAB, 1 / 3);
  assert.equal(r.gateA, false); // too few A answers
});

test("Wilson bound is cautious on small samples", () => {
  assert.ok(wilsonLower(20, 20) < 0.9);
  assert.ok(wilsonLower(200, 200) > 0.98);
  assert.equal(wilsonLower(0, 0), 0);
});
