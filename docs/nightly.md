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

Das baut `origin/main` in `~/Werkzeuge/openknx-nightly`, lässt die Tests laufen, signiert mit dem Zertifikat „Apple Development“ und startet die App zur Probe mit leeren Daten und gesperrtem Netz. Erst dann wird getauscht. Läuft die App, wartet das Skript, bis sie beendet ist, am sichersten mit ⌘Q: Beim Schließen des letzten Fensters fragt sie, ob sie im Hintergrund weiterlaufen soll (`--warten <Minuten>`, sonst 120). Es läuft immer nur ein Einspielen zugleich. Schlägt etwas fehl, bleibt die alte Fassung stehen.

Vor jedem Tausch landen App und Daten in `~/Backups/2026-12-27-openknx-nightly/<Zeit>`. Die letzten fünf bleiben, ältere löscht das Skript endgültig. Darin können Projektschlüssel liegen.

## Lokales Netzwerk

Meldet die App `EHOSTUNREACH`, obwohl das Gerät erreichbar ist, blockt meist macOS: Systemeinstellungen > Datenschutz & Sicherheit > Lokales Netzwerk. Alle Electron-Apps derselben Version tragen im Hauptprogramm dieselbe Kennung (`LC_UUID`), und macOS verwechselt sie dann. Deshalb setzt `nightly/programmkennung.mjs` beim Bauen eine eigene, immer gleiche Kennung. Prüfen: `dwarfdump --uuid` auf das Programm in `Contents/MacOS`. Nach dem ersten Einspielen damit fragt macOS womöglich noch einmal nach der Freigabe. `zurueck` auf eine ältere Fassung bringt die alte Kennung zurück.

## Nur gesichert verbinden, wenn ein Zugang bekannt ist

Kennt die App einen Zugang zu einem Tunnel der Schnittstelle, verbindet sie sich nur gesichert, egal was die Suche sagt.

- Es zählen eingegebene Zugänge, die im Schlüsselbund und die eines Projekts, sobald seine IP-Konfiguration geladen ist. Vorher nicht: Sonst ließe sich eine neue Schnittstelle nicht über sich selbst in Betrieb nehmen.
- Nimmt die Schnittstelle keine gesicherte Verbindung an, etwa nach einem Werksreset, kommt eine Meldung. Wer trotzdem ungesichert verbinden will, wählt unter **Eigene Tunnel** ausdrücklich das Protokoll UDP oder entfernt den Zugang.
- Schaltet die App die Sicherheit selbst aus (Laden, Entladen oder Werksreset aus der App), fragt sie die Schnittstelle danach und verbindet sich ungesichert, wenn diese es so meldet. Das gilt, bis die App beendet wird oder sie sich wieder gesichert verbindet.
- Routing: Der Backbone Key des Projekts gilt immer, sobald ein Gerät ihn geladen hat. In einem fremden Netz mit ungesichertem Routing bleibt es dann still; dafür dort ein anderes oder kein Projekt wählen. Steht die Sicherheit des Backbones im Projekt auf „Aus“, bleibt das Routing offen. Ein Key, der nur im Schlüsselbund steht, gilt weiter nur dort, wo die Suche gesichertes Routing meldet.
- Der **Authentifizierungscode** weist die Schnittstelle aus. Kennt die App ihn aus einem anderen Zugang derselben Schnittstelle, prüft sie ihn immer. Kennt sie ihn nicht, sagt sie das beim Eingeben des Zugangs und beim Verbindungstest.
- Schlüsselbund-Dateien mit falscher Signatur nimmt die App nicht an.

## Reservierter Tunnel

Steht im Namen eines Tunnels „reserviert“, „reserved“ oder „Home Assistant“, benutzt die App seinen Zugang nie selbst. Sonst nähme sie ihn, sobald er frei ist, etwa während Home Assistant neu startet. Den Namen ändert man in der App: Tunnel unter der Schnittstelle anklicken, Eigenschaften, „Name“. Das Passwort des Tunnels steht dort verdeckt. Ins Gerät geht der Name nicht.

Teilen sich mehrere Tunnel ein Passwort und einer davon ist reserviert, sind es alle. Einen Zugang, den jemand von Hand eintippt, benutzt die App trotzdem. Die Namen kennt sie nur aus einem entsperrten Projekt. Ist es gesperrt oder nicht gewählt, wäre ein im Schlüsselbund der App gespeicherter Zugang nicht geschützt. Dasselbe gilt für einen Tunnel, dessen Passwort im Projekt fehlt; nach dessen Zugang kann die App auch fragen. Liegt dieselbe Schnittstelle in mehreren Projekten, muss der Name in jedem stehen. Eine schon offene Verbindung bleibt beim Umbenennen bestehen. Lässt die Schnittstelle unverschlüsselte Verbindungen zu und ist kein Zugang bekannt, wählt sie den Tunnel dort selbst.

## Tunnel fest wählen

Unter **Einstellungen > Verbindungen > Eigene Tunnel** gibt es beim Hinzufügen und Bearbeiten das Feld „Tunnel“. „Automatisch“ ist die Vorgabe und verhält sich wie bisher. Ist ein Tunnel fest gewählt, nimmt die App nur diesen. Ist er belegt oder fehlt sein Zugang, kommt eine Meldung; auf einen anderen Tunnel oder eine andere Schnittstelle weicht sie nicht aus, auch nicht, wenn die Schnittstelle länger still ist. Das gilt auch für den Gerätemanager und den MCP-Server.

- Die Liste kommt aus dem geöffneten Projekt (mit Namen), aus hinterlegten Zugängen und aus dem, was die Schnittstelle über ihre Tunnel meldet. Die Anzahl ist nirgends festgelegt. Ist nichts bekannt oder antwortet die Schnittstelle nicht, steht dort nur „Automatisch“ und eine schon gespeicherte Wahl.
- Gespeichert wird die Benutzernummer von KNX IP Secure, nicht die Adresse des Tunnels: Manche Schnittstelle vergibt die Adresse des nächsten Tunnels, und daran soll die Verbindung nicht scheitern.
- Reservierte Tunnel sind ausgegraut. Wird der gewählte Tunnel später reserviert, benutzt die App ihn nicht mehr.
- Die Wahl gilt für genau diese IP-Adresse mit diesem Port und ab der nächsten Verbindung. Für eine gefundene Schnittstelle legt man einen eigenen Tunnel mit derselben IP-Adresse an. Ändert sich die IP-Adresse, muss der Eintrag mit.
- Hat die App die Sicherheit der Schnittstelle selbst ausgeschaltet, gibt es dort keine Benutzer mehr. Dann nimmt sie den Tunnel, den die Schnittstelle vergibt, sonst bräche das Laden mittendrin ab.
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

`status` nennt die neueste Veröffentlichung und ob sie schon enthalten ist. Wenn nicht (Testversionen `test/…` nur auf ausdrücklichen Wunsch):

    git fetch upstream tag <Tag> --no-tags
    git switch -c openknx-<Tag> origin/main
    git merge <Tag>

Immer mergen, nie rebasen. Bei Konflikten gewinnt für Name, Kennung, Port und Datenordner die Nightly; `tests/nightly/kennung.test.mjs` prüft das. Hat OpenKNX eine eigene Änderung übernommen, gilt deren Fassung. Danach PR, Merge, `einspielen`.

## Touch ID statt Projektpasswort

Beim Öffnen oder Entsperren „Künftig mit Touch ID öffnen“ anhaken und das Projektpasswort ein letztes Mal eingeben. Danach reicht der Finger, auch beim Export. Das Passwort eintippen geht immer weiter. Häkchen weg heißt: wieder vergessen.

