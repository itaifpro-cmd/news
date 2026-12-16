# Mein Briefing

Deine persönliche Nachrichtenseite: Claude liest zweimal am Tag deine Quellen, wählt aus, was zu deinen Interessen passt, und schreibt daraus eine Ausgabe mit Aufmacher, Briefing, Artikeln, Bildern und Quellen.

## So funktioniert es

```
GitHub Actions („Feeds holen“, 6× täglich)
  └─ holt ~30 RSS-Feeds + Google-News-Suchen aus deinem Profil
     └─ Branch "feeds" → feeds.json (Titel, Teaser, Bilder)

Claude-Routine (06:47 und 18:47)
  └─ ROUTINE.md: Kandidaten sichten → per WebSearch prüfen → auf Deutsch schreiben
     └─ data/edition.json + data/archive/ → Push auf main

Cloudflare Pages (baut bei jedem Push auf main)
  └─ Passwortschutz (functions/_middleware.js) → index.html zeigt die aktuelle Ausgabe
```

## Anpassen

- **Auf der Seite:** Einstellungen (Regler-Symbol oben rechts) → Themen gewichten, neue Themen mit Stichwörtern anlegen, Begriffe stummschalten. Das wirkt sofort. Mit einem GitHub-Token („Ins Repo speichern“) übernimmt auch die Redaktion die Änderungen ab der nächsten Ausgabe.
- **Beim Lesen:** „Mehr davon“ / „Weniger davon“ unter jedem Artikel und das Lesezeichen zum Merken. Beides landet im Feedback für die Redaktion.
- **Im Chat mit Claude:** z. B. „Mehr zu Formel 1, keine Fußball-Transfers mehr“. Claude passt dann `config/profile.json` an.
- **Quellen:** `config/sources.json`.

### GitHub-Token für „Ins Repo speichern“

GitHub → Settings → Developer settings → Fine-grained tokens → *Only select repositories*: dieses Repo → Permissions → *Contents: Read and write*. Der Token wird nur im Browser gespeichert.

## Veröffentlichen: privat mit Passwort (Cloudflare Pages)

Die Seite soll nur für dich sichtbar sein. GitHub Pages ist immer öffentlich, deshalb läuft sie auf Cloudflare Pages (kostenlos, auch mit privatem Repo). Ohne Passwort liefert der Server nichts aus, auch nicht die Daten-Dateien. Ist kein Passwort hinterlegt, bleibt die Seite komplett gesperrt.

1. Repo auf GitHub **privat** lassen.
2. https://dash.cloudflare.com → *Workers & Pages* → *Create* → *Pages* → *Connect to Git* → GitHub verbinden und nur dieses Repo freigeben → Repo wählen.
3. Build-Einstellungen: Production branch `main`, Framework preset *None*, Build command `bash scripts/build-site.sh`, Build output directory `_site`.
4. Vor dem ersten Deploy oder direkt danach: *Settings* → *Variables and Secrets* → *Add* → Typ *Secret*, Name `SITE_PASSWORD`, Wert: ein langes Passwort (mindestens 8 Zeichen, besser 16+). Danach unter *Deployments* einmal *Retry deployment*.
5. *Settings* → *Builds* → *Branch control*: Preview-Deployments auf *None* stellen (der Branch `feeds` wird 6× täglich aktualisiert und soll nichts bauen).
6. Seite unter `https://<projekt>.pages.dev` öffnen. Benutzername egal, Passwort wie hinterlegt. Der Browser merkt es sich.

Optional statt Passwort: *Zero Trust* → *Access* → Anwendung für `<projekt>.pages.dev` mit Login per E-Mail-Code nur für deine Adresse.

### Öffentliche Variante (nicht empfohlen)

`.github/workflows/pages.yml` kann die Seite auf GitHub Pages veröffentlichen: in `config/site.json` `"deployPages": true` setzen und unter Settings → Pages *GitHub Actions* wählen. Dann ist sie für alle sichtbar, die die Adresse kennen.

## Sicherheit

- Fremde Inhalte (Feeds, Webseiten) gelten als Daten. `scripts/guard.mjs` erkennt typische untergeschobene Anweisungen und versteckte Zeichen. Solche Meldungen kommen gar nicht erst bei der Redaktion an.
- `node scripts/edition.mjs publish` lehnt Ausgaben mit verdächtigen Formulierungen, HTML, unsicheren Links (nur öffentliche https-Adressen) oder Bildern, die nicht aus den Feeds stammen, ab.
- `.claude/settings.json` sperrt für Claude in diesem Repo Werkzeuge, die die Redaktion nicht braucht (Web-Abrufe, `curl`, `gh`, Trigger/Sessions, E-Mail, Kalender und andere Konnektoren).
- Die Seite setzt alle Texte escaped ein und öffnet nur `https://`-Links.

## Lokal ansehen

```bash
python3 -m http.server 8000
```

Dann http://localhost:8000 öffnen.
