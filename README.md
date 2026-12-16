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

GitHub Pages („Seite veröffentlichen“)
  └─ index.html zeigt die aktuelle Ausgabe
```

## Anpassen

- **Auf der Seite:** Einstellungen (Regler-Symbol oben rechts) → Themen gewichten, neue Themen mit Stichwörtern anlegen, Begriffe stummschalten. Das wirkt sofort. Mit einem GitHub-Token („Ins Repo speichern“) übernimmt auch die Redaktion die Änderungen ab der nächsten Ausgabe.
- **Beim Lesen:** „Mehr davon“ / „Weniger davon“ unter jedem Artikel und das Lesezeichen zum Merken. Beides landet im Feedback für die Redaktion.
- **Im Chat mit Claude:** z. B. „Mehr zu Formel 1, keine Fußball-Transfers mehr“. Claude passt dann `config/profile.json` an.
- **Quellen:** `config/sources.json`.

### GitHub-Token für „Ins Repo speichern“

GitHub → Settings → Developer settings → Fine-grained tokens → *Only select repositories*: dieses Repo → Permissions → *Contents: Read and write*. Der Token wird nur im Browser gespeichert.

## Veröffentlichen mit GitHub Pages

1. Repo → Settings → Pages → Source: **GitHub Actions** (bei privaten Repos braucht das GitHub Pro; sonst das Repo öffentlich machen).
2. In `config/site.json` `"deployPages": true` setzen und pushen.

## Lokal ansehen

```bash
python3 -m http.server 8000
```

Dann http://localhost:8000 öffnen.