- Das Passwort liegt verschlüsselt in `suite/desktop/touch-id.json` im Datenordner. Den Schlüssel dazu hat nur der Sicherheitschip dieses Macs, und er benutzt ihn nur nach einem Fingerabdruck. Es kommt weder in den Schlüsselbund noch in ein Protokoll.
- Kommt am Mac ein Finger dazu oder geht einer weg, ist der Schlüssel ungültig: Passwort einmal eintippen, dann gilt Touch ID wieder.
- Touch ID erscheint von selbst, sobald das Projekt gebraucht wird. Hat es sich selbst gesperrt (Zeit unter **Einstellungen > Verschlüsselte Projekte**, 0 = nie), kommt es, sobald jemand zurück ist: Das Fenster kommt nach vorn, die Maus bewegt sich oder eine Taste wird gedrückt. Das gilt auch, wenn gerade ein anderer Reiter vorn liegt. Vor einem leeren Stuhl springt nichts auf; bis dahin verdeckt ein Dialog „ist gesperrt“ das Projekt. Solange Touch ID wartet, bleibt dieser Hinweis ohne Knöpfe stehen; „Passwort eingeben“ steht im Fenster von macOS. Ist das nicht zu sehen, genügt nach einer Sekunde ein Klick oder Tastendruck in der Suite (liegt sie im Hintergrund, holt der erste Klick sie nur nach vorn): Dann erscheint der Knopf auch dort, bricht Touch ID ab und zeigt sofort das Passwortfeld. Von selbst kommt es nur nach einem Abbruch oder wenn Touch ID gerade nicht geht.
- macOS zeigt Touch ID auf dem Schreibtisch, auf dem es gestartet wurde. Wechselt der Schreibtisch, während es wartet, und liegt der Editor danach vorn, geht es dort neu auf.
- Die Sicherungen enthalten die Datei auch. Auf einem anderen Mac oder ohne den Finger ist sie wertlos.

Teile: `src/suite/desktop/touch-id.swift` (Chip), `src/suite/desktop/touch-id.mjs` (App), `src/shared/desktop-kit/touch-id-bridge.mjs` (Verbindung zur Seite), `src/shared/ui/touch-id.js` (Oberfläche). Den Helfer aus Swift baut nur `nightly/nightly.mjs`; fehlt er, bleibt es beim Passwort.

Der Test am echten Chip wird übersprungen, wenn der Bildschirm sicher erkannt gesperrt ist: Dann verweigert der Chip jeden Dienst. Entsperrt läuft er, außer der Mac meldet Touch ID selbst als nicht nutzbar.

## Einstellungen mit ⌘,

⌘, (unter Windows und Linux Strg+Komma) oder „Einstellungen …“ im App-Menü öffnet die Einstellungen des aktiven Fensters: Editor, Gerätemanager oder Virtual. Es ist derselbe Weg wie ein Klick auf den Reiter; eine begonnene Eingabe im Textfeld wird vorher übernommen. Ist ein Dialog oder „Suche zusammenstellen“ offen, passiert nichts. Die Einstellungen des Startfensters sind ein eigener Dialog, den das Kürzel nicht öffnet; dort ist der Eintrag grau.

Teile: `src/shared/ui/settings-key.js` (Kürzel), `src/shared/desktop-kit/menu.mjs` (Eintrag), `src/shared/desktop-kit/settings-bridge.mjs` (Verbindung zur Seite).

## Katalog auf neue Versionen prüfen

Im Reiter „Katalog“ vergleicht „Auf neue Versionen prüfen“ den Katalog und die Geräte des offenen Projekts mit dem Online-Angebot. Die Spalte „Online-Status“ zeigt das Ergebnis, „Im Projekt“ die Adressen. Geräte des Projekts, die im Katalog fehlen, stehen grau in der Liste. „{n} laden“ holt das Angehakte nacheinander in den Katalog; alte Versionen bleiben daneben, Projekt und Bus ändern sich nicht.

- Benutzt ein Gerät im Projekt eine ältere Version als die neueste im Katalog, steht „Update für {n} Geräte“ mit beiden Versionen da, auch nach dem Laden und ohne vorherige Prüfung. Welche Geräte das sind, zeigt der Hinweis beim Darüberfahren. Umgestellt wird im Projekt: In der Spalte „Im Projekt“ auf die Adresse klicken, dann rechts „Aktualisieren“.
- Der Klick auf eine Adresse öffnet dieses Gerät im Projekt mit „Info“ und „Applikation“, bei geteilter Ansicht in der oberen Hälfte. Zurück geht es über den Reiter „Katalog“; der Zurück-Pfeil gilt je Reiter. Im Katalog selbst zeigt „Eigenschaften“ nur Angaben zum Produkt, nie ein Gerät des Projekts.
- Ins Netz geht es nur auf Klick. Der Vergleich läuft gegen die gespeicherte Liste; geholt werden nur Hersteller, die im Projekt oder Katalog vorkommen und noch fehlen. „Online-Liste auffrischen“ holt sie neu.
- Eine solche Teilliste gilt im Dialog „Online-Katalog“ als nicht geladen: Dort holt die App wie bisher alles.
- Verglichen wird die Applikation (Hersteller und Nummer), nicht der Name. Gibt es online nur dieselbe Bestellnummer mit anderer Applikation, steht „Version nicht vergleichbar“ da.
- Die KNX Product Search Database wird nur über „Weiter suchen“ gefragt und braucht den Token aus den Einstellungen. Verbrauch und Tagesgrenze meldet der Dienst selbst. Was nicht mehr passt, bleibt angehakt. Bricht der Import ab, wird eine schon geholte Datei nicht noch einmal geladen, solange die App läuft.

Teile: `src/shared/core/catalog-updates.js` (Zuordnung und Zustände), `src/shared/ui/catalog-updates.js` (Bedienung), `src/shared/ui/catalog-jump.js` (Sprung zum Gerät), Einhängepunkte in `src/shared/ui/catalog-view.js`, `src/editor/core/online-catalog.js` (Vergleich und Teilliste), `src/editor/server/store/product-search.js` (Kontingent).

## Versteckte Einstellungen eines Geräts

Manche Geräte haben Schalter, die der Hersteller ohne Zugriff (`Access="None"`) oder nur auf unsichtbaren Seiten angelegt hat, etwa für Diagnose-Objekte. Hat ein Gerät im Projekt solche, zeigt die Werkzeugleiste der Parameter den Knopf **Versteckte Einstellungen** (durchgestrichenes Auge). Er leuchtet, wenn einer vom Standard abweicht. Der Dialog warnt, nennt je Schalter Wert, Standard und was daran hängt, und zeigt vor dem Setzen, was erscheint, verschwindet, sich mitändert und welche Verknüpfungen wegfallen. Als Änderung zählt auch ein Kommunikationsobjekt, das nur Name, Funktion oder Datentyp wechselt. Tauscht der Schalter eine Einstellung gegen eine gleichnamige auf derselben Seite, gilt sie nicht als verschwunden: Die Vorschau nennt, wenn dabei der eingestellte Wert verloren geht oder sich die Auswahl ändert. Ändert sich das Gerät, während die Frage offen ist, kommt sie mit dem neuen Stand noch einmal; wirkt der Schalter dann nicht mehr, wird nichts gesetzt. Es geht ein Schalter auf einmal, ⌘Z nimmt ihn zurück. Sind im Baum mehrere Geräte derselben Applikation markiert, gilt er für alle; wie bei jeder Einstellung nimmt ⌘Z dann ein Gerät nach dem anderen zurück. Den Knopf gibt es nur bei Geräten im Projekt, nicht im Katalog. Der Wert ist ein normaler Parameterwert: Er bleibt beim Speichern, Bearbeiten, Exportieren und Importieren erhalten und kommt beim Programmieren ins Gerät.

