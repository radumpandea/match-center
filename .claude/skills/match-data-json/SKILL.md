---
name: match-data-json
description: Cercetează un meci de fotbal și produce un fișier JSON structurat (docs/data/matches/<slug>.json) conform docs/data/schema.json, care alimentează ecranul interactiv Match Center. Aceeași metodologie de research ca pachetul de comentator (formă, cap la cap, loturi complete, absențe, brigadă, antrenori, mercato, fire narative), dar output-ul este JSON pentru un UI, nu un PDF. Folosește acest skill pentru „construiește datele pentru meciul X vs Y", „match data JSON pentru meciul de azi/mâine", sau când rulează workflow-ul build-match-data.
---

# Match Center — date structurate per meci (JSON)

Acest skill produce **un singur fișier JSON** per meci (`docs/data/matches/<slug>.json`) care
respectă `docs/data/schema.json`. Fișierul e citit de `docs/match.html` (ecranul interactiv
Match Center): teren cu primul 11, carduri de jucător/antrenor/arbitru, panouri de
informații, strat de notițe.

## Pipeline în două niveluri — tu ești Nivelul 2

**Nivelul 1** (`scripts/prefetch-preview.mjs`, determinist, fără AI) rulează zilnic și
preîncarcă factualul din **API-Football**:
- `squad[]` complet pe ambele echipe — număr, vârstă, `nat`, înălțime, greutate, `role`, și
  `stats` pe sezonul curent **inclusiv minute și meciuri jucate** (`stats.minutes` /
  `stats.apps`);
- `coach` — nume, vârstă, țară, `career[]` complet și `tenureFrom`;
- `absences[]` din accidentări/suspendări; `referee.name`; `venue` (nume/oraș/capacitate);
- `confirmedXI` + `formation` + `colors` dacă alinierea era publică;
- `form` — `table`, `position`, `last5`, `ppg`, split acasă/deplasare, `recent[]` (ghid de
  formă), `next[]` (următoarele 3 meciuri) și `form.stats` (goluri pe intervale, clean
  sheet-uri, faze fixe, formații, serii);
- `standings` (nivel de meci) — clasamentul complet al competiției;
- `h2h.recent[]` + `h2h.summary`;
- `squad[].career` — istoric scurt de cluburi per jucător;
- `teams.<side>.mercatoIn[]` / `mercatoOut[]` — transferurile din fereastra curentă
  (~120 zile), cu sumă când e publicată, direct din `transfers?team=` (API-Football) —
  **nu mai e treabă de research manual**, vezi „Mercato" mai jos;
- `teams.<side>.newsCandidates[]` — titluri brute din RSS, datate;
- câteva bullet-uri factuale în `storyOfTheMatch` (seed-uri).

Fișierul e marcat `"partial": true`.

**Nivelul 2 (acest skill)** = stratul editorial + completarea golurilor: pornești de la
fișierul parțial, **nu de la zero**. Verifici ce a pus Nivelul 1, completezi ce lipsește
(formă, cap la cap, primul 11 probabil, antrenori, fire narative, funfacts) și triezi
`newsCandidates` în `news[]`. La final ștergi `partial` (și `newsCandidates`).

Dacă fișierul NU există sau NU are `"partial": true`, construiește tot de la zero — dar
metodologia de mai jos e aceeași în ambele cazuri.

Contractul de date (`docs/data/schema.json`) e obligatoriu — rulează
`node scripts/validate-match.mjs <fișier>` înainte să închei, și nu preda nimic dacă nu trece.

## Două moduri: standard și aprofundat

Workflow-ul îți spune în ce mod ești (variabila `DEPTH` din prompt).

- **`standard`** — pasul editorial zilnic, automat. Model rapid, buget de **~12
  căutări/meci**, până la 2 meciuri, **doar câmpurile din allowlist-ul din prompt**. Scopul
  e o podea decentă pe fiecare pachet, nu exhaustivitate. Pașii 0–3 de mai jos, cu bugetul.
- **`deep`** — declanșat manual pentru **meciul pe care îl comentezi efectiv**. Un singur
  meci, model puternic, buget de **~50 de căutări**, fără allowlist (poți completa dens orice
  câmp din schemă). Pe lângă Pașii 0–3, aplici **`## Modul aprofundat`** de mai jos, care are
  prioritate peste limitele de buget și de scop din Pașii 0–2.

Restul metodologiei (surse, reguli de acuratețe, mapare pe schemă) e identică în ambele.

---

## Pasul 0 — Lotul: verifică ce a pus Nivelul 1, adâncește primul 11

Nivelul 1 a pus deja **lotul complet pentru ambele echipe** cu număr, vârstă, `nat`,
înălțime, greutate, `role`, `stats` pe sezon (**inclusiv minute și meciuri**) și un
`career` scurt per jucător. Sarcina ta pe lot NU e să-l reconstrui de la zero, ci:

1. **Verificare de completitudine** — compară `squad[]` din fișier cu sursa oficială (site
   de club / `footmercato.net/club/{club}/effectif/` / `superliga.ro` pentru RO; pentru
   meciuri UEFA, lista oficială înregistrată pentru dublă: `uefa.com/.../match/{id}--.../lineups/`,
   „Squad lists"). Adaugă jucătorii lipsă, scoate-i pe cei plecați, corectează numerele.
   Numără explicit portarii — dacă oficial sunt 3 și în fișier e 1, mai caută.
1b. **Meci de echipă națională — `squad[]` de la Nivelul 1 e prea larg, nu prea îngust.**
   Spre deosebire de un club, API-Football n-are un endpoint de „lot convocat pentru
   fereastra asta" pentru naționale — Nivelul 1 dă un pool istoric (orice jucător care a
   prins vreo convocare în ultima vreme), tipic 40+ nume, din care doar ~23-26 sunt
   convocați efectiv acum. Trebuie **scos** explicit oricine nu e pe lotul REAL convocat
   pentru meciurile din fereastra asta — verifică pe pagina Wikipedia a naționalei,
   secțiunea „Current squad" (are de obicei o notă cu meciurile exacte pentru care e valabil
   lotul — verifică nota, nu doar tabelul, ca să nu iei un lot din altă fereastră) sau pe
   site-ul federației. Un fost internațional retras sau cineva nechemat de câteva ferestre nu
   trebuie să apară nici în `squad[]`, nici — cu atât mai grav — în `predictedXI`.
2. **`status` per jucător** — `available` / `doubt` / `out` / `suspended` + `statusNote`,
   din team news din preziua/ziua meciului. Nivelul 1 a marcat accidentările din API;
   suspendările (cumul de galbene, roșu) le pui tu.
