# Dnevna posodobitev podatkov

Navodila za samodejno dnevno posodobitev `data.json`.

## Kaj se prikaže

- Na strani so samo **ocenjene risanke** (seznam `cartoons`).
- Risanke v seznamu `review` so najdene, a še neocenjene; na strani se ne prikažejo.
- Ponudnik (`platforms`), ki nima nobene risanke, se na strani ne prikaže.

## Naloga

1. Za vsako risanko v `review` poišči zanesljive podatke:
   - izvirni naslov, leto in studio;
   - ali ima dialoge;
   - tempo;
   - kje se predvaja v Sloveniji;
   - obstoječe ocene, npr. na Alani (alaniroots.com: nizka / zmerna / visoka stimulacija) ali Common Sense Media.
2. Če je podatkov dovolj za pošteno oceno, risanko premakni iz `review` v `cartoons`. Uporabi enaka polja kot obstoječi vnosi:
   - `t`, `o`, `e`, `a`, `p`, `r`, `lang`, `y`, `w`, `old`, `yr`, `ytq`, `q`, `sl`;
   - `src` nastavi na `"v5"`;
   - `alani` in `s` sta viri, oblike `{n, u}`;
   - `en` je angleški prevod polj `t`, `o`, `y` in `w`.
3. Za ponudnike brez risank, trenutno RTV 365 – Čist hudo (`rtvch`), poišči risanke, ki jih ponudnik zares predvaja, in jih dodaj v `p` obstoječih ali novih risank.
4. **Ponudba:** veliko risank ima kot ponudnika le YouTube (`"p": ["yt"]`). Vsak dan preveri nekaj teh, ali jih predvajajo tudi RTV 365, VOYO, OTO, Netflix, Disney+ ali HBO Max v Sloveniji, in ponudnika dodaj samo z virom v `s`. Katalog Alani pri risankah navaja tudi platforme.
5. **Povezave Alani:** kjer `alani.u` kaže le na katalog (`/risanke`), poišči stran posamezne risanke (`/risanke/<ime>`) in jo zamenjaj; `alani.l` nastavi na `"stran risanke"`.
6. Lahko dodaš tudi nove risanke s ponudbe RTV 365 (Živ žav), VOYO, OTO in iz kataloga Alani, ki jih še ni.

## Ocena dražljajev `r` (7 števil, 1 = mirno … 5 = zelo intenzivno)

Vrstni red: zvočni učinki, glasba, količina govora, vizualna nasičenost, kontrasti in bliskanje, dinamičnost, napetost.

- Če Alani risanko označi kot nizko stimulacijo, so vrednosti večinoma 1–2.
- Pri zmerni stimulaciji so vrednosti večinoma 2–3.
- Pri visoki stimulaciji so vrednosti 4–5 pri dinamiki, zvoku in vizualni nasičenosti.

## Pravila

- **Ničesar si ne izmišljuj.** Če podatka ne najdeš, risanka ostane v `review`.
- Ne trdi, da je risanka na ponudniku, če tega nisi preveril.
- Slovenska besedila naj bodo slovnično pravilna, v vikanju, kratka.
- Na začetek seznamov `changes` in `changesEn` dodaj kratek opis sprememb, nastavi `updated` na današnji datum.
- Spremembe naredi samo, če si kaj zares dopolnil. Sicer ne objavljaj ničesar.
- Pred objavo preveri, da je `data.json` veljaven JSON in da vsaka risanka v `p` uporablja ključe, ki obstajajo v `platforms`.
- Pred objavo zaženi `python3 tools/share_pages.py`, ki obnovi strani za deljenje v mapi `r/`. Če tega ne narediš, jih po objavi obnovi delovni tok »Strani za deljenje«.
- Objavi z `git commit` in `git push origin main`. GitHub Pages se objavi sam.

## Neposredne povezave na ponudnike
- Gumb ponudnika pri risanki vodi (po vrsti): `pu[k]` → vir v `s` na strani risanke (Živ žav `/predvajaj/` ali `/oddaja/`, VOYO `/serija/`) → iskanje te risanke na platformi (Netflix, Disney+, YouTube) ali Google `site:` iskanje.
- Ko najdeš preverjeno stran risanke na platformi, jo dodaj kot `"pu": {"<ključ ponudnika>": "<URL>"}`. Če ima risanka pri ponudniku drug naslov (npr. Bluey = Brina na RTV), dodaj `"pq": {"rtv": "Brina"}`.
- URL-jev ne ugibaj: dodaj samo tiste, ki jih najdeš v iskanju ali na strani ponudnika.
- Jezik po ponudnikih: `lang` je privzeti jezik risanke; če je pri posameznem ponudniku drugačen (npr. na VOYO sinhronizirano, na YouTubu v izvirniku), dodaj `"pl": {"voyo": "sinh", "yt": "tuje"}`. Vrednosti: slo, sinh, brez, tuje, preveri. Samo s preverjenim virom.

## TV spored
- `spored.json` samodejno osvežuje workflow „TV spored risank“ (vsaki 2 uri) iz javnega sporeda RTV SLO. Ne urejaj ga ročno; pred pushem naredi `git pull --rebase`.
- Risanke iz sporeda, ki jih še ni v `cartoons` (na strani piše »še ni ocenjena«), so dobri kandidati za dodajanje — preberi `spored.json` in jih oceni z viri.
- Kanal OTO: javnega sporeda zaenkrat nismo našli (tv-spored.siol.net/kanal/oto izpiše »Za izbrane filtre ni sporeda«, 24ur.com nima strani s sporedom). Če se pojavi zanesljiv vir, ga dodaj v tools/spored.py (OTO je otroški kanal — vse oddaje so za otroke).

### Ocena za cel kanal (`ch`)
Vnos s poljem `"ch":"JimJam"` je približna ocena za vse oddaje tega kanala, ki še nimajo svoje ocene. V sporedu se še vedno izpiše pravi naslov oddaje. Ko oddajo oceniš posebej, ima njena ocena prednost.