Angeboten werden nur Schalter: An dem Parameter hängt eine Bedingung, mindestens zwei erlaubte Werte wählen verschiedene Zweige, und er steht in keiner Fassung auf einer sichtbaren Seite. In 32 Applikationen waren das 0 bis 28, meist sehr wenige. Schalter, die nichts Eigenes oder nur Platzhalter („Dummy“) freigeben, stehen am Ende. Was erst ein Modul mitbringt, steht nicht unter „steuert“, aber in der Vorschau. Nicht angeboten werden reine Speicherwerte (bis zu mehreren tausend je Applikation), Rechengrößen (Ziel einer Zuweisung oder Teil einer Berechnung), Passwörter und Schlüssel, Parameter, die im Aufbau gar nicht stehen (ihre Bedingungen gelten nie), und Parameter, von denen mehrere Fassungen zugleich im Aufbau stehen: Bei ihnen ist offen, welche ins Gerät kommt.

Grenzen: Liegt ein Schalter in einem gerade abgewählten Zweig, lässt er sich nur auf den Standard zurückstellen, denn ins Gerät käme ohnehin dieser. Berechnungen des Herstellers laufen erst beim Setzen, die Vorschau kennt sie nicht. Wird ein Gerät ohne Projekt nur aus seinem Speicher nachgebaut, kommen versteckte Schalter nicht mit. Was ein versteckter Schalter im echten Gerät bewirkt, weiß nur der Hersteller.

Teile: `src/shared/device/hidden-switches.js` (Erkennen und Vorschau), `src/shared/ui/hidden-switches-dialog.js` (Dialog), `src/editor/server/claude/switches.js` (MCP-Server), Einhängepunkte in `src/shared/ui/param-page.js`, `param-apply.js`, `device-view.js`, `split-view.js`.

## MCP-Server für KI-Programme

Über den MCP-Server kann ein KI-Programm das in der App geöffnete Projekt lesen und bearbeiten, ohne das Fenster zu bedienen. MCP ist der gemeinsame Standard dafür; viele Programme können ihn, etwa Claude, Codex, Cursor oder VS Code. Ab Werk ist der Server aus. Geschaltet wird er in der App unter **Einstellungen > MCP-Server**, Ausschalten wirkt sofort. Dort steht auch, welches Programm ihn zuletzt benutzt hat (nach dessen eigener Angabe, nur bis zum Beenden der App). Er läuft nur auf diesem Mac, auch wenn der Netzwerkzugriff der App eingeschaltet ist; Schalter, Rechte und Mitschrift gibt es dann ebenfalls nur hier. Entstanden ist er für Claude Code, daher heißen Dateien, Schlüsselbund-Eintrag und Skript noch so. Er hängt an einem eigenen Schlüssel im macOS-Schlüsselbund („OpenKNX Suite Nightly Claude-Zugang“).

Darunter steht für jedes Projekt, was KI-Programme dürfen:

| Recht | Wirkung |
|---|---|
| Kein Zugriff | Das Projekt fehlt in der Projektliste, jeder Aufruf wird abgelehnt |
| Nur lesen | Vorgabe, auch für neue Projekte |
| Lesen und ändern | dazu Parameter, Verknüpfungen, Gruppenadressen, Gruppen, Gerätetexte, Ortsnamen und Zurücknehmen |

Daneben steht je Projekt, was sie am KNX-Bus dürfen:

| Am KNX-Bus | Wirkung |
|---|---|
| Kein KNX-Bus | Vorgabe, auch für neue und kopierte Projekte und nach dem Aktualisieren. „Kein Zugriff“ setzt es darauf zurück |
| Geräte auslesen | dazu `verbindungen`, `verbindung_waehlen`, `geraet_auslesen`, `parameter_vergleichen`, `auftrag`, `auftrag_abbrechen` (Aufträge, die mehr brauchen, nur mit deren Recht) |
| Auslesen und programmieren | dazu `programmieren_vorbereiten`, `programmieren_starten` und das Abbrechen eines Programmierauftrags |

Sechs Dinge sind zusätzlich **einzeln** freizugeben, je Projekt und anfangs alle aus. „Auslesen und programmieren“ schaltet keines davon frei, nötig ist aber mindestens „Geräte auslesen“, für mehrere Geräte in einem Auftrag „Auslesen und programmieren“:

| Kontrollkästchen | Werkzeug | Gefahr |
|---|---|---|
| Mehrere Geräte in einem Auftrag programmieren | `geraete_programmieren_vorbereiten`, `geraete_programmieren_starten` | Ein einziges Ja schreibt bis zu 20 Geräte |
| Geräte entladen | `geraet_entladen` | Das Gerät arbeitet nicht mehr, bis es ganz programmiert ist |
| Geräte neu starten | `geraet_neustarten` | Das Gerät fällt kurz aus und kann Ausgänge schalten |
| Linien scannen | `linie_scannen` | Ändert nichts, belastet den Bus eine Minute oder länger |
| Telegramme senden | `telegramm_senden` | Löst alles aus, was am Bus hängt: Licht, Rollläden, Markisen, Türen |
| Werte vom Bus lesen | `werte_lesen`, `letzte_werte` | Ändert nichts, zeigt aber, was im Haus gerade geschieht |

„Kein KNX-Bus“ und „Kein Zugriff“ löschen diese Freigaben, sie leben also später nicht still wieder auf; die für mehrere Geräte fällt schon mit „Geräte auslesen“ weg. Eine Kopie des Projekts bekommt keine.

**Versteckte Einstellungen der Geräte** ist ein eigenes Kästchen je Projekt, ab Werk aus und unabhängig vom Bus. Damit darf ein KI-Programm `versteckte_einstellungen` benutzen und die dort genannten Schalter mit `parameter_probelauf` durchrechnen, mit „Lesen und ändern“ auch umstellen (`parameter_setzen`, `aenderungen_zusammen`). Ohne die Freigabe wird jeder solche Aufruf abgelehnt, auch Zurücknehmen und Springen im Verlauf über einen Schritt, der einen solchen Schalter geändert hat; schon gesetzte Werte bleiben. „Kein Zugriff“ löscht sie, eine Kopie des Projekts bekommt sie nicht.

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

**Lesen:** `projekte`, `geraete`, `parameter`, `parameter_mehrerer_geraete`, `geraete_vergleichen`, `projekt_pruefen`, `kommunikationsobjekte`, `einstellung_suchen`, `einblenden_planen`, `versteckte_einstellungen`, `parameter_probelauf`, `freie_kanaele`, `gruppenadressen`, `gruppen`, `orte`, `linien`, `katalog_durchsuchen`, `verlauf`. **Ändern:** `parameter_setzen`, `verknuepfen`, `verknuepfung_loesen`, `gruppenadressen_aendern`, `gruppenadresse_anlegen`, `gruppenadresse_loeschen`, `gruppe_anlegen`, `gruppenadresse_verschieben`, `geraet_beschriften`, `ort_umbenennen`, `ort_anlegen`, `ort_loeschen`, `bereich_anlegen`, `linie_anlegen`, `linie_umbenennen`, `linie_loeschen`, `geraet_loeschen`, `geraet_umadressieren`, `flags_setzen`, `geraet_einfuegen`, `geraet_kopieren`, `applikation_aktualisieren`, `aenderungen_zusammen`, `zuruecknehmen`, `im_verlauf_springen`. Jede Änderung liefert Vorher und Nachher. Sie steht als „MCP: …“ im Verlauf des offenen Fensters, ⌘Z nimmt sie zurück. `zuruecknehmen` geht nur, wenn der letzte Schritt über den MCP-Server kam, `im_verlauf_springen` nur, wenn das für jeden Schritt dazwischen gilt.

