// Mehrere Änderungen ganz oder gar nicht: Scheitert `run`, steht das Projekt wieder da wie vorher. Eigener Teil der Nightly, gebraucht vom MCP-Server.
import fs from 'node:fs';
import { N_ } from '../../../../shared/core/i18n.js';
import { rmSync } from '../../fs-retry.js';
import { StoreError } from './base.js';
import { late } from './ctx.js';
import { readBytes, writeAtomic } from './io.js';

const HALF = N_('Eine der Änderungen ist gescheitert, und das Projekt ließ sich nicht ganz zurückstellen: Ein Teil davon kann noch drinstehen. Der Verlauf ist deshalb geleert. Bitte das Projekt prüfen oder eine Sicherung zurückholen.');

export function createAllOrNothing(ctx) {
  const { addToCatalog, boxOf, deviceSecrets, dropFactsFiles, hasNoAddress, historyClear, isCoupler, isCouplerProduct, knownVersions, rawTree, readProjectShared, refreshFacts, removeArea, removeDevice, removeGroupAddress, removeLine, removeSpace, retargetTicket, rollbackRawFiles, snapshotRawFiles, stateFile } = late(ctx, 'addToCatalog', 'boxOf', 'deviceSecrets', 'dropFactsFiles', 'hasNoAddress', 'historyClear', 'isCoupler', 'isCouplerProduct', 'knownVersions', 'rawTree', 'readProjectShared', 'refreshFacts', 'removeArea', 'removeDevice', 'removeGroupAddress', 'removeLine', 'removeSpace', 'retargetTicket', 'rollbackRawFiles', 'snapshotRawFiles', 'stateFile');
  const deviceIds = (prj) => readProjectShared(prj).devices.map((d) => d.id);
  // Ohne Eintrag im Verlauf: Für den gab es das Gerät nie
  function forgetDevice(prj, dev) {
    dropFactsFiles(prj, dev);
    const file = stateFile(prj, dev);
    for (const f of [file, file.replace(/\.json$/, '.bak.json')]) rmSync(f);
  }

  // `devs`: alle Geräte, die `run` ändern kann. Neue findet es selbst, ebenso übernommene Produktdaten. Die Projektdateien allein genügen nicht: In der Ansichtsdatei steht der Zeitstempel, an dem ein offenes Fenster einen veralteten Stand erkennt.
  function allOrNothing(prj, devs, run) {
    const raw = snapshotRawFiles(prj);
    const box = boxOf(prj);
    // Mit der Kopie daneben: Ein Gerät kann auch gelöscht werden
    const views = devs.flatMap((dev) => { const file = stateFile(prj, dev); return [file, file.replace(/\.json$/, '.bak.json')]; }).map((file) => {
      return { file, bytes: fs.existsSync(file) ? readBytes(box, file) : null };
    });
    const known = new Set(deviceIds(prj));
    // Hier hinein legt `product-change.js` je Speichern, wie es zurückgeht
    const undos = ctx.productUndos = [];
    try { return run(); } catch (e) {
      try {
        ctx.productUndos = null;
        const added = deviceIds(prj).filter((id) => !known.has(id));
        rollbackRawFiles(prj, raw);
        for (const undo of undos.reverse()) undo();
        for (const id of added) forgetDevice(prj, id);
        for (const { file, bytes } of views) {
          if (!bytes) rmSync(file); else if (!fs.existsSync(file) || !readBytes(box, file).equals(bytes)) writeAtomic(file, bytes, box);
        }
        // Beim Verknüpfen rechnet die App die Angaben der Objekte sofort, hier also mit dem Zwischenstand
        refreshFacts(prj, devs);
      } catch (x) {
        console.warn(`Mehrere Änderungen: Zurückstellen gescheitert (${x?.code ?? x?.name}).`);
        historyClear(prj, 'replaced');
        throw new StoreError(409, HALF, { code: 'halbGeaendert' });
      }
      throw e;
    } finally { ctx.productUndos = null; }
  }
  // Passwörter können aus der ETS auch nur als Hash da sein, die liest sonst niemand
  function secretsInXml(prj, id) {
    const elements = (e, hit) => (hit(e) ? [e] : (e.children ?? []).flatMap((c) => elements(c, hit)));
    const own = elements(rawTree(prj) ?? {}, (e) => e.name === 'DeviceInstance' && e.attrs?.Id === id);
    return own.flatMap((e) => elements(e, (y) => y.name === 'Security' || y.name === 'BusInterface')).some((e) => Object.entries(e.attrs ?? {}).some(([k, v]) => v && /Key|Password|Code|Salt/.test(k)));
  }
  // Nur ja oder nein: ob am Gerät Schlüssel, Passwörter oder ein Zertifikat hängen. Was sich nicht lesen lässt, gilt als ja.
  function isProtected(prj, dev) {
    const d = readProjectShared(prj).devices.find((x) => x.id === dev);
    if (d.secureCommissioning === true || d.secureLoaded === true || Object.keys(d.ipSecurity ?? {}).length || (d.tunnels ?? []).some((t) => t.hasPassword === true)) return true;
    try { return !!deviceSecrets(prj, d) || (!!d.ets?.id && secretsInXml(prj, d.ets.id)); } catch { return true; }
  }
  // Löschen und Übernehmen legen sonst jedes Mal selbst eine Sicherung an, hier also vom Zwischenstand. Wer das nimmt, sichert vorher mit `checkpoint`. `hasNoAddress`, `isCoupler`, `isCouplerProduct`, `knownVersions` und `retargetTicket` gehen hier nur mit hinaus.
  return { allOrNothing, isProtected, isCoupler, isCouplerProduct, removeAreaUnsaved: removeArea, removeDeviceUnsaved: removeDevice, removeLineUnsaved: removeLine, removeSpaceUnsaved: removeSpace, removeGroupAddressUnsaved: removeGroupAddress, addToCatalogUnsaved: addToCatalog, hasNoAddress, knownVersions, retargetTicket };
}
