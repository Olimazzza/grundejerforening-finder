import { wgs84ToUtm, type Utm } from "./geo";

export type AddressHit = {
  id: string;
  label: string;
  postnummer?: string;
  point: Utm;
  source: "gsearch" | "nominatim";
};

const GSEARCH = "https://api.dataforsyningen.dk/rest/gsearch/v2.0/husnummer";

type GsearchHusnummer = {
  id: string;
  visningstekst: string;
  postnummer: string;
  geometri: { type: "MultiPoint"; coordinates: [number, number][] };
};

/**
 * Address search. Uses GSearch (official DAR data, the successor of DAWA) when a
 * Dataforsyningen token is configured; otherwise falls back to OpenStreetMap Nominatim
 * so the prototype works without any keys. Nominatim's usage policy forbids
 * per-keystroke autocomplete, so the UI only calls it on submit.
 */
export async function searchAddresses(q: string, limit = 8): Promise<AddressHit[]> {
  const token = process.env.DATAFORSYNINGEN_TOKEN;
  return token ? searchGsearch(q, limit, token) : searchNominatim(q, limit);
}

export function hasAutocomplete(): boolean {
  return Boolean(process.env.DATAFORSYNINGEN_TOKEN);
}

async function searchGsearch(q: string, limit: number, token: string): Promise<AddressHit[]> {
  const url = `${GSEARCH}?q=${encodeURIComponent(q)}&limit=${limit}&token=${token}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`GSearch ${res.status}`);
  const rows = (await res.json()) as GsearchHusnummer[];
  return rows.flatMap((r) => {
    const c = r.geometri?.coordinates?.[0];
    if (!c) return [];
    // GSearch answers in EPSG:25832 by default; guard in case lon/lat ever comes back.
    const point = c[0] > 1000 ? { x: c[0], y: c[1] } : wgs84ToUtm(c[0], c[1]);
    return [{ id: r.id, label: r.visningstekst, postnummer: r.postnummer, point, source: "gsearch" as const }];
  });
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
