# UI-granskning med AI Runtime Harness: 2026-09-17

## Omfattning

Appskalets hojd, toastens placering, sprakbruket i hastraden, programradens
versaler och dokumentets metadata. Modellvikter, ranking, kalibrering och
kupongoptimerarens matematik ar oforandrade.

## Rattat

- **Fantomrullning pa varje vy.** `AnalyzerLayout` satte `min-h-screen` en gang
  till, under ett 117 px hogt sticky-huvud. Dokumentet blev darfor alltid exakt
  117 px hogre an fonstret och en rullningslist visades pa vyer utan nagot att
  rulla. Matt: 1117 -> 1000 px pa 1440 x 1000, och 961 -> 844 px pa 390 x 844.
- **Toasten dolde verktygsfaltet pa mobil.** `ToastViewport` lag pa `top-0` med
  `z-[100]` under `sm`, alltsa over det sticky-huvud som bar datum, spelvaljare
  och Analysera. I fem sekunder efter varje analys gick de inte att na. Toasten
  ligger nu i underkant aven pa telefon, och inanimationen kommer underifran i
  bada brytpunkterna.
- **Engelska i ett svensksprakigt granssnitt.** Hastradens chip, verktygstips och
  skarmlasaretiketter var engelska: `No KM`, `Thin (1)`, `Gallop x2`, `Stale`,
  `No drv`, `First 200`, `Slip`, `Data confidence`, `Horse win rate` med flera.
  Allt detta ar nu svenskt: `Ingen km-tid`, `Tunt (1)`, `Galopp x2`,
  `Gammal form`, `Ingen kuskstatistik`, `Forsta 200`, `I rygg`,
  `Underlagets tackning`, `Hastens vinstprocent`. Aven tillagg, barfota, varde
  och signalvardets tips ar oversatta.
- **Versalerna forstorde enheten.** `.eyebrow` satte hela programraden i versaler,
  sa sekundenheten i `marginal +1,6s` blev `+1,6S`. Loppets villkor
  (`2140 M · VOLTSTART · ÅBY`) behaller sina versaler eftersom det ar
  programspraket; tackningsbeskedet och marginalen ar meningar och satts nu i
  gemener.
- **Kusk och spar pa breda skarmar.** Hastnamnet lag i ett tomt band pa omkring
  500 px medan kusken lag bakom en knapptryckning. Kusk och spar visas nu i den
  hopfallda raden fran `sm` och uppat. Pa telefon ar raden oforandrad, vilket var
  hela skalet till att den falldes ihop.
- **Dokumentets metadata.** `lang` var `en` i ett svenskt granssnitt, sa
  skarmlasare uttalade svensk text med engelsk rost. `theme-color` var `#8b5cf6`,
  en lila som inte finns nagonstans i temat; den foljer nu primarfargen
  (`#16746a`). Titel och beskrivning namner vad appen gor i stallet for att salja
  den, och galler alla V-spel, inte bara V75.

## Verifierat

AI Runtime Harness kordes mot den riktiga appen pa `http://127.0.0.1:8080/` med
verklig ATG-data (V64 Åby 2026-09-17, 6 lopp, 59 hastar). Harnessen kordes i sitt
dokumenterade `degraded-browser-only`-lage: appen har ingen harness-registrering,
sa `browser.*`-verktygen anvandes. Inga harness-paket, kallfiler, beroenden eller
anvandarprocesser andrades; korningen anvander samma rapportlokala isolerade
startare som `reports/history-fix-2026-09-17`.

| Vy | Kontroll |
| --- | --- |
| 1440 x 1000 | Startvy, spelval, analys, resultat, utfalld hastrad, morkt tema |
| 390 x 844 | Samma flode, plus att verktygsfaltet ar synligt under toasten |

Matningar och anropsloggar ligger i
`reports/ui-harness-2026-09-17/review-after-*.json`, skarmbilder under
`reports/ui-harness-2026-09-17/.ai-harness/screenshots/` med prefixen `before2-`
och `after-`.

- `npx tsc -p tsconfig.app.json --noEmit`: godkant.
- `npx vitest run`: 72 testfiler, 705 tester godkanda.
- Riktad ESLint pa de andrade filerna: inga fel.
- `npm run build`: godkant; tidigare varningar om stora paket kvarstar.

## Begransningar

Detta ar lokal granskning, inte en driftsattning. Vite-dev-servern svarade inte
pa denna maskin, sa harnessen granskade produktionsbygget via
`reports/ui-harness-2026-09-17/serve-dist.mjs`, som serverar `dist/` och gor
samma `/api/atg`-omskrivning som dev-servern och produktionsreglerna. Backend-
persistens var avstangd, vilket ar standard i ett produktionsbygge utan
`VITE_PERSISTENCE_API_ENABLED`.

Kupongens form skilde sig mellan de tva korningarna (`2-2-5-4-1-3` mot
`2-3-5-4-1-2`). Det beror pa att oddsen rorde sig mellan korningarna, inte pa
nagon UI-andring. Inget spel, ingen betalning och ingen modelltraning gjordes.
