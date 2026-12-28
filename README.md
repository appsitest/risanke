# Kaj naj gleda otrok?

Vodič za starše po risankah za otroke v Sloveniji — novih in klasičnih. Za vsako risanko pokaže oceno mirnosti (iz sedmih dražljajev), na kaj biti pozoren in kje jo gledati (RTV 365, YouTube, OTO, VOYO, Disney+, Netflix, HBO Max, Nickelodeon, Cartoon Network …), z oznako, ali je plačljivo.

- `index.html` — stran (filtri po starosti, obdobju, platformi, »pred spanjem«, »samo brezplačno«)
- `data.json` — risanke, platforme in cene

Stran naloži `data.json` s `fetch`, zato jo odpri prek strežnika, npr.:

```sh
python3 -m http.server
```

in obišči http://localhost:8000.

## Zrcaljenje na GitLab

Vsak push na GitHub se samodejno prenese na GitLab (`.github/workflows/gitlab-mirror.yml`). Za vklop v nastavitvah GitHub repozitorija (Settings → Secrets and variables → Actions) dodaj:

- **Secret** `GITLAB_TOKEN`: GitLab Project Access Token z vlogo *Maintainer* in pravico `write_repository`
- **Variable** `GITLAB_REPO`: pot projekta na GitLabu, npr. `uporabnik/risanke`
- (neobvezno) **Variable** `GITLAB_HOST`, če ne uporabljaš `gitlab.com`

Brez teh nastavitev se korak preskoči z opozorilom.

## Glasba skupaj (`glasba/`)

Ločena aplikacija: en telefon odpre sobo in izbira glasbo, drugi se pridružijo s kodo QR in jo hkrati predvajajo. Nima strežnika niti gradnje.

- `app.js` — sobe, ura, seznam in prikaz; `players.js` — predvajalniki za datoteke, YouTube in Spotify
- Telefoni se povežejo neposredno (WebRTC). Če omrežje tega ne dovoli, gredo ukazi prek javnih posrednikov MQTT (`relay.js`, šifrirano); datoteke se prenašajo samo neposredno.
- Lastna strežnika nastaviš z `?posrednik=gostitelj:vrata` in `?mqtt=wss://…`.
- `vendor/` — [PeerJS](https://peerjs.com) 1.5.5 in [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4, oba z licenco MIT
