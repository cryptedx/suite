# OpenKNX Suite Nightly (Fork)

- Privater Fork von OpenKNX/suite auf Forgejo (`origin`). Bauen, Aktualisieren, Zurückgehen, Neues von OpenKNX: `docs/nightly.md`.
- Abschluss: Nach dem Merge in `main` gehört `nightly/nightly.mjs einspielen` dazu, im Hintergrund starten. Das ersetzt die App in `/Applications`.
- GitHub (`github`, `upstream`) nur mit Markos ausdrücklichem Ja.
- Eigene Änderungen klein und örtlich halten, damit Merges von OpenKNX selten kollidieren. Je Änderung ein Test unter `tests/`.
- Editor und Gerätemanager suchen beim Start von selbst im Netz. Testläufe nur mit Netzsperre und Testdaten (`nightly/probe.mjs`), nie am echten KNX-Bus.
- Nichts über Markos Anlage, ihre Geräte, Adressen oder Schwachstellen ins Repo: Zweige daraus können öffentlich werden.
- Den Datenordner der offiziellen Suite und den der Nightly nie von Hand ändern. Schlüssel und Passwörter nie ausgeben.
