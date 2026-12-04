"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { AddressHit, StreetHit } from "@/lib/address";
import type { LookupResult, PlanResult } from "@/lib/lookup";
import type { Evidence, Tier, Verdict } from "@/lib/verdict";

type Props = { autocomplete: boolean; cvrEnabled: boolean };

export default function Finder({ autocomplete, cvrEnabled }: Props) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<AddressHit[]>([]);
  const [streets, setStreets] = useState<StreetHit[]>([]);
  const [selected, setSelected] = useState<AddressHit | null>(null);
  const [result, setResult] = useState<LookupResult | null>(null);
  const [loading, setLoading] = useState<"search" | "lookup" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  const input = useRef<HTMLInputElement>(null);
  // Answers can arrive out of order while typing; only the newest search may update the list.
  const searchSeq = useRef(0);
  // Cursor position to apply once the input shows the new value (set by chooseStreet).
  const pendingCursor = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = input.current;
    if (pendingCursor.current === null || !el) return;
    el.focus();
    el.setSelectionRange(pendingCursor.current, pendingCursor.current);
    pendingCursor.current = null;
  }, [query]);

  function clearSuggestions() {
    searchSeq.current++;
    setHits([]);
    setStreets([]);
  }

  async function search(q: string) {
    const seq = ++searchSeq.current;
    setLoading("search");
    setError(null);
    try {
      const res = await fetch(`/api/address?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (seq !== searchSeq.current) return;
      if (!res.ok) throw new Error(data.error);
      setHits(data.hits);
      setStreets(data.streets ?? []);
      if (!data.hits.length && !data.streets?.length) setError("Ingen adresser fundet.");
    } catch (e) {
      if (seq === searchSeq.current) setError(`Adressesøgning fejlede: ${(e as Error).message}`);
    } finally {
      if (seq === searchSeq.current) setLoading(null);
    }
  }

  // Live suggestions only with Bifrost; Nominatim's policy forbids per-keystroke requests.
  function onType(q: string) {
    setQuery(q);
    if (!autocomplete) return;
    clearTimeout(debounce.current);
    if (q.trim().length < 3) return clearSuggestions();
    debounce.current = setTimeout(() => search(q), 250);
  }

  // Picking a street fills in "Lærkevej , 7760 Hurup Thy" with the cursor after the street
  // name, so typing the number gives "Lærkevej 5 , 7760 Hurup Thy" — which Bifrost resolves.
  function chooseStreet(s: StreetHit) {
    clearTimeout(debounce.current);
    clearSuggestions();
    setLoading(null);
    pendingCursor.current = s.street.length + 1;
    setQuery(`${s.street} , ${s.postnummer} ${s.by}`);
  }

  async function choose(hit: AddressHit) {
    clearTimeout(debounce.current);
    setQuery(hit.label);
    clearSuggestions();
    setSelected(hit);
    setResult(null);
    setError(null);
    setLoading("lookup");
    try {
      const p = new URLSearchParams({ x: String(hit.point.x), y: String(hit.point.y) });
      if (hit.postnummer) p.set("postnummer", hit.postnummer);
      const res = await fetch(`/api/lookup?${p}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setResult(data);
    } catch (e) {
      setError(`Opslag fejlede: ${(e as Error).message}`);
    } finally {
      setLoading(null);
    }
  }

  return (
    <div>
      <form
        className="relative"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim().length >= 3) search(query);
        }}
      >
        <label htmlFor="q" className="sr-only">
          Adresse
        </label>
        <div className="flex gap-2">
          <input
            ref={input}
            id="q"
            value={query}
            onChange={(e) => onType(e.target.value)}
            placeholder="F.eks. Møllevangsvej 12, 3300 Frederiksværk"
            autoComplete="off"
            className="w-full rounded-lg border border-zinc-300 bg-white px-4 py-3 text-base shadow-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 dark:border-zinc-700 dark:bg-zinc-900"
          />
          <button
            type="submit"
            className="shrink-0 rounded-lg bg-emerald-700 px-5 py-3 font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
            disabled={loading !== null}
          >
            Søg
          </button>
        </div>
        {(hits.length > 0 || streets.length > 0) && (
          <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
            {hits.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => choose(h)}
                  className="block w-full px-4 py-2.5 text-left text-sm hover:bg-emerald-50 dark:hover:bg-zinc-800"
                >
                  {h.label}
                </button>
              </li>
            ))}
            {streets.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()} // keep focus in the input
                  onClick={() => chooseStreet(s)}
                  className="flex w-full items-baseline justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-emerald-50 dark:hover:bg-zinc-800"
                >
                  <span>{s.label}</span>
                  <span className="shrink-0 text-xs text-zinc-500">vælg vej, skriv nummer</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </form>

      {!autocomplete && (
        <p className="mt-2 text-xs text-zinc-500">
          Tryk Søg og vælg adressen. (Tilføj en API-nøgle til Bifrost fra Dataforsyningen for live-forslag mens du skriver.)
        </p>
      )}

      {error && <p className="mt-6 rounded-lg bg-red-50 p-4 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}

      {loading === "lookup" && (
        <p className="mt-8 animate-pulse text-zinc-500">Slår lokalplan op og læser plandokumentet…</p>
      )}

      {result && selected && <Results result={result} address={selected} cvrEnabled={cvrEnabled} />}
    </div>
  );
}

