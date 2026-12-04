import { test } from "node:test";
import assert from "node:assert/strict";
import type { CvrResult, PlanResult, Submission } from "./lookup.ts";
import { assess } from "./verdict.ts";

const plan = (over: Partial<NonNullable<PlanResult["analysis"]>> | null): PlanResult => ({
  planid: 1,
  plannr: "12.04",
  plannavn: "Kildebakken",
  kommunenavn: "Halsnæs",
  vedtaget: "1998-05-01",
  doklink: "https://example.test/plan.pdf",
  analysis:
    over === null
      ? null
      : { membershipRequired: false, mentionsExisting: false, mentionsDeklaration: false, nameCandidates: [], snippets: [], readable: true, ...over },
});

const cvr = (name: string, insidePlan: boolean, nr = "12345678"): CvrResult => ({
  cvr: nr, name, address: "Kildebakken 1, 3300 Frederiksværk", postnummer: "3300",
  branchekode: null, status: "Normal", insidePlan, distanceM: insidePlan ? 100 : 2500,
});

const report = (name: string, id = 1): Submission => ({
  id, name, cvr: null, website: null, note: null, address: "Kildebakken 3", created_at: "2026-11-20 10:00:00",
});

test("duty: required, not found, unknown", () => {
  assert.equal(assess([plan({ membershipRequired: true, snippets: ["…skal være medlem…"] })], [], []).duty.value, "påkrævet");
  assert.equal(assess([plan({})], [], []).duty.value, "ikke fundet");
  assert.equal(assess([plan(null)], [], []).duty.value, "ukendt");
  assert.equal(assess([], [], []).duty.value, "ukendt");
});

test("duty is unknown when a plan could not be read or was not analyzed", () => {
  assert.equal(assess([plan({ readable: false })], [], []).duty.value, "ukendt");
  assert.equal(assess([plan({}), { ...plan(null), planid: 2 }], [], []).duty.value, "ukendt");
  // ...but a requirement found in one plan still counts.
  assert.equal(assess([plan({ membershipRequired: true }), { ...plan(null), planid: 2 }], [], []).duty.value, "påkrævet");
});

test("duty evidence carries the plan snippet", () => {
  const v = assess([plan({ membershipRequired: true, snippets: ["…skal være medlem…"] })], [], []);
  assert.equal(v.duty.evidence[0].snippet, "…skal være medlem…");
});

test("A: lokalplan name and CVR inside the plan agree", () => {
  const v = assess([plan({ nameCandidates: ["Kildebakken"] })], [cvr("Grundejerforeningen Kildebakken", true)], []);
  assert.equal(v.identity.tier, "A");
  assert.equal(v.identity.name, "Grundejerforeningen Kildebakken"); // official CVR spelling wins
  assert.equal(v.identity.cvr, "12345678");
});

test("B: one strong source", () => {
  assert.equal(assess([plan({ nameCandidates: ["Kildebakken"] })], [], []).identity.tier, "B");
  assert.equal(assess([plan({})], [cvr("GF Kildebakken", true)], []).identity.tier, "B");
});

test("C: only weak hints", () => {
  assert.equal(assess([plan({})], [cvr("GF Kildebakken", false)], []).identity.tier, "C");
  assert.equal(assess([plan({})], [], [report("GF Kildebakken")]).identity.tier, "C");
});

test("two user reports plus one strong source make A", () => {
  const v = assess([plan({ nameCandidates: ["Kildebakken"] })], [], [report("GF Kildebakken", 1), report("Kildebakkens Grundejerforening", 2)]);
  assert.equal(v.identity.tier, "A");
});

test("D: nothing at all", () => {
  const v = assess([plan({})], [], []);
  assert.deepEqual(v.identity, { tier: "D", name: null, cvr: null, ambiguous: false, evidence: [], others: [] });
});

test("two equally strong candidates lower the tier and list the other", () => {
  const v = assess([plan({})], [cvr("GF Kildebakken", true, "1"), cvr("GF Møllevang", true, "2")], []);
  assert.equal(v.identity.tier, "C");
  assert.equal(v.identity.ambiguous, true);
  assert.equal(v.identity.others.length, 1);
});
