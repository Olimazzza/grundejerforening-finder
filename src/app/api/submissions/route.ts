import { addSubmission } from "@/lib/lookup";

type Body = {
  x?: number;
  y?: number;
  planid?: number | null;
  address?: string;
  name?: string;
  cvr?: string;
  website?: string;
  note?: string;
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function POST(request: Request) {
  const b = (await request.json().catch(() => ({}))) as Body;
  const name = str(b.name, 120);
  const address = str(b.address, 200);
  const cvr = str(b.cvr, 8);
  const website = str(b.website, 300);
  if (!name || !address || typeof b.x !== "number" || typeof b.y !== "number") {
    return Response.json({ error: "Navn og adresse er påkrævet" }, { status: 400 });
  }
  if (cvr && !/^\d{8}$/.test(cvr)) return Response.json({ error: "CVR skal være 8 cifre" }, { status: 400 });
  if (website && !/^https?:\/\//i.test(website)) {
    return Response.json({ error: "Hjemmeside skal starte med http(s)://" }, { status: 400 });
  }
  await addSubmission({
    point: { x: b.x, y: b.y },
    planid: typeof b.planid === "number" ? b.planid : null,
    address,
    name,
    cvr,
    website,
    note: str(b.note, 500),
  });
  return Response.json({ ok: true }, { status: 201 });
}
