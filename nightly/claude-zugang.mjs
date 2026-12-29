#!/usr/bin/env node
// MCP-Server für KI-Programme zum geöffneten Projekt der Nightly, dazu sein Schalter. Beschreibung in docs/nightly.md.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { answerValid, SIGN_HEADER, signRequest } from '../src/editor/server/claude/signature.js';
import { createClaudeKey, readClaudeKey, removeClaudeKey } from '../src/suite/desktop/claude-key.mjs';
import { SUITE_PORT } from '../src/suite/desktop/launch.mjs';

const HILFE = `Aufruf: nightly/claude-zugang.mjs <Befehl> [--port <Port>]

  einschalten   legt den Schlüssel im Schlüsselbund an (oder ersetzt ihn)
  status        zeigt, ob der Zugang an ist und die App antwortet
  widerrufen    löscht den Schlüssel, der Zugang ist sofort aus
  mcp           MCP-Server (stdio), das KI-Programm startet ihn selbst`;

const text = (description) => ({ type: 'string', description });
const PROJEKT = text('Kennung des Projekts aus „projekte“');
const GERAET = text('Kennung oder physikalische Adresse des Geräts, z. B. 1.1.5');
const KO = { type: ['string', 'integer'], description: 'Kennung („ko“) oder Nummer des Kommunikationsobjekts' };
const GA = text('Kennung oder Adresse der Gruppenadresse, z. B. 1/2/3');
const SUCHE = { suche: text('Nur Einträge, die diesen Text enthalten'), ab: { type: 'integer', minimum: 0, description: 'Weiterblättern: Wert aus „weiterAb“' } };
const NUR_PROJEKT = 'Ändert nur das Projekt in der App, nichts am Gerät. Liefert Vorher und Nachher und ist im Verlauf der App ein eigener Schritt.';
const JA = 'Vorher dem Nutzer Gerät, Adresse und Aktion nennen und sein Ja abwarten. Ein Ja gilt nur für diesen einen Schritt.';
const ERSETZEN = { type: 'boolean', description: 'Erlaubt, eine vorhandene Beschreibung zu ersetzen oder zu löschen. Ihr Inhalt ist nicht sichtbar, und zurückholen lässt sie sich nur im Fenster. Nur setzen, wenn der Nutzer das bestätigt hat.' };
const AUFTRAG = text('„auftrag“ aus dem Werkzeug, das ihn begonnen hat, z. B. „geraet_auslesen“ oder „programmieren_starten“');
const ADRESSE = text('Physikalische Adresse des Geräts, z. B. 1.1.5');
const FREIGABE = text('Beim ersten Aufruf weglassen. Danach die „freigabe“ aus dessen Antwort (10 Minuten, einmal)');
const ZWEI_SCHRITTE = 'Zwei Aufrufe: Der erste ohne „freigabe“ sendet nichts, nennt Ziel und Wirkung und gibt eine Freigabe. Dann dem Nutzer Ziel, Aktion und Wirkung nennen und sein Ja abwarten; ein Ja gilt nur für diesen einen Schritt. Erst danach mit „freigabe“ aufrufen, sonst gleiche Angaben. Muss der Nutzer in der App einzeln freigeben.';
const werkzeug = (name, aktion, description, properties = {}, required = [], lesen = true, amBus = false) => ({
  aktion, name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
  annotations: { readOnlyHint: lesen, destructiveHint: !lesen, openWorldHint: amBus },
});
export const WERKZEUGE = [
  werkzeug('projekte', 'projekte', 'Projekte der OpenKNX Suite Nightly mit Zustand (gesperrt, geöffnet) und Recht („lesen“ oder „aendern“), dazu das Recht am KNX-Bus („aus“, „auslesen“ oder „programmieren“) und unter „busZusaetzlich“, was davon einzeln freigegeben ist („entladen“, „neustart“, „scannen“, „senden“). Bearbeiten geht nur bei einem geöffneten Projekt. Projekte ohne Zugriff fehlen.'),
  werkzeug('geraete', 'geraete', 'Geräte des Projekts mit Adresse, Name und Raum.', { projekt: PROJEKT, ...SUCHE }, ['projekt']),
  werkzeug('parameter', 'parameter', 'Sichtbare Parameter eines Geräts mit Wert, Auswahl und Grenzen. Passwörter, Schlüssel und Codes erscheinen als „gesperrt“ ohne Wert.', { projekt: PROJEKT, geraet: GERAET, ...SUCHE }, ['projekt', 'geraet']),
  werkzeug('kommunikationsobjekte', 'kommunikationsobjekte', 'Sichtbare Kommunikationsobjekte eines Geräts mit verknüpften Gruppenadressen (die erste ist die sendende).', { projekt: PROJEKT, geraet: GERAET, ...SUCHE }, ['projekt', 'geraet']),
  werkzeug('gruppenadressen', 'gruppenadressen', 'Gruppenadressen des Projekts mit Name und Datentyp. Von einer Beschreibung steht hier nur, ob es sie gibt.', { projekt: PROJEKT, ...SUCHE }, ['projekt']),
  werkzeug('gruppen', 'gruppen', 'Haupt- und Mittelgruppen (oder Gruppenbereiche) des Projekts.', { projekt: PROJEKT, ...SUCHE }, ['projekt']),
  werkzeug('orte', 'orte', 'Gebäude, Stockwerke und Räume des Projekts.', { projekt: PROJEKT, ...SUCHE }, ['projekt']),
  werkzeug('verlauf', 'verlauf', 'Schritte im Verlauf der App. Von fremden Schritten nur die Art, ohne Namen.', { projekt: PROJEKT }, ['projekt']),
  werkzeug('parameter_setzen', 'parameterSetzen', `Setzt einen oder mehrere Parameter eines Geräts, ganz oder gar nicht. ${NUR_PROJEKT}`, {
    projekt: PROJEKT, geraet: GERAET,
    werte: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'object', properties: { ref: text('„ref“ aus „parameter“'), wert: { type: ['string', 'number', 'boolean'], description: 'Neuer Wert, bei einer Auswahl deren „wert“ oder „text“' } }, required: ['ref', 'wert'], additionalProperties: false } },
    verknuepfungenLoesen: { type: 'boolean', description: 'Erlaubt, dass verknüpfte Kommunikationsobjekte dadurch wegfallen. Nur setzen, wenn der Nutzer das bestätigt hat.' },
  }, ['projekt', 'geraet', 'werte'], false),
  werkzeug('verknuepfen', 'verknuepfen', `Verknüpft ein Kommunikationsobjekt mit einer Gruppenadresse. ${NUR_PROJEKT}`, {
    projekt: PROJEKT, geraet: GERAET, ko: KO, gruppenadresse: GA, sendend: { type: 'boolean', description: 'Als sendende Gruppenadresse eintragen' },
    trotzAnderemDatentyp: { type: 'boolean', description: 'Auch bei abweichendem Datentyp verknüpfen. Kann den Datentyp der Gruppenadresse ändern. Nur setzen, wenn der Nutzer das bestätigt hat.' },
  }, ['projekt', 'geraet', 'ko', 'gruppenadresse'], false),
  werkzeug('verknuepfung_loesen', 'verknuepfungLoesen', `Löst die Verknüpfung eines Kommunikationsobjekts mit einer Gruppenadresse. ${NUR_PROJEKT}`, { projekt: PROJEKT, geraet: GERAET, ko: KO, gruppenadresse: GA }, ['projekt', 'geraet', 'ko', 'gruppenadresse'], false),
  werkzeug('gruppenadressen_aendern', 'gruppenadressenAendern', `Ändert Name, Beschreibung oder Datentyp von Gruppenadressen und benennt Gruppen um, bis zu 200 auf einmal, ganz oder gar nicht. ${NUR_PROJEKT}`, {
    projekt: PROJEKT,
    aenderungen: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'object', properties: { gruppenadresse: text('Kennung oder Adresse der Gruppenadresse (1/2/3) oder Gruppe (1/2)'), name: text('Neuer Name'), beschreibung: text('Neue Beschreibung, leer löscht sie'), datentyp: text('Neuer Datentyp, z. B. 1.001. Leer entfernt ihn') }, required: ['gruppenadresse'], additionalProperties: false } },
    beschreibungErsetzen: ERSETZEN, trotzAnderemDatentyp: { type: 'boolean', description: 'Auch einen Datentyp setzen, der vom Haupttyp der verknüpften Kommunikationsobjekte abweicht. Nur setzen, wenn der Nutzer das bestätigt hat.' },
  }, ['projekt', 'aenderungen'], false),
  werkzeug('gruppenadresse_anlegen', 'gruppenadresseAnlegen', `Legt eine Gruppenadresse an. ${NUR_PROJEKT}`, { projekt: PROJEKT, gruppe: text('Kennung oder Adresse der Gruppe, in die sie kommt, z. B. 1/2'), adresse: text('Ganze Adresse, z. B. 1/2/3. Ohne Angabe die nächste freie'), name: text('Name'), datentyp: text('Datentyp, z. B. 1.001'), beschreibung: text('Beschreibung') }, ['projekt', 'gruppe', 'name'], false),
  werkzeug('gruppenadresse_loeschen', 'gruppenadresseLoeschen', `Löscht eine Gruppenadresse, aber nur, wenn sie nirgends verknüpft ist. ${NUR_PROJEKT}`, { projekt: PROJEKT, gruppenadresse: GA }, ['projekt', 'gruppenadresse'], false),
  werkzeug('geraet_beschriften', 'geraetBeschriften', `Ändert Name, Beschreibung oder Raum eines Geräts. Hat das Gerät noch keine Adresse, kann mit dem Raum auch die Linie wechseln, das steht im Ergebnis. ${NUR_PROJEKT}`, { projekt: PROJEKT, geraet: GERAET, name: text('Neuer Name'), beschreibung: text('Neue Beschreibung, leer löscht sie'), raum: text('Kennung des Raums aus „orte“, leer nimmt das Gerät aus dem Raum'), beschreibungErsetzen: ERSETZEN }, ['projekt', 'geraet'], false),
  werkzeug('ort_umbenennen', 'ortUmbenennen', `Benennt ein Gebäude, ein Stockwerk oder einen Raum um. ${NUR_PROJEKT}`, { projekt: PROJEKT, ort: text('Kennung aus „orte“'), name: text('Neuer Name') }, ['projekt', 'ort', 'name'], false),
  werkzeug('zuruecknehmen', 'zuruecknehmen', 'Nimmt den letzten Schritt im Verlauf zurück, aber nur, wenn er über diesen Zugang kam.', { projekt: PROJEKT }, ['projekt'], false),
  werkzeug('verbindungen', 'verbindungen', 'Verbindungen zum KNX-Bus, die die App kennt: gewählte und aktive, gesichert (null = unbekannt), erreichbar. Sendet nichts.', { projekt: PROJEKT }, ['projekt']),
  werkzeug('verbindung_waehlen', 'verbindungWaehlen', 'Wählt für das Projekt eine Verbindung aus „verbindungen“ fest aus, auch für das Fenster der App. Sendet nichts. Nur mit einer Verbindung, die der Nutzer genannt oder bestätigt hat.', { projekt: PROJEKT, verbindung: text('„verbindung“ aus „verbindungen“') }, ['projekt', 'verbindung'], false),
  werkzeug('geraet_auslesen', 'geraetAuslesen', `Liest genau ein Gerät am echten KNX-Bus: Zustand der Applikation und jede Verknüpfung (Paar aus Gruppenadresse und Kommunikationsobjekt) im Vergleich zum Projekt. Parameter vergleicht „parameter_vergleichen“. Schreibt nichts. ${JA} Ist „zustand“ noch „läuft“, mit „auftrag“ nachfragen.`, { projekt: PROJEKT, adresse: text('Physikalische Adresse des Geräts, z. B. 1.1.5') }, ['projekt', 'adresse'], true, true),
  werkzeug('parameter_vergleichen', 'parameterVergleichen', `Liest den Parameterspeicher genau eines Geräts am echten KNX-Bus und nennt jeden Parameter, der vom Projekt abweicht. „gleich“ ist null, wenn nicht alles vergleichbar war. Schreibt nichts, dauert länger als „geraet_auslesen“. ${JA} Ist „zustand“ noch „läuft“, mit „auftrag“ nachfragen.`, { projekt: PROJEKT, adresse: text('Physikalische Adresse des Geräts, z. B. 1.1.5') }, ['projekt', 'adresse'], true, true),
  werkzeug('programmieren_vorbereiten', 'programmierenVorbereiten', 'Plant das Programmieren genau eines Geräts, ohne den Bus zu berühren, und gibt eine Freigabe für „programmieren_starten“ (10 Minuten, einmal). „teilweise“ schreibt nur geänderte Parameter und Verknüpfungen, „ganz“ lädt die Applikation neu. Reicht „teilweise“ nicht, wird abgelehnt statt still ganz geladen.', { projekt: PROJEKT, adresse: text('Physikalische Adresse des Geräts, z. B. 1.1.5'), art: { type: 'string', enum: ['teilweise', 'ganz'], description: 'Umfang' } }, ['projekt', 'adresse', 'art']),
  werkzeug('programmieren_starten', 'programmierenStarten', `Schreibt das Vorbereitete am echten KNX-Bus in das Gerät. Ein Abbruch kann das Gerät entladen. ${JA} Prüft vorher, ob das richtige Gerät antwortet. Ist „zustand“ noch „läuft“, mit „auftrag“ nachfragen; danach „geschrieben“ und „entladen“ nennen.`, { projekt: PROJEKT, adresse: text('Physikalische Adresse des vorbereiteten Geräts'), freigabe: text('„freigabe“ aus „programmieren_vorbereiten“') }, ['projekt', 'adresse', 'freigabe'], false, true),
  werkzeug('geraet_entladen', 'geraetEntladen', `Entfernt die Applikation aus genau einem Gerät am echten KNX-Bus. Danach arbeitet es nicht mehr, bis es ganz programmiert ist; die Adresse bleibt. ${ZWEI_SCHRITTE}`, { projekt: PROJEKT, adresse: ADRESSE, freigabe: FREIGABE }, ['projekt', 'adresse'], false, true),
  werkzeug('geraet_neustarten', 'geraetNeustarten', `Startet genau ein Gerät am echten KNX-Bus neu. Dabei kann es Ausgänge schalten. ${ZWEI_SCHRITTE}`, { projekt: PROJEKT, adresse: ADRESSE, freigabe: FREIGABE }, ['projekt', 'adresse'], false, true),
  werkzeug('linie_scannen', 'linieScannen', `Sucht auf genau einer Linie des Projekts am echten KNX-Bus nach Geräten und vergleicht mit dem Projekt. Fragt alle 256 Adressen, dauert etwa eine Minute oder länger, schreibt nichts. ${ZWEI_SCHRITTE} Ist „zustand“ noch „läuft“, mit „auftrag“ nachfragen.`, { projekt: PROJEKT, linie: text('Linie, z. B. 1.1'), freigabe: FREIGABE }, ['projekt', 'linie'], true, true),
  werkzeug('telegramm_senden', 'telegrammSenden', `Sendet genau einen Wert an eine Gruppenadresse am echten KNX-Bus. Alles, was darauf hört, reagiert sofort: Licht, Heizung, Rollläden, Türen. ${ZWEI_SCHRITTE} Nach einem Fehler nicht von selbst wiederholen.`, { projekt: PROJEKT, gruppenadresse: GA, wert: { type: ['string', 'number', 'boolean', 'object'], description: 'Wert passend zum Datentyp der Gruppenadresse: 1.xxx true oder false, 5.001 Prozent, 9.001 Grad. Zusammengesetzte als Objekt, z. B. 3.007 {"control":1,"step":3} oder 10.001 {"day":1,"hour":8,"minute":0,"second":0}. Szenen von 1 bis 64: 17.001 als Zahl, 18.001 {"learn":0,"scene":5} ruft Szene 5 ab, "learn":1 speichert sie' }, freigabe: FREIGABE }, ['projekt', 'gruppenadresse', 'wert'], false, true),
  werkzeug('auftrag', 'auftrag', 'Stand und Ergebnis eines Busauftrags dieses Zugangs. Wartet bis zu 20 Sekunden auf das Ende.', { projekt: PROJEKT, auftrag: AUFTRAG }, ['projekt', 'auftrag']),
  werkzeug('auftrag_abbrechen', 'auftragAbbrechen', 'Bricht einen laufenden Busauftrag dieses Zugangs ab. Beim Programmieren und Entladen kann das Gerät danach entladen sein, also nur auf Wunsch des Nutzers.', { projekt: PROJEKT, auftrag: AUFTRAG }, ['projekt', 'auftrag'], false, true),
];

