// Abgleich im Reiter „Katalog“: Knöpfe, Haken, Spalten „Im Projekt“ und „Online-Status“, Streifen der Product Search Database, Fußzeile.
// Netz nur auf Klick. Projekt und Bus bleiben unverändert. Die Regeln stehen in ../core/catalog-updates.js
import { LOADABLE, SOURCE, appOf, assignDevices, bestOffer, devicesBehind, freeDownloads, knxOffer, lookupKey, makerNumber, openknxOffer, orderKey, productSearchOffer, quotaAt, splitByQuota, stateOf } from '../core/catalog-updates.js';
import { etsVersion } from '../core/format.js';
import { makerIconId } from '../core/meta.js';
import { ask, messageBlocks } from './dialog.js';
import { el } from './dom.js';
import { t, tn, locale } from './i18n.js';
import { downloadOnline } from './online-download.js';

const CHUNK = 300;
const NO_POINT = new Set(['productSearch.unauthorized', 'productSearch.bearerNotAllowed', 'productSearch.dailyLimit', 'productSearch.rateLimit', 'productSearch.noToken']);
const icon = (name, cls = '') => el('span', `mdi mdi-${name}${cls ? ` ${cls}` : ''}`, { 'aria-hidden': 'true' });
const codeOf = (e) => String(e?.data?.code ?? '');

// „heute 9 von 10 Downloads verbraucht“, auch für den Online-Katalog-Dialog.
export function quotaText(q) {
  const n = (x) => x.toLocaleString(locale());
  return q.limit ? t('heute {n} von {limit} Downloads verbraucht', { n: n(q.used), limit: n(q.limit) }) : tn(q.used, 'heute 1 Download verbraucht', 'heute {n} Downloads verbraucht');
}

function resetText(q) {
  const d = q.resetAt ? new Date(q.resetAt) : null;
  if (!d || !Number.isFinite(d.getTime())) return '';
  if (!d.getHours() && !d.getMinutes()) return t('Um Mitternacht gibt es wieder {n}.', { n: q.limit });
  return t('Um {zeit} Uhr gibt es wieder {n}.', { zeit: d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }), n: q.limit });
}