function Results({ result, address, cvrEnabled }: { result: LookupResult; address: AddressHit; cvrEnabled: boolean }) {
  const { plans, cvr, submissions, verdict } = result;

  return (
    <div className="mt-8 space-y-6">
      <VerdictCard verdict={verdict} />

      {submissions.length > 0 && (
        <Section title="Indberettet af brugere">
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {submissions.map((s) => (
              <li key={s.id} className="py-3 text-sm">
                <p className="font-medium">{s.name}</p>
                <p className="text-zinc-500">
                  {[s.cvr && `CVR ${s.cvr}`, s.address].filter(Boolean).join(" · ")}
                </p>
                {s.website && (
                  <a className="text-emerald-700 underline dark:text-emerald-400" href={s.website} target="_blank" rel="noreferrer nofollow">
                    {s.website}
                  </a>
                )}
                {s.note && <p className="mt-1 text-zinc-600 dark:text-zinc-400">{s.note}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={`Lokalplaner (${plans.length})`}>
        {plans.length === 0 ? (
          <p className="text-sm text-zinc-500">
            Ingen vedtaget lokalplan dækker adressen. Ældre områder kan være reguleret af byplanvedtægter eller
            tinglyste deklarationer i stedet.
          </p>
        ) : (
          <ul className="space-y-4">
            {plans.map((p) => (
              <PlanItem key={p.planid} plan={p} />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Foreninger i CVR">
        {!cvrEnabled ? (
          <p className="text-sm text-zinc-500">
            CVR-søgning er ikke slået til. Kræver gratis system-til-system-adgang fra Erhvervsstyrelsen (sæt{" "}
            <code>CVR_USER</code>/<code>CVR_PASSWORD</code>).
          </p>
        ) : cvr.error ? (
          <p className="text-sm text-red-700">CVR-opslag fejlede: {cvr.error}</p>
        ) : cvr.candidates.length === 0 ? (
          <p className="text-sm text-zinc-500">Ingen grundejerforeninger/vejlaug fundet i postnummeret.</p>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {cvr.candidates.map((c) => (
              <li key={c.cvr} className="flex items-start justify-between gap-4 py-3 text-sm">
                <div>
                  <p className="font-medium">{c.name}</p>
                  <p className="text-zinc-500">
                    CVR {c.cvr} · {c.address}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-zinc-500">
                  {c.insidePlan ? "I lokalplanområdet" : c.distanceM != null ? `${(c.distanceM / 1000).toFixed(1)} km væk` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <SubmitForm address={address} planid={plans[0]?.planid ?? null} />
    </div>
  );
}

const DUTY_TEXT: Record<Verdict["duty"]["value"], string> = {
  påkrævet: "Lokalplanen kræver medlemskab af en grundejerforening.",
  "ikke fundet": "Lokalplanen nævner ikke medlemspligt. Der kan stadig være pligt via en tinglyst deklaration.",
  ukendt: "Kan ikke afgøres automatisk: ingen lokalplan dækker adressen, eller planen kunne ikke læses.",
};

const TIER: Record<Tier, { label: string; help: string; tone: string }> = {
  A: {
    label: "Grad A · to kilder er enige",
    help: "To uafhængige kilder peger på samme forening. Bekræft alligevel med foreningen før salgsopstillingen.",
    tone: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100",
  },
  B: {
    label: "Grad B · én stærk kilde",
    help: "Én kilde peger på foreningen. Tjek navnet i den tinglyste deklaration eller hos foreningen.",
    tone: "bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100",
  },
  C: {
    label: "Grad C · kun et hint",
    help: "Svage spor, f.eks. en forening i samme postnummer. Brug det som udgangspunkt for at spørge, ikke som svar.",
    tone: "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100",
  },
  D: {
    label: "Grad D · ukendt",
    help: "Ingen kandidat fundet. Slå ejendommen op på tinglysning.dk og se servitutterne.",
    tone: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  },
};

function VerdictCard({ verdict }: { verdict: Verdict }) {
  const { duty, identity } = verdict;
  const tier = TIER[identity.tier];
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <h2 className="text-sm font-medium uppercase tracking-wider text-zinc-500">Medlemspligt</h2>
          <p className="mt-2 text-lg font-medium">{duty.value === "påkrævet" ? "Ja" : duty.value === "ikke fundet" ? "Ikke fundet" : "Ukendt"}</p>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{DUTY_TEXT[duty.value]}</p>
          <EvidenceList items={duty.evidence} />
        </div>

        <div>
          <h2 className="text-sm font-medium uppercase tracking-wider text-zinc-500">Forening</h2>
          <p className="mt-2 text-lg font-medium">{identity.name ?? "Ikke fundet"}</p>
          <span className={`mt-1 inline-block rounded px-2 py-0.5 text-xs font-medium ${tier.tone}`}>{tier.label}</span>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
            {identity.ambiguous && "Flere foreninger står lige stærkt, så graden er sat ned. "}
            {tier.help}
          </p>
          <EvidenceList items={identity.evidence} />
          {identity.others.length > 0 && (
            <p className="mt-2 text-xs text-zinc-500">Andre kandidater: {identity.others.join(", ")}</p>
          )}
        </div>
      </div>

      {duty.deklaration && (
        <p className="mt-5 text-sm text-zinc-600 dark:text-zinc-400">
          Lokalplanen henviser til en tinglyst deklaration om foreningen. Navnet står typisk i servitutten. Søg
          ejendommen frem på{" "}
          <a className="text-emerald-700 underline dark:text-emerald-400" href="https://www.tinglysning.dk" target="_blank" rel="noreferrer">
            tinglysning.dk
          </a>
          .
        </p>
      )}
      <p className="mt-5 border-t border-zinc-200 pt-3 text-xs text-zinc-500 dark:border-zinc-800">
        Vejledende opslag baseret på offentlige data. Ikke juridisk rådgivning. Bekræft altid oplysningerne med foreningen
        eller den tinglyste deklaration, før de bruges i en salgsopstilling.
      </p>
    </section>
  );
}

function EvidenceList({ items }: { items: Evidence[] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-3 space-y-2 text-sm">
      {items.map((e, i) => (
        <li key={i} className="rounded bg-zinc-50 p-2 dark:bg-zinc-800">
          {e.url ? (
            <a className="text-emerald-700 underline dark:text-emerald-400" href={e.url} target="_blank" rel="noreferrer">
              {e.label}
            </a>
          ) : (
            <span>{e.label}</span>
          )}
          {e.snippet && <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">…{highlight(e.snippet)}…</p>}
        </li>
      ))}
    </ul>
  );
}

function PlanItem({ plan }: { plan: PlanResult }) {
  const a = plan.analysis;
  return (
    <li className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          {plan.plannr} — {plan.plannavn}
        </p>
        <p className="text-xs text-zinc-500">
          {plan.kommunenavn}
          {plan.vedtaget && ` · vedtaget ${plan.vedtaget}`}
        </p>
      </div>
      {a && (
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          <Flag on={a.membershipRequired}>Medlemspligt</Flag>
          <Flag on={a.mentionsExisting}>Eksisterende forening nævnt</Flag>
          <Flag on={a.mentionsDeklaration}>Tinglyst deklaration nævnt</Flag>
        </div>
      )}
      {plan.analysisError && <p className="mt-2 text-xs text-red-700">Kunne ikke læse PDF: {plan.analysisError}</p>}
      {!a && !plan.analysisError && plan.doklink && <p className="mt-2 text-xs text-zinc-500">Ikke analyseret (ældre plan).</p>}
      {a && a.snippets.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-zinc-600 dark:text-zinc-400">Uddrag fra planen ({a.snippets.length})</summary>
          <ul className="mt-2 space-y-2">
            {a.snippets.map((s, i) => (
              <li key={i} className="rounded bg-zinc-50 p-3 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                …{highlight(s)}…
              </li>
            ))}
          </ul>
        </details>
      )}
      {plan.doklink && (
        <a className="mt-3 inline-block text-sm text-emerald-700 underline dark:text-emerald-400" href={plan.doklink} target="_blank" rel="noreferrer">
          Åbn lokalplan (PDF)
        </a>
      )}
    </li>
  );
}

function highlight(text: string) {
  const parts = text.split(/(grundejerforening\w*|vejla[uv]\w*|ejerlaug\w*|medlemspligt|medlem\w*)/gi);
  return parts.map((p, i) => (i % 2 ? <mark key={i} className="bg-amber-200/70 dark:bg-amber-500/30 dark:text-inherit">{p}</mark> : p));
}

function SubmitForm({ address, planid }: { address: AddressHit; planid: number | null }) {
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(form: FormData) {
    setState("sending");
    setError(null);
    const res = await fetch("/api/submissions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...Object.fromEntries(form), x: address.point.x, y: address.point.y, planid, address: address.label }),
    });
    if (res.ok) return setState("done");
    setError((await res.json()).error ?? "Noget gik galt");
    setState("idle");
  }

  if (state === "done") {
    return <Section title="Tak!"><p className="text-sm">Din indberetning er gemt og vises for naboadresser.</p></Section>;
  }

  return (
    <Section title="Kender du foreningen?">
      <form action={submit} className="grid gap-3 sm:grid-cols-2">
        <Input name="name" label="Foreningens navn" required className="sm:col-span-2" />
        <Input name="cvr" label="CVR (valgfri)" inputMode="numeric" pattern="\d{8}" />
        <Input name="website" label="Hjemmeside (valgfri)" type="url" placeholder="https://" />
        <Input name="note" label="Bemærkning (valgfri)" className="sm:col-span-2" />
        {error && <p className="text-sm text-red-700 sm:col-span-2">{error}</p>}
        <button
          disabled={state === "sending"}
          className="rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-60 sm:col-span-2 sm:justify-self-start dark:bg-zinc-100 dark:text-zinc-900"
        >
          Indberet forening
        </button>
      </form>
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-sm font-medium uppercase tracking-wider text-zinc-500">{title}</h2>
      {children}
    </section>
  );
}

function Flag({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span
      className={`rounded px-2 py-0.5 ${
        on ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100" : "bg-zinc-100 text-zinc-400 line-through dark:bg-zinc-800"
      }`}
    >
      {children}
    </span>
  );
}

function Input({ label, className, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className={`block text-sm ${className ?? ""}`}>
      <span className="text-zinc-600 dark:text-zinc-400">{label}</span>
      <input
        {...props}
        className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 outline-none focus:border-emerald-600 dark:border-zinc-700 dark:bg-zinc-900"
      />
    </label>
  );
}
