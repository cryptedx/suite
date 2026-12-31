// Alle Worte des MCP-Tabs. Der Server nennt nur Kürzel, hier wird daraus ein Satz.
import { N_, t, tn, locale } from '../../../shared/ui/i18n.js';

// [läuft gerade, ist fertig, als Tätigkeit]
const ACTIONS = {
  projekte: [N_('Fragt nach den Projekten'), N_('Projekte abgefragt'), N_('Projekte abfragen')],
  geraete: [N_('Liest die Geräteliste'), N_('Geräteliste gelesen'), N_('Geräteliste lesen')],
  parameter: [N_('Liest Parameter'), N_('Parameter gelesen'), N_('Parameter lesen')],
  parameterMehrererGeraete: [N_('Liest Parameter mehrerer Geräte'), N_('Parameter mehrerer Geräte gelesen'), N_('Parameter mehrerer Geräte lesen')],
  einstellungSuchen: [N_('Sucht eine Einstellung'), N_('Einstellung gesucht'), N_('Einstellung suchen')],
  einblendenPlanen: [N_('Sucht den Weg zu einer ausgeblendeten Einstellung'), N_('Weg zu einer ausgeblendeten Einstellung gesucht'), N_('Weg zu einer ausgeblendeten Einstellung suchen')],
  versteckteEinstellungen: [N_('Liest versteckte Einstellungen'), N_('Versteckte Einstellungen gelesen'), N_('Versteckte Einstellungen lesen')],
  parameterProbelauf: [N_('Probiert Parameter aus, ohne zu speichern'), N_('Parameter ausprobiert, nichts gespeichert'), N_('Parameter ausprobieren')],
  freieKanaele: [N_('Sucht freie Kanäle'), N_('Freie Kanäle gesucht'), N_('Freie Kanäle suchen')],
  kommunikationsobjekte: [N_('Liest Kommunikationsobjekte'), N_('Kommunikationsobjekte gelesen'), N_('Kommunikationsobjekte lesen')],
  gruppenadressen: [N_('Liest Gruppenadressen'), N_('Gruppenadressen gelesen'), N_('Gruppenadressen lesen')],
  gruppen: [N_('Liest die Gruppenadressen-Struktur'), N_('Gruppenadressen-Struktur gelesen'), N_('Gruppenadressen-Struktur lesen')],
  orte: [N_('Liest die Orte'), N_('Orte gelesen'), N_('Orte lesen')],
  verlauf: [N_('Liest den Verlauf'), N_('Verlauf gelesen'), N_('Verlauf lesen')],
  verbindungen: [N_('Fragt nach den Verbindungen'), N_('Verbindungen abgefragt'), N_('Verbindungen abfragen')],
  programmierenVorbereiten: [N_('Bereitet das Programmieren vor'), N_('Programmieren vorbereitet'), N_('Programmieren vorbereiten')],
  auftrag: [N_('Fragt nach einem Auftrag'), N_('Auftrag abgefragt'), N_('Auftrag abfragen')],
  auftragAbbrechen: [N_('Bricht einen Auftrag ab'), N_('Abbruch verlangt'), N_('Auftrag abbrechen')],
  parameterSetzen: [N_('Ändert Parameter'), N_('Parameter geändert'), N_('Parameter ändern')],
  verknuepfen: [N_('Verknüpft eine Gruppenadresse'), N_('Gruppenadresse verknüpft'), N_('Gruppenadresse verknüpfen')],
  verknuepfungLoesen: [N_('Löst eine Verknüpfung'), N_('Verknüpfung gelöst'), N_('Verknüpfung lösen')],
  gruppenadressenAendern: [N_('Ändert Gruppenadressen'), N_('Gruppenadressen geändert'), N_('Gruppenadressen ändern')],
  gruppenadresseAnlegen: [N_('Legt eine Gruppenadresse an'), N_('Gruppenadresse angelegt'), N_('Gruppenadresse anlegen')],
  gruppenadresseLoeschen: [N_('Löscht eine Gruppenadresse'), N_('Gruppenadresse gelöscht'), N_('Gruppenadresse löschen')],
  geraetBeschriften: [N_('Beschriftet ein Gerät'), N_('Gerät beschriftet'), N_('Gerät beschriften')],
  ortUmbenennen: [N_('Benennt einen Ort um'), N_('Ort umbenannt'), N_('Ort umbenennen')],
  linien: [N_('Liest Bereiche und Linien'), N_('Bereiche und Linien gelesen'), N_('Bereiche und Linien lesen')],
  ortAnlegen: [N_('Legt einen Ort an'), N_('Ort angelegt'), N_('Ort anlegen')],
  ortLoeschen: [N_('Löscht einen Ort'), N_('Ort gelöscht'), N_('Ort löschen')],
  bereichAnlegen: [N_('Legt einen Bereich an'), N_('Bereich angelegt'), N_('Bereich anlegen')],
  linieAnlegen: [N_('Legt eine Linie an'), N_('Linie angelegt'), N_('Linie anlegen')],
  linieUmbenennen: [N_('Benennt eine Linie um'), N_('Linie umbenannt'), N_('Linie umbenennen')],
  linieLoeschen: [N_('Löscht eine Linie'), N_('Linie gelöscht'), N_('Linie löschen')],
  geraetLoeschen: [N_('Löscht ein Gerät aus dem Projekt'), N_('Gerät aus dem Projekt gelöscht'), N_('Gerät aus dem Projekt löschen')],
  geraetUmadressieren: [N_('Ändert die Adresse im Projekt'), N_('Adresse im Projekt geändert'), N_('Adresse im Projekt ändern')],
  flagsSetzen: [N_('Ändert Flags'), N_('Flags geändert'), N_('Flags ändern')],
  aenderungenZusammen: [N_('Macht mehrere Änderungen zusammen'), N_('Mehrere Änderungen zusammen gemacht'), N_('Mehrere Änderungen zusammen machen')],
  zuruecknehmen: [N_('Nimmt den letzten Schritt zurück'), N_('Letzter Schritt zurückgenommen'), N_('Letzten Schritt zurücknehmen')],
  verlaufSpringen: [N_('Springt im Verlauf'), N_('Im Verlauf gesprungen'), N_('Im Verlauf springen')],
  gruppeAnlegen: [N_('Legt eine Gruppe an'), N_('Gruppe angelegt'), N_('Gruppe anlegen')],
  gruppenadresseVerschieben: [N_('Verschiebt Gruppenadressen'), N_('Gruppenadressen verschoben'), N_('Gruppenadressen verschieben')],
  geraeteVergleichen: [N_('Vergleicht zwei Geräte'), N_('Zwei Geräte verglichen'), N_('Zwei Geräte vergleichen')],
  projektPruefen: [N_('Prüft das Projekt'), N_('Projekt geprüft'), N_('Projekt prüfen')],
  katalogDurchsuchen: [N_('Durchsucht den Katalog'), N_('Katalog durchsucht'), N_('Katalog durchsuchen')],
  geraetEinfuegen: [N_('Fügt ein Gerät ein'), N_('Gerät eingefügt'), N_('Gerät einfügen')],
  geraetKopieren: [N_('Kopiert ein Gerät'), N_('Gerät kopiert'), N_('Gerät kopieren')],
  applikationAktualisieren: [N_('Aktualisiert die Applikation'), N_('Applikation aktualisiert'), N_('Applikation aktualisieren')],
  verbindungWaehlen: [N_('Wählt die Verbindung zum Bus'), N_('Verbindung zum Bus gewählt'), N_('Verbindung zum Bus wählen')],
  geraetAuslesen: [N_('Liest das Gerät aus'), N_('Gerät ausgelesen'), N_('Gerät auslesen')],
  parameterVergleichen: [N_('Vergleicht Gerät und Projekt'), N_('Mit dem Projekt verglichen'), N_('Mit dem Projekt vergleichen')],
  programmierenStarten: [N_('Schreibt ins Gerät'), N_('Gerät beschrieben'), N_('Ins Gerät schreiben')],
  geraeteProgrammierenVorbereiten: [N_('Bereitet das Programmieren mehrerer Geräte vor'), N_('Programmieren mehrerer Geräte vorbereitet'), N_('Programmieren mehrerer Geräte vorbereiten')],
  geraeteProgrammierenStarten: [N_('Programmiert mehrere Geräte'), N_('Mehrere Geräte programmiert'), N_('Mehrere Geräte programmieren')],
  geraetEntladen: [N_('Entlädt das Gerät'), N_('Gerät entladen'), N_('Entladen')],
  geraetNeustarten: [N_('Startet das Gerät neu'), N_('Gerät neu gestartet'), N_('Neustart')],
  linieScannen: [N_('Scannt eine Linie'), N_('Linie gescannt'), N_('Linie scannen')],
  telegrammSenden: [N_('Sendet ein Telegramm'), N_('Telegramm gesendet'), N_('Telegramm senden')],
  werteLesen: [N_('Liest Werte vom Bus'), N_('Werte vom Bus gelesen'), N_('Werte vom Bus lesen')],
  letzteWerte: [N_('Liest die letzten Werte'), N_('Letzte Werte gelesen'), N_('Letzte Werte lesen')],
  werteLesenVorbereiten: [N_('Bereitet das Lesen vom Bus vor'), N_('Lesen vom Bus vorbereitet'), N_('Lesen vom Bus vorbereiten')],
  geraetEntladenVorbereiten: [N_('Bereitet das Entladen vor'), N_('Entladen vorbereitet'), N_('Entladen vorbereiten')],
  geraetNeustartenVorbereiten: [N_('Bereitet einen Neustart vor'), N_('Neustart vorbereitet'), N_('Neustart vorbereiten')],
  linieScannenVorbereiten: [N_('Bereitet einen Scan vor'), N_('Scan vorbereitet'), N_('Scan vorbereiten')],
  telegrammSendenVorbereiten: [N_('Bereitet ein Telegramm vor'), N_('Telegramm vorbereitet'), N_('Telegramm vorbereiten')],
};
const UNKNOWN = [N_('Unbekannte Anfrage'), N_('Unbekannte Anfrage'), N_('Unbekannte Anfrage')];
const words = (e) => ACTIONS[e.action] ?? UNKNOWN;

