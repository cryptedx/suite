# OpenKNX Suite Nightly

Eigene Fassung der [OpenKNX Suite](https://github.com/OpenKNX/suite) mit eigenen Änderungen. Sie steht als „OpenKNX Suite Nightly“ (blaues Symbol) neben der offiziellen App und teilt nichts mit ihr:

| | Nightly | offiziell |
|---|---|---|
| App | `/Applications/OpenKNX Suite Nightly.app` | `/Applications/OpenKNX Suite.app` |
| Daten | `~/Library/Application Support/OpenKNX/Suite Nightly` | `~/Library/Application Support/OpenKNX/Suite` |
| Port | 6570 | 6569 |

Der Hinweis auf offizielle Updates ist in der Nightly aus. Einen Hintergrunddienst gibt es nicht.

## Aktualisieren

Nach jedem Merge in `main`:

    nightly/nightly.mjs einspielen

Das baut `origin/main` in `~/Werkzeuge/openknx-nightly`, lässt die Tests laufen, signiert mit dem Zertifikat „Apple Development“ und startet die App zur Probe mit leeren Daten und gesperrtem Netz. Erst dann wird getauscht. Läuft die App, wartet das Skript, bis sie geschlossen ist (`--warten <Minuten>`, sonst 120). Es läuft immer nur ein Einspielen zugleich. Schlägt etwas fehl, bleibt die alte Fassung stehen.

Vor jedem Tausch landen App und Daten in `~/Backups/2026-12-27-openknx-nightly/<Zeit>`. Die letzten fünf bleiben, ältere löscht das Skript endgültig. Darin können Projektschlüssel liegen.

## Lokales Netzwerk

Meldet die App `EHOSTUNREACH`, obwohl das Gerät erreichbar ist, blockt meist macOS: Systemeinstellungen > Datenschutz & Sicherheit > Lokales Netzwerk. Alle Electron-Apps derselben Version tragen im Hauptprogramm dieselbe Kennung (`LC_UUID`), und macOS verwechselt sie dann. Deshalb setzt `nightly/programmkennung.mjs` beim Bauen eine eigene, immer gleiche Kennung. Prüfen: `dwarfdump --uuid` auf das Programm in `Contents/MacOS`. Nach dem ersten Einspielen damit fragt macOS womöglich noch einmal nach der Freigabe. `zurueck` auf eine ältere Fassung bringt die alte Kennung zurück.

## Unverschlüsselte Telegramme im gesicherten Tunnel

Manche IP-Schnittstelle prüft die Anmeldung, schickt die Telegramme vom Bus danach aber unverschlüsselt. OpenKNX verwirft sie, und jedes Gerät gilt als „nicht erreichbar“. Diese App nimmt sie an, bis das erste verschlüsselte Telegramm kommt. Was die App sendet, bleibt verschlüsselt. Der Preis:

- Schickt die Schnittstelle offen, kann jeder mitlesen, der den Netzverkehr sieht. Das liegt an der Schnittstelle, nicht an der App, und betrifft auch ihre Bestätigungen, die das Gesendete wiederholen.
- Wer die Verbindung im Netz verändern kann, könnte falsche Antworten einschleusen, auch beim Programmieren, etwa ein erfolgreiches Prüfen vortäuschen. Bei einer Schnittstelle, die richtig verschlüsselt, geht das nur, solange noch kein verschlüsseltes Telegramm ankam.

War das Telegramm-Protokoll (Einstellungen > Diagnose) beim Verbinden an, steht dort `unencrypted`.

## Reservierter Tunnel

Steht im Namen eines Tunnels „reserviert“, „reserved“ oder „Home Assistant“, benutzt die App seinen Zugang nie selbst. Sonst nähme sie ihn, sobald er frei ist, etwa während Home Assistant neu startet. Den Namen ändert man in der App: Tunnel unter der Schnittstelle anklicken, Eigenschaften, „Name“. Das Passwort des Tunnels steht dort verdeckt. Ins Gerät geht der Name nicht.

Teilen sich mehrere Tunnel ein Passwort und einer davon ist reserviert, sind es alle. Einen Zugang, den jemand von Hand eintippt, benutzt die App trotzdem. Die Namen kennt sie nur aus einem entsperrten Projekt. Ist es gesperrt oder nicht gewählt, wäre ein im Schlüsselbund der App gespeicherter Zugang nicht geschützt. Dasselbe gilt für einen Tunnel, dessen Passwort im Projekt fehlt; nach dessen Zugang kann die App auch fragen. Liegt dieselbe Schnittstelle in mehreren Projekten, muss der Name in jedem stehen. Eine schon offene Verbindung bleibt beim Umbenennen bestehen. Lässt die Schnittstelle unverschlüsselte Verbindungen zu, wählt sie den Tunnel dort selbst.

## Tunnel fest wählen

Unter **Einstellungen > Verbindungen > Eigene Tunnel** gibt es beim Hinzufügen und Bearbeiten das Feld „Tunnel“. „Automatisch“ ist die Vorgabe und verhält sich wie bisher. Ist ein Tunnel fest gewählt, nimmt die App nur diesen. Ist er belegt oder fehlt sein Zugang, kommt eine Meldung; auf einen anderen Tunnel oder eine andere Schnittstelle weicht sie nicht aus, auch nicht, wenn die Schnittstelle länger still ist. Das gilt auch für den Gerätemanager und den MCP-Server.

- Die Liste kommt aus dem geöffneten Projekt (mit Namen), aus hinterlegten Zugängen und aus dem, was die Schnittstelle über ihre Tunnel meldet. Die Anzahl ist nirgends festgelegt. Ist nichts bekannt oder antwortet die Schnittstelle nicht, steht dort nur „Automatisch“ und eine schon gespeicherte Wahl.
- Gespeichert wird die Benutzernummer von KNX IP Secure, nicht die Adresse des Tunnels: Manche Schnittstelle vergibt die Adresse des nächsten Tunnels, und daran soll die Verbindung nicht scheitern.
- Reservierte Tunnel sind ausgegraut. Wird der gewählte Tunnel später reserviert, benutzt die App ihn nicht mehr.
- Die Wahl gilt für genau diese IP-Adresse mit diesem Port und ab der nächsten Verbindung. Für eine gefundene Schnittstelle legt man einen eigenen Tunnel mit derselben IP-Adresse an. Ändert sich die IP-Adresse, muss der Eintrag mit.
- Ohne IP Secure geht es nicht: Anfordern lässt sich ein Tunnel dort nur über seine Adresse, und nicht jede Schnittstelle hält sich daran. Der Dialog sagt das. Verbindungen über die Cloud betrifft die Wahl nicht.

Teile: `src/shared/server/knxip/tunnel-choices.js` (Liste), `connections.js` (gespeicherte Wahl), `secure-access.js` (nur dieser Zugang), `src/shared/ui/connections-section.js` (Feld).

## Versuch: Tunneltabelle ab 0

Manche Schnittstellen (SCN-IP000.03, SCN-IP100.03) geben bei Secure Tunneling jedem Benutzer den nächsten Tunnel, der letzte bekommt keinen. Steht in der **Beschreibung des Geräts** der Text `[Tunnel ab 0]`, schreibt die App die Zuordnung ab 0 statt ab 1. Ohne diesen Text und bei allen anderen Geräten ändert sich nichts. **An einem echten Gerät ist das nicht erprobt.**

Setzen oder Entfernen macht nur die IP-Konfiguration fällig. „Partiell“ überträgt dann nur diese (Namen, IP-Einstellungen, Tunneladressen, Passwörter, Tabelle) und startet das Gerät neu, das Anwendungsprogramm bleibt. Zurück geht es genauso, ohne den Text. Lehnt das Gerät den Platz 0 ab, bricht das Programmieren ab.

**Vergibt das Gerät danach keinen Tunnel mehr,** fragt die App nicht von selbst nach einem anderen Zugang. Dann eine feste Tunnelwahl auf „Automatisch“ stellen und alle Tunnel der Schnittstelle in „reserviert“ umbenennen. Beim nächsten Verbinden fragt die App; dort Benutzer 1 und das Passwort der Inbetriebnahme eingeben. Ob ein Gerät Benutzer 1 einen Tunnel gibt, vor dem Versuch auf demselben Weg prüfen, oder mit gesperrtem Projekt: Dann fragt die App beim Start des Gruppenmonitors. „Verbindung testen“ eignet sich weniger, es probiert das Passwort erst bei den Benutzern ab 2 und kann vorher abbrechen.

## Zurückgehen

    nightly/nightly.mjs status
    nightly/nightly.mjs zurueck

`zurueck` holt die vorige App. Die Daten bleiben auf dem heutigen Stand. Noch einmal `zurueck` geht wieder vor. Eine bestimmte Sicherung: `zurueck <Name>`.

`--mit-daten` holt auch den Datenstand der Sicherung. **Schlüssel und Änderungen, die danach entstanden sind, fehlen dann in der App;** sie liegen noch in der Sicherung, die das Skript vorher anlegt, bis fünf neuere sie verdrängen. Also nur, wenn es sein muss.

Meldet das Skript einen Ordner `liegengeblieben-…`, wurde ein Lauf mitten im Tausch abgebrochen. Darin liegt der Stand davor. Das Skript löscht ihn nie.

Das nächste `einspielen` installiert wieder `main`. Soll eine Änderung wegbleiben, sie dort per `git revert` herausnehmen.

## Neues von OpenKNX holen

`status` nennt die neueste Veröffentlichung und ob sie schon enthalten ist. Wenn nicht (Testversionen `test/…` lassen wir aus, außer OpenKNX bittet uns, eine zu prüfen):

    git fetch upstream tag <Tag> --no-tags
    git switch -c openknx-<Tag> origin/main
    git merge <Tag>

Immer mergen, nie rebasen. Bei Konflikten gewinnt für Name, Kennung, Port und Datenordner die Nightly; `tests/nightly/kennung.test.mjs` prüft das. Hat OpenKNX eine eigene Änderung übernommen, gilt deren Fassung. Danach PR, Merge, `einspielen`.

## Touch ID statt Projektpasswort

Beim Öffnen oder Entsperren „Künftig mit Touch ID öffnen“ anhaken und das Projektpasswort ein letztes Mal eingeben. Danach reicht der Finger, auch beim Export. Das Passwort eintippen geht immer weiter. Häkchen weg heißt: wieder vergessen.

- Das Passwort liegt verschlüsselt in `suite/desktop/touch-id.json` im Datenordner. Den Schlüssel dazu hat nur der Sicherheitschip dieses Macs, und er benutzt ihn nur nach einem Fingerabdruck. Es kommt weder in den Schlüsselbund noch in ein Protokoll.
- Kommt am Mac ein Finger dazu oder geht einer weg, ist der Schlüssel ungültig: Passwort einmal eintippen, dann gilt Touch ID wieder.
- Touch ID erscheint von selbst, sobald das Projekt gebraucht wird. Hat es sich selbst gesperrt (Zeit unter **Einstellungen > Verschlüsselte Projekte**, 0 = nie), kommt es, sobald jemand zurück ist: Das Fenster kommt nach vorn, die Maus bewegt sich oder eine Taste wird gedrückt. Das gilt auch, wenn gerade ein anderer Reiter vorn liegt. Vor einem leeren Stuhl springt nichts auf; bis dahin verdeckt ein Dialog „ist gesperrt“ das Projekt. Das Passwortfeld kommt erst nach einem Abbruch, über „Passwort eingeben“ oder wenn Touch ID gerade nicht geht.
- Die Sicherungen enthalten die Datei auch. Auf einem anderen Mac oder ohne den Finger ist sie wertlos.

Teile: `src/suite/desktop/touch-id.swift` (Chip), `src/suite/desktop/touch-id.mjs` (App), `src/shared/desktop-kit/touch-id-bridge.mjs` (Verbindung zur Seite), `src/shared/ui/touch-id.js` (Oberfläche). Den Helfer aus Swift baut nur `nightly/nightly.mjs`; fehlt er, bleibt es beim Passwort.

Der Test am echten Chip wird übersprungen, wenn der Bildschirm sicher erkannt gesperrt ist: Dann verweigert der Chip jeden Dienst. Entsperrt läuft er, außer der Mac meldet Touch ID selbst als nicht nutzbar.

## Einstellungen mit ⌘,

⌘, (unter Windows und Linux Strg+Komma) oder „Einstellungen …“ im App-Menü öffnet die Einstellungen des aktiven Fensters: Editor, Gerätemanager oder Virtual. Es ist derselbe Weg wie ein Klick auf den Reiter; eine begonnene Eingabe im Textfeld wird vorher übernommen. Ist ein Dialog oder „Suche zusammenstellen“ offen, passiert nichts. Das Startfenster hat keine Einstellungen, dort ist der Eintrag grau.

Teile: `src/shared/ui/settings-key.js` (Kürzel), `src/shared/desktop-kit/menu.mjs` (Eintrag), `src/shared/desktop-kit/settings-bridge.mjs` (Verbindung zur Seite).

## Katalog auf neue Versionen prüfen

Im Reiter „Katalog“ vergleicht „Auf neue Versionen prüfen“ den Katalog und die Geräte des offenen Projekts mit dem Online-Angebot. Die Spalte „Online-Status“ zeigt das Ergebnis, „Im Projekt“ die Adressen. Geräte des Projekts, die im Katalog fehlen, stehen grau in der Liste. „{n} laden“ holt das Angehakte nacheinander in den Katalog; alte Versionen bleiben daneben, Projekt und Bus ändern sich nicht.

- Ins Netz geht es nur auf Klick. Der Vergleich läuft gegen die gespeicherte Liste; geholt werden nur Hersteller, die im Projekt oder Katalog vorkommen und noch fehlen. „Online-Liste auffrischen“ holt sie neu.
- Eine solche Teilliste gilt im Dialog „Online-Katalog“ als nicht geladen: Dort holt die App wie bisher alles.
- Verglichen wird die Applikation (Hersteller und Nummer), nicht der Name. Gibt es online nur dieselbe Bestellnummer mit anderer Applikation, steht „Version nicht vergleichbar“ da.
- Die KNX Product Search Database wird nur über „Weiter suchen“ gefragt und braucht den Token aus den Einstellungen. Verbrauch und Tagesgrenze meldet der Dienst selbst. Was nicht mehr passt, bleibt angehakt. Bricht der Import ab, wird eine schon geholte Datei nicht noch einmal geladen, solange die App läuft.

Teile: `src/shared/core/catalog-updates.js` (Zuordnung und Zustände), `src/shared/ui/catalog-updates.js` (Bedienung), Einhängepunkte in `src/shared/ui/catalog-view.js`, `src/editor/core/online-catalog.js` (Vergleich und Teilliste), `src/editor/server/store/product-search.js` (Kontingent).

## MCP-Server für KI-Programme

Über den MCP-Server kann ein KI-Programm das in der App geöffnete Projekt lesen und bearbeiten, ohne das Fenster zu bedienen. MCP ist der gemeinsame Standard dafür; viele Programme können ihn, etwa Claude, Codex, Cursor oder VS Code. Ab Werk ist der Server aus. Geschaltet wird er in der App unter **Einstellungen > MCP-Server**, Ausschalten wirkt sofort. Dort steht auch, welches Programm ihn zuletzt benutzt hat (nach dessen eigener Angabe, nur bis zum Beenden der App). Er läuft nur auf diesem Mac, nicht im Netzwerk. Entstanden ist er für Claude Code, daher heißen Dateien, Schlüsselbund-Eintrag und Skript noch so. Er hängt an einem eigenen Schlüssel im macOS-Schlüsselbund („OpenKNX Suite Nightly Claude-Zugang“).

Darunter steht für jedes Projekt, was KI-Programme dürfen:

| Recht | Wirkung |
|---|---|
| Kein Zugriff | Das Projekt fehlt in der Projektliste, jeder Aufruf wird abgelehnt |
| Nur lesen | Vorgabe, auch für neue Projekte |
| Lesen und ändern | dazu Parameter, Verknüpfungen, Gruppenadressen, Gerätetexte, Ortsnamen und Zurücknehmen |

Daneben steht je Projekt, was sie am KNX-Bus dürfen:

| Am KNX-Bus | Wirkung |
|---|---|
| Kein KNX-Bus | Vorgabe, auch für neue und kopierte Projekte und nach dem Aktualisieren. „Kein Zugriff“ setzt es darauf zurück |
| Geräte auslesen | dazu `verbindungen`, `verbindung_waehlen`, `geraet_auslesen`, `parameter_vergleichen`, `auftrag`, `auftrag_abbrechen` (Aufträge, die mehr brauchen, nur mit deren Recht) |
| Auslesen und programmieren | dazu `programmieren_vorbereiten`, `programmieren_starten` und das Abbrechen eines Programmierauftrags |

Vier Dinge sind zusätzlich **einzeln** freizugeben, je Projekt und anfangs alle aus. „Auslesen und programmieren“ schaltet keines davon frei, nötig ist aber mindestens „Geräte auslesen“:

| Kontrollkästchen | Werkzeug | Gefahr |
|---|---|---|
| Geräte entladen | `geraet_entladen` | Das Gerät arbeitet nicht mehr, bis es ganz programmiert ist |
| Geräte neu starten | `geraet_neustarten` | Das Gerät fällt kurz aus und kann Ausgänge schalten |
| Linien scannen | `linie_scannen` | Ändert nichts, belastet den Bus eine Minute oder länger |
| Telegramme senden | `telegramm_senden` | Löst alles aus, was am Bus hängt: Licht, Rollläden, Markisen, Türen |

„Kein KNX-Bus“ und „Kein Zugriff“ löschen diese Freigaben, sie leben also später nicht still wieder auf. Eine Kopie des Projekts bekommt keine.

**Das ändert die Absicherung:** Ohne Busrecht kommt kein KI-Programm an den Bus, das sperrt die App. Mit Busrecht soll es vor jedem Buszugriff das Ziel nennen und dein Ja abwarten. Das steht in der Beschreibung der Werkzeuge, prüfen kann es die App nicht. Wer das Busrecht nur bei Bedarf einschaltet, ist auf der sicheren Seite. Auslesen ändert am Gerät nichts, belegt aber einen Tunnel und das Gerät für einige Sekunden. Programmieren kann ein Gerät außer Betrieb setzen: Bricht es ab, ist das Gerät womöglich entladen, bis es ganz programmiert ist. Auf dem Weg fragt die App wie sonst auch Koppler nach ihrer Telegrammlänge und merkt sie sich im Projekt, bei KNX Secure dazu den Zähler der Telegramme.

Die Rechte prüft der Server der App, vor jedem Aufruf und noch einmal direkt vor dem Speichern. Sie liegen in `editor/claude-access.json` im Datenordner und bleiben beim Ausschalten erhalten. Ist die Datei kaputt, ist alles zu, bis die Rechte neu gewählt sind. Über diesen Zugang kann ein KI-Programm weder Rechte noch Schalter ändern: Die Adressen dafür verlangen die Anmeldung der App. Gegen Programme mit Zugriff auf deine Dateien und deinen Schlüsselbund schützt das nicht (Grenzen siehe unten).

Der Schalter geht auch ohne Fenster:

    nightly/claude-zugang.mjs einschalten
    nightly/claude-zugang.mjs status
    nightly/claude-zugang.mjs widerrufen

Noch einmal `einschalten` macht hier den alten Schlüssel ungültig.

**Einrichten:** Der Startbefehl ist `node <Pfad zum Repo>/nightly/claude-zugang.mjs mcp` (stdio). Die Einstellungen zeigen ihn fertig zum Kopieren, mit den Pfaden dieses Macs: als JSON (`mcpServers`, etwa für Claude-App oder Cursor) und als Befehl für Claude Code, Codex und VS Code. Ein Geheimnis steckt nicht darin. Für Claude Code zum Beispiel:

    claude mcp add --scope user openknx-nightly -- node ~/Repos/knx/openknx-suite/nightly/claude-zugang.mjs mcp

**Nach einer Aktualisierung:** Der MCP-Server bemerkt eine neue Fassung seines Skripts und meldet dem KI-Programm die geänderte Werkzeugliste (`notifications/tools/list_changed`). Die neuen Werkzeuge gehen erst, wenn auch die neue App läuft; bis dahin sagt die Meldung das. Erneuert wird nur die Liste: Ändert sich das Skript sonst, gilt es ab der nächsten Sitzung. Claude Code wertet die Meldung laut seiner Doku aus. Tut ein Programm es nicht, dort eine neue Sitzung beginnen. Dasselbe gilt einmal für Sitzungen, die noch mit einer Fassung ohne diese Meldung begonnen haben.

Läuft die App auf einem Ausweichport, weil 6570 belegt war, braucht das Skript `--port <Port>`.

**Lesen:** `projekte`, `geraete`, `parameter`, `kommunikationsobjekte`, `gruppenadressen`, `gruppen`, `orte`, `verlauf`. **Ändern:** `parameter_setzen`, `verknuepfen`, `verknuepfung_loesen`, `gruppenadressen_aendern`, `gruppenadresse_anlegen`, `gruppenadresse_loeschen`, `geraet_beschriften`, `ort_umbenennen`, `zuruecknehmen`. Jede Änderung liefert Vorher und Nachher. Sie steht als „MCP: …“ im Verlauf des offenen Fensters, ⌘Z nimmt sie zurück. `zuruecknehmen` geht nur, wenn der letzte Schritt über den MCP-Server kam.

Was nicht geht, sperrt die App selbst, nicht nur die Beschreibung der Werkzeuge:

- **KNX-Bus:** Adressvergabe, Entladen der Adresse, Werksreset, Busmonitor und Lesen von Gruppenadressen gibt es in diesem Zugang nicht. Änderungen betreffen nur das Projekt; ins Gerät kommen sie erst durch Programmieren.
- **Auslesen:** genau ein Gerät je Aufruf, nach seiner physikalischen Adresse; haben sie im Projekt mehrere, lehnt die App ab. Die Verbindung muss fest gewählt und erreichbar sein, auf eine andere weicht der Auftrag nicht aus. Läuft gerade ein anderer Busauftrag der App, geht es nicht. Liegt das Gerät hinter einem Funkkoppler (RF Multi) oder gibt es im Projekt einen sperrenden Secure Proxy, geht es nur im Fenster: Dort stellt die App schon zum Lesen kurz einen Koppler um. Entziehst du Recht oder Zugang, bricht ein begonnenes Auslesen nach höchstens zwei Sekunden ab.
- **Parameter vergleichen:** genau ein Gerät je Aufruf, mit denselben Sperren wie das Auslesen. Die App liest den Parameterspeicher und vergleicht ihn Bit für Bit mit dem, was das Programmieren aus dem Projekt schreiben würde. Die Werte rechnet sie zurück wie beim Übernehmen aus dem Gerät. An Gerät und Parametern ändert sich nichts; wie beim Auslesen merkt sich das Projekt nur die Telegrammlänge von Kopplern und den Zähler von KNX Secure. „gleich: true“ gibt es nur, wenn jeder Parameter des Projekts, der im Gerät einen Platz hat, dort genauso steht; blieb etwas offen, `null` mit Hinweis. Parameter ohne Speicherplatz im Gerät kann sie nicht vergleichen, ebenso solche, deren Platz das Laden immer überschreibt. Beides ändert nichts an „gleich“, das Ergebnis nennt aber die Zahl. Ändert sich das Projekt beim Lesen, gibt es kein Ergebnis, sondern eine Meldung. Gibt die Geräteart den Speicher nicht her, sagt sie das, bevor sie den Bus berührt. Bei gesperrten Feldern steht nur, dass sie abweichen.
- **Programmieren:** genau ein Gerät je Auftrag, in zwei Schritten. Das Vorbereiten berührt den Bus nicht und gibt eine Freigabe, die einmal und zehn Minuten gilt. Das Starten liest zuerst das Gerät: Ist dort eine andere Applikation, passt die Seriennummer nicht (oder nennt das Gerät keine, obwohl im Projekt eine steht) oder haben sich Projekt oder Verbindung geändert, wird nichts geschrieben. Fehlt sie im Projekt oder haben Geräte dieser alten Bauart (BCU1) keine, entfällt ihr Vergleich, und das Ergebnis sagt es. „teilweise“ wird nie still zu „ganz“; ob es reicht, prüft die App wie im Fenster an Applikation und Prüfsumme. Koppler, Router, Geräte mit IP-Einstellungen, die eigene Schnittstelle und Geräte ohne vergebene Adresse gehen nur im Fenster. Entziehst du das Recht, bevor der Ladeablauf beginnt, wird nichts geschrieben. Ein begonnener läuft zu Ende, weil ein Abbruch das Gerät entladen zurücklassen kann; stoppen lässt er sich dann nur im Fenster, und das KI-Programm erfährt zunächst nur, dass er begonnen hatte; wie er ausging, sagt `auftrag`, solange das Projekt noch an den Bus darf. Der neue Ladezustand steht danach im Projekt, auch bei „Nur lesen“.
- **Entladen, neu starten, scannen, senden:** immer zwei Aufrufe desselben Werkzeugs. Der erste sendet nichts, nennt Ziel, Verbindung und Wirkung und gibt eine Freigabe; der zweite führt genau das aus. Sie gilt einmal, zehn Minuten und nur für diese Aktion, dieses Ziel und diese Verbindung. Jede Änderung an den Rechten des Projekts macht sie ungültig. Dass du dazwischen gefragt wirst, steht in der Beschreibung der Werkzeuge; prüfen kann es die App nicht. Den Schalter prüft sie noch einmal direkt vor dem ersten Schreiben oder Senden. Ein Entzug bricht einen Scan nach höchstens zwei Sekunden ab.
- **Entladen und neu starten:** genau ein Gerät, mit denselben Prüfungen und Sperren wie beim Programmieren (Seriennummer, Adresskonflikt, Koppler, IP-Geräte, eigene Schnittstelle). Entladen nimmt Applikation, Parameter und Verknüpfungen, die Adresse bleibt. Steckt im Gerät eine andere Applikation als im Projekt, passiert nichts. Geräte, die die App nur über einen Master Reset entlädt, gehen nur im Fenster: Der löscht auch den Schlüssel für KNX Secure.
- **Scannen:** genau eine Linie, die es im Projekt gibt, über die gewählte Verbindung. Das Ergebnis nennt, was antwortet, und was im Projekt steht, aber nicht antwortet; Seriennummern nicht. Müsste die App dafür einen Funkkoppler umstellen, geht es nur im Fenster.
- **Senden:** genau ein Wert an eine Gruppenadresse, die im Projekt steht und dort einen genauen Datentyp hat. Rohe Bytes gibt es nicht. Gesicherte Gruppenadressen (KNX Secure) gehen nur im Fenster. Szenen zählen von 1 bis 64. „Gesendet“ heißt es erst, wenn die Schnittstelle das Telegramm bestätigt; über Routing gibt es keine Bestätigung, das steht dann dabei. Fehlt sie oder bricht die Verbindung ab, heißt es „unbekannt“, und die App wiederholt nichts.
- **Geheimnisse:** Antworten enthalten nur ausgewählte Felder. Secure-Schlüssel, IP-Zugangsdaten und vorhandene Beschreibungen kommen nicht vor. Parameter, die nach Passwort, Schlüssel, PIN, Code oder WLAN-Zugang aussehen, erscheinen als „gesperrt“ ohne Wert und sind nicht änderbar. Erkannt wird das an den Namen: Ein Geheimnis in einem Feld mit unverfänglichem Namen oder im Namen eines Geräts sähe das KI-Programm.
- **Gesperrtes oder geschlossenes Projekt:** nur die Meldung. Öffnen und entsperren geht nur im Fenster. Lesen verlängert die Selbstsperre nicht, Ändern schon.
- **Parameter mit Berechnung oder Prüfskript des Herstellers:** nur im Fenster.
- **Wegfallende Verknüpfungen und abweichende Datentypen:** erst nach ausdrücklicher Bestätigung (eigener Schalter am Werkzeug).
- **Beschreibungen:** Das KI-Programm sieht nur, ob eine da ist, und ersetzt eine vorhandene erst nach ausdrücklicher Bestätigung. Eine ersetzte holt nur ⌘Z im Fenster zurück, nicht `zuruecknehmen`: Sonst ließe sich der alte Text durch Ersetzen und Zurücknehmen erraten.
- **Gruppenadressen:** `gruppenadressen_aendern` nimmt bis zu 200 Änderungen auf einmal, ganz oder gar nicht und als ein Schritt im Verlauf. Gelöscht wird nur eine Gruppenadresse, die kein Gerät und keine Funktion mehr benutzt. Adressen ändern sowie Gruppen und Orte anlegen oder löschen geht nur im Fenster.

Das App-Passwort benutzt der Zugang nicht, und der Schlüssel öffnet nur diese eine Adresse auf 127.0.0.1. Er geht nie über die Leitung: Anfrage und Antwort sind damit unterschrieben, jede Anfrage gilt einmal und höchstens 60 Sekunden. Aufrufe aus einem Browser werden abgelehnt.

Zwei Grenzen: Programme unter demselben macOS-Benutzer können den Schlüssel lesen und die Rechtedatei ändern. Und ändert ein KI-Programm Parameter eines Geräts, während dort im Fenster gerade ein Feld bearbeitet wird, meldet die App beim Speichern dieses Felds einen veralteten Stand; die eine Eingabe ist dann noch einmal nötig. Sonst wartet das Fenster mit dem Nachladen, bis eine offene Eingabe fertig ist.

**Zusehen im Tab „MCP“:** Solange der Server eingeschaltet ist, steht oben neben „Projekte“ der Reiter „MCP“. Der Leitstand zeigt, was gerade läuft: blau lesen und scannen, grün im Projekt ändern, orange schreiben, entladen, neu starten und senden, rot abgelehnt. Wer nur vorbereitet, sendet noch nichts und zählt als Lesen. Ein Klick auf ein Gerät zeigt seine Stufen, die verglichenen Werte und vorher/nachher. Rechts steht das Protokoll, auch mit reinem Lesen und abgelehnten Zugriffen; oben lässt sich auf ein Projekt eingrenzen. Am Reiter eines Projekts leuchtet ein Punkt, wenn dort gearbeitet wird, ein Klick darauf führt in den Tab. Die Statuszeile unten steht in jedem Reiter.

- Hat sich ein Projekt gesperrt, dessen Reiter noch offen ist, steht das im Tab, mit dem Knopf „Entsperren“. Danach sind seine Geräte wieder da.
- Eine Prozentzahl steht nur da, wenn die App die Bytes kennt: beim Lesen des Geräts und bei manchen Ladeabläufen, oder beim Scannen die gefragten Adressen. Sonst läuft der Ring ohne Zahl; beim Schreiben steht dann der Schritt des Ladeablaufs.
- Der Tab sieht nur zu. Er ändert nichts an Rechten und Sperren, hält keinen Auftrag auf und springt nie von selbst zu einem Gerät.
- Das Protokoll liegt nur im Speicher, höchstens 500 Einträge, und ist nach dem Beenden der App weg. Nachfragen nach einem laufenden Auftrag stehen nicht einzeln darin, sein Eintrag zeigt sie schon. Werte gesperrter Felder und Texte von Beschreibungen kommen nicht hinein, der gesendete Wert eines Telegramms nur bei Datentypen, in denen kein Code stecken kann. Wird ein Projekt gesperrt, verschwinden Namen und Werte auch aus alten Einträgen.
- „Neu geschrieben“ steht nur da, wenn das Schreiben direkt auf diesen Vergleich folgte. Ob es im Gerät angekommen ist, zeigt erst ein neuer Vergleich („Nachlesen“).

Teile: `nightly/claude-zugang.mjs` (Schalter und MCP-Server), `src/editor/server/claude/` (Unterschrift, Aktionen, Beschriften, Bus, Freigaben, Programmieren samt Entladen und Neustart, Scannen, Senden, Parametervergleich, Filter), `src/editor/server/routes/claude.js` (Adresse), `src/editor/server/routes/claude-access.js` und `src/shared/ui/claude-section.js` (Schalter und Rechte), `src/shared/ui/mcp-setup.js` (Einrichten), `src/suite/desktop/claude-key.mjs` (Schlüsselbund), `src/shared/ui/project-changed.js` (Fenster nachladen), `src/editor/ui/mcp/` mit `src/editor/server/claude/live.js` und `src/editor/server/routes/claude-live.js` (Tab „MCP“).

## Eigene Änderungen

| Änderung | Stand |
|---|---|
| IP Secure auf Geräten mit Maske 0012 einschalten (`tests/editor/ip-secure-mask-0012.test.mjs`) | ersetzt durch die Lösung von OpenKNX aus `test/2026-12-27-2335` ([Issue 9](https://github.com/OpenKNX/suite/issues/9)); an einem echten Gerät noch nicht erprobt. Anders als unsere prüft sie Maske und Hersteller erst nach dem Schreiben des Schlüssels und die Plätze für Benutzer gar nicht vorher. Bricht das Laden dort ab, setzt Abschalten der Sicherheit den Schutz zurück; geladen werden muss das Gerät danach trotzdem. |
| Touch ID statt Projektpasswort (`tests/nightly/touch-id.test.mjs`) | enthalten |
| MCP-Server für KI-Programme (`tests/nightly/claude-zugang.test.mjs`, `tests/nightly/claude-bus.test.mjs`, `tests/nightly/claude-programmieren.test.mjs`, `tests/nightly/claude-vergleich.test.mjs`, `tests/nightly/claude-freigaben.test.mjs`) | enthalten |
| Tab „MCP“: live sehen, was über den MCP-Server läuft (`tests/nightly/mcp-live.test.mjs`, `tests/nightly/mcp-tab.test.mjs`, `tests/nightly/mcp-entsperren.test.mjs`) | enthalten |
| Eigene Programmkennung für die Freigabe „Lokales Netzwerk“ (`tests/nightly/programmkennung.test.mjs`) | enthalten |
| Unverschlüsselte Telegramme im gesicherten Tunnel annehmen (`tests/editor/secure-tunnel-plain.test.mjs`) | enthalten |
| Reservierter Tunnel, den die App nie selbst benutzt (`tests/editor/tunnel-reserved.test.mjs`) | enthalten |
| Tunnel einer Verbindung fest wählen (`tests/editor/tunnel-choice.test.mjs`) | enthalten |
| Passwörter, Codes und Schlüssel verdeckt, bis man auf das Auge klickt (`tests/editor/secret-fields.test.mjs`) | enthalten |
| Laden zu Ende bringen, wenn die Schnittstelle dabei die Adresse des eigenen Tunnels ändert (`tests/editor/ip-secure-mask-0012.test.mjs`, `tests/editor/tunnel-choice.test.mjs`) | enthalten; an einem echten Gerät noch nicht erprobt. Manche Schnittstelle übernimmt neue Tunneladressen sofort, ohne Neustart, und trennt dann die Verbindung zum Gerät. Die App öffnet den Tunnel einmal neu und lädt von vorn |
| Tunneltabelle ab 0 für einzelne Schnittstellen, nur mit `[Tunnel ab 0]` (`tests/editor/ip-secure-tunnel-table-from-0.test.mjs`) | Versuch, aus |
| Katalog auf neue Versionen prüfen (`tests/editor/catalog-updates.test.mjs`, `tests/editor/product-search-quota.test.mjs`) | enthalten |
| Bauwerkzeug mit repariertem `tar` (`tests/nightly/bauwerkzeug-tar.test.mjs`) | enthalten, siehe „Reparierte Pakete im Bauwerkzeug“ |
| Zuordnung der Tunnel zu Benutzern bei IP Secure (`tests/editor/ip-secure-tunnel-users.test.mjs`) | geprüft, bleibt: Die Zählung ab 1 ist richtig. Manche Schnittstelle vergibt trotzdem jeweils den nächsten Tunnel; der letzte Zugang geht dort nicht (siehe „Versuch: Tunneltabelle ab 0“) |

## Reparierte Pakete im Bauwerkzeug

`scripts/shared/electron/package.json` hebt per `overrides` `tar` auf 8 an, weil electron-builder noch die Fassung 7 mit bekannten Lücken holt, und dazu `node-gyp` auf 13.2: Ältere Fassungen kommen mit `tar` 8 nicht zurecht. Vorhandene Installationen erneuert der nächste Bau von selbst (`toolsCurrent` in `src/shared/desktop-kit/tools.mjs`). Verlangen electron-builder und sein `node-gyp` selbst mindestens `tar` 8.0.2, beide Einträge entfernen; der Test zeigt, ob das reicht.

## Etwas an OpenKNX zurückgeben

Zweig von `upstream/main` abzweigen, nicht von `main`, und nur die eine Änderung hineinnehmen (`git cherry-pick`). Hochladen auf den öffentlichen GitHub-Fork (Remote `github`) nur mit Markos Ja für genau diesen Stand.

## Remotes

`origin` = privates Forgejo, `github` = öffentlicher Fork, `upstream` = OpenKNX.
