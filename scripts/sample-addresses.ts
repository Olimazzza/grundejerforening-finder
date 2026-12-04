// Picks candidate addresses for the facit set in one or more postcodes and appends them to
// data/facit.csv with pligt/navn empty, ready to be verified by hand.
//
//   node scripts/sample-addresses.ts 8230 8362            (25 per postcode)
//   node scripts/sample-addresses.ts 8230 --antal 40
//
// Needs no keys: addresses come from OpenStreetMap (Danish addresses there are imported from
// DAR), lokalplaner from Plandata. The plan text is read only to spread the sample over plans
// that do and do not mention an association; the tool's answer is never written to the file,
// so the facit is still found independently. Downloads are cached in data/cache/.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { wgs84ToUtm, type Utm } from "../src/lib/geo.ts";
import { analyzeLokalplanText, ANALYSIS_VERSION, type GfAnalysis } from "../src/lib/lokalplan-text.ts";
import { parseFacit } from "../src/lib/eval.ts";

const FACIT = path.join("data", "facit.csv");
const CACHE = path.join("data", "cache");
mkdirSync(CACHE, { recursive: true });

const args = process.argv.slice(2);
const antalIdx = args.indexOf("--antal");
const perPostcode = antalIdx >= 0 ? Number(args[antalIdx + 1]) : 25;
const postcodes = args.filter((a, i) => /^\d{4}$/.test(a) && !(antalIdx >= 0 && i === antalIdx + 1));
if (!postcodes.length) {
  console.error("Brug: node scripts/sample-addresses.ts <postnummer> [<postnummer> …] [--antal 25]");
  process.exit(1);
}

// --- small helpers -------------------------------------------------------------------------

async function cached<T>(name: string, load: () => Promise<T>): Promise<T> {
  const file = path.join(CACHE, name);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as T;
  const value = await load();
  writeFileSync(file, JSON.stringify(value));
  return value;
}

// Deterministic shuffle, so a rerun picks the same addresses.
function shuffled<T>(items: T[], seed: number): T[] {
  const a = [...items];
  let s = seed;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

type Ring = [number, number][];
type MultiPolygon = Ring[][];

function containsPoint(mp: MultiPolygon, { x, y }: Utm): boolean {
  const inRing = (ring: Ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  return mp.some(([outer, ...holes]) => outer && inRing(outer) && !holes.some(inRing));
}

// --- data sources ----------------------------------------------------------------------------

type Address = { street: string; number: string; postcode: string; city: string; point: Utm };

async function addressesIn(postcode: string): Promise<Address[]> {
  type El = { lat?: number; lon?: number; center?: { lat: number; lon: number }; tags: Record<string, string> };
  const els = await cached(`osm-${postcode}.json`, async () => {
    const q = `[out:json][timeout:120];area["ISO3166-1"="DK"][admin_level=2]->.dk;nwr["addr:postcode"="${postcode}"]["addr:housenumber"](area.dk);out center;`;
    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      body: `data=${encodeURIComponent(q)}`,
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "grundejerforening-finder/0.1 (prototype)" },
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) throw new Error(`Overpass ${res.status}`);
    return ((await res.json()) as { elements: El[] }).elements;
  });
  return els.flatMap((e) => {
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    const t = e.tags;
    if (lat == null || lon == null || !t["addr:street"]) return [];
    return [{ street: t["addr:street"], number: t["addr:housenumber"], postcode, city: t["addr:city"] ?? "", point: wgs84ToUtm(lon, lat) }];
  });
}

type Plan = { planid: number; plannr: string; plannavn: string; year: number | null; doklink: string | null; geometry: MultiPolygon };

async function plansInBox(postcode: string, pts: Utm[]): Promise<Plan[]> {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  type F = { geometry: { coordinates: MultiPolygon } | null; properties: { planid: number; plannr: string; plannavn: string; datovedt: number | null; doklink: string | null } };
  const features = await cached(`plans-${postcode}.json`, async () => {
    const params = new URLSearchParams({
      service: "WFS", version: "2.0.0", request: "GetFeature", typeNames: "pdk:theme_pdk_lokalplan_vedtaget",
      outputFormat: "application/json", srsName: "EPSG:25832", count: "2000",
      propertyName: "planid,plannr,plannavn,datovedt,doklink,geometri",
      CQL_FILTER: `BBOX(geometri,${Math.min(...xs)},${Math.min(...ys)},${Math.max(...xs)},${Math.max(...ys)})`,
    });
    const res = await fetch(`https://geoserver.plandata.dk/geoserver/wfs?${params}`, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`Plandata ${res.status}`);
    return ((await res.json()) as { features: F[] }).features;
  });
  return features.map(({ geometry, properties: p }) => ({
    planid: p.planid, plannr: p.plannr, plannavn: p.plannavn, doklink: p.doklink,
    year: p.datovedt ? Math.floor(p.datovedt / 10000) : null,
    geometry: geometry?.coordinates ?? [],
  }));
}

const analyses: Record<string, GfAnalysis | { error: string }> = existsSync(path.join(CACHE, "analyses.json"))
  ? JSON.parse(readFileSync(path.join(CACHE, "analyses.json"), "utf8"))
  : {};

async function analyze(doklink: string): Promise<GfAnalysis | null> {
  const key = `v${ANALYSIS_VERSION}:${doklink}`;
  if (!(key in analyses)) {
    try {
      const res = await fetch(doklink, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`PDF ${res.status}`);
      const pdf = await getDocumentProxy(new Uint8Array(await res.arrayBuffer()));
      const { text, totalPages } = await extractText(pdf, { mergePages: true });
      analyses[key] = analyzeLokalplanText(text, totalPages);
    } catch (e) {
      analyses[key] = { error: (e as Error).message };
    }
    writeFileSync(path.join(CACHE, "analyses.json"), JSON.stringify(analyses));
  }
  const a = analyses[key];
  return "error" in a ? null : a;
}