// „Fertig“ heißt nur: Der Auftrag ist zu Ende. Ob er gewirkt hat, sagt das Ergebnis.
const WORKED = { programmierenStarten: (r) => r.written, geraeteProgrammierenStarten: (r) => r.written, geraetEntladen: (r) => r.unloaded, geraetNeustarten: (r) => r.restarted, telegrammSenden: (r) => r.sent };
const worked = (e) => !WORKED[e.action] || (!!e.result && WORKED[e.action](e.result) === true);

export function titleOf(e) {
  return e.place ? t('{title} ({n} von {total})', { title: plainTitle(e), n: e.place.n, total: e.place.total }) : plainTitle(e);
}
function plainTitle(e) {
  const [now, done, act] = words(e);
  if (e.state === 'running') return t(now);
  if (e.code === 'keinZugang') return e.times > 1 ? t('{count} fremde Zugriffe abgewiesen', { count: e.times }) : t('Fremder Zugriff abgewiesen');
  if (e.state === 'refused') return t('{action}: abgelehnt', { action: t(act) });
  if (e.state === 'failed') return t('{action}: fehlgeschlagen', { action: t(act) });
  if (e.state === 'cancelled') return t('{action}: abgebrochen', { action: t(act) });
  if (!worked(e)) return e.action === 'programmierenStarten' && e.result?.upToDate ? t('Gerät war schon aktuell') : t(act);
  return t(done);
}

