# Asura Tracker – Anleitung

## Wie es funktioniert
- **GitHub-Automatik** holt alle 30 Minuten den kompletten Asura-Katalog (alle Serien mit Chapter-Nummern,
  Status, Early Access) und legt ihn als `data/catalog.json` ab. Sie kennt deine Liste nicht.
  Sofort aktualisieren: Repository → **Actions** → „Asura-Katalog aktualisieren“ → **Run workflow**.
- **Die Webseite** (GitHub Pages) liest den Katalog und rechnet für deine Serien aus, was neu ist.
- **Deine Liste** liegt in Firebase (wie beim Laufkalender). Die geheime Kennung steht nur im Link `?k=…`.
  Ohne Firebase speichert die Seite nur im jeweiligen Browser.

## Einmalig: Firebase einrichten (ca. 5 Minuten)
1. https://console.firebase.google.com → **Projekt hinzufügen**, Name z. B. `asura-tracker`, Analytics aus.
2. **Build → Firestore Database → Datenbank erstellen** · Standort `europe-west3 (Frankfurt)` · **Produktionsmodus**.
3. Reiter **Regeln**: alles ersetzen durch den Inhalt von `firestore.rules` → **Veröffentlichen**.
4. Zahnrad → **Projekteinstellungen** → „Meine Apps“ → **</>** (Web) → Name eingeben → **App registrieren**.
5. Den Block `firebaseConfig = { … }` in `config.js` hinter `firebase:` eintragen (statt `null`).

## Erste Benutzung
1. Seite öffnen → ⚙ → **Neue Liste anlegen**. Du landest auf deinem persönlichen Link (`…?k=…`).
2. ⚙ → **Liste aus der alten PC-Version übernehmen** → `data.json` wählen.
3. ⚙ → **Link kopieren** → auf dem iPhone in Safari öffnen → Teilen → **Zum Home-Bildschirm**.

Den Link nicht öffentlich posten – wer ihn kennt, kann deine Liste ändern.

## Bedienung
| Reiter | Wofür |
|---|---|
| **Lesen** | Aktive Serien. Neue Chapter oben, gruppiert nach Priorität ★★★ Top / ★★ Normal / ★ Nebenbei |
| **Einstieg** | Stand unbekannt. **Stand suchen**: Chapter aus der Mitte öffnen, „kenn ich / kenn ich nicht“ – nach ca. 9 Schritten bist du da |
| **Merkliste** | Will ich anfangen. Auch Titel, die es noch nicht auf Asura gibt – sie werden automatisch gesucht |
| **Abgebrochen** | Stand bleibt gespeichert, keine „Neu“-Meldungen |

- **▶ Ch. X lesen** öffnet das Chapter auf Asura und hakt es ab. **✓ Alle gelesen** = aktueller Stand.
- 🔒 = Early Access, mit Uhrzeit, ab wann es frei ist.
- Gelb = Status geändert (z. B. **abgeschlossen**), mit „OK“ bestätigen.
- **⋯** an jeder Serie: Kategorie, Priorität, Stand, Notiz, Entfernen.
- ⚙ → **Liste als Datei sichern** für ein Backup.

## Unterwegs ohne Internet
- **Tracker offline:** Nach einmaligem Öffnen mit Internet startet die Seite auch ohne Netz (letzter Asura-Stand).
  „Gelesen“-Markierungen und andere Änderungen werden auf dem Gerät gespeichert und automatisch hochgeladen,
  sobald wieder Internet da ist (Hinweis oben: 📴 Offline / ⏳ wird gespeichert).
- **Chapter selbst offline lesen:** über **Asura Offline** (https://asura.gg, Teil von Asura+ Premium).
- **🧳 Für die Fahrt vorbereiten** (Reiter „Lesen“): zeigt alle Serien mit ungelesenen Chaptern nach Priorität,
  mit Link zu Asura Offline. Geladene Serien abhaken – kommt danach ein neues Chapter, ist der Haken wieder weg.
  Die Haken gelten pro Gerät (also z. B. nur auf dem Tablet).
- Vor der Abfahrt: Tracker und Asura Offline einmal im **Flugmodus** öffnen und testen.