// --- sampling --------------------------------------------------------------------------------

type Group = "nævner forening" | "nævner ikke" | "ulæselig plan" | "ingen lokalplan";
type Candidate = Address & { plans: Plan[]; group: Group };

const period = (year: number | null) =>
  year == null ? "ingen plan" : year < 1977 ? "før 1977" : year <= 2000 ? "1977-2000" : "efter 2000";

const existing = existsSync(FACIT) ? parseFacit(readFileSync(FACIT, "utf8")) : [];
const known = new Set(existing.map((r) => r.adresse.toLowerCase()));
let nextId = existing.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
const newLines: string[] = [];

for (const postcode of postcodes) {
  console.log(`\n${postcode}: henter adresser fra OpenStreetMap …`);
  const addresses = await addressesIn(postcode);
  const plans = await plansInBox(postcode, addresses.map((a) => a.point));
  console.log(`  ${addresses.length} adresser, ${plans.length} lokalplaner i området`);

  const withPlans = addresses.map((a) => ({
    ...a,
    plans: plans.filter((p) => containsPoint(p.geometry, a.point)).sort((p, q) => (q.year ?? 0) - (p.year ?? 0)),
  }));

  const used = [...new Set(withPlans.flatMap((a) => a.plans))].filter((p) => p.doklink);
  console.log(`  læser ${used.length} plan-PDF'er (gemmes i data/cache) …`);
  const byPlan = new Map<number, GfAnalysis | null>();
  for (let i = 0; i < used.length; i += 4) {
    await Promise.all(used.slice(i, i + 4).map(async (p) => byPlan.set(p.planid, await analyze(p.doklink!))));
  }

  const candidates: Candidate[] = withPlans.map((a) => {
    if (!a.plans.length) return { ...a, group: "ingen lokalplan" };
    const results = a.plans.map((p) => byPlan.get(p.planid) ?? null);
    if (results.some((r) => r && (r.membershipRequired || r.snippets.length))) return { ...a, group: "nævner forening" };
    if (results.every((r) => r?.readable)) return { ...a, group: "nævner ikke" };
    return { ...a, group: "ulæselig plan" };
  });

  const counts = Object.fromEntries((["nævner forening", "nævner ikke", "ulæselig plan", "ingen lokalplan"] as Group[]).map((g) => [g, candidates.filter((c) => c.group === g).length]));
  console.log(`  fordeling af alle adresser: ${JSON.stringify(counts)}`);

  // Aim for 40% / 30% / 30% across the main groups; unreadable plans fill in if they exist.
  const targets: [Group, number][] = [
    ["nævner forening", Math.round(perPostcode * 0.4)],
    ["nævner ikke", Math.round(perPostcode * 0.3)],
    ["ingen lokalplan", Math.round(perPostcode * 0.2)],
    ["ulæselig plan", perPostcode],
  ];
  const picked: Candidate[] = [];
  const perPlan = new Map<number, number>();
  const streets = new Set<string>();
  const take = (c: Candidate) => {
    const planId = c.plans[0]?.planid ?? -1;
    if (streets.has(c.street) || (planId >= 0 && (perPlan.get(planId) ?? 0) >= 2)) return false;
    if (known.has(`${c.street} ${c.number}, ${c.postcode} ${c.city}`.toLowerCase())) return false;
    picked.push(c);
    streets.add(c.street);
    if (planId >= 0) perPlan.set(planId, (perPlan.get(planId) ?? 0) + 1);
    return true;
  };
  const pool = shuffled(candidates, Number(postcode));
  for (const [group, n] of targets) {
    let got = 0;
    for (const c of pool) {
      if (picked.length >= perPostcode || got >= n) break;
      if (c.group === group && take(c)) got++;
    }
  }
  // Top up from any group if some group was short.
  for (const c of pool) {
    if (picked.length >= perPostcode) break;
    if (!picked.includes(c)) take(c);
  }

  for (const c of picked) {
    const plan = c.plans[0];
    // Plandata names look like "02;" + " - Hørning Brunhøj"; tidy them and keep ";" out of the CSV.
    const name = `${plan?.plannr ?? ""} ${plan?.plannavn ?? ""}`.replace(/[;,]/g, " ").replace(/\s+-\s+/g, " – ").replace(/\s+/g, " ").trim();
    const note = plan ? `Lokalplan ${name}${plan.year ? ` (${plan.year})` : ""}` : "ingen lokalplan";
    const adresse = `${c.street} ${c.number}, ${c.postcode} ${c.city}`;
    newLines.push([nextId++, adresse, "", "", "", "", "", "", "by", period(plan?.year ?? null), note].join(";"));
  }
  const fordeling = Object.fromEntries((["nævner forening", "nævner ikke", "ulæselig plan", "ingen lokalplan"] as Group[]).map((g) => [g, picked.filter((c) => c.group === g).length]));
  console.log(`  valgt ${picked.length}: ${JSON.stringify(fordeling)}`);
}

if (newLines.length) {
  const current = existsSync(FACIT) ? readFileSync(FACIT, "utf8").replace(/\s*$/, "\n") : "";
  writeFileSync(FACIT, current + newLines.join("\n") + "\n");
}
console.log(`\n${newLines.length} nye rækker tilføjet til ${FACIT}. Udfyld pligt, navn, kilde og verificeret for hver.`);