// Was der Kreis unter der Zahl sagt
const CENTER = {
  read: [N_('liest das Projekt'), 'eye-outline', N_('Projekt gelesen'), N_('wollte lesen')], change: [N_('ändert das Projekt'), 'pencil-outline', N_('Projekt geändert'), N_('wollte ändern')],
  busRead: [N_('liest das Gerät'), 'download-network-outline', N_('Gerät gelesen'), N_('wollte das Gerät lesen')], write: [N_('schreibt ins Gerät'), 'upload-network-outline', N_('Gerät beschrieben'), N_('wollte ins Gerät schreiben')],
};
// Was am Bus geschieht, ohne ein Gerät zu lesen oder zu beschreiben
const SPECIAL = {
  geraeteProgrammierenStarten: [N_('schreibt in mehrere Geräte'), 'upload-network-outline', N_('Geräte beschrieben'), N_('wollte Geräte beschreiben')],
  geraetEntladen: [N_('entlädt das Gerät'), 'tray-remove', N_('Gerät entladen'), N_('wollte das Gerät entladen')], geraetNeustarten: [N_('startet das Gerät neu'), 'restart', N_('Gerät neu gestartet'), N_('wollte das Gerät neu starten')],
  linieScannen: [N_('scannt die Linie'), 'line-scan', N_('Linie gescannt'), N_('wollte eine Linie scannen')], telegrammSenden: [N_('sendet ein Telegramm'), 'send', N_('Telegramm gesendet'), N_('wollte ein Telegramm senden')],
  werteLesen: [N_('liest Werte vom Bus'), 'download-network-outline', N_('Werte vom Bus gelesen'), N_('wollte Werte vom Bus lesen')],
};
const center = (e) => SPECIAL[e.action] ?? CENTER[e.kind];
const PHASES = { check: N_('prüft das Gerät'), plan: N_('bereitet den Auftrag vor'), write: N_('schreibt ins Gerät'), read: N_('liest das Gerät'), compare: N_('vergleicht'), unload: N_('entlädt das Gerät'), restart: N_('startet das Gerät neu'), scan: N_('fragt die Adressen ab'), listen: N_('wartet auf späte Antworten'), identify: N_('liest die gefundenen Geräte'), values: N_('fragt die Gruppenadressen ab') };
export const iconOf = (e) => (e.state === 'refused' ? 'lock-outline' : e.state === 'failed' ? 'alert-outline' : e.state === 'cancelled' ? 'cancel' : center(e)[1]);
export const phaseText = (e) => t(PHASES[e.progress?.phase] ?? center(e)[0]);
// Unter dem Ergebnis: was geschah, sonst nur die Absicht
export const doneText = (e) => (e.state !== 'done' ? t(center(e)[3]) : !worked(e) ? titleOf(e) : e.action === 'projekte' ? t('Projekte abgefragt') : t(center(e)[2]));
export const endText = (e) => t({ done: N_('Fertig'), refused: N_('Abgelehnt'), failed: N_('Fehler'), cancelled: N_('Abgebrochen') }[e.state] ?? N_('Fertig'));
export const percentText = (f) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(Math.floor(f * 100) / 100);
const UNITS = { addresses: N_('{done} von {total} Adressen'), devices: N_('{done} von {total} Geräten') };
export function stepText(e) {
  const p = e.progress;
  if (p?.steps > 0) return t('Schritt {n} von {total}', { n: p.step, total: p.steps });
  if (p?.total > 0) return t(UNITS[p.unit] ?? N_('{done} von {total} Bytes'), { done: num(p.done), total: num(p.total) });
  return '';
}
export const num = (n) => new Intl.NumberFormat(locale()).format(n);
export const clock = (ms) => new Date(ms).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function duration(e) {
  const ms = Math.max(0, (e.end ?? e.start) - e.start);
  const f = (v, digits, unit) => new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: digits }).format(v);
  return ms < 1000 ? f(ms, 0, 'millisecond') : f(ms / 1000, 1, 'second');
}