const AUS = 'Der MCP-Server ist in der App ausgeschaltet. Einschalten kann ihn nur der Nutzer, in der App unter Einstellungen > MCP-Server.';

export function anfrage(key, port, inhalt) {
  const body = Buffer.from(JSON.stringify(inhalt));
  const { nonce, headers } = signRequest(key, body);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/editor/api/claude', method: 'POST', agent: false, timeout: 60_000, headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': body.length } }, (res) => {
      const teile = [];
      res.on('data', (t) => teile.push(t));
      res.on('error', reject);
      res.on('end', () => {
        const antwort = Buffer.concat(teile);
        // Ohne gültige Unterschrift kann die Antwort von irgendeinem Programm auf diesem Port stammen
        if (!answerValid(key, nonce, res.statusCode, antwort, res.headers[SIGN_HEADER])) { reject(new Error('Die App hat den Zugang nicht angenommen. Läuft die richtige Fassung der Nightly auf diesem Port?')); return; }
        resolve({ ok: res.statusCode < 400, inhalt: JSON.parse(antwort.toString('utf8')) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('Die App antwortet nicht.')));
    req.on('error', (e) => reject(e.code === 'ECONNREFUSED' ? new Error('Die OpenKNX Suite Nightly läuft nicht.') : e));
    req.end(body);
  });
}

