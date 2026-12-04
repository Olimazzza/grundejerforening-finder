import { wgs84ToUtm, type Utm } from "./geo";

export type AddressHit = {
  id: string;
  label: string;
  postnummer?: string;
  point: Utm;
  source: "bifrost" | "nominatim";
  /** Bifrost only: "A" = the input clearly names this address; "B"/"C" = a best guess. */
  confidence?: "A" | "B" | "C";
};

/** A street suggestion while typing: picking it fills in the street and postcode, so only the number is left. */
export type StreetHit = {
  id: string;
  label: string;
  street: string;
  postnummer: string;
  by: string;
};

// Bifrost replaced GSearch when it closed on 2026-11-26. POST-only JSON API; coordinates are
// always EPSG:25832. Docs: https://docs.dataforsyningen.dk/bifrost
const BIFROST = "https://bifrost.dataforsyningen.dk/resolve";

type BifrostMatch = {
  ref: { kind: string; id: string };
  result: string;
  components?: { street?: string; postcodes?: { postcode: string; city: string }[] };
  point: { type: "Point"; coordinates: [number, number] } | null;
  meta?: { confidence?: "A" | "B" | "C" };
};

/**
 * Address search. Uses Bifrost (official DAR data) when a Dataforsyningen API key for
 * Bifrost is configured; otherwise falls back to OpenStreetMap Nominatim so the prototype
 * works without any keys. Nominatim's usage policy forbids per-keystroke autocomplete,
 * so the UI only calls it on submit.
 */
export async function searchAddresses(q: string, limit = 8): Promise<AddressHit[]> {
  return (await suggest(q, limit)).hits;
}

/** Addresses plus, with Bifrost, matching streets for a half-typed input like "Lærkev". */
export async function suggest(q: string, limit = 8): Promise<{ hits: AddressHit[]; streets: StreetHit[] }> {
  const token = bifrostToken();
  if (!token) return { hits: await searchNominatim(q, limit), streets: [] };
  try {
    return await searchBifrost(q, limit, token);
  } catch (e) {
    if (!(e instanceof BifrostAuthError)) throw e;
    // A rejected key should not take address search down: switch to Nominatim for the rest
    // of this process and turn off live suggestions (Nominatim forbids per-keystroke use).
    console.warn(`Bifrost afviste API-nøglen (${e.status}). Bruger Nominatim indtil nøglen er rettet.`);
    keyRejected = true;
    return { hits: await searchNominatim(q, limit), streets: [] };
  }
}

let keyRejected = false;

function bifrostToken(): string | undefined {
  return keyRejected ? undefined : process.env.DATAFORSYNINGEN_TOKEN?.trim() || undefined;
}

export function hasAutocomplete(): boolean {
  return Boolean(bifrostToken());
}

class BifrostAuthError extends Error {
  constructor(readonly status: number) {
    super(`Bifrost ${status}`);
  }
}

async function searchBifrost(
  q: string,
  limit: number,
  token: string,
): Promise<{ hits: AddressHit[]; streets: StreetHit[] }> {
  const res = await fetch(BIFROST, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ input: q.slice(0, 256), limit: Math.min(limit, 20) }),
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 401 || res.status === 403) throw new BifrostAuthError(res.status);
  if (!res.ok) throw new Error(`Bifrost ${res.status}`);
  const { matches } = (await res.json()) as { matches: BifrostMatch[] };

  const hits: AddressHit[] = [];
  const streets: StreetHit[] = [];
  for (const m of matches) {
    const pc = m.components?.postcodes?.[0];
    // entrance = husnummer, unit = with floor/door. Both have a point to look up.
    if ((m.ref.kind === "entrance" || m.ref.kind === "unit") && m.point) {
      const [x, y] = m.point.coordinates;
      hits.push({
        id: `bifrost:${m.ref.id}`,
        label: m.result,
        postnummer: pc?.postcode,
        point: { x, y },
        source: "bifrost",
        confidence: m.meta?.confidence,
      });
    } else if (m.ref.kind === "street" && m.components?.street && pc) {
      streets.push({ id: `bifrost:${m.ref.id}`, label: m.result, street: m.components.street, postnummer: pc.postcode, by: pc.city });
    }
  }
  return { hits, streets };
}

type NominatimHit = {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
  address?: { postcode?: string };
};

async function searchNominatim(q: string, limit: number): Promise<AddressHit[]> {
  const url =
    `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=dk` +
    `&limit=${limit}&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "grundejerforening-finder/0.1 (prototype)" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const rows = (await res.json()) as NominatimHit[];
  return rows.map((r) => ({
    id: `osm:${r.place_id}`,
    label: r.display_name.replace(/, Danmark$/, ""),
    postnummer: r.address?.postcode,
    point: wgs84ToUtm(Number(r.lon), Number(r.lat)),
    source: "nominatim" as const,
  }));
}
