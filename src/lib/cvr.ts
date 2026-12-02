// Erhvervsstyrelsen's CVR "system-til-system" Elasticsearch endpoint. Free, but requires
// credentials applied for at https://datacvr.virk.dk (System-til-system adgang).
// NOTE: written against the documented index layout but not yet run with real credentials.

const CVR_URL = "http://distribution.virk.dk/cvr-permanent/virksomhed/_search";

export type CvrCandidate = {
  cvr: string;
  name: string;
  address: string;
  postnummer: string;
  branchekode: string | null;
  status: string | null;
};

// Name fragments that typically identify housing-related associations.
const NAME_TERMS = ["grundejerforening*", "grundejerforeningen", "vejlaug*", "vejlav*", "ejerlaug*", "gf"];

export function cvrConfigured(): boolean {
  return Boolean(process.env.CVR_USER && process.env.CVR_PASSWORD);
}

type CvrAddress = {
  vejnavn?: string;
  husnummerFra?: number;
  bogstavFra?: string;
  postnummer?: number;
  postdistrikt?: string;
};

type CvrHit = {
  _source: {
    Vrvirksomhed: {
      cvrNummer: number;
      virksomhedMetadata: {
        nyesteNavn?: { navn: string };
        nyesteBeliggenhedsadresse?: CvrAddress;
        nyesteHovedbranche?: { branchekode: string };
        sammensatStatus?: string;
      };
    };
  };
};

/**
 * Active associations with a housing-association-like name in the given postal codes.
 * The c/o name is deliberately not requested: it is usually a private person (the chairman),
 * and we only ever show the association itself.
 */
export async function findAssociationsInPostcodes(postnumre: string[]): Promise<CvrCandidate[]> {
  if (!cvrConfigured() || !postnumre.length) return [];
  const meta = "Vrvirksomhed.virksomhedMetadata";
  const body = {
    size: 50,
    _source: ["Vrvirksomhed.cvrNummer", `${meta}.nyesteNavn`, `${meta}.nyesteBeliggenhedsadresse`, `${meta}.nyesteHovedbranche`, `${meta}.sammensatStatus`],
    query: {
      bool: {
        must: [{ query_string: { default_field: `${meta}.nyesteNavn.navn`, query: NAME_TERMS.join(" OR ") } }],
        filter: [{ terms: { [`${meta}.nyesteBeliggenhedsadresse.postnummer`]: postnumre.map(Number) } }],
        must_not: [{ match: { [`${meta}.sammensatStatus`]: "Ophørt" } }],
      },
    },
  };
  const auth = Buffer.from(`${process.env.CVR_USER}:${process.env.CVR_PASSWORD}`).toString("base64");
  const res = await fetch(CVR_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`CVR ${res.status}`);
  const data = (await res.json()) as { hits: { hits: CvrHit[] } };
  return data.hits.hits.map(({ _source: { Vrvirksomhed: v } }) => {
    const m = v.virksomhedMetadata;
    const a = m.nyesteBeliggenhedsadresse ?? {};
    const street = [a.vejnavn, a.husnummerFra, a.bogstavFra].filter(Boolean).join(" ");
    return {
      cvr: String(v.cvrNummer),
      name: m.nyesteNavn?.navn ?? "(uden navn)",
      address: `${street}, ${a.postnummer ?? ""} ${a.postdistrikt ?? ""}`.trim(),
      postnummer: String(a.postnummer ?? ""),
      branchekode: m.nyesteHovedbranche?.branchekode ?? null,
      status: m.sammensatStatus ?? null,
    };
  });
}
