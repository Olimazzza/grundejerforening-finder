import { lookup } from "@/lib/lookup";

// Rough bounding box of Denmark in EPSG:25832, to reject nonsense input early.
const inDenmark = (x: number, y: number) => x > 400000 && x < 900000 && y > 6000000 && y < 6450000;

export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  const x = Number(p.get("x"));
  const y = Number(p.get("y"));
  if (!inDenmark(x, y)) return Response.json({ error: "Ugyldige koordinater" }, { status: 400 });
  try {
    return Response.json(await lookup({ x, y }, p.get("postnummer") ?? undefined));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
