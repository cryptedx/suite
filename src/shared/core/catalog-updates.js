// Abgleich des Katalogs mit den Online-Quellen: Welche Geräte des Projekts gehören zu welcher Katalogzeile, was fehlt, was gibt es neuer?
// Reine Logik ohne Netz und ohne Fenster. Oberfläche dazu: ../ui/catalog-updates.js
import { parseAppProgramId } from './etsapp-match.js';
import { deviceAddressText, deviceLabel, deviceName } from './device-label.js';
import { displayManufacturerOf } from './meta.js';
import { etsVersion } from './format.js';
import { compareVersion, isReleaseLabel, parseVersion } from './openknx-catalog-model.js';

export const SOURCE = { knx: 'KNX Association', openknx: 'OpenKNX', productSearch: 'KNX Product Search Database' };
const OPENKNX_BASE = 'M-00FA_';

export function appOf(appId) {
  const p = parseAppProgramId(appId);
  return p ? { base: `${p.manufacturer}_${p.number}`, v: Number.parseInt(p.version, 16) } : null;
}
export const orderKey = (o) => String(o ?? '').toUpperCase().replace(/[^0-9A-Z]+/g, '');
export const makerNumber = (id) => { const m = /^M-([0-9A-F]{4})$/i.exec(String(id ?? '')); return m ? Number.parseInt(m[1], 16) : null; };
export const lookupKey = (x) => `${x.base}|${orderKey(x.order)}|${x.maker ?? ''}`;

// Geräte eines Projekts, wie der Abgleich sie braucht; `entries`: Produktdateien des Projekts nach ihrer Kennung.
export function catalogDevices(devices, entries, labelOf = (a) => a.name) {
  return devices.filter((d) => appOf(d.appId)).map((d) => {
    const entry = entries.get(d.pid);
    const app = entry?.apps?.find((a) => a.id === d.appId) ?? null;
    const item = entry?.items?.find((x) => x.appId === d.appId && (!d.product?.orderNumber || x.product?.orderNumber === d.product.orderNumber));
    const maker = d.product?.manufacturerId ?? entry?.manufacturerId ?? d.appId.slice(0, 6);
    return {
      id: d.id, label: deviceLabel(d), appId: d.appId, address: deviceAddressText(d), order: d.product?.orderNumber ?? item?.product?.orderNumber ?? '', maker,
      manufacturer: displayManufacturerOf({ manufacturerId: maker, manufacturer: d.product?.manufacturer ?? entry?.manufacturer }, app) ?? maker,
      name: d.product?.text || item?.name || deviceName(d), medium: (item?.medium ?? []).join(','), appName: app ? labelOf(app) : '', secure: !!app?.secure,
    };
  });
}

const NATURAL = new Intl.Collator('de', { numeric: true });

// `rows`: { key, appId, order }, `devices`: { id, appId, address, order, maker, … }.
// Ein Gerät gehört zur Katalogzeile mit genau seiner Version, sonst zur neuesten darüber. Hat der Katalog nur Älteres oder nichts, fehlt das Produkt.
export function assignDevices(rows, devices) {
  const byBase = new Map();
  for (const r of rows) {
    const app = appOf(r.appId);
    if (!app) continue;
    if (!byBase.has(app.base)) byBase.set(app.base, []);
    byBase.get(app.base).push({ key: r.key, v: app.v, order: orderKey(r.order) });
  }
  const addresses = new Map();
  const devicesByRow = new Map();
  const missing = new Map();
  for (const d of devices) {
    const app = appOf(d.appId);
    if (!app) continue;
    const order = orderKey(d.order);
    const device = { id: d.id, address: d.address, v: app.v, ...(d.label && { label: d.label }) };
    const fit = (byBase.get(app.base) ?? []).filter((r) => r.v >= app.v);
    if (fit.length) {
      const v = fit.some((r) => r.v === app.v) ? app.v : Math.max(...fit.map((r) => r.v));
      const same = fit.filter((r) => r.v === v);
      const hit = (order && same.find((r) => r.order === order)) || same[0];
      if (!addresses.has(hit.key)) addresses.set(hit.key, []);
      addresses.get(hit.key).push(d.address);
      if (!devicesByRow.has(hit.key)) devicesByRow.set(hit.key, []);
      devicesByRow.get(hit.key).push(device);
      continue;
    }
    const key = `missing:${app.base}_${app.v}|${order}`;
    if (!missing.has(key)) missing.set(key, { ...d, ...app, key, addresses: [], devices: [] });
    missing.get(key).addresses.push(d.address);
    missing.get(key).devices.push(device);
  }
  for (const list of [...addresses.values(), ...[...missing.values()].map((m) => m.addresses)]) list.sort(NATURAL.compare);
  for (const list of [...devicesByRow.values(), ...[...missing.values()].map((m) => m.devices)]) list.sort((a, b) => NATURAL.compare(a.address, b.address));
  return { addresses, devicesByRow, missing: [...missing.values()] };
}

