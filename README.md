# Find grundejerforening

Prototype: indtast en dansk adresse → find ud af, om der er (pligt til) en grundejerforening, og hvilken.

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # unit-tests
npm run eval       # mål svarkortet mod data/facit.csv (kræver npm run dev), se docs/plan-a.md
```

Virker uden nogen nøgler. Kopiér `.env.example` til `.env.local` for at slå flere kilder til.

## Sådan virker det

| Trin | Kilde | Nøgle? | Status |
|---|---|---|---|
| Adresse → koordinat | **GSearch** (Dataforsyningen, DAR-data) | Gratis token | Implementeret, men ikke testet med token |
| | Fallback: OpenStreetMap Nominatim | Nej | Testet |
| Koordinat → lokalplan | **Plandata.dk** WFS (`theme_pdk_lokalplan_vedtaget`) | Nej | Testet |
| Lokalplan-PDF → medlemspligt, deklaration, navne | `unpdf` + regex (`src/lib/lokalplan-text.ts`) | Nej | Testet, cachet i SQLite |
| Foreninger i området | **CVR** system-til-system (Elasticsearch) | Gratis adgang efter ansøgning | Implementeret, men ikke testet med rigtige credentials |
| Brugerindberetninger | Lokal SQLite (`data/gf.db`) | — | Testet |

CVR-kandidaterne geokodes og tjekkes mod lokalplanens polygon. En forening registreret på formandens
adresse ligger nemlig typisk inden for det område, den dækker.

## Vigtigt at vide

- **DAWA er lukket** (returnerer HTTP 410). Brug GSearch eller Datafordeleren.
- Plandatas GeoServer svarer nogle gange først efter 20–30 s; derfor 40 s timeout.
- Lokalplaner nævner sjældent foreningens **navn**, kun **pligten**. Det stærkeste signal for navnet er
  tinglyste servitutter (Tinglysning system-til-system kræver aftale + OCES-certifikat) — oplagt fase 2.
- Bump `ANALYSIS_VERSION` i `lokalplan-text.ts`, når heuristikken ændres, så cachen genberegnes.
- SQLite på lokal disk duer ikke på serverless hosting — skift til Postgres før deploy.
- c/o-navne fra CVR er ofte privatpersoner (GDPR) — overvej hvad der vises offentligt.
