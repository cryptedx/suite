// Mehrere Änderungen am Projekt in einem Aufruf: ganz oder gar nicht, und im Verlauf ein Schritt.
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';
import { bad, deviceView, refuse } from './device.js';
import { CHANGED, isChange, REPLACED } from './structure.js';
import { SWITCHED } from './switches.js';

const MAX_STEPS = 50;
const MAX_ENTRIES = 200;
// Solange die Schritte laufen, antwortet die App auf nichts anderes, auch nicht auf dem Bus
const MAX_MS = 2000;
// Ein Produkt zu übernehmen oder ein Gerät anzulegen dauert länger, das zählt nur hier mit. Nach etwa 10 Sekunden ohne Antwort risse die Verbindung zum Bus ab.
const MAX_ALL_MS = 8000;
const L_TOGETHER = N_('MCP: {n} Änderungen zusammen');
const SAME = 'Es war schon so.';

// Was ein Schritt sein darf, mit allen Angaben, die er kennt. Ein Tippfehler in einer freiwilligen Angabe ginge sonst still unter.
export const STEPS = {
  parameter_setzen: { aktion: 'parameterSetzen', angaben: ['geraet', 'werte', 'verknuepfungenLoesen'] },
  verknuepfen: { aktion: 'verknuepfen', angaben: ['geraet', 'ko', 'gruppenadresse', 'sendend', 'trotzAnderemDatentyp'] },
  verknuepfung_loesen: { aktion: 'verknuepfungLoesen', angaben: ['geraet', 'ko', 'gruppenadresse'] },
  gruppenadressen_aendern: { aktion: 'gruppenadressenAendern', angaben: ['aenderungen', 'beschreibungErsetzen', 'trotzAnderemDatentyp'] },
  gruppenadresse_anlegen: { aktion: 'gruppenadresseAnlegen', angaben: ['gruppe', 'adresse', 'name', 'datentyp', 'beschreibung'] },
  gruppenadresse_loeschen: { aktion: 'gruppenadresseLoeschen', angaben: ['gruppenadresse'], sicherung: 'removeGroupAddress' },
  gruppe_anlegen: { aktion: 'gruppeAnlegen', angaben: ['gruppe', 'adresse', 'name', 'beschreibung'] },
  gruppenadresse_verschieben: { aktion: 'gruppenadresseVerschieben', angaben: ['gruppenadresse', 'gruppe', 'adresse'] },
  geraet_beschriften: { aktion: 'geraetBeschriften', angaben: ['geraet', 'name', 'beschreibung', 'raum', 'beschreibungErsetzen'] },
  ort_umbenennen: { aktion: 'ortUmbenennen', angaben: ['ort', 'name'] },
  geraet_einfuegen: { aktion: 'geraetEinfuegen', angaben: ['produkt', 'name', 'beschreibung', 'raum', 'linie', 'adresse'] },
  ort_anlegen: { aktion: 'ortAnlegen', angaben: ['art', 'name', 'in', 'beschreibung', 'linie'] },
  ort_loeschen: { aktion: 'ortLoeschen', angaben: ['ort', 'trotzVerlust'], sicherung: 'removeSpace' },
  bereich_anlegen: { aktion: 'bereichAnlegen', angaben: ['adresse', 'name', 'medium', 'beschreibung'] },
  linie_anlegen: { aktion: 'linieAnlegen', angaben: ['bereich', 'adresse', 'name', 'medium', 'beschreibung'] },
  linie_umbenennen: { aktion: 'linieUmbenennen', angaben: ['linie', 'name'] },
  linie_loeschen: { aktion: 'linieLoeschen', angaben: ['linie', 'trotzVerlust'], sicherung: ({ linie }) => (/^\s*\d+\s*$/.test(linie) ? 'removeArea' : 'removeLine') },
  geraet_loeschen: { aktion: 'geraetLoeschen', angaben: ['geraet', 'trotzVerlust'], sicherung: 'removeDevice' },
  geraet_umadressieren: { aktion: 'geraetUmadressieren', angaben: ['geraet', 'adresse', 'linie', 'trotzVerlust'] },
  flags_setzen: { aktion: 'flagsSetzen', angaben: ['geraet', 'ko', 'flags'] },
  geraet_kopieren: { aktion: 'geraetKopieren', angaben: ['geraet', 'name', 'raum', 'linie', 'adresse', 'mitVerknuepfungen'] },
};
// Was ein Verweis meinen darf: als „gruppe“ nur eine Gruppe, als „gruppenadresse“ beides
const ADD_GROUP = ['gruppe_anlegen'];
const ADD = ['gruppenadresse_anlegen', ...ADD_GROUP];
const INSERT = 'geraet_einfuegen';
const ADD_DEVICE = [INSERT, 'geraet_kopieren'];
const ADD_SPACE = ['ort_anlegen'];
const ADD_LINE = ['linie_anlegen'];
const ADD_AREA = ['bereich_anlegen'];
const MAKES = [...ADD, ...ADD_DEVICE, ...ADD_SPACE, ...ADD_LINE, ...ADD_AREA];
// Was ein Verweis in welcher Angabe meinen darf
const REFS = { geraet: ADD_DEVICE, gruppenadresse: ADD, gruppe: ADD_GROUP, raum: ADD_SPACE, in: ADD_SPACE, ort: ADD_SPACE, bereich: ADD_AREA, linie: ADD_LINE };
const REFS_IN = { linie_umbenennen: { linie: [...ADD_LINE, ...ADD_AREA] }, linie_loeschen: { linie: [...ADD_LINE, ...ADD_AREA] } };