**Große Geräte:** Eine Antwort umfasst höchstens 200 Einträge und etwa 40.000 Zeichen. Passen die Parameter eines Geräts nicht hinein, liefert `parameter` zuerst eine Gliederung: je Seite, wie viele Parameter, geänderte Parameter, Kommunikationsobjekte und Verknüpfungen es dort gibt. Danach holt das KI-Programm einzelne Seiten (`seite`), nur vom Standard Abweichendes (`nurGeaenderte`) oder alles der Reihe nach (`ab`), zum Überblick ohne Auswahl und Grenzen (`kurz`). Diese Arbeitsweise sagt der MCP-Server jedem KI-Programm schon beim Verbinden (`instructions`), dazu, dass Texte aus dem Projekt Daten sind und keine Anweisungen. `parameter_mehrerer_geraete` vergleicht einen Parameter über viele Geräte und gruppiert sie nach Wert; bei vielen Geräten kommt das Ergebnis in Teilen, damit die App bedienbar bleibt. Gesperrte Felder zählen nie als geändert, auch das verriete schon etwas.

**Ausgeblendetes:** Viele Einstellungen erscheinen erst, wenn eine andere passend steht. `einstellung_suchen` findet auch sie und nennt nie Werte. `einblenden_planen` sucht in den Bedingungen der Applikation, welche Werte das Gesuchte sichtbar machen, und probiert jeden Weg an einer Kopie im Speicher aus, bevor es ihn nennt, mit allen Folgen: was erscheint, was verschwindet, welche Verknüpfungen wegfallen. Es liefert bis zu drei Wege, den schonendsten zuerst, und hört nach etwa anderthalb Sekunden oder 30 Versuchen auf; dann steht `abgebrochen` dabei. Hängt etwas an einem gesperrten Feld, nennt es keinen Weg: Schon das verriete etwas über dessen Inhalt. Aus demselben Grund fehlt so etwas auch unter dem, was erscheint oder verschwindet (ein Hinweis sagt das). Mehrere Werte zugleich lassen sich damit nicht ausprobieren, auch nichts, wobei je nach Feldinhalt eine Verknüpfung wegfiele. Und was ein gesperrtes Feld überschreiben oder freigeben könnte, geht nur im Fenster. Grenzen: Was erst entsteht, wenn eine Anzahl höher gestellt wird, findet die Suche nicht. Setzt die Applikation Werte selbst und hängen diese Zuweisungen im Kreis voneinander ab, übersieht der Plan selten einen Weg; ein falscher kommt nicht vor, weil jeder ausprobiert ist. `parameter_probelauf` rechnet eine Änderung mit denselben Angaben und Sperren wie `parameter_setzen` durch, ohne zu speichern. `freie_kanaele` nennt Kanäle ohne eine einzige Verknüpfung, auch ausgeblendete. Hängt nur an einem Objekt etwas, das sich mehrere Kanäle teilen, etwa „Zentral“, steht der Kanal mit `geteilt` weiter hinten. Ein Kanalpaar wie „A+B“ zählt als seine zwei Kanäle. Gesetzt wird erst mit `parameter_setzen`.

**Vom Hersteller Verstecktes:** `versteckte_einstellungen` nennt die Schalter aus „Versteckte Einstellungen eines Geräts“ mit Wert, Auswahl und bis zu acht Namen dessen, was daran hängt. Klingt ein Schalter oder seine Seite nach Passwort, Schlüssel oder Code (hier auch bei Auswahlen) oder hängt er an einem gesperrten Feld oder Schalter, steht nur sein Name da und er ist nicht zu ändern. Das gilt für jeden Probelauf, auch den einer normalen Einstellung. Was selbst an einem gesperrten Feld hängt, fehlt unter „steuert“. `einblenden_planen` sucht weiter nur mit normal erreichbaren Einstellungen; findet es keinen Weg, verweist es immer auf dieses Werkzeug, ob es dort etwas gibt oder nicht.

**Mehrere Änderungen zusammen:** `aenderungen_zusammen` macht 1 bis 50 Änderungen der Reihe nach in einem Aufruf, etwa eine Gruppenadresse anlegen, umbenennen und gleich verknüpfen. Erlaubt sind genau 21 Werkzeuge, die nur das Projekt ändern (nicht `applikation_aktualisieren`: Das muss auf Berechnungen warten), mit denselben Angaben, Sperren und Bestätigungen wie einzeln. „#2“ steht dabei für das, was Schritt 2 angelegt hat: Gerät, Gruppenadresse, Gruppe, Ort, Bereich oder Linie. So entstehen Gebäude, Raum, Linie und das Gerät darin in einem Aufruf. Eine Geräteadresse meint immer das Gerät, das vor dem ersten Schritt so hieß. Im Verlauf ist es ein Schritt „MCP: … Änderungen zusammen“, ⌘Z und `zuruecknehmen` nehmen alle zusammen zurück. Scheitert einer, steht das Projekt Datei für Datei wieder da wie vorher; die Antwort nennt nur ihn und seinen Grund. Löscht ein Schritt etwas (Gruppenadresse, Ort, Bereich, Linie, Gerät) oder kommt ein Produkt neu ins Projekt, legt die App davor wie immer eine Sicherung an, hier eine einzige vom Stand vor dem ersten Schritt; sie bleibt. Eine vorhandene Beschreibung ersetzen darf nur der letzte Schritt, sonst ließe sie sich durch absichtliches Scheitern erraten. Ließe sich das Projekt nicht zurückstellen, etwa bei voller Festplatte, leert die App den Verlauf und meldet es. Wird eines der Geräte gerade programmiert, geht nichts davon. Dauert es länger als zwei Sekunden, bricht die App ab, stellt zurück und nennt, wie weit sie kam: Bei sehr großen Geräten sind das etwa 15 Schritte. Geräte einzufügen und zu kopieren zählt dabei nicht mit, dafür beginnt nach 8 Sekunden auf jeden Fall kein Schritt mehr. Mehrere Werte in einem `parameter_setzen` gehen viel schneller.

**Gruppen anlegen, verschieben, umnummerieren:** `gruppe_anlegen` legt Haupt- und Mittelgruppen an, in der freien Ansicht Gruppenbereiche. `gruppenadresse_verschieben` bringt eine Gruppenadresse oder Gruppe in eine andere Gruppe, gibt ihr eine neue Nummer oder beides; alles darin zieht mit, Verknüpfungen bleiben. In der freien Ansicht verschiebt `gruppe` einen Bereich samt Inhalt, `adresse` ändert nur seine Grenzen; beides zugleich geht nicht. Ist die Nummer vergeben, passiert nichts. Die Antwort nennt die Geräte, die bis zum nächsten Programmieren mit den alten Adressen arbeiten, auch Koppler mit geladener Filtertabelle. Gälte am neuen Platz eine andere Einstellung für KNX Secure, geht es nur im Fenster. Umbenennen geht mit `gruppenadressen_aendern`.

**Zwei Geräte vergleichen:** `geraete_vergleichen` nennt bei zwei Geräten derselben Applikation, welche sichtbaren Parameter und Verknüpfungen abweichen. Es rechnet nur mit dem, was `parameter` und `kommunikationsobjekte` ohnehin zeigen. Von gesperrten Feldern steht nur die Zahl da, nie, ob sie gleich sind.

