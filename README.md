# Asura Tracker

Zeigt mir nur **meine** Manhwa von [Asura Scans](https://asurascans.com): neue Chapter (nach Priorität sortiert),
abgeschlossene Serien, Wiedereinstieg mit Stand-Suche, Merkliste und abgebrochene Serien.

- **Webseite:** GitHub Pages (`index.html`, `app.js`, `config.js`)
- **Asura-Daten:** `data/catalog.json` – wird von der GitHub-Automatik alle 30 Minuten aktualisiert
  (`.github/workflows/update-catalog.yml`, Skript `scripts/update_catalog.py`)
- **Meine Liste:** Firebase Firestore, Dokument `trackers/<geheime Kennung>` (Kennung steht nur im Link `?k=…`)

Einrichtung und Bedienung: [ANLEITUNG.md](ANLEITUNG.md)