const listOf = (v) => (Array.isArray(v) ? v : []);
const sum = (list, get) => list.reduce((n, x) => n + get(x), 0);
// Der Grund nennt nur diesen Schritt. Was die davor ergeben hätten, bleibt ungesagt: Sonst ließe sich Verborgenes durch absichtliches Scheitern erfragen.
function at(i, werkzeug, fn) {
  try { return fn(); } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    throw new StoreError(e.status, `Schritt ${i + 1}${werkzeug ? ` (${werkzeug})` : ''}: ${e.message} Es wurde nichts geändert.`, { ...e.extra, schritt: i + 1 });
  }
}

// `#n` steht für das, was Schritt n angelegt hat
const isRef = (v) => typeof v === 'string' && v.startsWith('#');
const withRefs = (werkzeug, angaben, get) => ({
  ...angaben,
  ...Object.fromEntries(Object.entries({ ...REFS, ...REFS_IN[werkzeug] }).filter(([k]) => isRef(angaben[k])).map(([k, tools]) => [k, get(angaben[k], tools)])),
  ...(Array.isArray(angaben.aenderungen) && { aenderungen: angaben.aenderungen.map((x) => (isRef(x?.gruppenadresse) ? { ...x, gruppenadresse: get(x.gruppenadresse, ADD) } : x)) }),
});