// Geräte einer Katalogzeile, deren Version älter ist als die höchste im Katalog (`top`). `list`: { address, v } aus assignDevices.
export function devicesBehind(list, top) {
  const old = (list ?? []).filter((d) => d.v < top).sort((a, b) => NATURAL.compare(a.address, b.address));
  return old.length ? { devices: old, versions: [...new Set(old.map((d) => d.v))].sort((a, b) => a - b), top } : null;
}

// Neueste passende Ausgabe im OpenKNX-Katalog. Die App-ID dort ist die Nummer der Applikation, Haupt- und Nebenzahl ergeben deren Version.
// Vorabversionen zählen nur, wenn die App-ID selbst zu einer Vorabfassung gehört.
export function openknxOffer(items, base) {
  if (!base?.startsWith(OPENKNX_BASE)) return null;
  const appId = `$${base.slice(OPENKNX_BASE.length)}`;
  const fit = (items ?? []).filter((it) => it.appId === appId && (!it.prerelease || !isReleaseLabel(it.appType)));
  if (!fit.length) return null;
  const known = fit.filter((it) => parseVersion(it.version));
  if (!known.length) return { source: 'openknx', v: null };
  const best = known.reduce((a, b) => (compareVersion(b.version, a.version) > 0 ? b : a));
  const [major, minor = 0] = parseVersion(best.version).parts;
  if (major > 15 || minor > 15) return { source: 'openknx', v: null };
  return { source: 'openknx', id: `openknx:${best.id}`, v: major * 16 + minor, version: best.version, item: best };
}

export const knxOffer = (item) => (item ? { source: 'knx', id: `knx:${item.id}`, v: item.versionNum, version: item.version, item } : null);

export function productSearchOffer(items, base) {
  let best = null;
  for (const it of items ?? []) {
    for (const key of it.apps ?? []) {
      if (!key.toUpperCase().startsWith(`${base}_`)) continue;
      const v = Number.parseInt(key.slice(base.length + 1), 16);
      if (Number.isInteger(v) && (!best || v > best.v)) best = { source: 'productSearch', id: `productSearch:${it.id}`, v, version: etsVersion(v), item: it };
    }
  }
  return best;
}

// Höchste vergleichbare Version aller Quellen; bei Gleichstand gewinnt die zuerst genannte. Nicht Vergleichbares zählt nur, wenn es sonst nichts gibt.
export const bestOffer = (offers) => offers.filter(Boolean).reduce((a, b) => (!a || (b.v ?? -1) > (a.v ?? -1) ? b : a), null);

// Zustand einer Zeile. `v`: ihre Version, `top`: die höchste im Katalog zur selben Applikation (null bei fehlenden Produkten),
// `online`: Fund einer Quelle, `unclear`: gefunden, aber nicht vergleichbar, `searched`: auch die Product Search Database wurde gefragt,
// `unlisted`: Für den Hersteller ist noch keine Liste gespeichert, „nicht gefunden“ wäre also geraten.
export function stateOf({ v, top, online = null, unclear = false, searched = false, unlisted = false }) {
  const none = searched ? 'notFoundAnywhere' : unlisted ? 'notChecked' : 'notFound';
  if (top === null) {
    if (!online) return unclear ? 'unclear' : none;
    if (online.v === null) return 'unclear';
    return online.v > v ? 'newer' : online.v === v ? 'missing' : none;
  }
  if (online?.v != null && online.v > top) return 'newer';
  if (top > v) return 'superseded';
  if (!online) return unclear ? 'unclear' : none;
  return online.v === null ? 'unclear' : 'current';
}
export const LOADABLE = new Set(['newer', 'missing']);

// Nach dem Zurücksetzen gilt der alte Verbrauch nicht mehr, auch wenn die App über Nacht offen blieb.
export const quotaAt = (quota, now = Date.now()) => (quota?.limit && quota.resetAt && Date.parse(quota.resetAt) <= now ? { ...quota, used: 0, remaining: quota.limit, resetAt: null } : quota);

// Kontingent der Product Search Database: Was heute noch passt, der Rest bleibt angehakt. Schon geholte Dateien kosten nichts mehr.
export const freeDownloads = (quota) => (!quota || !quota.limit ? Infinity : Math.max(0, quota.remaining ?? quota.limit - quota.used));
export function splitByQuota(offers, quota, alreadyHere = () => false) {
  let free = freeDownloads(quota);
  const now = [];
  const later = [];
  for (const o of offers) {
    if (o.source !== 'productSearch' || alreadyHere(o)) now.push(o);
    else if (free > 0) { free--; now.push(o); } else later.push(o);
  }
  return { now, later };
}
