# Kaj naj gleda otrok?

Vodič za starše po risankah za otroke v Sloveniji — novih in klasičnih. Za vsako risanko pokaže oceno mirnosti (iz sedmih dražljajev), na kaj biti pozoren in kje jo gledati (RTV 365, YouTube, OTO, VOYO, Disney+, Netflix, HBO Max, Nickelodeon, Cartoon Network …), z oznako, ali je plačljivo.

- `index.html` — stran (filtri po starosti, obdobju, platformi, »pred spanjem«, »samo brezplačno«)
- `data.json` — risanke, platforme in cene

Stran naloži `data.json` s `fetch`, zato jo odpri prek strežnika, npr.:

```sh
python3 -m http.server
```

in obišči http://localhost:8000.