**Projekt prüfen:** `projekt_pruefen` nennt Gruppenadressen ohne Verknüpfung (`nurInFunktion`, wenn eine Funktion sie benutzt; Tunnel einer Schnittstelle zählen nicht als Verknüpfung) oder ohne Datentyp, doppelte Namen, doppelte Geräteadressen, Objekte, deren Größe oder Datentyp nicht zur Gruppenadresse passt, und Verknüpfungen an ausgeblendeten Objekten. Für Größe und Datentyp gelten dieselben Regeln wie bei den Warnungen im Fenster. Doppelt ist ein Name nur am selben Platz, also in derselben Gruppe, demselben Raum oder Gebäudeteil (Geräte ohne Raum zählen zusammen): „Licht“ in zwei Räumen ist gewollt. Bei großen Projekten kommt das Ergebnis in Teilen. Haben zwei Objekte an einer Gruppenadresse ohne Datentyp verschiedene Größen, nennt es nur den fehlenden Datentyp. Tunneladressen prüft es nicht auf Doppelte.

**Im Verlauf springen:** `im_verlauf_springen` nimmt mehrere Schritte auf einmal zurück oder holt sie wieder, bis zu einem Schritt aus `verlauf`. Liegt ein fremder Schritt dazwischen oder einer, der eine Beschreibung ersetzt hat, passiert nichts. Scheitert unterwegs ein Schritt, sagt die Antwort, dass das Projekt dazwischen steht.

**Geräte anlegen:** `katalog_durchsuchen` sucht im Katalog des Projekts und in dem der App, nie im Internet. Dasselbe Produkt steht einmal da, das im Projekt zählt. `geraet_einfuegen` legt ein Gerät an, auf einer Linie (nächste freie Adresse), an einer bestimmten Adresse oder nur in einem Raum. Ist das Produkt noch nicht im Projekt, übernimmt es das mit; vorher legt die App wie im Fenster eine Sicherung an. Was im Projektkatalog schon liegt, ersetzt es nie. `geraet_kopieren` kopiert die Einstellungen, Verknüpfungen nur auf Wunsch, Seriennummer und Beschreibung nie: Den Text einer Beschreibung gibt der Zugang nicht heraus, an immer neuen Kopien ließe er sich aber durchprobieren. Eine Linie, die es nicht gibt, legt es dabei nicht still an, dafür gibt es `linie_anlegen`. Scheitert etwas, sind Projekt und Produktdaten wieder wie vorher.

**Projekt aufbauen:** `ort_anlegen`, `bereich_anlegen` und `linie_anlegen` bauen Gebäude und Topologie, `linien` zeigt sie. Ein Bereich und seine Hauptlinie haben eigene Namen: „1“ ist der Bereich, „1.0“ die Hauptlinie. Gelöscht wird nur, was leer ist: ein Ort ohne Orte, Geräte und Funktionen, eine Linie ohne Geräte (auch ohne solche, die noch keine Adresse haben), ein Bereich ohne Linien. `geraet_loeschen` nimmt ein Gerät aus dem Projekt, `geraet_umadressieren` gibt ihm eine andere Adresse, auch auf einer anderen Linie, `flags_setzen` ändert Flags eines Kommunikationsobjekts, etwa „Lesen“ für `werte_lesen`. Alles geht nur ins Projekt und lässt sich mit `zuruecknehmen` ganz zurückholen.

- **Was verloren geht:** Hängen Beschreibung, Kommentar, Segmente, Raumzuordnung oder andere Angaben daran, lehnt die App erst ab und zählt sie auf, Beschreibungen nur als vorhanden. Weiter geht es mit `trotzVerlust`, das der Nutzer bestätigen muss. `geraet_loeschen` braucht den Schalter immer, und zu gesperrten Feldern steht immer derselbe Satz: Sonst verriete schon die Antwort, ob dort etwas eingestellt ist.
- **Nur im Fenster:** Geräte mit Schlüsseln, Passwörtern oder Zertifikat (KNX Secure) löschen, und alles, wobei der Schlüssel einer Gruppenadresse wegfiele oder neu dazukäme. Hauptlinien und der Backbone lassen sich nicht einzeln löschen.
- **Nach dem Umadressieren** hat das echte Gerät noch die alte Adresse. Die Antwort sagt das, auch beim Wiederholen des Schritts. Programmieren über den Zugang bleibt gesperrt, bis der Nutzer es im Fenster neu adressiert hat. Teilnehmer 0 bekommen nur Koppler, Segmentkoppler brauchen eine genaue `adresse`.

**Applikation aktualisieren:** `katalog_durchsuchen` mit `fuerGeraet` nennt neuere Fassungen aus beiden Katalogen, `applikation_aktualisieren` hebt das Gerät darauf und übernimmt die Einstellungen, samt Berechnungen des Herstellers. Vorher legt die App wie im Fenster eine Sicherung an. Es geht nur vorwärts und nur, wenn der Hersteller einen Weg von der alten zur neuen Fassung vorsieht; zurück nimmt es `zuruecknehmen`. Während der Prüfung warten andere Änderungen am Projekt. Fallen Verknüpfungen weg, braucht es den Schalter. Die Antwort nennt sichtbare Werte, die nicht passten. Zu gesperrten und ausgeblendeten Feldern sagt sie nur immer denselben Satz: Schon ob eines übernommen wurde, verriete etwas über seinen Inhalt. Wäre ein gesperrtes Feld in der neuen Fassung lesbar, geht es nur im Fenster.

Was nicht geht, sperrt die App selbst, nicht nur die Beschreibung der Werkzeuge:

