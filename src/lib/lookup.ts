import { hasAutocomplete, searchAddresses } from "./address";
import { cvrConfigured, findAssociationsInPostcodes, type CvrCandidate } from "./cvr";
import { getStore, type SubmissionRow } from "./db";
import type { Utm } from "./geo";
import type { GfAnalysis } from "./lokalplan-text";
import { analyzePlanDocument, containsPoint, lokalplanerAt, type Lokalplan } from "./plandata";
import { assess, type Verdict } from "./verdict";

export type PlanResult = Omit<Lokalplan, "geometry"> & {
  analysis: GfAnalysis | null;
  analysisError?: string;
};

export type CvrResult = CvrCandidate & {
  /** The association's registered address lies inside one of the address's lokalplaner. */
  insidePlan: boolean;
  distanceM: number | null;
};

export type Submission = SubmissionRow;

export type LookupResult = {
  plans: PlanResult[];
  cvr: { enabled: boolean; candidates: CvrResult[]; error?: string };
  submissions: Submission[];
  verdict: Verdict;
};

const MAX_PLANS_ANALYZED = 3;
const MAX_CVR_GEOCODED = 20;
const SUBMISSION_RADIUS_M = 300;

const dist = (a: Utm, b: Utm) => Math.hypot(a.x - b.x, a.y - b.y);

export async function lookup(point: Utm, postnummer?: string): Promise<LookupResult> {
  const plans = await lokalplanerAt(point);

  const [planResults, cvr] = await Promise.all([analyzePlans(plans), cvrCandidates(point, plans, postnummer)]);

  const submissions = await nearbySubmissions(point, plans);
  return { plans: planResults, cvr, submissions, verdict: assess(planResults, cvr.candidates, submissions) };
}

async function analyzePlans(plans: Lokalplan[]): Promise<PlanResult[]> {
  return Promise.all(
    plans.map(async (full, i): Promise<PlanResult> => {
      const { geometry, ...plan } = full;
      void geometry; // polygons stay server-side
      if (!plan.doklink || i >= MAX_PLANS_ANALYZED) return { ...plan, analysis: null };
      try {
        return { ...plan, analysis: await analyzePlanDocument(plan.doklink) };
      } catch (e) {
        return { ...plan, analysis: null, analysisError: (e as Error).message };
      }
    }),
  );
}

async function cvrCandidates(point: Utm, plans: Lokalplan[], postnummer?: string): Promise<LookupResult["cvr"]> {
  if (!cvrConfigured()) return { enabled: false, candidates: [] };
  if (!postnummer) return { enabled: true, candidates: [], error: "Adressen mangler postnummer" };
  try {
    const found = await findAssociationsInPostcodes([postnummer]);
    // Associations are often registered at the chairman's home, which usually lies inside the
    // area they cover — so geocode each and check it against the plan polygons. Only with
    // Bifrost: Nominatim's rate limit (1 req/s) makes bulk geocoding impolite.
    const geocode = hasAutocomplete();
    const candidates = await Promise.all(
      found.map(async (c, i): Promise<CvrResult> => {
        if (!geocode || i >= MAX_CVR_GEOCODED) return { ...c, insidePlan: false, distanceM: null };
        const hit = (await searchAddresses(c.address, 1).catch(() => []))[0];
        if (!hit) return { ...c, insidePlan: false, distanceM: null };
        return {
          ...c,
          insidePlan: plans.some((p) => containsPoint(p.geometry, hit.point)),
          distanceM: Math.round(dist(point, hit.point)),
        };
      }),
    );
    candidates.sort(
      (a, b) => Number(b.insidePlan) - Number(a.insidePlan) || (a.distanceM ?? 1e9) - (b.distanceM ?? 1e9),
    );
    return { enabled: true, candidates };
  } catch (e) {
    return { enabled: true, candidates: [], error: (e as Error).message };
  }
}

async function nearbySubmissions(point: Utm, plans: Lokalplan[]): Promise<Submission[]> {
  const store = await getStore();
  return store.submissionsNear(plans.map((p) => p.planid), point, SUBMISSION_RADIUS_M);
}

export async function addSubmission(input: {
  point: Utm;
  planid: number | null;
  address: string;
  name: string;
  cvr?: string;
  website?: string;
  note?: string;
}): Promise<void> {
  const store = await getStore();
  await store.addSubmission({
    ...input,
    cvr: input.cvr || null,
    website: input.website || null,
    note: input.note || null,
  });
}