// p: { host, api, rows, project, onDevice, openknx, productSearch, lang, importFiles, importBusy, onStatus, redraw, signal }
export function createCatalogUpdates(p) {
  const q = (id) => p.host.querySelector(`#${id}`);
  const S = {
    checked: false, busy: null, note: '', only: false, open: false, project: null, projectSig: '', rev: 0, gen: 0,
    addresses: new Map(), devicesByRow: new Map(), behind: 0, missing: [], tops: new Map(), info: new Map(), makers: new Map(),
    found: new Map(), unlisted: new Set(), openknxMissing: false, openknxItems: [], searched: new Map(), quota: null,
    on: new Set(), offered: new Set(), files: new Map(), done: new Map(), have: new Set(), loadedApps: new Set(), checking: false, stale: false,
  };
  let job = null;
  let prompt = null;
  let resetTimer = 0;
  let dead = false;

  const projectNow = () => p.project?.() ?? null;
  const signatureOf = (prj) => (prj ? JSON.stringify([prj.id, prj.name, prj.devices.map((d) => [d.id, d.label, d.appId, d.address, d.order, d.maker])]) : '');
  const productOf = (r) => {
    const app = r.missing ? { base: r.base, v: r.v } : appOf(r.app?.id);
    return app && { ...app, order: r.order, maker: r.missing ? r.maker : r.p.manufacturerId };
  };
  const allRows = () => [...p.rows(), ...(S.checked ? S.missing : [])];

  // Zuordnung zum offenen Projekt; bei jedem Zeichnen geprüft, weil Projekte nebenher wechseln.
  function assign() {
    const rows = p.rows();
    const { addresses, devicesByRow, missing } = assignDevices(rows.map((r) => ({ key: r.key, appId: r.app?.id, order: r.order })), S.project?.devices ?? []);
    S.addresses = addresses;
    S.devicesByRow = devicesByRow;
    // Nennt die Projektdatei nur die Kennung des Herstellers, hilft der Name aus dem Katalog.
    const names = new Map(rows.filter((r) => r.p.manufacturerId !== 'M-00FA').map((r) => [r.p.manufacturerId, r.manufacturer]));
    S.missing = missing.map((m) => (m.manufacturer === m.maker ? { ...m, manufacturer: names.get(m.maker) ?? m.maker } : m)).map((m) => ({
      key: m.key, missing: true, base: m.base, v: m.v, maker: m.maker, manufacturer: m.manufacturer, name: m.name, order: m.order ?? '', medium: m.medium ?? '', appName: m.appName ?? '',
      version: etsVersion(m.v), versionNum: m.v, added: '', secure: m.secure ? 'Secure' : '', path: [m.manufacturer], schema: '', addresses: m.addresses, devices: m.devices,
    }));
    S.tops = new Map();
    S.have = new Set();
    for (const r of rows) {
      const a = appOf(r.app?.id);
      if (!a) continue;
      S.tops.set(a.base, Math.max(S.tops.get(a.base) ?? 0, a.v));
      S.have.add(`${a.base}_${a.v}`);
    }
  }

  // Kennt weder Projekt noch Katalog den Namen des Herstellers, nennt ihn der Online-Fund.
  function nameMakers() {
    const names = new Map();
    for (const r of S.missing) {
      const name = S.found.get(lookupKey(productOf(r)))?.item?.manufacturer;
      if (name) names.set(r.maker, name);
    }
    for (const r of S.missing) if (r.manufacturer === r.maker && names.has(r.maker)) { r.manufacturer = names.get(r.maker); r.path = [r.manufacturer]; }
  }

  function judge() {
    S.info = new Map();
    S.behind = 0;
    S.makers = new Map();
    const open = new Map();
    nameMakers();
    for (const r of allRows()) {
      const x = productOf(r);
      if (!x) continue;
      const key = lookupKey(x);
      const hit = S.found.get(key);
      const searched = S.searched.get(key);
      const online = bestOffer([openknxOffer(S.openknxItems, x.base), knxOffer(hit?.state === 'found' ? hit.item : null), searched?.offer]);
      let state = stateOf({ v: x.v, top: r.missing ? null : S.tops.get(x.base), online, unclear: hit?.state === 'unclear', searched: !!searched, unlisted: !hit || isUnlisted(x) });
      if (LOADABLE.has(state) && S.done.get(online.id)?.some((k) => S.have.has(k))) state = r.missing ? 'superseded' : 'current';
      if (state === 'current' && S.loadedApps.has(`${x.base}_${x.v}`)) state = 'loaded';
      const offer = LOADABLE.has(state) ? online : null;
      const behind = r.missing ? null : devicesBehind(S.devicesByRow.get(r.key), S.tops.get(x.base));
      S.info.set(r.key, { state, online, offer, product: x, behind });
      S.behind += behind?.devices.length ?? 0;
      if (offer) open.set(offer.id, open.get(offer.id) || inProject(r));
    }
    // Vorab angehakt ist, was das Projekt braucht. Ein abgewählter Haken kommt nicht von selbst zurück.
    for (const [id, needed] of open) { if (needed && !S.offered.has(id)) { S.on.add(id); S.offered.add(id); } }
    for (const id of [...S.on]) if (!open.has(id)) S.on.delete(id);
    for (const [maker, ids] of offersByMaker()) S.makers.set(maker, ids.size);
    S.rev++;
  }
  const isUnlisted = (x) => (S.openknxMissing && x.base.startsWith('M-00FA_')) || makersOf([x]).some((id) => S.unlisted.has(id));
  function offersByMaker() {
    const out = new Map();
    for (const r of allRows()) {
      const o = S.info.get(r.key)?.offer;
      if (!o || !passes(r)) continue;
      if (!out.has(r.manufacturer)) out.set(r.manufacturer, new Set());
      out.get(r.manufacturer).add(o.id);
    }
    return out;
  }

  const inProject = (r) => !!(r.missing ? r.addresses.length : S.addresses.has(r.key));
  // Was die Zeile zeigt: Neueres aus dem Netz geht vor, danach Geräte mit älterer Version, sonst der Vergleich mit den Online-Quellen.
  const shownState = (r) => { const i = S.info.get(r.key); return i?.behind && i.state !== 'newer' ? 'behind' : i?.state ?? 'current'; };
  const isOpen = (r) => !['current', 'superseded'].includes(shownState(r));
  const passes = (r) => (!S.only || !S.project || inProject(r)) && (!S.open || !S.checked || isOpen(r));

  // Vergleich mit den gespeicherten Listen, ohne Netz.
  async function compare(gen) {
    const products = allProducts();
    const wanted = [...new Map(products.map((x) => [lookupKey(x), x])).entries()];
    const makers = makersOf(products);
    const found = new Map();
    let uncovered = [];
    for (let i = 0; i < Math.max(1, wanted.length); i += CHUNK) {
      const part = wanted.slice(i, i + CHUNK);
      const r = await p.api.onlineCatalog.compare({ items: part.map(([, x]) => ({ base: x.base, order: orderKey(x.order).slice(0, 60), maker: makerNumber(x.maker) })), makers, lang: p.lang?.() });
      part.forEach(([key], n) => found.set(key, r.items[n]));
      uncovered = r.uncovered;
    }
    const openknx = p.openknx ? await p.api.openknxCatalog.list() : null;
    if (dead || gen !== S.gen) return null;
    S.found = found;
    S.openknxItems = openknx?.items ?? [];
    S.unlisted = new Set(uncovered);
    S.openknxMissing = !!p.openknx && !openknx?.updatedAt && usesOpenknx(products);
    return { uncovered, openknxMissing: S.openknxMissing };
  }
  const allProducts = () => [...p.rows(), ...S.missing].map(productOf).filter(Boolean);
  const projectProducts = () => (S.project?.devices ?? []).map((d) => ({ ...appOf(d.appId), maker: d.maker })).filter((x) => x.base);
  const makersOf = (list) => [...new Set(list.flatMap((x) => [makerNumber(x.maker), makerNumber(x.base.slice(0, 6))]).filter(Boolean))];
  const usesOpenknx = (list) => list.some((x) => x.base.startsWith('M-00FA_'));

  // Nach jedem Laden des Katalogs und bei jedem Projektwechsel: neu zuordnen und, wenn schon geprüft wurde, still neu vergleichen.
  async function recompute() {
    assign();
    judge();
    if (S.checking) { S.stale = true; return; }
    if (!S.checked) return;
    const gen = ++S.gen;
    try { if (!(await compare(gen))) return; } catch { if (dead || gen !== S.gen) return; }
    judge();
    p.redraw();
  }
  function syncProject() {
    const prj = projectNow();
    const sig = signatureOf(prj);
    if (sig === S.projectSig) return;
    const other = prj?.id !== S.project?.id;
    S.project = prj;
    S.projectSig = sig;
    if (other) { S.on.clear(); S.offered.clear(); S.only = S.only && !!prj; S.note = ''; }
    recompute();
  }

  async function work(text, run) {
    if (S.busy || dead) return;
    job = new AbortController();
    const { signal } = job;
    signal.addEventListener('abort', () => { prompt?.destroy(); prompt = null; });
    S.busy = { text, fraction: null, stoppable: true };
    S.note = '';
    changed();
    try { await run(signal); } catch (e) {
      if (!dead && !signal.aborted) p.onStatus(e?.message ?? String(e), true);
    } finally {
      job = null;
      S.busy = null;
      S.checking = false;
      if (S.stale && !dead) { S.stale = false; recompute(); }
      if (!dead) changed();
    }
  }
  const progress = (text, fraction = null, stoppable = true) => { if (dead || !S.busy) return; S.busy = { text, fraction, stoppable }; drawFoot(); };
  function changed() { S.rev++; p.redraw(); }

  async function fetchLists(makers, openknx, signal) {
    if (makers.length) {
      progress(t('Online-Liste wird geladen …'));
      await p.api.onlineCatalog.refresh('', {
        manufacturers: makers, signal,
        onProgress: (pr) => { const x = pr?.steps?.index; if (x?.total) progress(t('Online-Liste wird geladen: {i} von {n} Herstellern', { i: x.done, n: x.total }), x.done / x.total); },
      });
    }
    if (openknx && !signal.aborted) {
      progress(t('OpenKNX-Katalog wird geladen …'));
      await p.api.openknxCatalog.refresh({ force: true });
    }
  }
  async function compareNow(signal) {
    progress(t('Vergleiche mit der gespeicherten Online-Liste …'));
    const r = await compare(++S.gen);
    if (signal.aborted) return null;
    return r;
  }
  // Geladen heißt nur: liegt im Katalog. Wie viele Geräte des Projekts noch eine ältere Version benutzen, steht in der Fußzeile dabei.
  const behindNote = () => (S.behind ? tn(S.behind, '1 Gerät im Projekt kann auf eine Version aus dem Katalog aktualisiert werden.', '{n} Geräte im Projekt können auf eine Version aus dem Katalog aktualisiert werden.') : '');
  const finishCheck = () => {
    if (dead) return;
    S.checked = true;
    judge();
    const n = (...states) => allRows().filter((r) => (!S.only || inProject(r)) && states.includes(S.info.get(r.key)?.state)).length;
    S.note = t('{neu} mit neuerer Version, {fehlt} noch nicht im Katalog, {weg} online nicht gefunden', { neu: n('newer'), fehlt: n('missing'), weg: n('notFound', 'notFoundAnywhere') });
  };

  // Gibt es für einen Hersteller noch keine gespeicherte Liste, holt sie dieser Klick einmal.
  const check = () => work(t('Vergleiche mit der gespeicherten Online-Liste …'), async (signal) => {
    S.checking = true;
    const first = await compareNow(signal);
    if (!first) return;
    if (first.uncovered.length || first.openknxMissing) {
      let failed = null;
      try { await fetchLists(first.uncovered, first.openknxMissing, signal); } catch (e) { failed = e; }
      if (signal.aborted || dead) return;
      if (!(await compareNow(signal))) return;
      if (failed) { if (S.found.size && [...S.found.values()].some((x) => x.state !== 'none')) finishCheck(); throw failed; }
    }
    finishCheck();
  });

  const refresh = () => work(t('Online-Liste wird geladen …'), async (signal) => {
    S.checking = true;
    const used = projectProducts();
    const products = used.length ? used : allProducts();
    await fetchLists(makersOf(products), !!p.openknx && usesOpenknx(products), signal);
    if (signal.aborted || dead) return;
    if (await compareNow(signal)) finishCheck();
  });

  async function readQuota() {
    try { S.quota = await p.api.productSearch.quota(); } catch { S.quota = null; }
    clearTimeout(resetTimer);
    const wait = S.quota?.resetAt ? Date.parse(S.quota.resetAt) - Date.now() : NaN;
    if (!dead && wait > 0 && wait < 2 ** 31) resetTimer = setTimeout(() => { S.quota = quotaAt(S.quota); changed(); }, wait + 1000);
  }
  async function findInDatabase(r, x, signal) {
    const maker = makerIconId(x.maker);
    const words = [...new Set([r.order, r.appName, r.name].map((w) => String(w ?? '').trim()).filter((w) => w.length >= 2))];
    // Ein Fund, der nichts Neueres bringt, beendet die Suche nicht: Unter dem nächsten Begriff kann mehr liegen.
    const enough = (o) => o && (r.missing ? o.v >= x.v : o.v > (S.tops.get(x.base) ?? x.v));
    let best = null;
    for (const word of words) {
      const res = await p.api.productSearch.search(word, { ...(maker && { manufacturer: maker }), signal });
      if (signal.aborted) return null;
      best = bestOffer([best, productSearchOffer(res?.items, x.base)]);
      if (enough(best)) break;
    }
    return best;
  }
  const searchFurther = (r) => work(t('Suche „{name}“ in der KNX Product Search Database …', { name: r.name }), async (signal) => {
    const x = S.info.get(r.key)?.product;
    if (!x) return;
    const offer = await findInDatabase(r, x, signal);
    if (signal.aborted || dead) return;
    S.searched.set(lookupKey(x), { offer });
    await readQuota();
    if (dead) return;
    judge();
    // Ausdrücklich gesucht: anhaken, auch wenn das Produkt nicht im Projekt steckt.
    const found = S.info.get(r.key)?.offer;
    if (found) S.on.add(found.id);
  });

  const offersShown = () => {
    const out = new Map();
    for (const r of allRows()) { const i = S.info.get(r.key); if (i?.offer && S.on.has(i.offer.id) && passes(r)) out.set(i.offer.id, { ...i.offer, name: r.name, row: r }); }
    return [...out.values()];
  };
  const fitting = () => splitByQuota(offersShown(), S.quota, (o) => S.files.has(o.id));

  async function fromDatabase(o, signal) {
    try { return await p.api.productSearch.download({ id: o.item.id }, { signal }); } catch (e) {
      if (codeOf(e) !== 'productSearch.notFound') throw e;
      // Der Dienst gibt nur Dateien aus einer frischen Suche heraus: einmal neu suchen.
      const again = await findInDatabase(o.row, S.info.get(o.row.key)?.product ?? productOf(o.row), signal);
      if (again?.id !== o.id) throw e;
      return p.api.productSearch.download({ id: again.item.id }, { signal });
    }
  }
  const load = () => {
    if (p.importBusy?.()) { p.onStatus(t('Es läuft bereits ein Import – bitte warten, bis er abgeschlossen ist.'), true); return; }
    const count = fitting().now.length;
    if (!count) return;
    work(t('Lade {i} von {n} …', { i: 1, n: count }), async (signal) => {
      // Das Kontingent kann sich seit dem letzten Blick geändert haben, etwa durch den Online-Katalog-Dialog.
      if (offersShown().some((o) => o.source === 'productSearch' && !S.files.has(o.id))) await readQuota();
      if (signal.aborted || dead) return;
      const chosen = fitting().now;
      if (!chosen.length) return;
      const bad = [];
      const warnings = new Set();
      let at = 0;
      let useDatabase = true;
      const step = (o) => { progress(t('Lade {i} von {n}: {name} …', { i: at + 1, n: chosen.length, name: o.name }), at / chosen.length); at++; };
      const keep = (o, r) => S.files.set(o.id, new File([r.blob], r.name));
      const todo = chosen.filter((o) => !S.files.has(o.id));
      at = chosen.length - todo.length;
      const knx = todo.filter((o) => o.source === 'knx');
      const byItem = new Map(knx.map((o) => [o.item.id, o]));
      const got = await downloadOnline({
        api: p.api.onlineCatalog, items: knx.map((o) => o.item), lang: p.lang, signal, stopped: () => dead || signal.aborted,
        onProgress: (i) => step(knx[i]), onPrompt: (d) => { prompt = d; }, onFile: (it, file) => S.files.set(byItem.get(it.id).id, file),
      });
      bad.push(...got.bad);
      for (const o of todo.filter((x) => x.source !== 'knx')) {
        if (signal.aborted || dead) break;
        if (o.source === 'productSearch' && !useDatabase) continue;
        step(o);
        try {
          const r = o.source === 'openknx' ? await p.api.openknxCatalog.download({ key: o.item.key, tag: o.item.tag, asset: o.item.asset?.name }, { signal }) : await fromDatabase(o, signal);
          keep(o, r);
          for (const w of r.warnings ?? []) warnings.add(w);
        } catch (e) {
          if (signal.aborted || dead) break;
          bad.push(`${o.name}: ${e?.message ?? e}`);
          if (NO_POINT.has(codeOf(e))) useDatabase = false;
        }
      }
      if (dead) return;
      if (todo.some((o) => o.source === 'productSearch')) await readQuota();
      if (signal.aborted) return;
      if (bad.length) {
        await ask(tn(bad.length, 'Ein Produkt konnte nicht geladen werden.', '{n} Produkte konnten nicht geladen werden.'), {
          title: t('Katalog'), kind: 'error', icon: 'alert-outline', content: messageBlocks([{ items: bad }]), buttons: [{ label: t('OK'), value: true, primary: true }],
        });
      }
      const ready = chosen.filter((o) => S.files.has(o.id));
      if (dead || !ready.length) return;
      progress(t('Wird in den Katalog übernommen …'), 1, false); // abbrechen geht jetzt im Import-Dialog
      const results = await p.importFiles(ready.map((o) => S.files.get(o.id)));
      if (dead) return;
      // Erst was wirklich im Katalog liegt, gilt als erledigt. Der Rest bleibt angehakt, seine Datei bleibt hier.
      let n = 0;
      ready.forEach((o, i) => {
        const r = results?.get(i);
        if (!r || !(r.ok || r.conflict?.identical || r.superseded)) return;
        n++;
        S.files.delete(o.id);
        const apps = [r.entry, ...(r.conflict ?? r.superseded)?.entries ?? []].flatMap((e) => e?.apps ?? []).map((a) => appOf(a.id)).filter(Boolean).map((x) => `${x.base}_${x.v}`);
        S.done.set(o.id, apps);
        for (const k of apps) S.loadedApps.add(k);
      });
      judge();
      if (n) S.note = tn(n, '1 Produkt geladen. Deine Geräte im Projekt sind unverändert.', '{n} Produkte geladen. Deine Geräte im Projekt sind unverändert.');
      if (warnings.size) {
        await ask(t('Hinweise zum Bau der knxprod aus dem Release'), {
          title: t('Katalog'), kind: 'warning', icon: 'alert-outline', content: messageBlocks([{ items: [...warnings] }]), buttons: [{ label: t('OK'), value: true, primary: true }],
        });
      }
    });
  };

  function box(rows, label) {
    const ids = [...new Set(rows.map((r) => S.info.get(r.key)?.offer?.id).filter(Boolean))];
    if (!S.checked || !ids.length) return null;
    const c = el('input', 'ui-checkbox', { type: 'checkbox', 'aria-label': label });
    c.disabled = !!S.busy;
    c.checked = ids.every((id) => S.on.has(id));
    c.indeterminate = !c.checked && ids.some((id) => S.on.has(id));
    c.addEventListener('click', (e) => e.stopPropagation());
    c.addEventListener('change', () => { for (const id of ids) { if (c.checked) S.on.add(id); else S.on.delete(id); } changed(); });
    return c;
  }
  const link = (text, title, onClick) => {
    const b = el('button', 'cat-link', { type: 'button', text, title });
    b.disabled = !!S.busy;
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
  };
  const searchLink = (r) => link(t('Weiter suchen'), t('In der KNX Product Search Database suchen'), () => searchFurther(r));
  function behindParts(r, i) {
    const { devices, versions, top } = i.behind;
    return [icon('arrow-up-circle-outline', 'is-newer'), el('b', '', { text: tn(devices.length, 'Update für 1 Gerät', 'Update für {n} Geräte') }),
      el('span', '', { text: ` · V${versions.map(etsVersion).join(', V')} → V${etsVersion(top)}` }),
      ...(i.state === 'notFound' && p.productSearch?.() ? [document.createTextNode(' · '), searchLink(r)] : []),
      ...(i.state === 'notFoundAnywhere' ? [document.createTextNode(` · ${t('Auch dort nicht gefunden')}`)] : [])];
  }
  function stateParts(r) {
    const i = S.info.get(r.key);
    if (!i) return [document.createTextNode(t('Keine Applikation'))];
    if (shownState(r) === 'behind') return behindParts(r, i);
    const from = i.online ? ` · ${SOURCE[i.online.source]}` : '';
    const text = (s) => el('span', '', { text: s });
    switch (i.state) {
      case 'newer': return [icon('arrow-up-circle-outline', 'is-newer'), el('b', '', { text: t('V{version} verfügbar', { version: i.online.version }) }), text(from)];
      case 'missing': return [icon('tray-arrow-down', 'is-missing'), text(`${t('Nicht im Katalog')}${from}`)];
      case 'superseded': return [icon('check'), text(t('V{version} liegt im Katalog', { version: etsVersion(S.tops.get(i.product.base) ?? i.online?.v) }))];
      case 'loaded': {
        const old = p.rows().map(productOf).filter((x) => x?.base === i.product.base && x.v < i.product.v).map((x) => x.v);
        return [icon('check'), text(old.length ? t('Geladen, V{version} bleibt daneben', { version: etsVersion(Math.max(...old)) }) : t('Geladen'))];
      }
      case 'unclear': return [icon('help-circle-outline', 'is-quiet'), text(t('Version nicht vergleichbar'))];
      case 'notChecked': return [icon('help-circle-outline', 'is-quiet'), text(t('Noch nicht geprüft'))];
      case 'notFoundAnywhere': return [icon('magnify-close', 'is-quiet'), text(t('Auch dort nicht gefunden'))];
      case 'notFound': return [icon('magnify', 'is-quiet'), text(p.productSearch?.() ? `${t('Nicht gefunden')} · ` : t('Nicht gefunden')),
        ...(p.productSearch?.() ? [searchLink(r)] : [])];
      default: return [icon('check'), text(t('Aktuell'))];
    }
  }
  function stateCell(r) {
    const td = el('td', 'online-state', {}, ...stateParts(r));
    const behind = S.info.get(r.key)?.behind;
    td.title = behind ? [td.textContent, ...behind.devices.map((d) => `${d.address}: V${etsVersion(d.v)}`)].join('\n') : td.textContent;
    return td;
  }

  const RANK = ['newer', 'missing', 'behind', 'notFound', 'notFoundAnywhere', 'notChecked', 'unclear', 'loaded', 'superseded', 'current'];
  const sortValue = (r, key) => (key === 'online' ? RANK.indexOf(shownState(r)) : addressText(r));
  const addressText = (r) => (r.missing ? r.addresses : S.addresses.get(r.key) ?? []).join(', ');
  // Jede Adresse führt zu ihrem Gerät im Projekt. Die Zeile bleibt dabei, wie sie ist.
  function addressCell(r) {
    const devices = (r.missing ? r.devices : S.devicesByRow.get(r.key)) ?? [];
    const prj = S.project?.id;
    // Eine schmale Spalte schneidet lange Listen ab.
    const all = devices.length > 1 ? `\n${addressText(r)}` : '';
    return el('td', '', {}, ...(devices.length ? devices.flatMap((d, i) => {
      const b = el('button', 'cat-link', { type: 'button', text: d.address, title: t('{name} im Projekt öffnen', { name: d.label ?? d.address }) + all });
      b.addEventListener('click', (e) => { e.stopPropagation(); p.onDevice?.(prj, d.id); });
      return i ? [document.createTextNode(', '), b] : [b];
    }) : [document.createTextNode('–')]));
  }

  function drawStrip() {
    const strip = q('catalog-quota');
    if (!strip) return;
    strip.hidden = !S.checked || !S.searched.size;
    if (strip.hidden) { strip.replaceChildren(); return; }
    const wanted = offersShown().filter((o) => o.source === 'productSearch' && !S.files.has(o.id)).length;
    const free = freeDownloads(S.quota);
    const over = fitting().later.length;
    strip.classList.toggle('is-warn', over > 0);
    const text = S.quota ? quotaText(S.quota) : t('Verbrauch gerade nicht abrufbar');
    const parts = [icon(over ? 'alert-outline' : 'magnify'), el('b', '', { text: `${SOURCE.productSearch}:` }),
      el('span', '', { text: wanted ? `${text}, ${t('{n} angehakt', { n: wanted })}` : text })];
    if (S.quota?.limit && S.quota.limit <= 50) {
      const next = Math.min(wanted, free);
      parts.push(el('span', 'cat-meter', { role: 'img', 'aria-label': t('{used} verbraucht, {next} durch die Auswahl, {free} frei', { used: S.quota.used, next, free: free - next }), title: t('{used} verbraucht, {next} durch die Auswahl, {free} frei', { used: S.quota.used, next, free: free - next }) },
        ...Array.from({ length: S.quota.limit }, (_, i) => el('i', i < S.quota.limit - free ? 'is-used' : i < S.quota.limit - free + next ? 'is-next' : ''))));
    }
    if (over) parts.push(el('span', '', { text: `${tn(over, '1 Produkt passt heute nicht mehr und bleibt angehakt.', '{n} Produkte passen heute nicht mehr und bleiben angehakt.')} ${resetText(S.quota)}`.trim() }));
    strip.replaceChildren(...parts);
  }
  function drawFoot() {
    const foot = q('catalog-updates-foot');
    if (!foot) return;
    if (S.busy) {
      const fill = el('div', 'online-bar-fill');
      fill.style.width = `${Math.round((S.busy.fraction ?? 0) * 100)}%`;
      const stop = el('button', 'cat-link', { type: 'button', text: t('Abbrechen') });
      stop.addEventListener('click', () => job?.abort());
      foot.replaceChildren(el('span', '', { text: S.busy.text }), ...(S.busy.fraction === null ? [] : [el('div', 'online-bar', {}, fill)]), ...(S.busy.stoppable ? [stop] : []));
      return;
    }
    const behind = behindNote();
    foot.replaceChildren(...(S.note ? [el('span', '', { text: S.note })] : []), ...(behind ? [el('span', '', { text: behind })] : []),
      ...(S.checked ? [link(t('Online-Liste auffrischen'), S.project ? t('Holt die Listen der Hersteller aus deinem Projekt neu. Passiert nur auf diesen Klick.') : t('Holt die Listen der Hersteller aus deinem Katalog neu. Passiert nur auf diesen Klick.'), refresh)] : []));
  }
  function drawButtons() {
    const set = (id, f) => { const b = q(id); if (b) f(b); };
    const label = (b, text) => { b.querySelector('.tool-btn-text').textContent = text; };
    set('catalog-check', (b) => { b.disabled = !!S.busy || (!p.rows().length && !S.project); });
    set('catalog-load-updates', (b) => { const n = S.checked ? fitting().now.length : 0; b.hidden = !S.checked; b.disabled = !n || !!S.busy; label(b, n ? t('{n} laden', { n }) : t('Laden')); });
    set('catalog-only-project', (b) => { b.hidden = !S.project; if (S.project) label(b, t('Nur Projekt „{name}“', { name: S.project.name })); b.classList.toggle('is-pressed', S.only); b.setAttribute('aria-pressed', String(S.only)); });
    set('catalog-only-open', (b) => { b.hidden = !S.checked; b.classList.toggle('is-pressed', S.open); b.setAttribute('aria-pressed', String(S.open)); });
  }

  const on = (id, f) => q(id)?.addEventListener('click', f, { signal: p.signal });
  on('catalog-check', check);
  on('catalog-load-updates', load);
  on('catalog-only-project', () => { S.only = !S.only; judge(); p.redraw(); });
  on('catalog-only-open', () => { S.open = !S.open; judge(); p.redraw(); });
  if (q('catalog-check')) q('catalog-check').hidden = false;

  return {
    reload: recompute, syncProject, projectChanged: () => signatureOf(projectNow()) !== S.projectSig,
    draw() { drawButtons(); drawStrip(); drawFoot(); },
    columns: () => ({ inProject: !!S.project, online: S.checked || S.behind > 0 }),
    extraRows: () => (S.checked ? S.missing : []),
    passes, box, stateCell, addressCell, sortValue,
    badge: (maker) => S.makers.get(maker) ?? 0,
    toggle(r) { const o = S.info.get(r.key)?.offer; if (!o || S.busy) return; if (S.on.has(o.id)) S.on.delete(o.id); else S.on.add(o.id); changed(); },
    signature: () => [S.rev, S.projectSig],
    destroy() { dead = true; clearTimeout(resetTimer); job?.abort(); },
  };
}