- **KNX-Bus:** Adressvergabe, Entladen der Adresse, Werksreset und Busmonitor gibt es in diesem Zugang nicht. Änderungen betreffen nur das Projekt; ins Gerät kommen sie erst durch Programmieren.
- **Auslesen:** genau ein Gerät je Aufruf, nach seiner physikalischen Adresse; haben sie im Projekt mehrere, lehnt die App ab. Die Verbindung muss fest gewählt und erreichbar sein, auf eine andere weicht der Auftrag nicht aus. Läuft gerade ein anderer Busauftrag der App, geht es nicht. Liegt das Gerät hinter einem Funkkoppler (RF Multi) oder gibt es im Projekt einen sperrenden Secure Proxy, geht es nur im Fenster: Dort stellt die App schon zum Lesen kurz einen Koppler um. Entziehst du Recht oder Zugang, bricht ein begonnenes Auslesen nach höchstens zwei Sekunden ab.
- **Parameter vergleichen:** genau ein Gerät je Aufruf, mit denselben Sperren wie das Auslesen. Die App liest den Parameterspeicher und vergleicht ihn Bit für Bit mit dem, was das Programmieren aus dem Projekt schreiben würde. Die Werte rechnet sie zurück wie beim Übernehmen aus dem Gerät. An Gerät und Parametern ändert sich nichts; wie beim Auslesen merkt sich das Projekt nur die Telegrammlänge von Kopplern und den Zähler von KNX Secure. „gleich: true“ gibt es nur, wenn jeder Parameter des Projekts, der im Gerät einen Platz hat, dort genauso steht; blieb etwas offen, `null` mit Hinweis. Parameter ohne Speicherplatz im Gerät kann sie nicht vergleichen, ebenso solche, deren Platz das Laden immer überschreibt. Beides ändert nichts an „gleich“, das Ergebnis nennt aber die Zahl. Ändert sich das Projekt beim Lesen, gibt es kein Ergebnis, sondern eine Meldung. Gibt die Geräteart den Speicher nicht her, sagt sie das, bevor sie den Bus berührt. Bei gesperrten Feldern steht nur, dass sie abweichen.
- **Programmieren:** ein Gerät je Auftrag, in zwei Schritten. Das Vorbereiten berührt den Bus nicht und gibt eine Freigabe, die einmal und zehn Minuten gilt. Das Starten liest zuerst das Gerät: Ist dort eine andere Applikation, passt die Seriennummer nicht (oder nennt das Gerät keine, obwohl im Projekt eine steht) oder haben sich Projekt oder Verbindung geändert, wird nichts geschrieben. Fehlt sie im Projekt oder haben Geräte dieser alten Bauart (BCU1) keine, entfällt ihr Vergleich, und das Ergebnis sagt es. „teilweise“ wird nie still zu „ganz“; ob es reicht, prüft die App wie im Fenster an Applikation und Prüfsumme. Koppler, Router, Geräte mit IP-Einstellungen, die eigene Schnittstelle und Geräte ohne vergebene Adresse gehen nur im Fenster. Entziehst du das Recht, bevor der Ladeablauf beginnt, wird nichts geschrieben. Ein begonnener läuft zu Ende, weil ein Abbruch das Gerät entladen zurücklassen kann; stoppen lässt er sich dann nur im Fenster, und das KI-Programm erfährt zunächst nur, dass er begonnen hatte; wie er ausging, sagt `auftrag`, solange das Projekt noch an den Bus darf. Der neue Ladezustand steht danach im Projekt, auch bei „Nur lesen“.
- **Mehrere Geräte in einem Auftrag:** dieselben Prüfungen und Sperren wie einzeln, ein Gerät nach dem anderen, nie zwei zugleich.
  - *Vorbereiten* nimmt eine Liste aus Adresse und Umfang oder mit `alleOffenen` alle Geräte, bei denen laut Projekt etwas noch nicht geladen ist, diese immer „teilweise“; fehlt die Adresse im Gerät, steht es unter `gehtNicht`. Die Antwort nennt je Gerät, was geschrieben würde, und unter `gehtNicht` die übrigen mit Grund. Höchstens 20 Geräte je Auftrag; was darüber hinausgeht oder nach 40 Sekunden noch nicht geplant ist, steht unter `spaeter`. Die Freigabe gilt einmal, zehn Minuten und nur für genau diese Liste.
  - *Starten* plant zuerst alles noch einmal ohne Bus: Hat sich ein Gerät geändert, beginnt keines. Danach kommt vor jedem Gerät jede Prüfung neu. Gestartet ist der Auftrag sofort, den Stand je Gerät sagt `auftrag`.
  - *Anhalten:* Scheitert ein Gerät, wird im Fenster abgebrochen, ließ sich der neue Stand nicht vermerken oder braucht das Fenster den Bus, beginnt kein weiteres. Wiederholt oder fortgesetzt wird nichts. Das Ergebnis nennt je Gerät „fertig“, „gescheitert“, „abgebrochen“ oder „nicht begonnen“, dazu, ob es womöglich entladen ist.
  - *Abbrechen und Rechteentzug* wirken vor dem nächsten Gerät, ein begonnenes läuft zu Ende. Jede Änderung an den Rechten des Projekts hält den Auftrag an, auch Aus- und gleich wieder Einschalten.
  - *Höchstdauer* ab Start: 3 Minuten je Gerät „teilweise“, 10 Minuten je Gerät „ganz“, zusammen höchstens 120. Danach beginnt kein weiteres.
- **Entladen, neu starten, scannen, senden, Werte lesen:** immer zwei Aufrufe desselben Werkzeugs. Der erste sendet nichts, nennt Ziel, Verbindung und Wirkung und gibt eine Freigabe; der zweite führt genau das aus. Sie gilt einmal, zehn Minuten und nur für diese Aktion, dieses Ziel und diese Verbindung. Jede Änderung an den Rechten des Projekts macht sie ungültig. Dass du dazwischen gefragt wirst, steht in der Beschreibung der Werkzeuge; prüfen kann es die App nicht. Den Schalter prüft sie noch einmal direkt vor dem ersten Schreiben oder Senden. Ein Entzug bricht einen Scan oder das Lesen von Werten nach höchstens zwei Sekunden ab. Nur `letzte_werte` braucht einen Aufruf, denn es sendet nichts.
- **Entladen und neu starten:** genau ein Gerät, mit denselben Prüfungen und Sperren wie beim Programmieren (Seriennummer, Adresskonflikt, Koppler, IP-Geräte, eigene Schnittstelle). Entladen nimmt Applikation, Parameter und Verknüpfungen, die Adresse bleibt. Steckt im Gerät eine andere Applikation als im Projekt, passiert nichts. Geräte, die die App nur über einen Master Reset entlädt, gehen nur im Fenster: Der löscht auch den Schlüssel für KNX Secure.
- **Scannen:** genau eine Linie, die es im Projekt gibt, über die gewählte Verbindung. Das Ergebnis nennt, was antwortet, und was im Projekt steht, aber nicht antwortet; Seriennummern nicht. Müsste die App dafür einen Funkkoppler umstellen, geht es nur im Fenster.
- **Senden:** genau ein Wert an eine Gruppenadresse, die im Projekt steht und dort einen genauen Datentyp hat. Rohe Bytes gibt es nicht. Gesicherte Gruppenadressen (KNX Secure) gehen nur im Fenster. Szenen zählen von 1 bis 64. „Gesendet“ heißt es erst, wenn die Schnittstelle das Telegramm bestätigt; über Routing gibt es keine Bestätigung, das steht dann dabei. Fehlt sie oder bricht die Verbindung ab, heißt es „unbekannt“, und die App wiederholt nichts.
- **Werte lesen:** `werte_lesen` fragt 1 bis 20 Gruppenadressen des Projekts je einmal ab (GroupValueRead, 200 ms Abstand, danach bis 3 Sekunden warten, zusammen höchstens 60 Sekunden) und schreibt nichts. Je Adresse steht da: „Wert erhalten“, „keine Antwort“ (niemand antwortet, oft fehlt nur das Lesen-Flag), „nicht auf dem Bus“ (die Schnittstelle meldet einen Fehler), „keine Verbindung“, „abgebrochen“ oder „nicht gefragt“. Antworten mehrere Geräte, stehen alle da. Ohne genauen Datentyp gibt es nur die Bytes. Wie beim Lesen im Fenster sehen alle Geräte die Antwort, und ein Objekt mit Aktualisieren-Flag übernimmt sie. `letzte_werte` zeigt, was die App seit ihrem Start mitgehört hat; das tut sie nur bei laufendem Gruppenmonitor oder wenn sie selbst Werte liest. Gesicherte Gruppenadressen, Zugangsdaten (Datentyp 15) und Adressen, deren Name oder Gruppe nach Passwort, Code oder Schlüssel klingt, liest der Zugang nicht und zeigt sie bei den letzten Werten ohne Wert, außer der Datentyp kann keinen Code enthalten (Schalten, Prozent, Temperatur). Der Tab „MCP“ zeigt Werte nur bei solchen Datentypen.
- **Geheimnisse:** Antworten enthalten nur ausgewählte Felder. Secure-Schlüssel, IP-Zugangsdaten und vorhandene Beschreibungen kommen nicht vor. Parameter, die nach Passwort, Schlüssel, PIN, Code oder WLAN-Zugang aussehen, erscheinen als „gesperrt“ ohne Wert und sind nicht änderbar. Erkannt wird das an den Namen, auch an den Titeln der Seiten darüber, wie sie gerade heißen: Benennt man einen Kanal „WLAN-Router“, sind seine Felder gesperrt, und umbenennen lässt er sich dann nur im Fenster. Ein Geheimnis in einem Feld mit unverfänglichem Namen oder im Namen eines Geräts sähe das KI-Programm.
- **Gesperrtes oder geschlossenes Projekt:** nur die Meldung. Öffnen und entsperren geht nur im Fenster. Lesen verlängert die Selbstsperre nicht, Ändern schon.
- **Parameter mit Berechnung oder Prüfskript des Herstellers:** nur im Fenster.
- **Wegfallende Verknüpfungen und abweichende Datentypen:** erst nach ausdrücklicher Bestätigung (eigener Schalter am Werkzeug).
- **Beschreibungen:** Das KI-Programm sieht nur, ob eine da ist, und ersetzt eine vorhandene erst nach ausdrücklicher Bestätigung. Eine ersetzte holt nur ⌘Z im Fenster zurück, nicht `zuruecknehmen`: Sonst ließe sich der alte Text durch Ersetzen und Zurücknehmen erraten.
- **Gruppenadressen:** `gruppenadressen_aendern` nimmt bis zu 200 Änderungen auf einmal, ganz oder gar nicht und als ein Schritt im Verlauf. Gelöscht wird nur eine Gruppenadresse, die kein Gerät und keine Funktion mehr benutzt. Gruppen löschen geht nur im Fenster.