export const projectName = (p) => (!p ? t('Nicht mehr vorhandenes Projekt') : p.locked || p.name === null ? t('Gesperrtes Projekt') : p.name);
export function whereOf(e, project) {
  if (!e.project) return '';
  const name = e.hidden && project ? t('Gesperrtes Projekt') : projectName(project);
  const what = e.device ? [e.device.address, e.device.name] : e.target?.line ? [lineName(e.target.line)] : [e.target?.group, e.target?.name];
  return [what.filter(Boolean).join(' '), name].filter(Boolean).join(', ');
}
export const lineName = (line) => (line ? t('Linie {line}', { line }) : t('Ohne Adresse'));

const RIGHTS = { lesen: N_('Nur lesen'), aendern: N_('Lesen und ändern') };
const BUS = { aus: N_('Kein KNX-Bus'), auslesen: N_('Geräte auslesen'), programmieren: N_('Auslesen und programmieren') };
const EXTRAS = { entladen: N_('Geräte entladen'), neustart: N_('Geräte neu starten'), scannen: N_('Linien scannen'), senden: N_('Telegramme senden'), werte: N_('Werte vom Bus lesen'), mehrere: N_('Mehrere Geräte in einem Auftrag programmieren') };
const extrasText = (p) => (p.extra?.length ? ` ${t('Einzeln freigegeben: {list}.', { list: p.extra.map((x) => t(EXTRAS[x] ?? x)).join(', ') })}` : '');
export const rightsText = (p) => (RIGHTS[p?.right] ? t('Rechte: {project}. Am KNX-Bus: {bus}.', { project: t(RIGHTS[p.right]), bus: t(BUS[p.bus] ?? BUS.aus) }) + extrasText(p) + (p.hidden ? ` ${t('Versteckte Einstellungen: freigegeben.')}` : '') : t('Rechte: {project}.', { project: t('Kein Zugriff') }));