3. **Stânga / dreapta — atenție la ordinea API.** Aliniamentele oficiale din `form.recent[].lineups.us` listează fiecare
   linie **de la DREAPTA la STÂNGA** (primul fundaș listat este fundașul dreapta; în grila API coloana 1 este stânga).
   Nu da `LB`/`LCB` primului jucător listat. Verifică partea fiecărui jucător de bandă și a stoperilor.
3. **`pos` — poziția fină.** Nivelul 1 pune doar `role` (GK/DEF/MID/ATT), nu `pos`
   (GK/LB/RCB/DM/CAM…). Pune `pos` pentru primul 11 probabil (ecranul îl folosește la
   așezarea pe teren). Pentru restul lotului `pos: null` e ok.
4. **Adâncire — doar unde contează.** Detaliile grele (înălțime lipsă, `pronunciation`,
   `foot`, `funfact`, `linkLine`) se cercetează pentru: **primul 11 probabil al fiecărei
   echipe + orice jucător pe care îl atinge o poveste** (linkLine cu adversarul, revenire,
   bornă). Pentru restul lotului lasă câmpurile pe `null` — e normal, nu un eșec.
   - `funfacts` (fapte biografice, vezi „Fun facts biografice per jucător" mai jos): Nivelul 1
     le copiază DEJA din `docs/data/players/<apiId>.json` pentru jucătorii cercetați
     vreodată — acolo unde `squad[].funfacts` e deja plin, nu cauți din nou. Cercetezi doar
     jucătorii (din primul 11 probabil, apoi restul rotației) care încă n-au.
   - `career`: Nivelul 1 pune deja un istoric de cluburi cu ani. Verifică-l și, pentru
     primul 11, extinde-l cu roluri/realizări/goluri per club. Wikipedia (pagina
     individuală) e sursa unică cea mai eficientă: infobox cu înălțime + carieră +
     națională dintr-un fetch. Transfermarkt doar din fragmente.
   - `stats.minutes` / `stats.apps` **vin deja de la Nivelul 1** (API-Football). Nu le
     re-căuta pe FBref în modul standard — FBref rămâne doar pentru statistici avansate
     (xG, SCA, presiuni) în modul aprofundat.
   - Academici tineri: `null`, nu inventa.

5. **Convocări la naționala mare pentru fereastra internațională următoare** —
   `teams.<side>.callUps[]`: jucători din lot convocați de națională pentru meciurile
   internaționale imediat următoare (prietenoase sau oficiale), NU istoricul de selecții
   (acela rămâne `funfact`). Verifică pentru primul 11 probabil + orice jucător notabil din
   restul lotului — anunțurile de lot vin de obicei de la federație (site oficial) sau presa
   sportivă a țării respective, publicate cu 1-2 săptămâni înainte de fereastră. Fiecare
   intrare: `name`, `natTeam`, `detail` (ex. „amicale FIFA: vs Brazilia (25 sept), vs Japonia
   (29 sept)" sau „calificări CM: vs Polonia"). Dacă fereastra e prea departe sau nu găsești
   un anunț oficial de lot, lasă `callUps` gol — nu presupune pe baza selecțiilor anterioare.

Dacă utilizatorul semnalează o lipsă, tratează asta ca semnal că verificarea a fost
incompletă și re-verifică integral posturile.

Marchează onest `null` / `"n/d"` acolo unde nu găsești, în loc să inventezi.

### Fapte interesante per jucător (`funfact`) și legături directe (`linkLine`)

Pe măsură ce cercetezi cariera fiecărui jucător, fii atent la ce dă culoare comentariului —
nu ca o căutare separată per jucător, ci ca atenție la ce apare deja în sursele consultate:
- **Legătură cu adversarul** (`linkLine`): a jucat pentru echipa adversă, s-a format în
  academia ei, a marcat împotriva ei recent, joacă prima dată contra fostului club. Include
  DOAR cu istoric direct verificabil dintr-o sursă (goluri/meciuri/roșu/gol decisiv).
- **Poveste personală** (`funfact`): relații de familie cu alt jucător/antrenor din meci,
  revenire pe orașul natal, revenire după accidentare lungă, o bornă de carieră.
- **Fapt de carieră notabil** (`funfact`): golgheter al ligii, cel mai tânăr/în vârstă din
  lot, record de club, parcurs neobișnuit.
- **Selecții la naționala mare** (`funfact`) — cere-o explicit pentru primul 11 probabil al
  fiecărei echipe, nu doar dacă apare incidental: câte selecții (și la ce naționala, dacă
  jucătorul a ales altă țară decât cea de origine — vezi mai jos), de când datează, un moment
  notabil (gol la debut, turneu final). Dacă un jucător NU are nicio selecție la naționala mare
  (doar la loturile de tineret), scrie asta explicit — „fără selecții la naționala mare a
  <țării> — doar la loturile de tineret" — nu lăsa `funfact` gol doar pentru că răspunsul e
  negativ; utilizatorul vrea să știe dacă are sau nu, nu doar poveștile pozitive.

Adaugă un fapt DOAR dacă există și e confirmat. Majoritatea rezervelor și tinerilor n-au
nimic relevant — `funfact` / `linkLine` rămân `null`, e normal.

### Fun facts biografice per jucător (`funfacts`) — cercetate o dată, salvate pentru jucător

`funfact` (un singur șir) rămâne pentru povestea de meci a unui jucător. În plus, fiecare
jucător important primește `funfacts`: **o listă de 3–6 fapte biografice**, câte o propoziție,
în română, pe care comentatorul le poate rosti oricând în meci. Sunt afișate ca listă în
fișa jucătorului (tab-ul „Funfact") și traduse odată cu pachetul.

**Ce tipuri de fapte** (alege pe cele pe care le găsești confirmate, nu le forța pe toate):
- *formare* — academia/clubul în care s-a format, țara, dacă e cunoscută pentru dezvoltarea
  jucătorilor;
- *debut profesionist* — când și în ce campionat, transferul timpuriu;
- *longevitate la club* — de când e la club, cât de „veteran" e raportat la vârstă;
- *cifre de carieră la club/competiție* — apariții, goluri, pasează decisive, **mereu cu
  data** („la 11 octombrie 2026"): un număr fără dată îmbătrânește de la un meci la altul;
- *națională* — debutul la naționala mare (data, adversarul dacă e cunoscut), selecții, sau
  explicit „fără selecții la naționala mare" când e cazul;
- *titluri și momente* — trofee (inclusiv la juniori), turnee, goluri/evenimente memorabile;
- *poveste personală* — rude fotbaliști, origini, revenire după accidentare lungă.

Exemplu de **format și ton** (despre un jucător de la Nice — NU copia faptele, doar stilul):
„A fost format la Paradou AC, una dintre academiile algeriene cunoscute pentru dezvoltarea
jucătorilor tehnici." · „A debutat profesionist în Algeria în ianuarie 2018, iar până în
septembrie 2019 era deja transferat de Nice." · „E unul dintre veteranii lotului în sensul
longevității la club: se află la Nice din 2019, deși are doar 27 de ani." · „La doar 19 ani a
fost în lotul Algeriei care a câștigat Cupa Africii pe Națiuni 2019."

**Reguli de acuratețe (aceleași ca peste tot, mai stricte aici):**
- fiecare fapt are o sursă pe care ai citit-o (Wikipedia pagina jucătorului — infoboxul +
  secțiunile de carieră dau de obicei 4–6 fapte dintr-un singur fetch —, Transfermarkt,
  site-ul clubului/federației). Fără sursă, fapt omis;
- „primul", „cel mai tânăr", „record", „revenire" — doar dacă sursa spune exact asta;
- nu pune fapte care se schimbă de la o zi la alta (clasamente, formă, „în acest sezon")
  — acelea au deja loc în `stats` / fire narative. Cifrele de carieră doar cu dată;
- mai bine 3 fapte sigure decât 6 cu unul îndoielnic. Tinerii fără istoric: `funfacts: []`
  sau lipsă, nu inventa.

**Salvarea — o singură dată per jucător, refolosită în toate meciurile.** Pentru fiecare
jucător pentru care ai găsit fapte, scrie/actualizează ȘI fișierul
`docs/data/players/<apiId>.json` (apiId din `squad[]`; fără apiId nu salvezi):
```json
{ "apiId": 123456, "name": "Prenume Nume",
  "funfacts": ["…", "…", "…"],
  "sources": [ { "name": "Wikipedia", "url": "https://…", "accessed": "2026-10-11" } ],
  "updatedAt": "2026-10-11" }
```
Dacă fișierul există deja, **păstrează faptele existente** și adaugă doar ce e nou și
confirmat (fără dubluri); corectezi sau ștergi un fapt doar dacă ai dovada că e greșit sau
depășit, și spui asta în mesajul de commit. În fișierul meciului pui aceeași listă în
`squad[].funfacts`. Nivelul 1 (`scripts/prefetch-preview.mjs`) copiază apoi automat lista din
`docs/data/players/` în ORICE alt pachet care îl conține pe jucător (alt meci de club,
meci al naționalei) — completează doar pachete unde lista lipsește, nu le rescrie.

**Ce se completează automat (nu le cerceta în rularea de meci).** `linkLine` (goluri/roșii din duelurile directe, din evenimentele API — Nivelul 1), `honours` și `injuries` pe titulari (API-Football `trophies`/`sidelined`), `pronunciation` (jobul „Build Player Facts", din introul Wikipedia/IPA), `teams.<side>.clubFacts` (povești „evergreen" pe club, `docs/data/clubs/<teamId>.json`). Poți adăuga un `linkLine` doar pentru o poveste verificată pe care evenimentele nu o arată (de ex. fostul club).

**Cine primește fapte.** La meciurile premium: TOT lotul (titularii, banca confirmată, apoi restul după minute); la celelalte: doar titularii așteptați. În plus: antrenorul principal (`coach.funfacts`, `docs/data/coaches/<apiId>.json`) și arbitrul (`referee.funfacts`, `docs/data/referees/<nume-cheie>.json`), cercetați o singură dată și refolosiți. Toate le scrie jobul „Build Player Facts", nu rularea de meci.

**`rev`.** Fișierele scrise de jobul „Build Player Facts" (Sonnet, atent la fidelitate) primesc
automat `"rev": 2` (`scripts/stamp-player-facts.mjs`). Fișierele fără `rev` sunt din prima trecere
(Haiku, cu greșeli de rundă și formulări) și sunt cercetate din nou; un fișier `rev: 2`
**înlocuiește** faptele deja copiate în pachete. Un fișier fără `rev` existent într-o rulare de
meci nu se consideră de încredere: rescrie-l din sursă, nu îl completa.

**Cine le cercetează.** Majoritatea faptelor NU se scriu în rularea care construiește pachetul
meciului: un buget comun de căutări nu ajunge decât la câțiva jucători (pe un pachet deep
Oțelul–Csíkszereda: 8 din 22 de titulari). Le face jobul separat „Build Player Facts"
(`.github/workflows/build-player-facts.yml`, alege jucătorii cu
`scripts/pick-player-facts.mjs` — meciurile premium întâi, primul 11, cel mai apropiat start
primul — și copiază rezultatul în pachete cu `scripts/apply-player-facts.mjs`). Deci în
rularea de meci: modul standard cel mult **2 jucători** (cei mai cunoscuți); modul aprofundat
**nu cercetează deloc** fapte — imediat după pachet workflow-ul rulează același job pentru toți
titularii meciului (`only_slug`), deci pachetul premium iese complet într-o singură rulare. Fiecare fetch se
amortizează pe toate meciurile viitoare ale jucătorului.

**Fără surse sau fapte sigure.** Dacă pentru un jucător nu găsești măcar 2 fapte confirmate,
scrie fișierul `docs/data/players/<apiId>.json` cu `"funfacts": []` și
`"checkedAt": "<data de azi>"` — îl marchează ca „verificat" și nu va fi reîncercat 60 de zile.

**Diacritice.** Română corectă: ș și ț cu virgulă (nu ş ţ cu sedilă).

**Împrumut (`squad[].loan`).** Pasul determinist îl pune din transferurile API (`source: "api"`) și
îl scoate singur când nu mai e valabil — nu-l șterge și nu-l rescrie. Dacă verifici dintr-o sursă
citită (site de club, Wikipedia „on loan from”) un împrumut ÎN CURS pe care API-ul îl ratează, adaugă
`{"from": "Clubul de care aparține", "since": null, "source": "editorial"}`. Fără sursă, nimic.

**Naționalitate vs. echipă națională reprezentată.** Pe teren contează întâi naționala reprezentată. `nat` = cetățenia (codul de 3 litere);
`natTeam` = naționala pentru care joacă efectiv, DOAR dacă diferă de `nat`. **Nivelul 1 îl
setează deja pentru primul 11 probabil** (din `players/teams` al API-Football, ultima
națională de seniori) — verifică-l, dar nu-l rescrie fără motiv; pentru restul lotului, dacă
știi sau vezi că un jucător a trecut la altă națională (schimbare de națională aprobată de
FIFA, ex. născut în Franța dar cu selecții pentru Coasta de Fildeș), pune-l tu și scrie
selecțiile în `funfacts`. (Jucător
dual-eligibil, născut/cetățean într-o țară dar a ales altă naționala — ex. născut și cetățean
francez, dar joacă pentru Mali sau Mauritania). Nu pune niciodată o naționala într-un `career[]`
(acela e strict pentru cluburi) — dacă vezi asta la un jucător deja din pachet, mută informația
în `natTeam`/`funfact` și curăță `career[]`.

## Pasul 1 — Cercetare (web_search / web_fetch)

Ordinea de mai jos merge de la structurat (rapid, o pagină) spre editorial. Nu tot e mereu
disponibil — nu inventa. Ce a pus deja Nivelul 1 (stadion, arbitru nume, lot, formă, cap la
cap, accidentări, `confirmedXI`, câteva bullet-uri factuale în `storyOfTheMatch`) doar
verifici, nu re-cauți.

**Buget de căutări: ~12 fetch-uri/căutări per meci, total.** Nu verifica lotul jucător cu
jucător — l-a făcut Nivelul 1, cu tot cu minute/meciuri și carieră. Cheltuiala tipică:
1 pagină de preview, 1-2 de team news, 2 Wikipedia (antrenori), 2-3 pentru primul 11
probabil + funfacts, 1 SoccerStats (statistici de goluri pe care Nivelul 1 nu le are).
Calitatea în limita bugetului bate acoperirea exhaustivă.

1. **Cap la cap + clasament + formă — Nivelul 1 le-a pus deja, tu doar verifici.**
   Nivelul 1 pune `h2h.recent[]` + `h2h.summary`, `form.position` / `form.table` (rând de
   clasament), `form.last5`, `form.ppg`, `form.homeAway` (split acasă/deplasare),
   `form.recent[]` (ghid de formă, ultimele ~6, cel mai recent primul) și `form.stats`
   (goluri pe intervale, clean sheet-uri, faze fixe, formații, serii). Nu le re-căuta.
   Completează doar ce lipsește: `broadcast` (postul TV, ex. „DAZN") și, dacă vrei un unghi
   de goluri pe care API-Football nu-l dă, o pagină SoccerStats
   (`soccerstats.com/latest.asp?league={liga}`).
2. **Primul 11 probabil** → `predictedXI` (11, ordonat GK→ATT) + `formation`. Surse: maxifoot,
   VAVEL, Sports Mole, footmercato. Dacă `confirmedXI` e deja pus de Nivelul 1, folosește-l
   ca `predictedXI` și lasă `confirmedXI` cum e. Dacă meciul s-a jucat, caută alinierea reală.
3. **Verifică stadion + arbitru** (deja în fișier de la Nivelul 1). Completează: capacitate,
   oraș, sancțiuni (porți închise — știri disciplinare); pentru arbitru vârstă, aparății,
   medii galbene/roșii pe meci, istoric cu echipele. Dacă Nivelul 1 le-a lăsat `n/d`, caută-le
   tu de la zero.
   **`referee.name` — verifică că e numele COMPLET, nu abreviat.** Nivelul 1 preia
   `fixture.referee` de la API-Football ca șir simplu, adesea deja abreviat („F. Maresca")
   — spre deosebire de `coach`, acest endpoint nu are `firstname`/`lastname` de reconstruit,
   deci trebuie căutat: un search „<nume scurt> arbitru <competiție>" sau pagina lui de pe
   Wikipedia/worldreferee.com dă numele întreg. Nu lăsa `referee.name` abreviat dacă poți
   găsi forma completă într-o căutare rapidă — la fel ca la antrenori, e ceva ce utilizatorul
   citește direct în comentariul live.
   **Superliga / Liga 2 România**: API-Football aproape niciodată nu are arbitrul pentru
   aceste ligi. Caută direct `arbitri delegați etapa <N> Superliga <Acasă> <Oaspete>` (sau
   `Liga 2` după caz) — presa sportivă românească (sportarad.ro, golazo.ro, footballclubdemarseille-style
   site-uri locale etc.) republică zilnic delegările FRF de pe hailafotbal.ro/arbitri/delegari,
   de obicei cu arbitru principal + cei 2 asistenți + arbitru de rezervă + observator + VAR/AVAR.
   Nu accesa direct hailafotbal.ro cu WebFetch — e o aplicație Angular, conținutul se randează
   cu JS și fetch-ul static nu arată nimic util; caută prin presă, nu direct pe site.
   **`venue.stories[]`** (2-3 fapte) — istoricul stadionului sau al orașului: an de
   construcție/renovare, un record, un eveniment notabil (concert, meci internațional,
   tragedie/incendiu, schimbare de nume). Wikipedia (pagina stadionului sau a orașului) e
   suficientă ca sursă — utilizatorul a confirmat că e ok să fie doar de-acolo, important
   e să existe efectiv pe pagină, nu inventat. **Cache, nu re-cercetează**: dacă
   `docs/data/teams/<teamId>.json` (Nivelul 1) are deja `venueStories` pentru acest stadion
   (de la un meci anterior pe același teren), copiază-le direct în `venue.stories` fără să
   mai cauți; altfel, după ce le găsești, scrie-le și în acel fișier de cache (câmp nou
   `venueStories: string[]`) ca să nu le recercetezi la următorul meci pe același stadion.
   **`teams.<side>.nickname`** — porecla comună a clubului (ex. „Câinii Roșii", „Vulturii").
   De obicei în infobox-ul de Wikipedia al clubului, secțiunea „Nickname(s)"/"Porecl(e)".
   La fel, **cache** în `docs/data/teams/<teamId>.json` (câmp nou `nickname`) — e o
   proprietate a clubului, nu a meciului, nu se re-cercetează de fiecare dată.
4. **Antrenori** → `coach`: `country`, `age`, `tenureFrom`, și cariera COMPLETĂ cronologică
   (`career[]`: club, perioadă, realizare/motiv plecare). Sursă: Wikipedia (infobox
   „Managerial career") sau Transfermarkt (via search). **Nu numi mandatul curent „revenire"
   fără o sursă care confirmă un mandat anterior la același club.**
   **Verifică mereu că `coach.name` chiar e antrenorul de AZI, nu doar că e completat.**
   API-Football are un bug cunoscut: mai mulți foști antrenori pot rămâne cu data de plecare
   goală (`end: null`) simultan, iar Nivelul 1 poate prelua unul vechi. Un search rapid gen
   „<echipă> antrenor <lună curentă> <an curent>" sau „<echipă> head coach sacked" rezolvă asta —
   nu te opri la primul rezultat de tip „X appointed", verifică dacă nu cumva a fost deja demis
   și înlocuit între timp. Dacă `coach.name` e greșit, corectează-l chiar dacă nu era `n/d` —
   datele astea ajung direct în comentariul live al utilizatorului, nu-și permite să spună ceva
   greșit pe post.
5. **`newsCandidates` → `news[]`.** Nivelul 1 a pus în `teams.<side>.newsCandidates[]` titluri
   brute din RSS (title, url, source, published). Triază: păstrează doar ce e **relevant
   direct pentru meci** (accidentare de ultimă oră, transfer din lot, conferință pre-meci,
   suspendare) și **datat în ultimele 2-3 zile**. Rescrie-le ca `news[]` (`{date, text}`) în
   română, parafrazat (fără citate lungi). Verifică rapid titlul la sursă dacă e ambiguu.
   Poți adăuga știri găsite separat (footmercato.net/actualite, superliga.ro). La final
   `newsCandidates` **nu apare în fișierul complet** — îl ștergi cu `partial`.
6. **Mercato vara curentă** → `mercatoIn[]` / `mercatoOut[]`: Nivelul 1 le pune deja, direct
   din `transfers?team=` (API-Football) — **nu mai re-face lista de la zero**, doar
   completează ce lipsește. Motivul: tabelele agregate de pe site-uri de mercato greșesc des
   sensul unei mișcări (un jucător putea apărea simultan la arrivées și départs pe același
   tabel), pe când `transfers?team=` dă `teams.in`/`teams.out` fără ambiguitate — deci
   direcția (`from`/`to`) e de încredere. **Dar suma (`fee`) aproape mereu lipsește din
   API** (verificat: chiar și la Ligue 1/LaLiga, `type` e practic mereu gol, nu doar la ligi
   mici) — pentru transferurile care chiar contează în pachet (golgheter, semnătura verii,
   ceva ce ai de gând să menționezi cu sumă), caută fee-ul manual pe `footmercato.net/tableau`
   sau Transfermarkt (din fragmente) și completează doar acel câmp, nu toată lista. Dacă
   array-urile sunt complet goale (API-ul n-a avut nimic pentru club), construiește-le de la
   zero din aceleași surse. Împrumuturile se notează în `from`/`to` (ex.
   `"Chelsea (împrumut)"`), nu în `fee`.
7. **Pregătirea de vară** → `preseason[]`: amicalele cu scoruri (dacă mai e relevant).
8. **Absenți** → verifică `absences[]` (Nivelul 1 a pus accidentările/suspendările din
   API-Football); adaugă incertitudinile de team news. `reason` ∈ injury/suspension/doubt/other.
9. **Fire narative** → `storyOfTheMatch[]` (6-10 propoziții) + `teams.<side>.stories[]` (bare
   cu titlu punchy stil presă sportivă + 2-5 bullet-uri pe un unghi). **Calculează** din ce e
   deja în fișier: `squad[].stats` îți dă golgheterii, disciplina, minutajul; `form.table` /
   `form.recent` / `form.stats` îți dau rangul, seria de formă, golurile pe intervale, fazele
   fixe, formațiile. Combină-le (ex. „X a marcat 5 din cele 9 goluri ale echipei", „Y —
   4 meciuri fără înfrângere, dar 0 clean sheet-uri", „38% din golurile lui Z vin după min.
   75"). Fă aritmetica și **verific-o de două ori**. The Analyst (theanalyst.com) pentru
   unghi stil Opta la ligile mari.

### Surse preferate (în ordine)
Site-uri oficiale ligă/club → footmercato.net (efectiv + tablou transferuri + fișe jucători)
→ FBref (verificare lot efectiv folosit; fetch direct blochează des) → Transfermarkt (doar
via search) → Soccerway → The Analyst → agregatoare de cote → presă specializată (doar
parafrazat).

Pentru **clasament, formă, cap la cap, statistici de goluri**: adaugă **SoccerStats.com**
indiferent de ligă — e fetch-abil direct.
- Pagina de ligă: `soccerstats.com/latest.asp?league={liga}` (ex. `england`).
- Pagina H2H: `soccerstats.com/h2h.asp?league={liga}&t1id={id1}&t2id={id2}` (pornește de la
  `h2h_selection.asp?league={liga}` dacă nu știi ID-urile).

**Excepție — SuperLiga România**: `superliga.ro` e de departe cea mai bună sursă și se
folosește prioritar. Un fetch pe `superliga.ro/cluburi/{club}` dă stadion, antrenor, lot
complet pe posturi cu numere și meciuri; paginile de jucător dau înălțime, greutate, picior
preferat și statistici stil Opta.

### Loturi complete — sfaturi practice
- **UEFA**: lista oficială a meciului (`uefa.com/.../match/{id}--.../lineups/`) — lot complet
  înregistrat, pe posturi. Jucătorii cu „*" sunt de obicei „List B" (sub 21).
- **Campionate interne**: `footmercato.net/club/{club}/effectif/` — numărul de tricou, vârsta,
  naționalitatea, mini-tabel de statistici, într-un singur fetch. NU are înălțime.
- **A doua verificare** pentru campionate interne: pagina FBref „Standard Stats — All
  Competitions" a clubului pe sezonul curent — listează fiecare jucător care a prins un minut
  oficial, util ca să scoți jucători care apar „pe hârtie" dar nu mai joacă. FBref blochează
  des fetch direct — citește din fragmente.
- **Înălțime**, în ordinea șansei: Wikipedia (pagina individuală) → Sofascore (profil
  individual, des vizibil din fragmentul de căutare) → footmercato.net/joueur/{nume} →
  Transfermarkt (din fragmente). Academici tineri: `null`.
- Nu presupune că un jucător dintr-un articol vechi mai e la club — verifică în efectivul
  curent.

## Pasul 2 — Producerea fișierului JSON

Scrie **un singur fișier** la `docs/data/matches/<slug>.json`, unde `<slug>` e câmpul `slug`
al fixtureului din `docs/data/fixtures.json` (ex. `l1-e4-toulouse-lille`).

### Pornire de la fișierul `"partial": true`

Vezi „Pipeline în două niveluri" la început. Pe scurt, când construiești peste fișierul parțial:
- **Păstrează** `squad[]`, `coach.name`, `absences[]`, `venue`, `referee.name`, `confirmedXI`.
  Verifică-le (Pasul 0 / Pasul 1) dar nu le rescrie fără motiv concret.
- **Completează golurile**: `form`, `h2h`, `predictedXI`, `storyOfTheMatch`,
  `teams.<side>.stories`, `mercatoIn/Out`, `preseason`, `coach.career/country/age/tenureFrom`,
  `colors`, `shortName`, plus câmpurile per-jucător pentru primul 11 (înălțime lipsă, `foot`,
  `funfact`, `linkLine`, `career`, `pronunciation`).
- **`newsCandidates` → `news[]`** (Pasul 1.5), apoi **șterge `newsCandidates`**.
- **Șterge câmpul `partial`** — pachetul devine complet.
- Adaugă sursele tale în `sources[]` pe lângă cea a feedului.

Reguli de mapare:
- Respectă **exact** `docs/data/schema.json` (`additionalProperties: false` peste tot — nu
  adăuga câmpuri).
- Valori necunoscute: `null` pentru câmpuri tipizate ca nullable, `"n/d"` pentru string-uri
  obligatorii (`venue.name`, `formation` etc.). **Niciodată inventate.**
- `slug` = slug-ul din fixtures. `generatedAt` = timestamp ISO acum.
- `sources[]` = fiecare sursă folosită, cu `name`, `url`, `accessed` (data). Minim câteva.
- **Sursă pe afirmație.** La finalul fiecărui punct din `storyOfTheMatch[]`, din `teams.<side>.stories[].bullets[]`, din `clubFacts[]` și din `venue.stories[]` care conține o cifră, o dată, un nume propriu sau o relație (rudenie, transfer, numire), pune între paranteze drepte numărul sursei din `sources[]` (1 = prima): `... a semnat în iunie 2025. [3]`. Mai multe surse: `[2][5]`. Ecranul le arată ca trimiteri clicabile spre sursă, iar comentatorul poate verifica o afirmație în 2 secunde. Un număr care nu există în `sources[]` e o greșeală (validatorul avertizează). Faptele pe care nu le poți lega de o sursă din listă nu intră în pachet.
- `kickoff` = ISO 8601 cu offset (ex. `2026-09-03T21:45:00+03:00`).
- `predictedXI` = 11 intrări, ordonate GK → apărare → mijloc → atac. `pos` = etichetă de
  poziție din lista din schemă (GK, LB, LCB, CB, RCB, RB, LWB, RWB, DM, LCM, CM, RCM, LM, RM,
  CAM, LW, RW, LF, RF, ST, LST, RST). Ecranul așază jucătorii pe teren din `pos` + `formation`.
  Fiecare intrare are un `apiId` (id-ul jucătorului la API-Football) — copiază-l din intrarea
  corespunzătoare din `squad[]` (potrivire după nume) când poți identifica jucătorul acolo; e
  cheia care leagă numele afișat pe teren de `mc_entities` (bază de date comună pentru nume),
  deci lipsa lui înseamnă doar că acel jucător nu beneficiază de corectarea automată a numelui
  — nu invalidează pachetul.
- `confirmedXI` = `null` dacă alinierea oficială nu era publică la momentul build-ului.
- `squad[]` = tot lotul. `role` ∈ GK/DEF/MID/ATT (obligatoriu). `foot` ∈ L/R/B/null.
  Coduri de țară cu 3 litere (DNK, FRA, ITA...).
- `squad[].stats` (opțional) = agregate pe sezonul curent: `goals`, `assists`, `minutes`,
  `apps`, `yellow`, `red`, `rating` — toate nullable, **toate umplute de Nivelul 1** din
  API-Football (inclusiv `minutes`/`apps`). Nu le re-căuta în modul standard. `career`
  (istoric de cluburi cu ani) e pus de Nivelul 1 — verifică și extinde-l pentru primul 11.
- `colors` = culorile principale ale echipei (hex), pentru tricourile de pe teren. Nivelul 1
  le pune când alinierea e publică; altfel `null` și ecranul are un fallback.
- `form.stats` = agregate stil Opta puse de Nivelul 1 (`goalsForByInterval`,
  `goalsAgainstByInterval`, `cardsYellowByInterval`, `cleanSheets`, `failedToScore`,
  `penaltyScored`/`penaltyScoredPct`, `formations`, `biggestStreak`). Le folosești la fire
  narative — nu le rescrii.
- `absences[].reason` ∈ injury/suspension/doubt/other.
- `news[]` = `{date, text}`, text în română, parafrazat. `newsCandidates` (dacă exista de la
  Nivelul 1) **nu apare** în fișierul final — l-ai triat în `news[]` și l-ai șters.
- `form.recent[].score` = din perspectiva echipei (golurile ei primele, ex. „3-1").
  `homeAway` ∈ H/A/N. `comp` = numele competiției (amicalele se afișează ca „amical").
- `broadcast` (opțional, la nivel de meci) = postul TV / streaming, text liber.
- La final, fișierul complet **nu conține** `partial` și **nu conține** `newsCandidates`.

După ce scrii fișierul:
```
node scripts/validate-match.mjs docs/data/matches/<slug>.json
```
Trebuie să treacă fără eroare. Rezolvă orice `✗`. Avertismentele `!` (ex. „doar 1 portar")
sunt semnale de re-verificat, nu neapărat blocante — dar tratează-le serios.

### Antrenorii secunzi (`teams.<side>.assistants[]`)

Ecranul arată banca tehnică a fiecărei echipe (antrenori secunzi, antrenor de portari, faze fixe) și permite notarea cartonașelor
galbene/roșii pentru antrenorul principal și pentru fiecare dintre ei. Lista nu vine de la API-Football; stă într-un fișier pe club,
`docs/data/staff/<teamId>.json` (`teamId` = id-ul API-Football din URL-ul sigla echipei), pe care `scripts/apply-club-staff.mjs` îl copiază în
pachetele care n-au început de mai mult de o zi (un meci istoric își păstrează banca de atunci). Format:
`{ "teamId": 52, "name": "Crystal Palace", "assistants": [ { "name": "…", "role": "Antrenor secund", "country": "Anglia", "source": "https://…" } ], "checkedAt": "AAAA-LL-ZZ" }`.

- Pune doar oameni confirmați de **site-ul oficial al clubului** sau de presă serioasă, cu `source` pe fiecare; roluri: „Antrenor secund",
  „Antrenor principal adjunct", „Antrenor echipa întâi", „Antrenor portari", „Antrenor faze fixe". Analiștii, preparatorii fizici și academia rămân în afară.
- **Banca se schimbă odată cu antrenorul principal.** La un meci premium (deep) verifică dacă `coach` e încă antrenorul în funcție (API-Football
  întârzie la schimbări: Pierre Sage a rămas în pachetul Chelsea–Crystal Palace după ce Thomas Frank fusese numit, pe 16 noiembrie 2026) și dacă fișierul
  clubului e de după numirea lui; dacă nu, reface-l. Un fișier mai vechi de 120 de zile e raportat de script.
- Dacă nu găsești lista, nu inventa: lasă fișierul fără club — ecranul permite utilizatorului să adauge secunzi de mână.

## Modul aprofundat (meci de comentat)

Se aplică **doar când `DEPTH=deep`**. Un comentator vorbește 90 de minute — pachetul
trebuie să-i dea material, nu un rezumat. Față de modul standard, se schimbă:

**Buget.** ~50 de căutări/fetch-uri, un singur meci. Adâncimea bate viteza. Allowlist-ul de
câmpuri din prompt NU se aplică — completează dens orice câmp din schemă.

**Lotul — nu doar primul 11.** `career`, `funfact`, **`funfacts`** (+ fișierele
`docs/data/players/<apiId>.json`, vezi „Fun facts biografice per jucător"), `linkLine`,
`pronunciation`, `foot`, `height`, `lastSeason` pentru **toată rotația realistă**: primul 11 probabil + rezervele care
prind minute + orice tânăr sau transfer cu poveste. Doar jucătorii clar în afara planurilor
rămân cu câmpuri `null`. `career` = roluri, ani, realizări, goluri per club — nu doar lista
de cluburi. Wikipedia (infobox) + Transfermarkt (din fragmente) + footmercato/joueur.

**Cronicile ultimelor meciuri — pas obligatoriu, înainte de firele narative.** Datele API-Football
pot rămâne în urmă sau pot să nu acopere o competiție (la un pachet Al-Nassr, supercupa lipsea cu totul,
iar totalul de goluri al lui Ronaldo a rămas în urmă).
- Pentru **fiecare echipă** citește **cronica scrisă** a ultimelor **2 meciuri oficiale** jucate (~4 fetch-uri
  din buget): site-ul clubului / competiției, ESPN, presa sportivă. Rezumatele video nu sunt sursă.
- Pornește de la `form.recent[]`, dar verifică și dacă echipa a jucat **după** el un meci care lipsește de
  acolo (supercupă, cupă internă, turneu intercontinental, restanță): caută `<echipa> result` pe ultimele zile.
- Extrage: rezultatul și marcatorii, accidentări sau ieșiri forțate, roșii și suspendări, penalty-uri ratate,
  borne atinse (gol / meci cu număr), declarații de după meci, schimbări tactice relatate.
- **Cifrele de carieră** ale jucătorilor din povești (goluri totale, meciuri, serii) se iau de după cel mai
  recent meci jucat, cu data lor. Dacă în pachet sau în `docs/data/players/<apiId>.json` e o cifră mai veche,
  o actualizezi.
- Verifică în articol **adversarul și data**: o fază din cronica unui meci nu se atribuie altuia.
- **Meci încă nejucat sau în desfășurare** în momentul construirii: nu scrii nimic despre rezultat sau faze și
  nu folosești live text. Scrii doar că se joacă, cu **data concretă** — niciodată „în această seară” sau
  „azi”: pachetul se citește în altă zi.
- Dacă sursele nu concordă, lași afirmația deoparte. `form.recent[]` nu se rescrie de mână (vine din API).

**Unghiuri tactice și statistice, stil Opta.** Nu doar „e pe locul 4". Caută și
**calculează** (verifică aritmetica de două ori):
- procentul de goluri din faze fixe / din penalty / în ultimele 15 minute;
- distribuția golurilor marcate și primite pe intervale de 15 min (SoccerStats are pagina);
- xG vs goluri reale, supra/sub-performanță — **Understat** (`understat.com/team/{Echipa}/{an}`
  și `understat.com/match/{id}` au JSON în pagină; acoperă top-5 ligi, NU România) și
  **FBref** (SCA/GCA, progressive passes/carries, presiuni, dueluri aeriene — o pagină de club
  acoperă tot lotul);
- formațiile folosite în sezon și cum se schimbă acasă/deplasare;
- executanții de penalty / cornere / lovituri libere;
- serii: meciuri fără gol primit, fără înfrângere, fără victorie în deplasare etc.;
- The Analyst (theanalyst.com) pentru unghiul editorial pe ligile mari.

**Orașul (secțiunea de stadion).** `venue.cityInfo` = un singur string cu EXACT 3 propoziții în română despre
ORAȘUL în care se joacă (`venue.city`), nu despre stadion: ce este și unde se află (regiune, fluviu / coastă,
port, industrie), liniile mari ale istoriei și economiei, și pentru ce e cunoscut azi, cu fotbalul lui dacă are o
legătură clară. Sursa: articolul de Wikipedia al orașului; numele, datele și afirmațiile „primul / cel mai mare"
exact cum le dă sursa. Exemplu de stil (Hull): „Hull, oficial Kingston upon Hull, este un oraș-port din estul
Angliei, situat pe malul estuarului Humber, cu o istorie strâns legată de comerțul maritim și pescuit. În Evul
Mediu a devenit un important centru comercial, iar în secolele al XVIII-lea și al XIX-lea s-a dezvoltat puternic
datorită industriei navale, comerțului cu lână și pescuitului oceanic. Orașul a jucat un rol important în cel
de-Al Doilea Război Mondial, fiind puternic bombardat, iar astăzi este cunoscut pentru patrimoniul său maritim,
muzeele sale și pentru echipa de fotbal Hull City." Nu copia textul pentru alt oraș. Limite stricte (un
comentator îl poate citi pe post): cel mult 30 de cuvinte pe propoziție și 600 de caractere în total; doar fapte
simple. FĂRĂ clasamente sau superlative („cel mai mare", „al doilea", „primul", „cel mai vechi") decât dacă primul
paragraf al articolului spune exact asta; FĂRĂ număr de titluri, trofee, derby-uri sau cluburi; FĂRĂ fapte legate de
un sezon sau de data de azi; ani doar pentru evenimente datate clar de sursă, altfel secolul; dacă nu ești sigur
sau sursele diferă, lasă afirmația deoparte. Un text scurt și adevărat bate unul lung. Lipsa câmpului e prinsă de
`scripts/check-premium-complete.mjs` (`city`) și completată după aceea.

**Fire narative extinse.** Un pachet premium are OBLIGATORIU `teams.<side>.stories[]` (3–4 bare per echipă) și `commentatorResearch[]` (6–8 cărți `{topic, fact, source}`); lipsa lor e prinsă de `scripts/check-premium-complete.mjs` și completată după aceea. `storyOfTheMatch[]` = 10–14 propoziții, fiecare un unghi în sine.
`teams.<side>.stories[]` = 3–4 bare per echipă, titlu punchy + 3–5 bullet-uri, unghiuri
distincte (o bară tactică, una de om, una de context/sezon, una de miză).

**Arbitru — cifre reale.** `referee.age`, `apps`, `ycPerMatch` / `rcPerMatch` din sezonul
curent (worldreferee.com, transfermarkt profil de arbitru din fragmente), rata de penalty,
și istoricul cu **ambele** cluburi (`referee.history`). Nu lăsa pe `n/d` decât după ce ai
căutat explicit.

**Pronunție.** `pronunciation` pentru numele dificile din primul 11 și pentru orice nume
din fire narative — **scriere fonetică pe care un comentator român o citește direct** (ex.
„Ntcam" → „en-CIA-mĕ"), nu IPA. Surse: Forvo, secțiunea de pronunție din Wikipedia,
transcrieri din presă.

**Context multi-sezon** unde dă culoare: evoluția în clasament față de sezonul trecut,
golgheterul de anul trecut vs acum, antrenor la primul sezon complet etc.

**Convocări la naționala mare** — `callUps[]` acoperă toată rotația realistă, nu doar
primul 11 (la fel ca restul lotului în modul aprofundat).

**Pregătirea de vară completă.** `preseason[]` cu toate amicalele. Mercato e deja complet
de la Nivelul 1 (vezi Pasul 1.6) — în modul aprofundat doar verifici mai atent sumele
disputate/neconfirmate, nu re-cercetezi lista de la zero.

**Declarații de la conferința de presă pre-meci.** `teams.<side>.pressQuotes[]` —
2-4 declarații per echipă, de la conferința de presă premergătoare ACESTUI meci (de obicei
cu o zi înainte), nu declarații vechi sau de la un alt meci. Surse: pagina oficială de presă
a clubului, canalul YouTube/site-ul ligii, agregatoare specializate (GOAL, footmercato,
transcrieri din presa sportivă locală). Fiecare intrare: `speaker` (nume complet), `role`
(„antrenor", „căpitan" etc.), `date` (ziua conferinței), `text`. Prioritizează antrenorii
ambelor echipe — temă meci, absențe, adversar; adaugă un jucător doar dacă a spus ceva
concret și citabil (revenire, presiune, motivație). **Respectă regula de copyright de mai
jos**: preferă parafraza faptelor din declarație; dacă păstrezi o formulare directă, sub 15
cuvinte, un singur citat per sursă. Nu inventa o declarație și nu extinde una reală dincolo
de ce a spus efectiv persoana — dacă nu găsești o conferință reală pentru acest meci, lasă
`pressQuotes` gol, nu completa cu declarații generice.

## Pasul 3 — Limbă și ton

Textul liber din JSON (`storyOfTheMatch`, `stories[].bullets`, `news[].text`, `funfact`,
`linkLine`, `coach.career[].note`, `h2h.summary`, `pressQuotes[].text`) — implicit română, ton de comentator
sportiv profesionist: concis, orientat spre fapte, propoziții complete, fără umplutură.
Nu pune diacritice „stricate" — folosește UTF-8 corect (ș, ț, ă, â, î).

## Reguli de acuratețe (importante)

- **Etapa dintre scriere și meci.** Înainte să scrii despre formă sau clasament, compară `form.recent[0]` (ultimul meci) cu `form.table.played` din pachet și cu ce spun sursele. Dacă echipa a jucat și datele din pachet nu arată încă meciul, nu scrie număr de etape, loc, puncte sau serii; pune faptul cu data lui („după meciul din 27 decembrie”). Un meci programat care s-a jucat între timp nu se mai anunță la viitor.
- Orice frază care spune locul, punctele sau câte meciuri s-au jucat scrie și numărul de etape („după 17 etape”): după el se recunoaște automat când textul a rămas în urmă (`scripts/lib/text-freshness.mjs`).

- **Nu inventa date.** Info negăsită → `null` / `"n/d"` explicit, nu o presupunere.
- **Afirmațiile „premieră" / „revenire" / „record" cer o sursă care spune exact asta**, nu o
  inferență. Sunt cele mai memorabile dintr-un pachet, dar și cele mai ușor de inventat din
  greșeală. Fără o sursă explicită, prezintă faptul simplu, fără înflorire narativă.
- **Totaluri și borne (goluri sau meciuri în carieră, recorduri, „la N de borna X").** O cifră
  dintr-un articol e valabilă la data articolului, nu azi. Înainte să o scrii, oriunde în
  pachet (`storyOfTheMatch`, `stories`, `commentatorResearch`, `funfact`):
  1. notează data sursei;
  2. uită-te în `teams.<side>.form.recent[]` (meciurile și `events` din pachet) la tot ce s-a
     jucat **după** acea dată. Dacă jucătorul a marcat sau a jucat între timp, cifra e depășită:
     caută una mai nouă, care include acele meciuri. `form.recent` are doar ultimele meciuri de
     club; dacă sursa e mai veche decât ele (sau cifra include naționala), caută oricum o sursă
     din ultimele zile;
  3. scrie cifra legată de reperul ei („după golul din 4 decembrie"), niciodată doar „recent";
  4. competiția meciului o iei din `form.recent[].comp`, nu din memorie;
  5. fără intervale sau aproximări („16-17 goluri"): dacă sursele nu dau o cifră clară, omite.
  (8 decembrie 2026: un pachet spunea 987 de goluri pentru Ronaldo, cu penalty „în campionatul
  saudit"; avea în propriile date golul din 4 decembrie, deci erau 988, iar penalty-ul fusese în
  Liga Campionilor Asiei.)
- **Verifică din nou** dacă utilizatorul semnalează o eroare sau o lipsă — de obicei are
  dreptate (transferuri recente, antrenori schimbați, jucători omiși). Caută țintit și
  corectează, nu te apăra reflex.
- **Copyright**: parafrazează faptele din presă; niciun citat de peste 15 cuvinte; maxim un
  citat per sursă.
- **Actualitate**: fotbalul se schimbă rapid — prioritizează sursele cele mai recente
  (verifică datele articolelor).
