// Was sich ins Projekt einfügen lässt: der Katalog des Projekts und der Katalog der App zusammen. Der Online-Katalog bleibt draußen.
import { StoreError } from '../store/projects.js';
import { displayManufacturerOf, withoutHash } from '../../../shared/core/meta.js';
import { compatibility } from '../../../shared/core/upgrade.js';
import { etsVersion } from '../../../shared/core/format.js';
import { deviceView, refuse } from './device.js';
import { pageOf } from './pages.js';

// Je Katalogeintrag seine Produkte. Einträge aus einer Projektdatei kennen keine Katalogzeilen, nur die Hardware.
function rowsIn(entry, inProject) {
  const row = (appId, x) => { const app = (entry.apps ?? []).find((a) => a.id === appId); return { pid: entry.id, inProject, appId: appId ?? null, app, maker: displayManufacturerOf(entry, app), order: '', ...x }; };
  const items = entry.items?.length ? entry.items.map((i) => row(i.appId, { produkt: i.id, item: i.id, name: i.product?.text || i.name, order: i.product?.orderNumber ?? '' }))
    : (entry.hardwareItems ?? []).map((h) => row(h.appId, { produkt: `${h.appId}|${h.productRefId}`, productRef: h.productRefId, name: h.product?.text || h.name, order: h.product?.orderNumber ?? '' }));
  const bare = (entry.apps ?? []).filter((a) => !items.some((r) => r.appId === a.id)).map((a) => row(a.id, { produkt: a.id }));
  return [...items, ...bare].map((r) => ({ ...r, name: r.name || r.app?.name || r.produkt }));
}
const productView = ({ produkt, name, order, maker, appId, app, inProject }) => ({ produkt, name, bestellnummer: order, hersteller: maker ?? '', ...(appId && { applikation: appId, version: etsVersion(app?.version) }), imProjekt: inProject });
const byName = (a, b) => a.name.localeCompare(b.name, 'de') || a.order.localeCompare(b.order) || Number(b.app?.version ?? 0) - Number(a.app?.version ?? 0);

export function createCatalog({ store, project, deviceIn }) {
  const entriesOf = (prj) => [...store.listCatalog(prj).map((entry) => ({ entry, inProject: true })), ...store.globalProducts().map((entry) => ({ entry, inProject: false }))];
  // Dasselbe Produkt steht einmal da, das im Projekt zählt. Fassungen für andere ETS-Schemas unterscheiden sich nur in der Prüfsumme der Kennung, die passende wählt die App.
  function products(prj) {
    const out = new Map();
    const orders = new Set();
    for (const r of entriesOf(prj).flatMap(({ entry, inProject }) => rowsIn(entry, inProject))) {
      const id = withoutHash(r.produkt);
      const order = r.order && r.appId ? `${withoutHash(r.appId)}|${r.order}` : null;
      if (out.has(id) || (!r.inProject && orders.has(order))) continue;
      out.set(id, r);
      if (r.inProject && r.productRef && order) orders.add(order);
    }
    return out;
  }
  function productIn(prj, wish) {
    const hit = products(prj).get(withoutHash(wish));
    if (!hit) throw new StoreError(404, 'Das Produkt gibt es weder im Katalog des Projekts noch in dem der App.', { code: 'nichtGefunden' });
    return hit;
  }

  // Neuere Fassungen der Applikation eines Geräts, die neueste zuerst
  function newer(prj, d) {
    const entries = entriesOf(prj);
    const own = entries.filter((x) => x.inProject).map(({ entry }) => ({ entry, app: (entry.apps ?? []).find((a) => a.id === d.appId) })).find((x) => d.appId && x.app);
    if (!own) throw refuse('Das Gerät hat keine Applikation.', 'keineApplikation');
    const known = store.knownVersions(prj, own.entry.manufacturerId, own.app.number);
    const versions = new Map();
    for (const { entry, inProject } of entries) {
      if (entry.manufacturerId !== own.entry.manufacturerId) continue;
      for (const a of entry.apps ?? []) {
        if (String(a.number) !== String(own.app.number) || !(Number(a.version) > Number(own.app.version)) || versions.has(Number(a.version))) continue;
        versions.set(Number(a.version), { pid: entry.id, app: a, inProject, keeps: compatibility(own.app, a, known) === 'upgrade' });
      }
    }
    return { version: etsVersion(own.app.version), list: [...versions].sort(([a], [b]) => b - a).map(([, x]) => x) };
  }

  function katalogDurchsuchen({ prj, fuerGeraet, ...q }) {
    if (fuerGeraet === undefined) return pageOf([...products(prj).values()].sort(byName).map(productView), q, ['name', 'bestellnummer', 'hersteller', 'applikation', 'version', 'produkt']);
    const d = deviceIn(project(prj), fuerGeraet);
    const { version, list } = newer(prj, d);
    return { geraet: deviceView(d), version, ...pageOf(list.map(({ app, inProject, keeps }) => ({ applikation: app.id, name: app.name ?? '', version: etsVersion(app.version), imProjekt: inProject, einstellungenBleiben: keeps })), q, ['applikation', 'name', 'version']) };
  }
  return { katalogDurchsuchen, productIn, newer };
}