// Die Gründe, eigene kurze Fassungen der Texte, die auch das KI-Programm bekommt
export const CODES = {
  keinZugang: N_('Der Aufruf kam nicht vom eingerichteten MCP-Server dieses Macs.'), intern: N_('In der App ist ein Fehler aufgetreten.'),
  keinRecht: N_('Für dieses Projekt ist kein Zugriff erlaubt.'), nurLesen: N_('Dieses Projekt darf nur gelesen werden.'),
  keinBusrecht: N_('Für dieses Projekt ist der KNX-Bus nicht erlaubt.'), nurAuslesen: N_('Am KNX-Bus ist nur das Auslesen erlaubt.'), nichtFreigegeben: N_('Das ist für dieses Projekt nicht einzeln freigegeben.'),
  keinDatentyp: N_('Die Gruppenadresse hat keinen genauen Datentyp, den die App senden kann.'), nichtSendbar: N_('An diese Gruppenadresse lässt sich nichts senden.'), nichtBestaetigt: N_('Die Schnittstelle hat das Telegramm nicht bestätigt.'),
  gesperrterWert: N_('Der Wert könnte ein Code oder Passwort sein, das geht nur im Fenster.'), zeitlimit: N_('Das Lesen hat zu lange gedauert.'),
  auftragszeit: N_('Der Auftrag hat zu lange gedauert, es begann kein weiteres Gerät.'), nichtVermerkt: N_('Der neue Stand des Geräts ließ sich nicht im Projekt vermerken.'),
  ausgeschaltet: N_('Der MCP-Server wurde gerade ausgeschaltet.'), nichtGeoeffnet: N_('Das Projekt war in keinem Fenster geöffnet.'),
  gesperrt: N_('Das Projekt ist gesperrt.'), locked: N_('Das Projekt ist gesperrt.'), nichtGefunden: N_('Das Gesuchte gibt es nicht.'),
  unbekannteAktion: N_('Diese Aktion kennt die App nicht.'), ungueltigeEingabe: N_('Die Angaben waren ungültig.'), mehrdeutig: N_('Die Angabe passt auf mehreres.'),
  gesperrterParameter: N_('Das Feld ist gesperrt. Ein Wert wird nicht gezeigt.'), nichtAenderbar: N_('Der Parameter lässt sich so nicht ändern.'),
  ungueltigerWert: N_('Der Wert passt nicht zum Parameter.'), unbekannterParameter: N_('Den Parameter gibt es im Gerät gerade nicht.'),
  keineApplikation: N_('Das Gerät hat keine Applikation.'), verknuepfungenFallenWeg: N_('Dabei gingen Verknüpfungen verloren.'),
  deviceBusy: N_('Eines der Geräte wird gerade programmiert.'),
  zuLange: N_('Es waren zu viele Änderungen auf einmal.'), halbGeaendert: N_('Eine Änderung ist gescheitert, und das Projekt ließ sich nicht ganz zurückstellen.'),
  beschreibungVorhanden: N_('Es gibt schon eine Beschreibung.'), nochVerknuepft: N_('Die Gruppenadresse ist noch verknüpft.'),
  nichtUeberMcp: N_('Ein Schritt kam nicht über den MCP-Server.'), nurImFenster: N_('Das geht nur im Fenster der App.'),
  busBelegt: N_('In der App läuft schon ein Busauftrag.'), busy: N_('In der App läuft schon ein Busauftrag.'),
  keineVerbindungGewaehlt: N_('Für das Projekt ist keine Verbindung fest gewählt.'), verbindungNichtErreichbar: N_('Die gewählte Verbindung ist nicht erreichbar.'),
  freigabeUngueltig: N_('Die Freigabe gilt nicht oder nicht mehr. Es muss neu vorbereitet werden.'), nurGanz: N_('Dafür muss das ganze Gerät geladen werden.'),
  nichtVergleichbar: N_('Die Parameter lassen sich bei diesem Gerät nicht vergleichen.'), projektGeaendert: N_('Das Projekt wurde währenddessen geändert.'),
  andereSeriennummer: N_('An dieser Adresse antwortet ein anderes Gerät.'), seriennummerUnbekannt: N_('Das Gerät nennt keine Seriennummer.'),
  nichtGeladen: N_('Die Applikation im Gerät ist nicht geladen.'), notLoaded: N_('Die Applikation im Gerät ist nicht geladen.'), applikationUnbekannt: N_('Welche Applikation im Gerät ist, ließ sich nicht lesen.'),
  addressConflict: N_('Auf diese Adresse antworten mehrere Geräte.'), noReply: N_('Das Gerät antwortet nicht.'), timeout: N_('Das Gerät antwortet nicht.'),
  refused: N_('Das Gerät hat einen Schritt abgelehnt.'), noAccess: N_('Das Gerät erlaubt das Lesen nicht.'),
  connect: N_('Die Verbindung zum Bus oder zum Gerät ist fehlgeschlagen.'), closed: N_('Die Verbindung zum Bus ist abgebrochen.'),
  appMismatch: N_('Im Gerät ist eine andere Applikation als im Projekt.'), differentProgramLoaded: N_('Im Gerät ist eine andere Applikation als im Projekt.'),
  partialCheckFailed: N_('Ob das Gerät zum Projekt passt, ließ sich nicht prüfen.'), partialNotPossible: N_('Dafür muss das ganze Gerät geladen werden.'),
  noApplication: N_('Das Gerät hat keine Applikation.'), noMaster: N_('Der App fehlen die KNX-Stammdaten für dieses Gerät.'), downloadPlugin: N_('Das geht nur im Fenster der App.'),
  tables: N_('Die Verknüpfungen des Geräts lassen sich nicht in Tabellen fassen.'), noTables: N_('Die Tabellen des Geräts sind nicht lesbar.'), noTableRef: N_('Die Tabellen des Geräts sind nicht lesbar.'), tableInvalid: N_('Die Tabellen des Geräts sind nicht lesbar.'),
  secureNoSync: N_('Der Schlüssel im Projekt passt nicht zum Gerät (KNX Secure).'), secureUnsupported: N_('Das Gerät ist gesichert, das Projekt nicht (KNX Secure).'), secureNoCertificate: N_('Dem Projekt fehlt das Zertifikat des Geräts (KNX Secure).'),
  secureApduTooSmall: N_('Der Weg zum Gerät erlaubt zu kurze Telegramme für KNX Secure.'), rfSemiUnreachable: N_('Das Funkgerät ist gerade nicht erreichbar.'),
  unsupportedMask: N_('Diese Geräteart kann die App nicht auslesen.'), unknownMask: N_('Diese Geräteart kann die App nicht auslesen.'),
  abgelehnt: N_('Die App hat die Änderung abgelehnt.'),
  nichtLesbar: N_('Die Schritte sind ausgeführt, aber das Projekt ließ sich danach nicht lesen.'),
  platzPasstNicht: N_('Dort ist für die Gruppe oder Gruppenadresse kein Platz.'),
  andereApplikation: N_('Die beiden Geräte haben nicht dieselbe Applikation.'),
  gehtVerloren: N_('Dabei ginge etwas verloren, die Bestätigung fehlte.'), nichtLeer: N_('Der Ort, der Bereich oder die Linie ist nicht leer.'),
  sprungUnvollstaendig: N_('Nur ein Teil der Schritte ging.'),
  historyBusy: N_('An einem betroffenen Gerät wird gerade programmiert.'),
  historyMoved: N_('Der Verlauf hat sich inzwischen geändert.'),
  historyStale: N_('Der Stand des Projekts passt nicht mehr zu diesem Schritt.'),
  editLocked: N_('Das Projekt wird gerade in einem anderen Fenster bearbeitet.'), projectExporting: N_('Das Projekt wird gerade exportiert.'),
};
export const reasonOf = (e) => (e.code ? t(CODES[e.code] ?? N_('Grund: {code}'), { code: e.code }) : '');

