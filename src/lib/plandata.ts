import { extractText, getDocumentProxy } from "unpdf";
import { getDb } from "./db";
import type { Utm } from "./geo";
import { ANALYSIS_VERSION, analyzeLokalplanText, type GfAnalysis } from "./lokalplan-text";

const WFS = "https://geoserver.plandata.dk/geoserver/wfs";

type Ring = [number, number][];
export type MultiPolygon = Ring[][];

export type Lokalplan = {
  planid: number;
  plannr: string;
  plannavn: string;
  kommunenavn: string;
  vedtaget: string | null; // ISO date
  doklink: string | null;
  geometry: MultiPolygon;
};

type WfsFeature = {
  geometry: { type: "MultiPolygon"; coordinates: MultiPolygon } | null;
  properties: {
    planid: number;
    plannr: string;
    plannavn: string;
    kommunenavn: string;
    datovedt: number | null;
    doklink: string | null;
  };
};

function yyyymmddToIso(n: number | null): string | null {
  if (!n) return null;
  const s = String(n);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/** All adopted (vedtagne) lokalplaner covering the point, newest first. No API key needed. */
export async function lokalplanerAt({ x, y }: Utm): Promise<Lokalplan[]> {
  const params = new URLSearchParams({
    service: "WFS",
    version: "2.0.0",
    request: "GetFeature",
    typeNames: "pdk:theme_pdk_lokalplan_vedtaget",
    outputFormat: "application/json",
    srsName: "EPSG:25832",
    propertyName: "planid,plannr,plannavn,kommunenavn,datovedt,doklink,geometri",
    CQL_FILTER: `INTERSECTS(geometri,POINT(${x.toFixed(2)} ${y.toFixed(2)}))`,
  });
  // The GeoServer is usually fast but occasionally takes 20–30 s.
  const res = await fetch(`${WFS}?${params}`, { signal: AbortSignal.timeout(40000) });
  if (!res.ok) throw new Error(`Plandata WFS ${res.status}`);
  const data = (await res.json()) as { features: WfsFeature[] };
  return data.features
    .map((f) => ({
      planid: f.properties.planid,
      plannr: f.properties.plannr,
      plannavn: f.properties.plannavn,
      kommunenavn: f.properties.kommunenavn,
      vedtaget: yyyymmddToIso(f.properties.datovedt),
      doklink: f.properties.doklink,
      geometry: f.geometry?.coordinates ?? [],
    }))
    .sort((a, b) => (b.vedtaget ?? "").localeCompare(a.vedtaget ?? ""));
}

/** Download the plan PDF and look for grundejerforening provisions. Cached per document. */
export async function analyzePlanDocument(doklink: string): Promise<GfAnalysis> {
  const db = getDb();
  const key = `v${ANALYSIS_VERSION}:${doklink}`;
  const cached = db.prepare("SELECT result FROM pdf_analysis WHERE doklink = ?").get(key) as
    | { result: string }
    | undefined;
  if (cached) return JSON.parse(cached.result) as GfAnalysis;

  const res = await fetch(doklink, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`PDF ${res.status}`);
  const pdf = await getDocumentProxy(new Uint8Array(await res.arrayBuffer()));
  const { text } = await extractText(pdf, { mergePages: true });
  const result = analyzeLokalplanText(text);

  db.prepare("INSERT OR REPLACE INTO pdf_analysis (doklink, result) VALUES (?, ?)").run(key, JSON.stringify(result));
  return result;
}

/** Ray-casting point-in-polygon on a GeoJSON MultiPolygon (holes respected). */
export function containsPoint(mp: MultiPolygon, { x, y }: Utm): boolean {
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
