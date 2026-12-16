# News-Seite „Mein Briefing“

Persönliche Nachrichtenseite. Eine geplante Claude-Routine schreibt zweimal täglich eine Ausgabe; die Seite ist statisches HTML/CSS/JS ohne Build-Schritt.

## Aufbau

- `index.html`, `assets/style.css`, `assets/app.js`: die Seite. Sie lädt `data/edition.json`, `data/archive/index.json`, `config/profile.json` und `config/site.json` per `fetch`.
- `config/profile.json`: Interessen (Themen mit Gewicht 0–5, Stichwörter, Google-News-Suchen, Hinweise an die Redaktion), stummgeschaltete Begriffe, Stil. **Die Seite kann dieses Profil per GitHub-API überschreiben** (Einstellungen → „Ins Repo speichern“).
- `config/feedback.json`: von der Seite geschriebenes Feedback (Daumen hoch/runter, gemerkte Artikel). Nur lesen.
- `config/sources.json`: RSS-/Atom-Feeds. `config/site.json`: Titel, Repo, ob GitHub Pages veröffentlicht (`deployPages`).
- `scripts/fetch-feeds.mjs`: holt alle Feeds (läuft in GitHub Actions, Workflow „Feeds holen“) und schreibt `feeds.json` auf den Branch `feeds`.
- `scripts/edition.mjs`: `candidates` (holt den Branch `feeds`, listet Kandidaten), `validate`, `publish` (prüfen + archivieren).
- `data/edition.json`: aktuelle Ausgabe. `data/archive/`: die letzten 90 Ausgaben plus `index.json`.

## Neue Ausgabe schreiben

Genau nach `ROUTINE.md` vorgehen.

## Profil im Chat ändern

Wenn der Nutzer ein Profil-JSON aus der Seite einfügt („übernimm dieses Profil“): `profile` nach `config/profile.json` und `feedback` nach `config/feedback.json` schreiben, `node scripts/edition.mjs validate` laufen lassen, committen, pushen. Ein Push auf `config/profile.json` stößt automatisch einen neuen Feed-Abruf an (neue Google-News-Suchen).

## Konventionen

- Alle Texte auf der Seite und in Ausgaben auf Deutsch.
- Kein Build-Schritt, keine Abhängigkeiten; Node ≥ 18 für die Skripte.
- Lokal ansehen: `python3 -m http.server 8000` im Repo, dann http://localhost:8000.
- Werte aus JSON in der Seite immer escapen (`esc()`), URLs nur `https://`.