const FIELDS = { address: N_('Adresse'), name: N_('Name'), dpt: N_('Datentyp'), flags: N_('Flags'), room: N_('Raum'), application: N_('Applikation'), group: N_('Gruppe'), links: N_('Gruppenadressen'), description: N_('Beschreibung'), connection: N_('Verbindung zum Bus') };
export function rowLabel(r) {
  const field = FIELDS[r.field];
  return [r.label, field && t(field)].filter(Boolean).join(': ');
}
export const cell = (v) => (v === null || v === undefined ? '–' : v === '' ? t('leer') : v);

// Ein Satz zum Ergebnis, nur aus dem, was die App gemeldet hat
export function resultText(e) {
  const r = e.result;
  if (e.hidden) return t('Zu einem gesperrten Projekt zeigt der Tab keine Einzelheiten.');
  if (!r) return '';
  if (e.kind === 'change') return r.unchanged ? t('Es war schon so.') : e.action === 'verbindungWaehlen' ? '' : tn(r.count, '1 Änderung, nur im Projekt', '{n} Änderungen, nur im Projekt');
  if (e.action === 'parameterVergleichen') {
    const differ = r.differ > 0 ? tn(r.differ, '1 Wert weicht ab', '{n} Werte weichen ab') : t('Der Speicher weicht ab');
    const all = r.equal === true ? t('Alle {count} verglichenen Werte sind gleich.', { count: num(r.compared) }) : r.equal === null && !r.differ ? t('Kein Unterschied gefunden, aber nicht alles ließ sich vergleichen.') : t('{differ}, verglichen: {count}.', { differ, count: num(r.compared) });
    return r.unread > 0 ? `${all} ${t('Nicht lesbar: {count}.', { count: num(r.unread) })}` : all;
  }
  if (e.action === 'geraetAuslesen') {
    if (!r.reachable) return '';
    if (!r.links) return t('Das Gerät ist erreichbar.');
    const open = r.links.missing + r.links.extra;
    return open ? t('Erreichbar. Verknüpfungen: {same} gleich, {missing} fehlen im Gerät, {extra} nur im Gerät.', { same: num(r.links.same), missing: num(r.links.missing), extra: num(r.links.extra) }) : t('Erreichbar. Alle {same} Verknüpfungen sind gleich.', { same: num(r.links.same) });
  }
  if (e.action === 'linieScannen') {
    const parts = [tn(r.found, '1 Gerät antwortet.', '{n} Geräte antworten.')];
    if (r.silent) parts.push(tn(r.silent, '1 Gerät aus dem Projekt antwortet nicht.', '{n} Geräte aus dem Projekt antworten nicht.'));
    if (r.unknown) parts.push(tn(r.unknown, '1 Gerät steht nicht im Projekt.', '{n} Geräte stehen nicht im Projekt.'));
    if (r.unchecked) parts.push(tn(r.unchecked, '1 Gerät ist so nicht prüfbar.', '{n} Geräte sind so nicht prüfbar.'));
    return parts.join(' ');
  }
  if (e.action === 'werteLesen') return t('{count} von {total} Gruppenadressen haben geantwortet.', { count: num(r.answered), total: num(r.asked) });
  if (e.action === 'telegrammSenden') {
    if (r.sent !== true) return r.sent === false ? t('Nichts gesendet.') : t('Ob das Telegramm auf dem Bus war, ist unbekannt.');
    const value = r.value === null ? t('Der Wert wird bei diesem Datentyp nicht gezeigt.') : t('Wert: {value}.', { value: r.value });
    return `${value} ${r.confirmed ? t('Das Telegramm war auf dem Bus. Ob ein Gerät reagiert hat, sagt das nicht.') : t('Das Telegramm ging ins Netz, eine Bestätigung vom Bus gibt es hier nicht.')}`;
  }
  if (e.action === 'geraetNeustarten') {
    if (r.restarted !== true) return r.restarted === false ? t('Das Gerät wurde nicht neu gestartet.') : t('Ob das Gerät neu gestartet ist, ist unbekannt.');
    return r.alive === true ? t('Das Gerät ist neu gestartet und antwortet wieder.') : r.alive === false ? t('Das Gerät ist neu gestartet, antwortet aber noch nicht.') : t('Das Gerät ist neu gestartet.');
  }
  if (e.action === 'geraetEntladen') {
    if (r.unloaded === true) return r.upToDate ? t('Im Gerät war keine geladene Applikation.') : t('Das Gerät arbeitet nicht, bis es ganz programmiert ist.');
    return r.unloaded === null ? t('Ob das Gerät noch arbeitet, ist unbekannt.') : t('Nichts entladen.');
  }
  if (e.action === 'geraeteProgrammierenStarten') {
    const parts = [t('{count} von {total} Geräten sind fertig.', { count: num(r.finished), total: num(r.devices) })];
    if (r.notStarted) parts.push(tn(r.notStarted, '1 Gerät wurde nicht begonnen.', '{n} Geräte wurden nicht begonnen.'));
    if (r.finished === r.devices && !r.written) parts.push(t('Nichts geschrieben, es war schon aktuell.'));
    if (r.rows.some((x) => x.field === 'unloaded')) parts.push(t('Achtung: Ein Gerät ist entladen und arbeitet nicht, bis es ganz programmiert ist.'));
    else if (r.rows.some((x) => x.field === 'uncertain')) parts.push(t('Ob das Gerät noch arbeitet, ist unbekannt.'));
    return parts.join(' ');
  }
  if (r.prepared) return t('Noch ist nichts gesendet.');
  if (e.kind === 'write') {
    if (r.upToDate) return t('Nichts geschrieben, es war schon aktuell.');
    const parts = [r.written === true ? (r.mode === 'full' ? t('Das ganze Gerät ist geschrieben.') : t('Die Unterschiede sind geschrieben.')) : r.written === null ? t('Ob etwas geschrieben wurde, ist unbekannt.') : t('Nichts geschrieben.')];
    if (r.restarted) parts.push(t('Das Gerät ist neu gestartet.'));
    if (r.unloaded === true) parts.push(t('Achtung: Das Gerät ist entladen und arbeitet nicht, bis es ganz programmiert ist.'));
    else if (r.unloaded === null) parts.push(t('Ob das Gerät noch arbeitet, ist unbekannt.'));
    return parts.join(' ');
  }
  if (e.action === 'programmierenVorbereiten' || e.action === 'geraeteProgrammierenVorbereiten') return r.upToDate ? t('Laut Projekt ist nichts zu schreiben.') : t('Noch ist nichts geschrieben.');
  return r.count === null || r.count === undefined ? '' : tn(r.count, '1 Eintrag', '{n} Einträge');
}

