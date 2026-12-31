// Einstellungen > MCP-Server: ein- und ausschalten, in einem KI-Programm einrichten, Rechte je Projekt
import { el, NO_AUTOFILL } from './dom.js';
import { locale, t } from './i18n.js';
import { writeClipboard } from './app-context-menu.js';
import { mcpSetups } from './mcp-setup.js';
import { uiSelect, labelSelect, boxedSelect } from './ui-select.js';

export function renderClaudeSections(ctx, { sectionHead }) {
  const api = () => ctx.config.api.claudeAccess;
  const box = el('input', 'project-check', { id: 'settings-claude-on', type: 'checkbox', disabled: true, ...NO_AUTOFILL });
  const row = el('label', 'project-check-row', { for: 'settings-claude-on' }, box, el('span', '', { text: t('KI-Programme dürfen auf die Projekte zugreifen') }));
  const note = el('p', 'settings-hint', { 'data-role': 'claude-note', text: t('wird ermittelt …') });
  const lastNote = el('p', 'settings-hint', { 'data-role': 'claude-last' });
  const list = el('div', 'settings-claude-projects', {});
  const setupList = el('div', 'settings-claude-projects', {});
  const fail = (e) => ctx.setStatus?.(e?.message ?? String(e), true);
  let state = null;

  const busRights = () => [['aus', t('Kein KNX-Bus')], ['auslesen', t('Geräte auslesen')], ['programmieren', t('Auslesen und programmieren')]];
  const rights = () => [['aus', t('Kein Zugriff')], ['lesen', t('Nur lesen')], ['aendern', t('Lesen und ändern')]];
  const extras = (bus) => [
    ...(bus === 'programmieren' ? [['mehrere', t('Mehrere Geräte in einem Auftrag programmieren'), t('Mit einem einzigen Ja schreibt es dann bis zu 20 Geräte nacheinander. Scheitert eines, hält es an.')]] : []),
    ['entladen', t('Geräte entladen'), t('Das Gerät arbeitet danach nicht mehr, bis es ganz programmiert ist.')],
    ['neustart', t('Geräte neu starten'), t('Dabei kann ein Gerät kurz ausfallen und Ausgänge schalten.')],
    ['scannen', t('Linien scannen'), t('Fragt alle Adressen einer Linie. Ändert nichts, belastet aber den Bus.')],
    ['senden', t('Telegramme senden'), t('Damit lässt sich alles auslösen, was am Bus hängt, etwa Licht, Rollläden, Markisen oder Türen.')],
    ['werte', t('Werte vom Bus lesen'), t('Fragt einzelne Gruppenadressen ab und zeigt, was die App zuletzt mitgehört hat. Ändert keinen Wert, sagt aber, was im Haus gerade geschieht.')],
  ];
  function checkRow(field, on, change, title, hint) {
    const check = el('input', 'project-check', { id: field, type: 'checkbox', 'aria-describedby': `${field}-hint`, ...NO_AUTOFILL });
    check.checked = on;
    check.addEventListener('change', () => save(change(check.checked)));
    return el('div', 'settings-claude-extra', {}, el('label', 'project-check-row', { for: field }, check, el('span', '', { text: title })), el('p', 'settings-hint', { id: `${field}-hint`, text: hint }));
  }
  const extraRow = (id, on, [name, title, hint]) => checkRow(`settings-claude-extra-${id}-${name}`, on.includes(name), (v) => api().setRights(id, { extra: { name, on: v } }), title, hint);
  const hiddenRow = (id, on) => checkRow(`settings-claude-hidden-${id}`, on, (v) => api().setRights(id, { hidden: v }), t('Versteckte Einstellungen der Geräte'),
    t('Zeigt, was der Hersteller nicht zum Ändern vorgesehen hat. Mit „Lesen und ändern“ darf das KI-Programm es auch umstellen. Falsche Werte können ein Gerät stören.'));
  function projectRow({ id, name, right, bus, extra = [], hidden = false }) {
    const choice = (field, text, options, now, change) => {
      const sel = uiSelect('project-input project-select', { id: field }, options.map(([value, label]) => ({ value, label, selected: value === now })), { search: false });
      const lab = el('label', 'project-setting-label', { for: field, text });
      labelSelect(lab, sel);
      sel.addEventListener('change', () => save(change(sel.value)));
      return [lab, boxedSelect(sel)];
    };
    return el('div', 'settings-claude-row', {},
      ...choice(`settings-claude-${id}`, name, rights(), right, (v) => api().setRights(id, { right: v })),
      ...(right === 'aus' ? [] : [el('div', 'settings-claude-extras', {}, hiddenRow(id, hidden))]),
      ...(right === 'aus' ? [] : choice(`settings-claude-bus-${id}`, t('Am KNX-Bus'), busRights(), bus, (v) => api().setRights(id, { bus: v }))),
      ...(bus === 'aus' ? [] : [el('div', 'settings-claude-extras', { role: 'group', 'aria-label': t('{name}: einzeln freigeben', { name }) }, ...extras(bus).map((x) => extraRow(id, extra, x)))]));
  }
  function setupRow({ id, title, hint, text }) {
    const code = el('pre', 'settings-claude-code', { id: `settings-claude-setup-${id}`, tabindex: '0', text });
    const copy = el('button', 'btn btn-secondary', { type: 'button', text: t('Kopieren'), 'aria-label': t('{title}: kopieren', { title: t(title) }) });
    copy.addEventListener('click', async () => { if (await writeClipboard(text)) ctx.setStatus?.(t('Kopiert.')); else fail(t('Kopieren hat nicht geklappt.')); });
    return el('div', 'settings-claude-setup', {}, el('strong', '', { text: t(title) }), copy, ...(hint ? [el('p', 'settings-hint', { text: t(hint) })] : []), code);
  }
  const showLast = (st) => { lastNote.textContent = !st.on ? '' : st.last ? t('Zuletzt benutzt von {name}, {time}.', { name: st.last.name || t('einem unbekannten Programm'), time: new Date(st.last.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) }) : t('Seit dem Start der App hat ihn noch kein Programm benutzt.'); };
  function show(next) {
    state = next;
    box.checked = state.on;
    box.disabled = !state.available;
    row.classList.toggle('is-disabled', !state.available);
    note.textContent = !state.available ? t('Den MCP-Server gibt es nur in der App auf dem Mac.')
      : state.on ? t('Der MCP-Server ist an.') : t('Der MCP-Server ist aus. Die Rechte unten bleiben gespeichert und gelten, sobald er wieder an ist.');
    list.replaceChildren(...(state.projects.length ? state.projects.map(projectRow) : [el('p', 'settings-hint', { text: t('Noch keine Projekte.') })]));
    projects.hidden = !state.available;
    showLast(state);
    setup.hidden = !state.available;
    setupList.replaceChildren(...(state.start ? mcpSetups(state.start).map(setupRow) : [el('p', 'settings-hint', { text: t('Diese Fassung der App kennt den Startbefehl nicht. Er steht in docs/nightly.md.') })]));
  }
  // Nach einem Fehler zeigt die Seite wieder, was wirklich gilt
  async function save(change) {
    const focus = document.activeElement?.id;
    box.disabled = true;
    list.inert = true;
    try { show(await change); } catch (e) { fail(e); await load(); } finally { list.inert = false; if (focus) document.getElementById(focus)?.focus(); }
  }
  const load = () => api().get().then(show, (e) => { fail(e); if (state) show(state); note.textContent = t('Der Zustand konnte nicht ermittelt werden.'); });
  box.addEventListener('change', () => save(api().setOn(box.checked)));

  const projects = el('section', 'settings-section', { 'data-section': 'claude-projects', hidden: true },
    sectionHead('folder-outline', t('Rechte je Projekt')),
    el('div', 'project-setting', {},
      el('p', 'settings-hint', { text: t('Neue Projekte darf ein KI-Programm nur lesen. Zugriff gibt es immer nur, solange das Projekt in einem Fenster geöffnet und entsperrt ist. Änderungen stehen als „MCP: …“ im Verlauf und lassen sich zurücknehmen.') }),
      el('p', 'settings-hint', { text: t('„Geräte auslesen“ erlaubt dem KI-Programm, am echten KNX-Bus einzelne Geräte zu lesen. Es soll vorher fragen; ob es das tut, kann die App nicht prüfen. Am Gerät ändert sich nichts.') }),
      el('p', 'settings-hint', { text: t('„Auslesen und programmieren“ erlaubt dem KI-Programm, das Projekt in einzelne Geräte zu schreiben. Ein Abbruch dabei kann ein Gerät außer Betrieb setzen, bis es neu programmiert ist. Am besten nur einschalten, solange du es brauchst.') }),
      el('p', 'settings-hint', { text: t('Mehrere Geräte in einem Auftrag, Entladen, Neustart, Scannen, Senden und Werte lesen sind einzeln freizugeben und anfangs aus. Das KI-Programm muss jeden Einsatz am Bus erst vorbereiten und soll dann dein Ja abwarten; ob es das tut, kann die App nicht prüfen.') }),
      list));
  const setup = el('section', 'settings-section', { 'data-section': 'claude-setup', hidden: true },
    sectionHead('console', t('In einem KI-Programm einrichten')),
    el('div', 'project-setting', {},
      el('p', 'settings-hint', { text: t('Einmal eintragen, dann startet das Programm den MCP-Server selbst. Die Angaben enthalten kein Geheimnis; der Schlüssel bleibt im Schlüsselbund dieses Macs.') }),
      setupList));
  load();
  // Wer gerade ein Programm eingerichtet hat, kommt zurück und sieht es. Nur diese Zeile, damit offene Auswahlfelder bleiben.
  const reread = () => { if (!row.isConnected) window.removeEventListener('focus', reread); else api().get().then(showLast, () => {}); };
  window.addEventListener('focus', reread);
  return [el('section', 'settings-section', { 'data-section': 'claude' },
    sectionHead('robot-outline', t('MCP-Server')),
    el('div', 'project-setting is-check', {},
      el('p', 'settings-hint', { text: t('Über den MCP-Server liest und bearbeitet ein KI-Programm das geöffnete Projekt: Geräte, Parameter, Verknüpfungen und Gruppenadressen. MCP ist der gemeinsame Standard dafür, viele Programme können ihn, etwa Claude, Codex, Cursor oder VS Code. Auf den KNX-Bus darf es nur, wo du es unten erlaubst. An Passwörter und Schlüssel kommt es nicht. Ausschalten wirkt sofort.') }),
      row, note, lastNote)), projects, setup];
}