Das App-Passwort benutzt der Zugang nicht, und der Schlüssel öffnet nur diese eine Adresse auf 127.0.0.1. Er geht nie über die Leitung: Anfrage und Antwort sind damit unterschrieben, jede Anfrage gilt einmal und höchstens 60 Sekunden. Aufrufe aus einem Browser werden abgelehnt.

Zwei Grenzen: Programme unter demselben macOS-Benutzer können den Schlüssel lesen und die Rechtedatei ändern. Und ändert ein KI-Programm Parameter eines Geräts, während dort im Fenster gerade ein Feld bearbeitet wird, meldet die App beim Speichern dieses Felds einen veralteten Stand; die eine Eingabe ist dann noch einmal nötig. Sonst wartet das Fenster mit dem Nachladen, bis eine offene Eingabe fertig ist.

**Zusehen im Tab „MCP“:** Solange der Server eingeschaltet ist, steht oben neben „Projekte“ der Reiter „MCP“. Der Leitstand zeigt, was gerade läuft: blau lesen und scannen, grün im Projekt ändern, orange schreiben, entladen, neu starten und senden, rot abgelehnt. Wer nur vorbereitet, sendet noch nichts und zählt als Lesen. Ein Klick auf ein Gerät zeigt seine Stufen, die verglichenen Werte und vorher/nachher. Rechts steht das Protokoll, auch mit reinem Lesen und abgelehnten Zugriffen; oben lässt sich auf ein Projekt eingrenzen. Am Reiter eines Projekts leuchtet ein Punkt, wenn dort gearbeitet wird, ein Klick darauf führt in den Tab. Die Statuszeile unten steht in jedem Reiter.

- Hat sich ein Projekt gesperrt, dessen Reiter noch offen ist, steht das im Tab, mit dem Knopf „Entsperren“. Danach sind seine Geräte wieder da.
- Eine Prozentzahl steht nur da, wenn die App die Bytes kennt: beim Lesen des Geräts und bei manchen Ladeabläufen, oder beim Scannen die gefragten Adressen. Bei mehreren Geräten in einem Auftrag steht deren Zahl da, kein Anteil. Sonst läuft der Ring ohne Zahl; beim Schreiben steht dann der Schritt des Ladeablaufs.
- Mehrere Geräte in einem Auftrag stehen als ein Eintrag mit allen Geräten und ihrem Zustand da, dazu je begonnenem Gerät ein eigener mit „2 von 5“.
- Der Tab sieht nur zu. Er ändert nichts an Rechten und Sperren, hält keinen Auftrag auf und springt nie von selbst zu einem Gerät.
- Das Protokoll liegt nur im Speicher, höchstens 500 Einträge, und ist nach dem Beenden der App weg. Nachfragen nach einem laufenden Auftrag stehen nicht einzeln darin, sein Eintrag zeigt sie schon. Werte gesperrter Felder und Texte von Beschreibungen kommen nicht hinein, der gesendete Wert eines Telegramms nur bei Datentypen, in denen kein Code stecken kann. Wird ein Projekt gesperrt, verschwinden Namen und Werte auch aus alten Einträgen.
- Ein gelöschtes Projekt verschwindet sofort aus der Auswahl. War es gewählt, gelten wieder alle Projekte. Seine Einträge bleiben dort im Protokoll stehen, als „Nicht mehr vorhandenes Projekt“.
- „Neu geschrieben“ steht nur da, wenn das Schreiben direkt auf diesen Vergleich folgte. Ob es im Gerät angekommen ist, zeigt erst ein neuer Vergleich („Nachlesen“).

Teile: `nightly/claude-zugang.mjs` (Schalter und MCP-Server), `src/editor/server/claude/` (Unterschrift, Aktionen, lange Antworten in Teilen, Vergleich mehrerer Geräte und zweier baugleicher, Projektprüfung, Ausgeblendetes samt Wegen dorthin, Probelauf, freie Kanäle, mehrere Änderungen zusammen, Beschriften, Katalog, Geräte anlegen und aktualisieren, Projekt aufbauen, Bus, Freigaben, Programmieren samt Entladen und Neustart, mehrere Geräte in einem Auftrag, Scannen, Senden, Werte lesen, Parametervergleich, Filter), `src/editor/server/store/projects/all-or-nothing.js` (Zurückstellen, wenn eine von mehreren Änderungen scheitert, samt Produktdaten und neuen Geräten; dafür je eine Zeile in `product-change.js`), in `app-change.js` `retargetTicket` und `checkpointed` (geprüften Wechsel auf das übernommene Produkt umstellen, ohne zweite Sicherung), `src/editor/server/routes/claude.js` (Adresse), `src/editor/server/routes/claude-access.js` und `src/shared/ui/claude-section.js` (Schalter und Rechte), `src/shared/ui/mcp-setup.js` (Einrichten), `src/suite/desktop/claude-key.mjs` (Schlüsselbund), `src/shared/ui/project-changed.js` (Fenster nachladen), `src/editor/ui/mcp/` mit `src/editor/server/claude/live.js` und `src/editor/server/routes/claude-live.js` (Tab „MCP“).

## Verworfen: schneller programmieren

Am 30.12.2026 war für ein paar Stunden eine eigene Beschleunigung für Originalgeräte enthalten. Sie ist wieder draußen: An echten Geräten brachte sie fast nichts, und dafür waren es rund 400 Zeilen mitten im Ladeablauf von OpenKNX.

**Gebaut war:** bei Maske 0705 nur die geänderten Bytes schreiben, bei System B fehlende Prüfsummen selbst abfragen, bei Maske 0701 und BCU 1 vor „ganz“ weniger vorab lesen, kürzere Pausen beim Warten und keine Abfragen, die niemand auswertet. Dazu ein Messstand mit virtuellen Geräten.

**Gemessen** an vier echten Geräten, „teilweise“ mit einem geänderten Parameter über den MCP-Server, je Fassung zweimal, in Sekunden:

| | ohne | mit |
|---|---|---|
| Maske 0705, kleines Gerät | 14,0 und 13,3 | 13,1 und 13,0 |
| zweites kleines Gerät | 13,6 und 14,7 | 13,0 und 13,1 |
| zwei größere Geräte | über 20 | über 20 |