export const TABLE_HEADS = {
  written: [N_('Einstellung'), N_('vorher im Gerät'), N_('neu geschrieben')], writing: [N_('Einstellung'), N_('noch im Gerät'), N_('wird geschrieben')],
  compare: [N_('Einstellung'), N_('im Gerät'), N_('im Projekt')], change: [N_('Einstellung'), N_('vorher im Projekt'), N_('jetzt im Projekt')],
  scan: [N_('Adresse'), N_('Zustand'), N_('Gerät')], devices: [N_('Adresse'), N_('Zustand'), N_('Gerät')], values: [N_('Gruppenadresse'), N_('Zustand'), N_('Wert')], links: [N_('Gruppenadresse'), N_('Zustand'), N_('Kommunikationsobjekt')],
};
export const STAGE_NAMES = { project: N_('Projekt'), read: N_('Auslesen'), compare: N_('Vergleichen'), write: N_('Schreiben'), verify: N_('Nachlesen') };
export const LINK_STATES = { missing: N_('fehlt im Gerät'), extra: N_('nur im Gerät'), silent: N_('antwortet nicht'), unknown: N_('nicht im Projekt'), answered: N_('hat geantwortet'), noAnswer: N_('keine Antwort'), notOnBus: N_('nicht auf dem Bus'), noConnection: N_('keine Verbindung'), stopped: N_('abgebrochen'), notAsked: N_('nicht gefragt'),
  finished: N_('fertig'), failed: N_('gescheitert'), unloaded: N_('entladen'), uncertain: N_('Zustand unbekannt'), notStarted: N_('nicht begonnen') };
