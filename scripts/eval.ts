// Runs every address in data/facit.csv through the running app and scores the answer card.
//
//   npm run dev            (in another terminal)
//   npm run eval           (or: node scripts/eval.ts [path/to/facit.csv])
//
// Against the Render deployment:
//   EVAL_BASE_URL=https://<app>.onrender.com EVAL_PASSWORD=<APP_PASSWORD> npm run eval
//
// Goes through the real HTTP API, so it measures exactly what a user would see. Sequential on
// purpose: Plandata can take 20–30 s per lookup and Nominatim allows 1 request per second.
// Per-row results are written to data/eval/<timestamp>.json for digging into the misses.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GATE_A, GATE_A_MIN_N, identityOutcome, isVerified, parseFacit, score, type FacitRow } from "../src/lib/eval.ts";
import type { AddressHit } from "../src/lib/address.ts";
import type { LookupResult } from "../src/lib/lookup.ts";
import type { Verdict } from "../src/lib/verdict.ts";

const BASE = process.env.EVAL_BASE_URL ?? "http://127.0.0.1:3000";
const file = process.argv[2] ?? path.join("data", "facit.csv");
// Set when measuring against a password-protected deployment (APP_PASSWORD on Render).
const headers: Record<string, string> = process.env.EVAL_PASSWORD
  ? { Authorization: `Basic ${Buffer.from(`eval:${process.env.EVAL_PASSWORD}`).toString("base64")}` }
  : {};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(90_000) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

async function run(row: FacitRow): Promise<{ verdict: Verdict; matched: string } | { error: string }> {
  try {
    const { hits } = await getJson<{ hits: AddressHit[] }>(`${BASE}/api/address?q=${encodeURIComponent(row.adresse)}`);
    const hit = hits[0];
    if (!hit) return { error: "adresse ikke fundet" };
    // Bifrost always returns a best guess, e.g. "Engvej 2, 3600" for a non-existent "Engvej 10, 3300".
    // Measuring on a different address would silently corrupt the score, so require a sure match.
    if (hit.source === "bifrost" && hit.confidence !== "A") {
      return { error: `adressen findes ikke præcist (bedste bud: ${hit.label})` };
    }
    const p = new URLSearchParams({ x: String(hit.point.x), y: String(hit.point.y) });
    if (hit.postnummer) p.set("postnummer", hit.postnummer);
    const result = await getJson<LookupResult>(`${BASE}/api/lookup?${p}`);
    return { verdict: result.verdict, matched: hit.label };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const pct = (x: number) => `${(x * 100).toFixed(0)} %`;

const all = parseFacit(readFileSync(file, "utf8"));
const rows = all.filter(isVerified);
if (!rows.length) {
  console.error(`${file} har ingen udfyldte rækker endnu (${all.length} venter på pligt/navn). Se docs/plan-a.md.`);
  process.exit(1);
}
const pending = all.length - rows.length;
console.log(`Kører ${rows.length} adresser mod ${BASE}${pending ? ` (${pending} ikke udfyldt endnu, springes over)` : ""} …\n`);

const scored: { row: FacitRow; verdict: Verdict }[] = [];
const log: unknown[] = [];
for (const row of rows) {
  const r = await run(row);
  if ("error" in r) {
    console.log(`  ${row.id.padEnd(4)} FEJL       ${row.adresse} — ${r.error}`);
    log.push({ row, error: r.error });
  } else {
    const outcome = identityOutcome(row, r.verdict);
    const { tier, name } = r.verdict.identity;
    console.log(`  ${row.id.padEnd(4)} ${tier} ${outcome.padEnd(10)} ${row.adresse} → ${name ?? "—"} (pligt: ${r.verdict.duty.value})`);
    scored.push({ row, verdict: r.verdict });
    log.push({ row, matchedAddress: r.matched, outcome, verdict: r.verdict });
  }
  await new Promise((ok) => setTimeout(ok, 1100)); // Nominatim politeness
}

const report = score(scored);
const { duty, tiers } = report;
console.log(`
Resultat (${report.rows} af ${rows.length} adresser kørt)

Pligt        ${duty.correct}/${duty.answered} rigtige  ·  ${duty.falseRequired} gange "påkrævet" hvor der ingen pligt er
Navn grad A  ${tiers.A.correct}/${tiers.A.n} rigtige (${pct(tiers.A.precision)}, mindst ${pct(tiers.A.lowerBound)} med 95 % sikkerhed)
Navn grad B  ${tiers.B.correct}/${tiers.B.n} rigtige (${pct(tiers.B.precision)})
Navn grad C  ${tiers.C.correct}/${tiers.C.n} rigtige (${pct(tiers.C.precision)})
Fundet (A+B) ${pct(report.recallAB)} af adresserne med en kendt forening
Sikre, men forkerte svar (A+B): ${report.confidentWrong}

Krav for grad A (≥ ${pct(GATE_A)} på mindst ${GATE_A_MIN_N} svar): ${report.gateA ? "OPFYLDT" : "ikke opfyldt"}
`);

const outDir = path.join("data", "eval");
mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(out, JSON.stringify({ report, rows: log }, null, 2));
console.log(`Detaljer: ${out}`);