// Fassungen von MCP, die der Server kann. Bei jeder anderen schlägt er die letzte davon vor, so sieht MCP es vor.
const FASSUNGEN = ['2024-11-05', '2025-03-26', '2025-06-18'];

// Bringt eine neue Fassung dieser Datei andere Werkzeuge mit, erfährt es auch eine laufende Sitzung. Nur die Liste wird erneuert, nicht der übrige Code.
function beobachte(melde) {
  const datei = fileURLToPath(import.meta.url);
  let n = 0;
  fs.watchFile(datei, { interval: 5000, persistent: false }, async (neu, alt) => {
    if (!neu.mtimeMs || (neu.mtimeMs === alt.mtimeMs && neu.size === alt.size)) return;
    // Die Nummer, weil Node auch einen gescheiterten Import behält
    try { melde((await import(`${pathToFileURL(datei)}?stand=${neu.mtimeMs}-${++n}`)).WERKZEUGE); } catch { /* halb geschrieben oder gelöscht: beim alten Stand bleiben */ }
  });
}

export function mcp({ readKey, port, eingabe = process.stdin, ausgabe = process.stdout, beobachten = null }) {
  let werkzeuge = WERKZEUGE;
  let programm = '';
  let begonnen = false;
  const sende = (m) => ausgabe.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  async function rufe(params) {
    const { name, arguments: args } = params ?? {};
    const w = werkzeuge.find((x) => x.name === name);
    if (!w) return { isError: true, content: [{ type: 'text', text: 'Dieses Werkzeug gibt es nicht.' }] };
    try {
      const key = await readKey();
      if (!key) throw new Error(AUS);
      const { ok, inhalt } = await anfrage(key, port, { ...args, aktion: w.aktion, programm });
      return { ...(!ok && { isError: true }), content: [{ type: 'text', text: JSON.stringify(inhalt) }] };
    } catch (e) { return { isError: true, content: [{ type: 'text', text: e.message }] }; }
  }
  async function bearbeite(m) {
    if (m?.method === 'notifications/initialized') begonnen = true;
    if (m?.id === undefined) return;
    if (typeof m.method !== 'string') sende({ id: m.id, error: { code: -32600, message: 'Ungültige Anfrage' } });
    else if (m.method === 'initialize') {
      const { title, name, version } = m.params?.clientInfo ?? {};
      programm = [[title, name].find((x) => typeof x === 'string' && x.trim()), version].filter((x) => typeof x === 'string').join(' ').slice(0, 200);
      sende({ id: m.id, result: { protocolVersion: FASSUNGEN.includes(m.params?.protocolVersion) ? m.params.protocolVersion : FASSUNGEN.at(-1), capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'openknx-nightly', title: 'OpenKNX Suite Nightly', version: '1.0.0' } } });
    } else if (m.method === 'tools/list') sende({ id: m.id, result: { tools: werkzeuge.map(({ aktion, ...w }) => w) } });
    else if (m.method === 'tools/call') sende({ id: m.id, result: await rufe(m.params) });
    else sende({ id: m.id, error: { code: -32601, message: 'Unbekannte Methode' } });
  }
  beobachten?.((neu) => {
    if (!Array.isArray(neu) || JSON.stringify(neu) === JSON.stringify(werkzeuge)) return;
    werkzeuge = neu;
    if (begonnen) sende({ method: 'notifications/tools/list_changed' });
  });
  const zeilen = readline.createInterface({ input: eingabe });
  // Nacheinander: Zwei Änderungen zugleich sollen im Verlauf in der gerufenen Reihenfolge stehen
  let reihe = Promise.resolve();
  zeilen.on('line', (z) => {
    if (!z.trim()) return;
    let m;
    try { m = JSON.parse(z); } catch { sende({ id: null, error: { code: -32700, message: 'Kein gültiges JSON' } }); return; }
    // Ein Lebenszeichen wartet nicht auf einen laufenden Aufruf
    if (m?.method === 'ping' && m.id !== undefined) { sende({ id: m.id, result: {} }); return; }
    reihe = reihe.then(() => bearbeite(m)).catch(() => sende({ id: m?.id ?? null, error: { code: -32603, message: 'Interner Fehler' } }));
  });
  return zeilen;
}

async function haupt([befehl, ...rest]) {
  const i = rest.indexOf('--port');
  const port = i >= 0 ? Number(rest[i + 1]) : SUITE_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Ungültiger Port.');
  if (befehl === 'mcp') { mcp({ readKey: readClaudeKey, port, beobachten: beobachte }); return; }
  if (befehl === 'einschalten') { await createClaudeKey(); console.log('Der MCP-Server ist an. Der Schlüssel liegt im Schlüsselbund.'); return; }
  if (befehl === 'widerrufen') {
    if (!(await removeClaudeKey())) throw new Error('Der Eintrag ließ sich nicht löschen. Bitte in der Schlüsselbundverwaltung nach „Claude-Zugang“ suchen.');
    console.log('Der MCP-Server ist aus.');
    return;
  }
  if (befehl === 'status') {
    const key = await readClaudeKey();
    console.log(`Zugang: ${key ? 'an' : 'aus'}`);
    if (key) console.log(`App:    ${await anfrage(key, port, { aktion: 'projekte' }).then(() => 'antwortet', (e) => e.message)}`);
    return;
  }
  console.log(HILFE);
  if (befehl) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) haupt(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
