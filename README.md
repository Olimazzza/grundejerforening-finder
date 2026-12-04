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
| Adresse → koordinat | **Bifrost** (Dataforsyningen, DAR-data) | Gratis API-nøgle til Bifrost | Implementeret, venter på nøgle |
| | Fallback: OpenStreetMap Nominatim | Nej | Testet |
| Koordinat → lokalplan | **Plandata.dk** WFS (`theme_pdk_lokalplan_vedtaget`) | Nej | Testet |
| Lokalplan-PDF → medlemspligt, deklaration, navne | `unpdf` + regex (`src/lib/lokalplan-text.ts`) | Nej | Testet, cachet i SQLite |
| Foreninger i området | **CVR** system-til-system (Elasticsearch) | Gratis adgang efter ansøgning | Implementeret, men ikke testet med rigtige credentials |
| Brugerindberetninger | Lokal SQLite (`data/gf.db`) | — | Testet |

CVR-kandidaterne geokodes og tjekkes mod lokalplanens polygon. En forening registreret på formandens
adresse ligger nemlig typisk inden for det område, den dækker.

## Vigtigt at vide

- **DAWA er lukket** (HTTP 410), og **GSearch lukkede 26. november 2026**. Brug Bifrost (`POST https://bifrost.dataforsyningen.dk/resolve`).
- Plandatas GeoServer svarer nogle gange først efter 20–30 s; derfor 40 s timeout.
- Lokalplaner nævner sjældent foreningens **navn**, kun **pligten**. Det stærkeste signal for navnet er
  tinglyste servitutter (Tinglysning system-til-system kræver aftale + OCES-certifikat) — oplagt fase 2.
- Bump `ANALYSIS_VERSION` i `lokalplan-text.ts`, når heuristikken ændres, så cachen genberegnes.
- Lokalt bruges SQLite (`data/gf.db`). Sæt `DATABASE_URL`, så bruges Postgres i stedet (påkrævet på Render).
- c/o-navne fra CVR er ofte privatpersoner (GDPR) — overvej hvad der vises offentligt.

## Deploy på Render

1. Opret en gratis Postgres-database på [Neon](https://neon.tech) (region Frankfurt) og kopiér connection string.
2. I Render: **New → Blueprint**, vælg GitHub-repoet. `render.yaml` opretter web-servicen.
3. Udfyld `DATABASE_URL` og evt. `DATAFORSYNINGEN_TOKEN`, `CVR_USER`, `CVR_PASSWORD`.
4. `APP_PASSWORD` genereres automatisk. Find det under **Environment** og del det med testbrugerne
   (brugernavn er ligegyldigt). Tabellerne oprettes ved første opslag.

Gratis-planen går i dvale efter 15 minutters inaktivitet, så første opslag derefter tager cirka et minut ekstra.

Mål mod den deployede app: `EVAL_BASE_URL=https://<app>.onrender.com EVAL_PASSWORD=<kode> npm run eval`.
