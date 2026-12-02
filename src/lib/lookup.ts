import { hasAutocomplete, searchAddresses } from "./address";
import { cvrConfigured, findAssociationsInPostcodes, type CvrCandidate } from "./cvr";
import { getDb } from "./db";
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

export type Submission = {
  id: number;
  name: string;
  cvr: string | null;
  website: string | null;
  note: string | null;
  address: string;
  created_at: string;
};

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

  const submissions = nearbySubmissions(point, plans);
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
    // GSearch: Nominatim's rate limit (1 req/s) makes bulk geocoding impolite.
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

function nearbySubmissions(point: Utm, plans: Lokalplan[]): Submission[] {
  const db = getDb();
  const planIds = plans.map((p) => p.planid);
  const r = SUBMISSION_RADIUS_M;
  const rows = db
    .prepare(
      `SELECT id, name, cvr, website, note, address, created_at, planid, x, y FROM submission
       WHERE planid IN (SELECT value FROM json_each(?))
          OR (x BETWEEN ? AND ? AND y BETWEEN ? AND ?)
       ORDER BY created_at DESC LIMIT 20`,
    )
    .all(JSON.stringify(planIds), point.x - r, point.x + r, point.y - r, point.y + r) as (Submission & Utm)[];
  return rows.map(({ id, name, cvr, website, note, address, created_at }) => ({
    id, name, cvr, website, note, address, created_at,
  }));
}

export function addSubmission(input: {
  point: Utm;
  planid: number | null;
  address: string;
  name: string;
  cvr?: string;
  website?: string;
  note?: string;
}): void {
  getDb()
    .prepare(
      "INSERT INTO submission (planid, x, y, address, name, cvr, website, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      input.planid,
      input.point.x,
      input.point.y,
      input.address,
      input.name,
      input.cvr || null,
      input.website || null,
      input.note || null,
    );
}
