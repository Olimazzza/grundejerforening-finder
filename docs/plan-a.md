# Plan A: mål først

Målet med PoC'en er at svare på ét spørgsmål: **rammer værktøjet rigtigt, når det siger, det er sikkert?**
Derfor bygges et facitsæt af verificerede adresser, og hver ændring af heuristikken måles mod det.

## Svarkortet

Opslaget giver to adskilte svar (`src/lib/verdict.ts`):

| Svar | Værdier | Grundlag |
|---|---|---|
| **Medlemspligt** | påkrævet / ikke fundet / ukendt | Lokalplanens tekst. Relativt sikkert. |
| **Forening** | grad A–D + navn + beviser | Et hint, som mægleren skal bekræfte. |

| Grad | Regel |
|---|---|
| A | To uafhængige kilder er enige: lokalplanens tekst, CVR-forening registreret i planområdet, eller mindst to brugerindberetninger |
| B | Én stærk kilde: lokalplanens tekst eller CVR-forening i planområdet |
| C | Kun svage spor: CVR-forening i samme postnummer, én brugerindberetning |
| D | Ingen kandidat |

Står to kandidater lige stærkt, sættes graden ét trin ned. Navne sammenlignes med `src/lib/names.ts`, så
"Grundejerforeningen Kildebakken" og "Kildebakkens Grundejerforening" er samme forening, mens "Kildebakken II" er en anden.

CVR's c/o-navn (typisk formandens private navn) hentes ikke ud og vises aldrig.

## Facitsættet: `data/facit.csv`

Semikolonsepareret, så den kan åbnes og gemmes direkte i dansk Excel. Linjer, der starter med `#`, ignoreres.

| Kolonne | Indhold |
|---|---|
| `id` | Løbenummer |
| `adresse` | Fuld adresse med postnummer, f.eks. `Kildebakken 3, 3300 Frederiksværk` |
| `pligt` | `ja`, `nej` eller `ukendt` (ukendt tæller ikke med i målingen af pligt) |
| `navn` | Foreningens navn. **Tom** hvis adressen ikke hører til nogen forening |
| `cvr` | Foreningens CVR-nummer, hvis kendt. Bruges før navnet ved sammenligning |
| `kilde` | `salgsopstilling`, `tingbog`, `forening` eller `andet` |
| `kilde_url` | Link til kilden, hvis den er offentlig |
| `verificeret` | Dato, f.eks. `2026-12-02` |
| `omraade` | `by` eller `land` |
| `planperiode` | `før 1977`, `1977-2000`, `efter 2000` eller `ingen plan` |
| `noter` | Fritekst. **Ingen navne på privatpersoner** |

### Kandidatadresser

`node scripts/sample-addresses.ts 8230 8362` trækker 25 rigtige adresser pr. postnummer (fra OpenStreetMap,
der i Danmark er importeret fra DAR) og tilføjer dem til `facit.csv` med tomme svarfelter. De spredes på
planer, der nævner en forening, planer der ikke gør, og adresser uden lokalplan; højst 2 pr. plan og 1 pr. vej.
Værktøjets eget svar skrives ikke i filen. Rækker med tom `pligt` springes over af målingen, så du kan
udfylde dem i dit eget tempo. `omraade` sættes til `by`; ret den, hvis adressen ligger på landet.

### Sådan bygges de 100 adresser

1. **Fordel dem**, så resultatet ikke kun gælder én type område. Sigt efter cirka:
   - 60 adresser, hvor der er en forening, og 40, hvor der ikke er
   - en blanding af by og land og af de tre planperioder plus "ingen plan"
   - mindst 10 kommuner
2. **Find svaret uden værktøjet**, så facit ikke farves af det, værktøjet siger:
   - *Salgsopstillinger* fra mæglernes egne sider nævner ofte forening, kontingent og sikkerhedsstillelse. Hent dem manuelt, én ad gangen.
   - *Tingbogen* på tinglysning.dk: servitutterne på ejendommen viser deklarationen om medlemspligt.
   - *Foreningen selv*, hvis det er nødvendigt.
3. **Skriv kun det, kilden siger.** Er du i tvivl om navnet, så lad `navn` stå tomt og sæt `pligt=ukendt`, eller drop adressen.

## Kør målingen

```bash
npm run dev            # i én terminal
npm run eval           # i en anden
```

Scriptet kører hver adresse gennem appens API og skriver bagefter:

- **Pligt:** antal rigtige, og hvor mange gange værktøjet sagde "påkrævet", hvor der ingen pligt er
- **Navn pr. grad:** præcision, for grad A også en nedre grænse med 95 % sikkerhed
- **Fundet (A+B):** hvor stor en andel af foreningerne værktøjet finder med grad A eller B
- **Sikre, men forkerte svar:** grad A eller B med forkert navn. Det er tallet, der kan skade en mægler.

Detaljer pr. adresse gemmes i `data/eval/` (ignoreres af git).

Brug `EVAL_BASE_URL`, hvis appen kører på en anden port. Nominatim finder ikke alle adresser, så kør med
`DATAFORSYNINGEN_TOKEN` sat, før tallene bruges til noget.

## Krav

Grad A må vises som "sikker", når den rammer rigtigt **mindst 95 % af gangene på mindst 20 svar**. Den nedre grænse
viser, hvor meget mere facit der skal til, før tallet er solidt: selv 20/20 rigtige beviser kun ≥ 84 %.

Hvis værktøjet sjældent når grad A eller B, er det også et resultat. Så er tingbogen eneste pålidelige kilde til navnet,
og næste skridt er plan B (mægleren trækker deklarationen ind, og den læses automatisk).

## Rækkefølge

1. ✅ Svarkort, navnematchning, måling og tests
2. Skaf `DATAFORSYNINGEN_TOKEN` og CVR system-til-system-adgang (ansøg nu, fordi CVR kan tage tid)
3. Byg facitsættet, mindst 30 adresser til en første måling, derefter 100
4. Første måling, og ret de heuristikker, der giver flest sikre men forkerte svar
5. Gentag, indtil kravet til grad A er opfyldt eller beviseligt ikke kan nås
