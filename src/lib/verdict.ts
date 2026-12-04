// Turns a raw lookup into the answer card: two separate claims with their evidence.
//   duty     — does a lokalplan require membership? Grounded in plan text, fairly safe.
//   identity — which association is it? A hint with a tier, to be verified by the agent.
// Pure function, no I/O, so the rules can be tested and measured against the facit set.

import type { CvrResult, PlanResult, Submission } from "./lookup.ts";
import { nameKey } from "./names.ts";

export type Evidence = {
  kind: "lokalplan" | "cvr-i-område" | "cvr-postnummer" | "indberetning";
  label: string;
  url?: string;
  snippet?: string;
};

export type Duty = "påkrævet" | "ikke fundet" | "ukendt";

/**
 * A: two independent strong sources agree on the name (e.g. lokalplan text + CVR inside the plan area).
 * B: one strong source (lokalplan text, or a CVR association registered inside the plan area).
 * C: only weak hints (CVR in the same postcode, a single user report).
 * D: no candidate.
 */
export type Tier = "A" | "B" | "C" | "D";

export type Verdict = {
  duty: { value: Duty; evidence: Evidence[]; deklaration: boolean };
  identity: {
    tier: Tier;
    name: string | null;
    cvr: string | null;
    /** Another candidate scored as high — the tier has been lowered one step. */
    ambiguous: boolean;
    evidence: Evidence[];
    others: string[];
  };
};

type Strength = "strong" | "weak";
const STRENGTH: Record<Evidence["kind"], Strength> = {
  lokalplan: "strong",
  "cvr-i-område": "strong",
  "cvr-postnummer": "weak",
  indberetning: "weak",
};

type Group = { name: string; cvr: string | null; evidence: Evidence[] };

const TIERS: Tier[] = ["A", "B", "C", "D"];
const lower = (t: Tier): Tier => TIERS[Math.min(TIERS.indexOf(t) + 1, 3)];

function tierOf(g: Group): Tier {
  const strongKinds = new Set(g.evidence.filter((e) => STRENGTH[e.kind] === "strong").map((e) => e.kind));
  const reports = g.evidence.filter((e) => e.kind === "indberetning").length;
  // Two user reports count as one independent strong-ish source alongside a strong one.
  const independent = strongKinds.size + (reports >= 2 ? 1 : 0);
  if (strongKinds.size >= 1 && independent >= 2) return "A";
  if (strongKinds.size === 1) return "B";
  return g.evidence.length ? "C" : "D";
}

const planLabel = (p: PlanResult) => `Lokalplan ${p.plannr} ${p.plannavn} (${p.kommunenavn})`;

export function assess(plans: PlanResult[], cvr: CvrResult[], submissions: Submission[]): Verdict {
  // --- Duty
  const analyzed = plans.filter((p) => p.analysis);
  const requiring = analyzed.filter((p) => p.analysis!.membershipRequired);
  // "Not found" is only honest when every plan covering the address was actually read: a plan
  // that was skipped, failed, or is a scan without text could hold the provision.
  const allRead = plans.length > 0 && plans.every((p) => p.analysis?.readable);
  const duty: Duty = requiring.length ? "påkrævet" : allRead ? "ikke fundet" : "ukendt";
  const dutyEvidence: Evidence[] = requiring.map((p) => ({
    kind: "lokalplan",
    label: planLabel(p),
    url: p.doklink ?? undefined,
    snippet: p.analysis!.snippets[0],
  }));

  // --- Identity: group every name claim by its canonical key.
  const groups = new Map<string, Group>();
  const add = (name: string, cvrNr: string | null, e: Evidence) => {
    const key = nameKey(name);
    if (!key) return;
    const g = groups.get(key) ?? { name, cvr: null, evidence: [] };
    // Prefer the official CVR spelling and number when we have it.
    if (cvrNr && !g.cvr) Object.assign(g, { name, cvr: cvrNr });
    g.evidence.push(e);
    groups.set(key, g);
  };

  for (const p of analyzed) {
    for (const n of p.analysis!.nameCandidates) {
      add(n, null, { kind: "lokalplan", label: planLabel(p), url: p.doklink ?? undefined });
    }
  }
  for (const c of cvr) {
    add(c.name, c.cvr, {
      kind: c.insidePlan ? "cvr-i-område" : "cvr-postnummer",
      label: `CVR ${c.cvr}${c.insidePlan ? ", registreret i lokalplanområdet" : `, ${c.postnummer}`}`,
      url: `https://datacvr.virk.dk/enhed/virksomhed/${c.cvr}`,
    });
  }
  for (const s of submissions) {
    add(s.name, s.cvr, { kind: "indberetning", label: `Indberettet ${s.created_at.slice(0, 10)}` });
  }

  const ranked = [...groups.values()]
    .map((g) => ({ g, tier: tierOf(g) }))
    .sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) || b.g.evidence.length - a.g.evidence.length);

  const best = ranked[0];
  const runnerUp = ranked[1];
  const ambiguous = Boolean(best && runnerUp && best.tier === runnerUp.tier && best.tier !== "D");

  return {
    duty: { value: duty, evidence: dutyEvidence, deklaration: analyzed.some((p) => p.analysis!.mentionsDeklaration) },
    identity: best
      ? {
          tier: ambiguous ? lower(best.tier) : best.tier,
          name: best.g.name,
          cvr: best.g.cvr,
          ambiguous,
          evidence: best.g.evidence,
          others: ranked.slice(1, 4).map((r) => r.g.name),
        }
      : { tier: "D", name: null, cvr: null, ambiguous: false, evidence: [], others: [] },
  };
}
