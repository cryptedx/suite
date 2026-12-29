// Genau eine Linie des Projekts scannen: fragt jede der 256 Adressen und liest, was antwortet. Schreibt nichts, auch nicht ins Projekt.
import { parseLine } from '../../../shared/core/line-scan.js';
import { applicationText } from '../../../shared/core/line-scan-catalog.js';
import { BUS_NEEDS } from './access.js';
import { deviceName } from '../../../shared/core/device-label.js';
import { bad, refuse } from './device.js';

// Für die Anzeige. Beim Nachhören läuft nur die Zeit, das ist kein gemessener Fortschritt.
const SCAN_PHASE = { scan: ['scan', 'addresses'], collect: ['listen'], read: ['identify', 'devices'] };
function scanProgress(job) {
  const [phase, unit] = SCAN_PHASE[job.step] ?? ['scan'];
  const { done, total } = job.steps[job.step] ?? {};
  return { phase, ...(unit && total > 0 && Number.isFinite(done) && { unit, done, total }) };
}

export function createScanActions({ store, lineScan, switchesCoupler, approvals, base }) {
  function planned(prj, linie) {
    const ln = typeof linie === 'string' ? parseLine(linie) : null;
    if (!ln) throw bad('„linie“ muss eine Linie wie 1.1 sein.');
    const line = `${ln.b}.${ln.l}`;
    if (!store.hasLine(prj, line)) throw refuse('Diese Linie gibt es im Projekt nicht.', 'nichtGefunden');
    if (switchesCoupler(prj, line)) throw refuse('Für diese Linie müsste die App einen Funkkoppler umstellen. Das geht nur im Fenster.', 'nurImFenster');
    return { line, connection: base.fixedConnection(prj) };
  }
  const devicesOn = (prj, line) => (store.readProjectShared(prj).devices ?? []).filter((d) => d.address?.startsWith(`${line}.`));

  // Nur ausgewählte Felder: Seriennummern, auch die aus einem Adresskonflikt, bleiben hier
  function result(prj, line, key, job) {
    const known = devicesOn(prj, line);
    const names = (address) => known.filter((d) => d.address === address).map((d) => deviceName(d));
    const found = job.result.found.map((d) => ({
      adresse: d.address, antwortet: d.state === 'read' ? 'ja' : d.inUse ? 'gerade belegt' : 'unvollständig', maske: Number.isInteger(d.mask) ? d.mask.toString(16).toUpperCase().padStart(4, '0') : null,
      applikation: (d.application && !d.application.empty && applicationText(d.application)) || null, imProjekt: names(d.address), ...(d.conflict && { hinweis: 'Auf diese Adresse antworten womöglich mehrere Geräte.' }),
    }));
    const heard = new Set(found.map((d) => d.adresse));
    const silent = known.filter((d) => !heard.has(d.address)).map((d) => ({ adresse: d.address, name: deviceName(d) }));
    // Die Schnittstelle antwortet über ihre eigene Verbindung nicht
    const own = (d) => d.adresse === job.meta.source?.ia || base.isInterface(prj, d.adresse, key);
    return { gefunden: found, antwortenNicht: silent.filter((d) => !own(d)), nichtPruefbar: silent.filter(own) };
  }

  return {
    linieScannen({ prj, linie, freigabe }, check, onOrder) {
      const { line, connection } = planned(prj, linie);
      if (freigabe === undefined) {
        return { linie: line, verbindung: connection, geraeteImProjekt: devicesOn(prj, line).length, wirkung: 'Fragt nacheinander alle 256 Adressen der Linie. Das dauert etwa eine Minute oder länger und belastet den Bus. An den Geräten ändert sich nichts.',
          hinweis: 'Noch ist nichts gesendet. Dem Nutzer Linie und Verbindung nennen und sein Ja abwarten, dann noch einmal mit „freigabe“ aufrufen.', ...approvals.give({ prj, aktion: 'scannen', ziel: line, verbindung: connection.verbindung }) };
      }
      approvals.find(freigabe, { prj, aktion: 'scannen', ziel: line, verbindung: connection.verbindung });
      base.notBusy();
      approvals.used(freigabe);
      let job;
      try {
        job = lineScan.start({ line, details: true, application: true, status: false, apdu: false, project: prj, expect: devicesOn(prj, line).map((d) => d.address), page: 'scan', key: connection.verbindung,
          // Verbinden kann dauern: Rechte und Projekt direkt vor dem ersten Telegramm noch einmal prüfen
          beforeRun: () => { try { check(); planned(prj, line); } catch (e) { lineScan.cancel(job.id); throw e; } } });
      } catch (e) { const { code, text } = base.failure(e); throw refuse(text, code); }
      return base.add({
        prj, art: 'linie scannen', need: BUS_NEEDS.linieScannen, line, connection, settled: job.settled, cancel: () => lineScan.cancel(job.id), get state() { return job.state; },
        progress: () => scanProgress(job),
        view: () => ({ running: () => ({ bisherGefunden: job.meta.found.length }), done: () => ({ ergebnis: result(prj, line, connection.verbindung, job) }), error: () => ({ fehler: base.failure(job.meta.failure) }) }[job.state]?.() ?? {}),
      }, check, onOrder);
    },
  };
}
