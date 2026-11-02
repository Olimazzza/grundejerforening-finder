import { hasAutocomplete } from "@/lib/address";
import { cvrConfigured } from "@/lib/cvr";
import { connection } from "next/server";
import { Suspense } from "react";
import Finder from "./finder";

// Feature flags come from env vars, so read them per request rather than at build time.
async function ConfiguredFinder() {
  await connection();
  return <Finder autocomplete={hasAutocomplete()} cvrEnabled={cvrConfigured()} />;
}

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:py-16">
      <header className="mb-8">
        <p className="text-sm font-medium uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
          Prototype
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">Find grundejerforening</h1>
        <p className="mt-3 text-zinc-600 dark:text-zinc-400">
          Indtast en adresse. Vi slår lokalplanen op, leder efter krav om medlemspligt og viser mulige foreninger.
        </p>
      </header>
      <Suspense fallback={<div className="h-12 rounded-lg bg-zinc-100 dark:bg-zinc-900" />}>
        <ConfiguredFinder />
      </Suspense>
      <footer className="mt-16 border-t border-zinc-200 pt-6 text-xs text-zinc-500 dark:border-zinc-800">
        Data: Plandata.dk, Dataforsyningen/DAR, OpenStreetMap, CVR. Resultaterne er vejledende — tjek altid
        lokalplan og tinglyste servitutter.
      </footer>
    </main>
  );
}
