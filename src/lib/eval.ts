// Scoring the answer card against the hand-verified facit set (data/facit.csv).
// Pure functions; the runner that calls the app lives in scripts/eval.ts.

import { sameAssociation } from "./names.ts";
import type { Tier, Verdict } from "./verdict.ts";

export type FacitRow = {
  id: string;
  adresse: string;
  /**
   * "ja" | "nej" | "ukendt" — "ukendt" rows are left out of the duty score.
   * Empty = not verified yet: the row is skipped entirely (see isVerified).
   */
  pligt: "ja" | "nej" | "ukendt" | "";
  /** Empty when the address belongs to no association. */
  navn: string;
  cvr: string;
  kilde: string;
  omraade: string;
  planperiode: string;
};

const COLUMNS = ["id", "adresse", "pligt", "navn", "cvr", "kilde", "kilde_url", "verificeret", "omraade", "planperiode", "noter"];

/** Semicolon-separated, as Danish Excel saves it. Lines starting with # are ignored. */
export function parseFacit(csv: string): FacitRow[] {
  const lines = csv.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#"));
  const header = lines.shift()?.split(";").map((h) => h.trim().toLowerCase()) ?? [];
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) throw new Error(`facit.csv mangler kolonner: ${missing.join(", ")}`);
  return lines.map((line, i) => {
    const cells = line.split(";").map((c) => c.trim().replace(/^"|"$/g, ""));
    const get = (c: string) => cells[header.indexOf(c)] ?? "";
    const pligt = get("pligt").toLowerCase();
    if (!["ja", "nej", "ukendt", ""].includes(pligt)) {
      throw new Error(`Række ${i + 2}: pligt skal være ja/nej/ukendt (eller tom, hvis ikke udfyldt), ikke "${pligt}"`);
    }
    return {
      id: get("id") || String(i + 1),
      adresse: get("adresse"),
      pligt: pligt as FacitRow["pligt"],
      navn: get("navn"),
      cvr: get("cvr"),
      kilde: get("kilde"),
      omraade: get("omraade"),
      planperiode: get("planperiode"),
    };
  });
}

/** A row counts once someone has filled in pligt; candidate rows from sampling start empty. */
export const isVerified = (row: FacitRow) => row.pligt !== "";

export type Outcome = "rigtig" | "forkert" | "intet svar";

export function identityOutcome(row: FacitRow, v: Verdict): Outcome {
  const { name, cvr, tier } = v.identity;
  if (tier === "D" || !name) return "intet svar";
  if (!row.navn) return "forkert"; // claimed an association where there is none
  if (row.cvr && cvr) return row.cvr === cvr ? "rigtig" : "forkert";
  return sameAssociation(row.navn, name) ? "rigtig" : "forkert";
}

/** Wilson score lower bound (95%) — honest precision for small samples. */
export function wilsonLower(correct: number, n: number, z = 1.96): number {
  if (n === 0) return 0;
  const p = correct / n;
  const d = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return (centre - margin) / d;
}

export type Report = {
  rows: number;
  duty: { answered: number; correct: number; falseRequired: number };
  tiers: Record<Exclude<Tier, "D">, { n: number; correct: number; precision: number; lowerBound: number }>;
  /** Share of rows with a known association that got the right name at tier A or B. */
  recallAB: number;
  /** Tier A or B answers that were wrong — the number that hurts an agent. */
  confidentWrong: number;
  gateA: boolean;
};

// Grade A may be shown as "sikker" when it is right ≥95% of the time on at least 20 answers.
// The Wilson bound is reported alongside: with ~20 samples even 20/20 only proves ≥84%,
// so it tells you how much more facit data is needed before trusting the number.
export const GATE_A = 0.95;
export const GATE_A_MIN_N = 20;

export function score(results: { row: FacitRow; verdict: Verdict }[]): Report {
  const duty = { answered: 0, correct: 0, falseRequired: 0 };
  const tiers = { A: { n: 0, correct: 0 }, B: { n: 0, correct: 0 }, C: { n: 0, correct: 0 } };
  let withName = 0;
  let foundAB = 0;
  let confidentWrong = 0;

  for (const { row, verdict } of results) {
    const d = verdict.duty.value;
    if (row.pligt !== "ukendt" && d !== "ukendt") {
      duty.answered++;
      const said = d === "påkrævet" ? "ja" : "nej";
      if (said === row.pligt) duty.correct++;
      if (said === "ja" && row.pligt === "nej") duty.falseRequired++;
    }

    const t = verdict.identity.tier;
    const outcome = identityOutcome(row, verdict);
    if (row.navn) withName++;
    if (t === "D") continue;
    tiers[t].n++;
    if (outcome === "rigtig") tiers[t].correct++;
    if ((t === "A" || t === "B") && outcome === "rigtig") foundAB++;
    if ((t === "A" || t === "B") && outcome === "forkert") confidentWrong++;
  }

  const withStats = Object.fromEntries(
    Object.entries(tiers).map(([k, { n, correct }]) => [
      k,
      { n, correct, precision: n ? correct / n : 0, lowerBound: wilsonLower(correct, n) },
    ]),
  ) as Report["tiers"];

  return {
    rows: results.length,
    duty,
    tiers: withStats,
    recallAB: withName ? foundAB / withName : 0,
    confidentWrong,
    gateA: withStats.A.n >= GATE_A_MIN_N && withStats.A.precision >= GATE_A,
  };
}
