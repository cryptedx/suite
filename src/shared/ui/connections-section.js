import { el } from './dom.js';
import { t } from './i18n.js';
import { whenFocusFree } from './focus-free.js';
import { askForm, createFormDialog } from './form-dialog.js';
import { ask } from './dialog.js';
import { KNXIP_PORT } from '../core/knxip.js';
import { tunnelSecure, secureText, createLivePoll } from './connection-select.js';
import { USB_ERROR_TEXT } from '../core/usb-connect.js';
import { SECURE_BADGE_CLS } from './secure-shield.js';
import { createColumnTable } from './column-table.js';
import { createContextMenu } from './context-menu.js';
import { createTableSelection } from './table-select.js';
import { createToolbarFit } from './toolbar-fit.js';
import { SECURE_ERROR_TEXT } from '../core/secure-error-text.js';
import { busyText } from '../core/bus-status-text.js';

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export function connectionProblem(v) {
  const ip = String(v.ip ?? '').trim();
  const port = String(v.port ?? '').trim();
  if (!IPV4.test(ip)) return t('Ungültige IP-Adresse: {detail}', { detail: ip });
  if (!(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) return t('Ungültiger Port: {detail}', { detail: port });
  if (v.tunnel && v.protocol === 'udp') return t('Ein fest gewählter Tunnel geht nur über TCP – Protokoll auf TCP oder Automatisch stellen.');
  return '';
}

const tunnelLabel = (x) => {
  const user = t('Benutzer {user}', { user: x.user });
  const seats = (x.seats ?? []).map((s) => s.name || t('Tunnel {n}', { n: s.slot })).join(', ');
  return (seats ? `${seats} (${user})` : user) + (x.reserved ? ` – ${t('reserviert')}` : '');
};

/** Auswahl des Tunnels. Eine gespeicherte Wahl bleibt stehen, auch wenn die App den Tunnel gerade nicht kennt. */
export function tunnelOptions(tunnels = [], saved = null) {
  const rows = saved && !tunnels.some((x) => x.user === saved) ? [...tunnels, { user: saved }] : tunnels;
  return [{ value: '', label: t('Automatisch') }, ...rows.map((x) => ({ value: String(x.user), label: tunnelLabel(x), disabled: x.reserved === true && x.user !== saved }))];
}

const protocolName = (p) => (p === 'tcp' ? t('TCP') : t('UDP'));
const protocolLabel = (c) => (c.protocol === 'udp' || c.protocol === 'tcp' ? protocolName(c.protocol) : t('Automatisch'));

function attemptWhy(a) {
  if (a.code === 'timeout') return t('keine Antwort (Zeitüberschreitung)');
  if (a.code === 'status') {
    const busy = busyText(a, t);
    if (busy) return busy;
    return a.detail === 'E_CONNECTION_TYPE' ? t('Das Gerät lehnt ungesicherte Tunnel ab – vermutlich KNX IP Secure; Passwort angeben.') : t('vom Gerät abgelehnt: {detail}', { detail: a.detail });
  }
  if (a.code === 'secureLogin' && a.detail === 'allUsers') return t('Passwort falsch für alle Benutzer 1–9.');
  if (a.code === 'secureLogin') return t('Das Gerät lehnt das Passwort ab (gesicherter Tunnel).');
  if (a.code === 'secureServer') return t('Das Gerät weist sich nicht mit dem erwarteten Authentifizierungscode aus.');
  if (a.code === 'secureSession') return t('Gesicherte Sitzung abgelehnt: {detail}', { detail: a.detail ?? '' });
  if (a.code === 'passwordRequired') {
    return a.detail === 'rejected' ? t('Der gefundene Zugang wurde abgelehnt – Passwort für den Test eingeben und erneut testen.') : t('Für diesen gesicherten Tunnel wurde kein Zugang gefunden – Passwort für den Test eingeben und erneut testen.');
  }
  if (a.code === 'tunnelNotSecured') return notSecured();
  if (a.code === 'secureNeedsTcp') return t('Der Tunnel ist gesichert (KNX IP Secure) und geht nur über TCP – Protokoll auf TCP oder Automatisch stellen.');
  if (Object.hasOwn(SECURE_ERROR_TEXT, a.code)) return t(SECURE_ERROR_TEXT[a.code]);
  if (a.code === 'invalid') return t('Ungültige Eingabe.');
  if (a.detail === 'closedAfterLogin') return t('Anmeldung erfolgreich, aber das Gerät hat die Verbindung beim Tunnelaufbau geschlossen.');
  if (a.protocol === 'tcp' && a.detail === 'closedByDevice') return t('TCP-Verbindung vom Gerät sofort geschlossen.');
  if (a.protocol === 'tcp' && (a.detail === 'closed' || /ECONNREFUSED|ECONNRESET/.test(a.detail ?? ''))) return t('TCP-Port geschlossen: Das Gerät nimmt keine TCP-Verbindung an.');
  return t('nicht erreichbar: {detail}', { detail: a.detail ?? '' });
}

export function capabilitiesText(c) {
  if (!c) return '';
  if (c.secure) return t('Gesicherter Tunnel (KNX IP Secure), nur TCP');
  return c.tcp ? t('Ungesichert, UDP und TCP') : t('Ungesichert, nur UDP');
}
const SOURCE_NAMES = { keyring: () => t('Schlüsselbund'), project: () => t('Projekt'), dialog: () => t('Eingabe') };

const notSecured = () => t('Diese Schnittstelle ist nicht gesichert (KNX IP Secure). Dort vergibt sie den Tunnel selbst, er lässt sich nicht fest wählen.');

export function testText(r) {
  const cap = r.capabilities ? ` ${t('Gerät: {caps}.', { caps: capabilitiesText(r.capabilities) })}` : '';
  if (r.ok && r.secure) {
    const from = SOURCE_NAMES[r.source] ? ` ${t('Zugang: {source}.', { source: SOURCE_NAMES[r.source]() })}` : '';
    const who = r.user === 1 ? ` ${t('Benutzer 1 = Verwaltung.')}` : r.user > 1 ? ` ${t('Benutzer {user} = Tunnel-Platz {slot}.', { user: r.user, slot: r.user - 1 })}` : '';
    return t('Gesicherte Verbindung hergestellt über {protocol} ({ms} ms).', { protocol: protocolName(r.protocol), ms: r.ms }) + from + who + (r.verified === false ? ` ${t('Die Schnittstelle wurde nicht geprüft: Ihr Authentifizierungscode ist nicht bekannt.')}` : '') + cap;
  }
  if (r.ok) return t('Verbindung hergestellt über {protocol} ({ms} ms).', { protocol: protocolName(r.protocol), ms: r.ms }) + cap;
  const tried = (r.attempts ?? []).filter((a) => !a.ok && !a.secure);
  let why;
  if (r.code !== 'passwordRequired' && tried.length > 1) {
    why = tried.map((a) => `${protocolName(a.protocol)}: ${attemptWhy(a)}`).join('; ');
    if (r.code === 'secureSession' || Object.hasOwn(SECURE_ERROR_TEXT, r.code) || r.params?.users) why += `; ${attemptWhy({ protocol: r.protocol, code: r.code, detail: r.detail, params: r.params })}`;
  } else why = attemptWhy({ protocol: r.protocol, code: r.code, detail: r.detail, params: r.params });
  return t('Verbindung fehlgeschlagen: {why}', { why }) + cap;
}

export function usbStatusText(status) {
  if (status?.supported === false) return t(USB_ERROR_TEXT.usbUnsupported);
  return status?.error ? t('Die angesteckten KNX-USB-Schnittstellen ließen sich nicht vollständig abfragen ({detail}).', { detail: status.error.message || status.error.code }) : '';
}

export function renderConnectionsSection(ctx, { sectionHead }) {
  const api = () => ctx.config.api.diagnostics.connections;
  const body = el('div', 'settings-connections-body');
  const state = { items: [], loaded: false, error: '', secure: new Set() };
  const usbHint = el('p', 'settings-hint', { 'data-hint': 'usb' });
  const ctxMenu = createContextMenu();
  let selected = null;
  let tbl = null;
  let sel = null;
  let editBtn = null;
  let removeBtn = null;
  let barFit = null;
  let ended = false;
  const root = el('section', 'settings-section settings-connections', { 'data-section': 'connections' });

  function teardown() { sel?.destroy(); tbl?.destroy(); barFit?.destroy(); sel = null; tbl = null; barFit = null; editBtn = null; removeBtn = null; }
  const syncActions = () => { for (const b of [editBtn, removeBtn]) if (b) b.disabled = selected == null; };
  const button = (action, icon, label, onClick, title = '') => {
    const b = el('button', 'tool-btn', { type: 'button', 'data-action': action, ...(title && { title }) }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text: label }));
    b.addEventListener('click', onClick);
    return b;
  };
  const byId = (id) => state.items.find((c) => c.id === id);

  function captureFocus() {
    const a = document.activeElement;
    if (!a || !body.contains(a)) return null;
    return a.closest('[data-action]')?.dataset.action ?? 'row';
  }
  function restoreFocus(focus) {
    if (!focus) return;
    whenFocusFree(root, () => {
      const target = focus === 'row' ? body.querySelector('tr.selected') : body.querySelector(`[data-action="${focus}"]:not(:disabled)`);
      (target ?? body.querySelector('[data-action="add-connection"]'))?.focus();
    });
  }

  function draw(focus = captureFocus()) {
    teardown();
    if (state.error) { body.replaceChildren(el('p', 'settings-hint is-error', { text: state.error })); return; }
    if (selected != null && !byId(selected)) selected = null;
    const prio = (b, n) => { b.dataset.fitPrio = String(n); return b; };
    const toolbar = el('div', 'cat-toolbar', {},
      prio(button('add-connection', 'plus', t('Hinzufügen'), () => editConnection(), t('Eigenen Tunnel hinzufügen')), 2),
      prio(editBtn = button('edit-connection', 'pencil-outline', t('Bearbeiten'), () => { const c = byId(selected); if (c) editConnection(c); }, t('Tunnel bearbeiten')), 1),
      prio(removeBtn = button('remove-connection', 'delete-outline', t('Löschen'), () => { const c = byId(selected); if (c) removeConnection(c); }, t('Tunnel löschen')), 0));
    const bar = el('div', 'cat-top settings-keyring-bar', {}, toolbar);
    barFit = createToolbarFit(toolbar, { room: () => bar.clientWidth });
    const box = el('div', 'settings-master-table');
    const config = () => ({
      simple: true, cls: 'data-table project-devices-table settings-master-cols', fitCells: true, lead: true,
      columns: [
        { key: 'name', title: t('Name'), grow: 2, sample: t('Tunnel hinzufügen') },
        { key: 'ip', title: t('IP-Adresse'), sample: '192.168.100.200' },
        { key: 'port', title: t('Port'), sample: '65535' },
        { key: 'protocol', title: t('Protokoll'), sample: t('Automatisch') },
        { key: 'nat', title: t('NAT-Modus'), sample: t('nein') },
        { key: 'tunnel', title: t('Tunnel'), sample: t('Automatisch') },
      ],
      items: state.items, emptyText: state.loaded ? t('Noch keine eigenen Tunnel angelegt.') : t('Tunnel werden gelesen …'), onChange: () => { tbl?.update(config()); sel?.sync(); }, defaultSort: { key: 'name', dir: 1 },
      value: (c, k) => (k === 'port' ? Number(c.port) || 0 : k === 'protocol' ? protocolLabel(c) : k === 'nat' ? (c.nat ? 1 : 0) : k === 'tunnel' ? c.tunnel ?? 0 : c[k]),
      row: (c) => ({
        tr: el('tr', c.id === selected ? 'selected' : '', { 'data-connection': c.id, tabindex: '-1' }),
        lead: state.secure.has(`${c.ip}:${c.port}`)
          ? el('span', `mdi mdi-pencil-box-outline ${SECURE_BADGE_CLS}`, { title: secureText('tunnel'), 'aria-label': secureText('tunnel') })
          : el('span', 'mdi mdi-pencil-box-outline', { 'aria-hidden': 'true' }),
        cells: { name: c.name, ip: c.ip, port: String(c.port), protocol: protocolLabel(c), nat: c.nat ? t('ja') : t('nein'), tunnel: c.tunnel ? t('Benutzer {user}', { user: c.tunnel }) : t('Automatisch') },
      }),
    });
    tbl = createColumnTable(box, config());
    const openMenu = (e) => ctxMenu.open([
      { action: 'edit', icon: 'pencil-outline', label: t('Bearbeiten'), shortcut: 'enter' },
      { action: 'remove', icon: 'delete-outline', label: t('Löschen'), shortcut: 'delete' },
    ], e.clientX, e.clientY, (action) => { const c = byId(selected); if (!c) return; if (action === 'edit') editConnection(c); else removeConnection(c); }, { target: e.target });
    sel = createTableSelection(box, {
      attr: 'data-connection', multi: false, parseId: (v) => v,
      onChange: ({ active }) => { selected = active; syncActions(); },
      onContextMenu: (id, e) => { e.preventDefault(); openMenu(e); },
      onOpen: (id) => { const c = byId(id); if (c) editConnection(c); },
      keyHandlers: { onOpen: (tr) => { const c = byId(tr?.dataset?.connection ?? selected); if (c) editConnection(c); }, onDelete: () => { const c = byId(selected); if (c) removeConnection(c); } },
    });
    if (selected != null) sel.set({ ids: [selected], active: selected, anchor: selected });
    sel.sync();
    syncActions();
    body.replaceChildren(el('div', 'settings-master-list', {}, bar, box));
    restoreFocus(focus);
  }

  async function load({ quiet = false, focus } = {}) {
    const stand = () => JSON.stringify([state.items, state.error, [...state.secure]]);
    const before = stand();
    try { state.items = await api().list(); state.error = ''; } catch (e) { if (quiet) return; state.error = e?.message ?? String(e); }
    try {
      const found = await ctx.config.api.diagnostics.state?.();
      const devices = found?.result?.devices ?? [];
      const usb = usbStatusText(found?.usb?.status);
      if (usb !== usbHint.textContent) { usbHint.textContent = usb; if (usb) body.before(usbHint); else usbHint.remove(); }
      state.secure = new Set(devices.filter((d) => d.control && tunnelSecure(d)).map((d) => `${d.control.ip}:${d.control.port}`));
    } catch { state.secure = new Set(); }
    if (ended) return;
    state.loaded = true;
    if (quiet && before === stand()) return;
    draw(focus);
  }
  async function reload(focus) {
    await load({ focus });
    ctx.connectionSelect?.refresh?.();
  }

  async function askTestPassword(v, wrong) {
    const r = await askForm({
      title: t('Passwort für gesicherten Tunnel'), okLabel: t('OK'), icon: 'lock-outline',
      fields: [{ key: 'password', label: t('Passwort'), type: 'password', value: '', required: true }],
      note: t('Gerät {ip}:{port}. Das Passwort gilt nur für diesen Test und wird nicht gespeichert.', { ip: v.ip.trim(), port: Number(v.port) }),
      error: wrong ? t('Passwort falsch – bitte erneut eingeben') : '',
    });
    return r ? String(r.password ?? '') : null;
  }

  async function runTest(v) {
    let pw = '';
    for (;;) {
      const r = await api().test({ ip: v.ip.trim(), port: Number(v.port), protocol: v.protocol, nat: v.nat === true, ...(v.tunnel && { tunnel: Number(v.tunnel) }), ...(pw && { password: pw }) });
      if (r.code === 'passwordRequired' || (pw && r.code === 'secureLogin')) {
        pw = await askTestPassword(v, !!pw);
        if (pw === null) return { ok: false, neutral: true, text: t('Test abgebrochen') };
        continue;
      }
      return { ok: !!r.ok, text: testText(r) };
    }
  }

  function followTunnels(dlg, existing) {
    const input = (key) => dlg.element.querySelector(`[data-key="${key}"]`);
    const address = () => ({ ip: input('ip').value.trim(), port: Number(input('port').value) });
    const keyOf = (a) => `${a.ip}:${a.port}`;
    let shown = existing ? keyOf(existing) : '';
    let timer = null;
    let run = 0;
    const load = async () => {
      const mine = ++run;
      const a = address();
      if (connectionProblem(a)) return;
      let r = null;
      try { r = await api().tunnels(a); } catch { }
      if (mine !== run || !input('tunnel')) return;
      input('tunnel').setOptions(tunnelOptions(r?.tunnels, existing && keyOf(a) === keyOf(existing) ? existing.tunnel : null));
      dlg.update({ note: r?.state === 'plain' ? notSecured() : formNote() });
    };
    const changed = () => {
      if (keyOf(address()) === shown) return;
      shown = keyOf(address());
      run += 1;
      const saved = existing && shown === keyOf(existing) ? existing.tunnel ?? null : null;
      input('tunnel').setOptions(tunnelOptions([], saved));
      input('tunnel').value = saved ? String(saved) : '';
      dlg.update({ note: formNote() });
      clearTimeout(timer);
      timer = setTimeout(load, 500);
    };
    for (const key of ['ip', 'port']) input(key).addEventListener('input', changed);
    dlg.result.finally(() => { clearTimeout(timer); run += 1; });
    if (existing) load();
  }

  const formNote = () => `${t('NAT-Modus: für Verbindungen über einen Router mit Adressumsetzung (z. B. über das Internet oder aus einem Container) – das Gerät antwortet an die Absenderadresse statt an eine mitgeschickte Adresse.')} ${t('Tunnel: Fest gewählt nimmt die App nur diesen und meldet es, wenn er belegt ist. Das geht nur mit KNX IP Secure und gilt ab der nächsten Verbindung.')}`;

  async function editConnection(existing = null) {
    const focus = captureFocus() ?? 'row';
    const dlg = createFormDialog(document.body, {
      title: existing ? t('Tunnel bearbeiten') : t('Tunnel hinzufügen'), okLabel: existing ? t('Speichern') : t('Hinzufügen'), icon: 'pencil-box-outline',
      fields: [
        { key: 'name', label: t('Name'), value: existing?.name ?? '', required: true },
        { key: 'ip', label: t('IP-Adresse'), value: existing?.ip ?? '', required: true, placeholder: '192.168.1.2' },
        { key: 'port', label: t('Port'), value: String(existing?.port ?? KNXIP_PORT), required: true },
        { key: 'protocol', label: t('Protokoll'), type: 'select', value: existing?.protocol ?? 'auto', options: [{ value: 'auto', label: t('Automatisch') }, { value: 'udp', label: t('UDP') }, { value: 'tcp', label: t('TCP') }] },
        { key: 'tunnel', label: t('Tunnel'), type: 'select', value: String(existing?.tunnel ?? ''), options: tunnelOptions([], existing?.tunnel ?? null) },
        { key: 'nat', label: t('NAT-Modus verwenden'), type: 'checkbox', value: existing?.nat === true },
      ],
      note: formNote(),
      validate: connectionProblem,
      test: typeof api().test === 'function' ? { label: t('Verbindung testen'), run: (v) => runTest(v) } : null,
    });
    followTunnels(dlg, existing);
    const v = await dlg.result;
    if (!v) return;
    const body = { name: v.name.trim(), ip: v.ip.trim(), port: Number(v.port), nat: v.nat === true, protocol: v.protocol, tunnel: v.tunnel ? Number(v.tunnel) : null };
    try {
      if (existing) await api().update(existing.id, body); else await api().add(body);
    } catch (e) { ctx.setStatus?.(e?.message ?? String(e), true); }
    await reload(focus);
  }

  async function removeConnection(c) {
    const focus = captureFocus() ?? 'row';
    const yes = await ask(t('Tunnel „{name}“ endgültig löschen?', { name: c.name }), { title: t('Tunnel löschen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Löschen'), value: true, danger: true }, { label: t('Abbrechen'), value: false, primary: true }] });
    if (!yes) return;
    try { await api().remove(c.id); } catch (e) { ctx.setStatus?.(e?.message ?? String(e), true); }
    await reload(focus);
  }

  draw();
  load();
  let first = true;
  const follow = createLivePoll(async () => {
    if (first) { first = false; return; }
    if (!root.isConnected) { root.destroy(); return; }
    await load({ quiet: true });
  }, () => 3000);
  root.destroy = () => { ended = true; follow.stop(); teardown(); ctxMenu.destroy?.(); };
  follow.start();
  root.append(
    sectionHead('pencil-box-outline', t('Eigene Tunnel')),
    el('p', 'settings-hint', { text: t('Tunnel, die zusätzlich zu den gefundenen zur Auswahl stehen – etwa für Geräte in einem anderen Netz.') }),
    body);
  return root;
}
