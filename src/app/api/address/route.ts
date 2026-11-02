import { searchAddresses } from "@/lib/address";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 3) return Response.json({ hits: [] });
  try {
    return Response.json({ hits: await searchAddresses(q) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