export function createTogether({ store, write, deviceIn, project, maxMs = MAX_MS, maxAllMs = MAX_ALL_MS }) {
  // Alles, was sich vorab sagen lässt, fällt auf, bevor der erste Schritt läuft
  function checked(prj, schritte) {
    if (!Array.isArray(schritte) || !schritte.length || schritte.length > MAX_STEPS) throw bad(`„schritte“ muss eine Liste mit 1 bis ${MAX_STEPS} Einträgen {werkzeug, angaben} sein.`);
    if (sum(schritte, (s) => listOf(s?.angaben?.werte).length + listOf(s?.angaben?.aenderungen).length) > MAX_ENTRIES) throw bad(`Alle Schritte zusammen dürfen höchstens ${MAX_ENTRIES} Einträge in „werte“ und „aenderungen“ haben.`);
    const p = project(prj);
    return schritte.map((s, i) => {
      const werkzeug = typeof s?.werkzeug === 'string' && Object.hasOwn(STEPS, s.werkzeug) ? s.werkzeug : null;
      return at(i, werkzeug, () => {
        if (!werkzeug) throw bad(`„werkzeug“ muss eines davon sein: ${Object.keys(STEPS).join(', ')}.`);
        const { angaben } = s;
        if (!angaben || typeof angaben !== 'object' || Array.isArray(angaben)) throw bad('„angaben“ fehlt.');
        const unknown = Object.keys(angaben).filter((k) => !STEPS[werkzeug].angaben.includes(k));
        if (unknown.length) throw bad(`Diese Angaben kennt das Werkzeug nicht: ${unknown.join(', ')}.`);
        // Schlüge danach etwas fehl, zeigte die Dauer des Zurückstellens, ob der geratene Text schon dastand, und das beliebig oft
        if (angaben.beschreibungErsetzen === true && i < schritte.length - 1) throw bad('„beschreibungErsetzen“ geht nur im letzten Schritt.');
        withRefs(werkzeug, angaben, (ref, tools) => {
          const n = /^#([1-9]\d?)$/.exec(ref)?.[1];
          if (!n || Number(n) > i || !tools.includes(schritte[n - 1].werkzeug)) throw bad(`„${ref}“ muss auf einen früheren Schritt mit ${tools.map((x) => `„${x}“`).join(' oder ')} zeigen.`);
          return ref;
        });
        const device = STEPS[werkzeug].angaben.includes('geraet') && !isRef(angaben.geraet) ? deviceIn(p, angaben.geraet) : null;
        // Raum und Linie kann es erst durch einen Schritt davor geben
        const later = schritte.slice(0, i).some((y) => [...ADD_SPACE, ...ADD_LINE, ...ADD_AREA].includes(y.werkzeug));
        const { raum, linie, adresse, ...known } = angaben;
        const insert = werkzeug === INSERT ? write.geraetEinfuegen({ ...(later ? known : angaben), prj }) : null;
        return { werkzeug, angaben, device, insert };
      });
    });
  }

  return function aenderungenZusammen({ prj, schritte }) {
    const list = checked(prj, schritte);
    const devices = [...new Set(list.map((s) => s.device?.id).filter(Boolean))];
    return {
      devices, products: list.flatMap((s) => s.insert?.products ?? []), object: { kind: 'project' }, step: { key: L_TOGETHER, params: { n: list.length } },
      // `guard` lehnt ab, wenn gerade programmiert wird. Gefragt wird vor jedem Schritt: Erst dann steht fest, welche Gruppenadresse er meint.
      run(guard = () => {}) {
        const made = new Map();
        // Eine Sicherung genügt, vor dem ersten Schritt
        const removes = list.map((s) => { const { sicherung: reason } = STEPS[s.werkzeug]; return typeof reason === 'function' ? reason(s.angaben) : reason; }).find(Boolean);
        if (removes) store.checkpoint(prj, removes); else if (list.some((s) => s.insert?.imports)) store.checkpoint(prj, 'importCatalog');
        const start = Date.now();
        let adding = 0;
        const results = store.allOrNothing(prj, devices, () => list.map(({ werkzeug, angaben, device }, i) => {
          const begun = Date.now();
          if (i && (begun - start - adding > maxMs || begun - start > maxAllMs)) throw refuse(`Das dauert zu lange am Stück: Nach ${i} von ${list.length} Schritten war die Zeit um. Es wurde nichts geändert. Bitte aufteilen oder mehrere Werte in einen Schritt „parameter_setzen“ nehmen.`, 'zuLange');
          return at(i, werkzeug, () => {
            const change = write[STEPS[werkzeug].aktion]({ ...withRefs(werkzeug, angaben, (ref) => made.get(ref)), ...(device && { geraet: device.id }), prj });
            guard(change);
            const r = change.run();
            // Bereiche und Linien haben keine Kennung, bei ihnen ist es die Adresse
            if (MAKES.includes(werkzeug)) made.set(`#${i + 1}`, r.nachher.id ?? r.nachher.adresse);
            if (ADD_DEVICE.includes(werkzeug)) adding += Date.now() - begun;
            return { r, device: change.device && deviceView(change.device) };
          });
        }));
        const now = project(prj).devices;
        // Ein gelöschtes Gerät heißt, wie es zuletzt hieß
        const named = (g) => { const d = now.find((y) => y.id === g.id); return d ? deviceView(d) : g; };
        return {
          schritte: results.map(({ r, device }, i) => ({ schritt: i + 1, werkzeug: list[i].werkzeug, ...(device && { geraet: named(device) }), ...r, ...(!isChange(r) && { hinweis: SAME }) })),
          [CHANGED]: results.some(({ r }) => isChange(r)), [REPLACED]: results.some(({ r }) => r[REPLACED]), [SWITCHED]: results.some(({ r }) => r[SWITCHED]),
        };
      },
    };
  };
}
