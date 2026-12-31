# OpenKNX Suite Nightly (Fork)

- Privater Fork von OpenKNX/suite auf Forgejo (`origin`). Bauen, Aktualisieren, Zurückgehen, Neues von OpenKNX: `docs/nightly.md`.
- Abschluss: Nach dem Merge in `main` gehört `nightly/nightly.mjs einspielen` dazu, im Hintergrund starten. Das ersetzt die App in `/Applications`.
- GitHub (`github`, `upstream`) nur mit Markos ausdrücklichem Ja.
- Eigene Änderungen über 300 Zeilen: erst den Plan prüfen lassen, dann bauen, dann den Code prüfen lassen, dann `main`. Was von OpenKNX kommt, zählt nicht mit.
- Eigene Änderungen klein und örtlich halten, damit Merges von OpenKNX selten kollidieren. Je Änderung ein Test unter `tests/`.
- Eigene Änderungen am Verhalten (gilt nicht für reine Doku und Merges von OpenKNX):
  1. Erst den Test schreiben und laufen lassen. Er muss am fehlenden Verhalten scheitern, nicht an einem Tippfehler oder Import. Dann bauen, bis alles grün ist.
  2. Vor dem Code-Review die Gegenprobe: im neuen Code nacheinander ein paar naheliegende Fehler einbauen (Bedingung umdrehen, Grenze verschieben, Aufruf weglassen). Bleibt dabei alles grün, den Test verbessern. Danach jeden Fehler zurücknehmen und die Tests noch einmal laufen lassen.
  3. Bestätigte Befunde aus dem Review möglichst erst mit einem scheiternden Test nachstellen, dann beheben.
  4. Im PR kurz nennen: woran der Test zuerst scheiterte, welche Fehler die Gegenprobe fand.
- Editor und Gerätemanager suchen beim Start von selbst im Netz. Testläufe nur mit Netzsperre und Testdaten (`nightly/probe.mjs`), nie am echten KNX-Bus.
- Nichts über Markos Anlage, ihre Geräte, Adressen oder Schwachstellen ins Repo: Zweige daraus können öffentlich werden.
- Den Datenordner der offiziellen Suite und den der Nightly nie von Hand ändern. Schlüssel und Passwörter nie ausgeben.
