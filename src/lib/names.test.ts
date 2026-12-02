import { test } from "node:test";
import assert from "node:assert/strict";
import { nameKey, sameAssociation } from "./names.ts";

test("same association across spellings", () => {
  assert.ok(sameAssociation("Grundejerforeningen Kildebakken", "Kildebakkens Grundejerforening"));
  assert.ok(sameAssociation("GF Kildebakken", "G/F Kildebakken"));
  assert.ok(sameAssociation("Grundejerforeningen for Møllevang af 1972", "Møllevang Grundejerforening"));
  assert.ok(sameAssociation("Vejlauget Strandvejen", "Strandvejens Vejlaug"));
});

test("different associations stay different", () => {
  assert.ok(!sameAssociation("Grundejerforeningen Kildebakken", "Grundejerforeningen Kildebakken II"));
  assert.ok(!sameAssociation("Grundejerforeningen Kildebakken", "Grundejerforeningen Kildevang"));
});

test("a purely generic name matches nothing", () => {
  assert.equal(nameKey("Grundejerforeningen"), "");
  assert.ok(!sameAssociation("Grundejerforeningen", "Grundejerforeningen"));
});

test("short words keep a trailing s", () => {
  assert.equal(nameKey("Grundejerforeningen Hus"), "hus");
});