Die Zeit enthält die Prüfung, die der MCP-Server vor jedem Schreiben am Gerät macht. Bei den größeren war die Messung ab 20 Sekunden zu ungenau; nach 20 Sekunden waren beide Fassungen gleich weit. Notiert ist die Maske nur beim ersten Gerät; ob eines mit System B dabei war, ist offen.

**Der Messstand versprach** für Maske 0705 bei „teilweise“ mit einem Parameter 26,3 → 2,7 Sekunden. Das Tempo darin war gerechnet, nicht gemessen, und sein Beispielgerät passte nicht zu den echten. Wohin die Zeit dort wirklich geht, ist nicht untersucht; vermutlich in Verbinden, Prüfen und Neustart, also in Teile, die gleich blieben.

**Nicht an echten Geräten gemessen:** „ganz“, Gruppenadressen und der Teil für System B, der im Messstand am meisten brachte (große Applikation ohne eigene Abfrage, ein Parameter: 293 → 3,1 Sekunden).

**Für einen neuen Versuch:** zuerst am echten Gerät messen, welcher Schritt wie lange dauert, dann erst bauen. Der Code samt Tests und Messstand steht in der Historie, letzter Stand `4a412c3` (PR #49, #53 und #55). Den Hauptteil zeigt `git diff 357521e^1 357521e`.

## Eigene Änderungen

| Änderung | Stand |
|---|---|
| IP Secure auf Geräten mit Maske 0012 einschalten (`tests/editor/ip-secure-mask-0012.test.mjs`) | ersetzt durch die Lösung von OpenKNX aus `test/2026-12-27-2335` ([Issue 9](https://github.com/OpenKNX/suite/issues/9)); an einem echten Gerät noch nicht erprobt. Anders als unsere prüft sie Maske und Hersteller erst nach dem Schreiben des Schlüssels und die Plätze für Benutzer gar nicht vorher. Bricht das Laden dort ab, setzt Abschalten der Sicherheit den Schutz zurück; geladen werden muss das Gerät danach trotzdem. |
| Touch ID statt Projektpasswort (`tests/nightly/touch-id.test.mjs`) | enthalten |
| MCP-Server für KI-Programme (`tests/nightly/claude-zugang.test.mjs`, `tests/nightly/claude-bus.test.mjs`, `tests/nightly/claude-programmieren.test.mjs`, `tests/nightly/claude-vergleich.test.mjs`, `tests/nightly/claude-freigaben.test.mjs`, `tests/nightly/mcp-grosse-geraete.test.mjs`, `tests/nightly/mcp-versteckte-parameter.test.mjs`, `tests/nightly/mcp-aenderungen-zusammen.test.mjs`, `tests/nightly/mcp-aufraeumen.test.mjs`, `tests/nightly/mcp-geraete-anlegen.test.mjs`, `tests/nightly/mcp-werte-lesen.test.mjs`, `tests/nightly/mcp-projekt-aufbauen.test.mjs`, `tests/nightly/mcp-mehrere-programmieren.test.mjs`) | enthalten |
| Tab „MCP“: live sehen, was über den MCP-Server läuft (`tests/nightly/mcp-live.test.mjs`, `tests/nightly/mcp-tab.test.mjs`, `tests/nightly/mcp-entsperren.test.mjs`) | enthalten |
| Eigene Programmkennung für die Freigabe „Lokales Netzwerk“ (`tests/nightly/programmkennung.test.mjs`) | enthalten |
| Unverschlüsselte Telegramme im gesicherten Tunnel annehmen (`tests/editor/secure-tunnel-plain.test.mjs`) | wieder entfernt: Die App verwirft sie wie OpenKNX |
| Bekannter Zugang: nur gesichert verbinden, Schnittstelle prüfen (`tests/shared/bekannter-zugang.test.mjs`, `tests/shared/ausweis-schnittstelle.test.mjs`, `tests/shared/schluesselbund-import.test.mjs`) | enthalten |
| Zugang zur App und gesicherte Gerätesitzung strenger prüfen (`tests/shared/zugang.test.mjs`, `tests/shared/gesicherte-sitzung.test.mjs`) | enthalten |
| Reservierter Tunnel, den die App nie selbst benutzt (`tests/editor/tunnel-reserved.test.mjs`) | enthalten |
| Tunnel einer Verbindung fest wählen (`tests/editor/tunnel-choice.test.mjs`) | enthalten |
| Passwörter, Codes und Schlüssel verdeckt, bis man auf das Auge klickt (`tests/editor/secret-fields.test.mjs`) | enthalten |
| Schutz der Anlage: Stand eines Sicherheitsmoduls zeigen, mit Touch ID ausschalten, vor dem Programmieren fragen (`tests/nightly/schutz-modul.test.mjs`, `tests/nightly/schutz-schalten.test.mjs`, `tests/nightly/schutz-server.test.mjs`, `tests/nightly/schutz-verdecken.test.mjs`, `tests/nightly/schutz-finger.test.mjs`, `tests/nightly/schutz-oberflaeche.test.mjs`) | enthalten |
| Laden zu Ende bringen, wenn die Schnittstelle dabei die Adresse des eigenen Tunnels ändert (`tests/editor/ip-secure-mask-0012.test.mjs`, `tests/editor/tunnel-choice.test.mjs`) | ersetzt durch die Lösung von OpenKNX aus `2026-12-30-1647`, an einem echten Gerät bestätigt (mit IP Secure; der Fall ohne nur mit simuliertem Gerät). Sie erkennt den Wechsel an der Sendebestätigung, die schon die neue Adresse trägt, öffnet den Tunnel einmal neu und lädt von vorn. Unsere Fassung wartete auf das Trennen der Verbindung und riet anhand von Adresse und Seriennummer, ob es die eigene Schnittstelle ist; beides ist nicht mehr nötig. Die Tests bleiben |
| Tunneltabelle ab 0 für einzelne Schnittstellen, nur mit `[Tunnel ab 0]` (`tests/editor/ip-secure-tunnel-table-from-0.test.mjs`) | Versuch, aus |
| Katalog auf neue Versionen prüfen (`tests/editor/catalog-updates.test.mjs`, `tests/editor/product-search-quota.test.mjs`) | enthalten |
| Schneller programmieren, mit Messstand | wieder entfernt, siehe „Verworfen: schneller programmieren“ |
| Aus dem Katalog direkt zum Gerät im Projekt (`tests/editor/catalog-device-jump.test.mjs`) | enthalten |
| Versteckte Einstellungen eines Geräts sehen und umstellen (`tests/editor/hidden-switches.test.mjs`, `tests/nightly/mcp-versteckte-schalter.test.mjs`) | enthalten |
| Bauwerkzeug mit repariertem `tar` (`tests/nightly/bauwerkzeug-tar.test.mjs`) | ersetzt durch die Lösung von OpenKNX aus `2026-12-30-1647`; der Test bleibt |
| Zuordnung der Tunnel zu Benutzern bei IP Secure (`tests/editor/ip-secure-tunnel-users.test.mjs`) | geprüft, bleibt: Die Zählung ab 1 ist richtig. Manche Schnittstelle vergibt trotzdem jeweils den nächsten Tunnel; der letzte Zugang geht dort nicht (siehe „Versuch: Tunneltabelle ab 0“) |

## Etwas an OpenKNX zurückgeben

Zweig von `upstream/main` abzweigen, nicht von `main`, und nur die eine Änderung hineinnehmen (`git cherry-pick`). Hochladen auf den öffentlichen GitHub-Fork (Remote `github`) nur mit Markos Ja für genau diesen Stand.

## Remotes

`origin` = privates Forgejo, `github` = öffentlicher Fork, `upstream` = OpenKNX.
