// Was der MCP-Tab weiß: Einträge und Projekte vom Server, dazu, was davon gerade zu sehen ist. Ohne DOM.
const URGENCY = { write: 4, change: 3, busRead: 2, read: 1 };
const MAX_ENTRIES = 500; // wie im Server
export const GLOW_MS = 2600; // So lange bleibt zu sehen, was in Millisekunden vorbei war

// Neustart und Telegramme ändern nicht, was im Gerät steht
export const isMany = (e) => e?.action === 'geraeteProgrammierenStarten';
const unloads = (e) => e.action === 'geraetEntladen' && e.state !== 'refused' && e.state !== 'running' && e.result?.unloaded !== false;
export const isRefusal = (e) => e.state === 'refused' || e.state === 'failed' || e.state === 'cancelled';
export const toneOf = (e) => (!e ? 'idle' : e.state === 'refused' || e.state === 'failed' ? 'bad' : e.kind);
// Geräte sind verschieden groß: Ihre Zahl ist kein Anteil
export const fractionOf = (e) => (e?.state === 'running' && e.progress?.total > 0 && e.progress.unit !== 'devices' ? Math.min(1, Math.max(0, e.progress.done / e.progress.total)) : null);

export function createLiveState({ now = () => performance.now() } = {}) {
  const entries = new Map();
  const ended = new Map(); // wann dieses Fenster das Ende erfuhr
  let projects = [];
  let on = false;
  let seq = null;
  let known = true;
  const lists = new Map(); // sortierte Listen je Projekt, bis sich etwas ändert

  function put(e, live) {
    const old = entries.get(e.id);
    if (old && old.rev >= e.rev) return null;
    entries.set(e.id, e);
    if (live && e.state !== 'running' && old?.state !== e.state) ended.set(e.id, now());
    return { old: old ?? null, entry: e };
  }
  // So viele, wie der Server behält. Laufendes bleibt.
  function trim() {
    for (const [id, e] of entries) { if (entries.size <= MAX_ENTRIES) return; if (e.state !== 'running') { entries.delete(id); ended.delete(id); } }
  }
  const visible = (project) => (e) => !project || e.project === project;

  return {
    get on() { return on; },
    get known() { return known; },
    get projects() { return projects; },
    project: (id) => projects.find((p) => p.id === id) ?? null,
    entry: (id) => entries.get(id) ?? null,
    // Jüngstes zuerst. Wird geteilt, also nicht verändern.
    list(project = null) {
      if (!lists.has(project)) lists.set(project, [...entries.values()].filter(visible(project)).sort((a, b) => b.id - a.id));
      return lists.get(project);
    },
    // Der Stand vom Server ersetzt alles. „Nicht lesbar“ (null) ist nicht „aus“.
    load(snapshot) {
      known = snapshot.on !== null;
      if (known) on = snapshot.on === true;
      projects = snapshot.projects ?? [];
      seq = snapshot.seq ?? null;
      entries.clear();
      lists.clear();
      for (const e of snapshot.entries ?? []) entries.set(e.id, e);
      for (const id of ended.keys()) if (!entries.has(id)) ended.delete(id);
    },
    // Gibt zurück, was neu ist. `gap`: Es fehlt etwas, der Stand muss neu geholt werden.
    merge(data) {
      const gap = data.stale === true || seq === null || data.seq > seq + 1;
      seq = Math.max(seq ?? 0, data.seq);
      const changes = (data.entries ?? []).map((e) => put(e, true)).filter(Boolean);
      // Eben gesperrt: Name und Geräte sind sofort weg, nicht erst mit dem neuen Stand
      const shut = new Set(changes.filter((c) => c.entry.hidden && c.old && !c.old.hidden).map((c) => c.entry.project));
      if (shut.size) projects = projects.map((p) => (shut.has(p.id) ? { ...p, name: null, locked: true, open: false, devices: [] } : p));
      trim();
      lists.clear();
      return { gap, changes };
    },
    reset() { entries.clear(); lists.clear(); ended.clear(); seq = null; },
    // Das Wichtigste, was läuft oder eben fertig wurde. Schreiben geht vor, dann das Jüngste.
    current(project = null) {
      const t = now();
      let best = null;
      for (const e of entries.values()) {
        if (!visible(project)(e)) continue;
        const running = e.state === 'running';
        if (!running && !(t - (ended.get(e.id) ?? -Infinity) < GLOW_MS)) continue;
        // Zu Ende zählt der ganze Auftrag mehr als sein letztes Gerät, aber weniger als alles danach
        const rank = [running ? 1 : 0, running ? URGENCY[e.kind] : e.parent ? e.parent - 0.5 : e.id, e.id];
        if (!best || rank[0] > best.rank[0] || (rank[0] === best.rank[0] && (rank[1] > best.rank[1] || (rank[1] === best.rank[1] && rank[2] > best.rank[2])))) best = { entry: e, rank, since: running ? null : t - ended.get(e.id) };
      }
      return best && { entry: best.entry, running: best.rank[0] === 1, since: best.since };
    },
    // Wann erlischt das nächste Nachleuchten?
    nextFade() {
      const t = now();
      const left = [...ended.values()].map((at) => at + GLOW_MS - t).filter((ms) => ms > 0);
      return left.length ? Math.min(...left) : null;
    },
  };
}

// Projekte, die im Tab einen Platz haben: offene, und andere nur, wenn dort etwas passiert ist. Gelöschte stehen nur noch im Protokoll unter „Alle Projekte“.
export function shownProjects(state) {
  const seen = new Set(state.list().map((e) => e.project).filter(Boolean));
  return state.projects.filter((p) => p.open || seen.has(p.id));
}

// Gibt es das gewählte Projekt für den Tab nicht mehr (gelöscht, oder ohne Zugriff und ohne Einträge), gelten wieder alle. null: Es bleibt, wie es ist.
export function keepSelection(state, { project, focus }) {
  const gone = (id) => state.on && !state.project(id);
  if (project && gone(project)) return { project: null, focus: null };
  return focus && gone(focus.project) ? { project, focus: null } : null;
}

// Der Reiter ist offen, das Projekt aber gesperrt, etwa nach der Selbstsperre. `tabs` sind die offenen Reiter mit Namen.
export const lockedTab = (state, tabs, project = null) => tabs.find((x) => (!project || x.id === project) && state.project(x.id)?.locked) ?? null;

// Diese Einträge nennen kein Gerät, können aber jedes betreffen
const ANY_DEVICE = ['zuruecknehmen', 'verlaufSpringen', 'aenderungenZusammen', 'gruppenadresseVerschieben'];
export const deviceEntries = (state, project, device) => state.list(project).filter((e) => e.device?.id === device);

export const STAGES = ['project', 'read', 'compare', 'write', 'verify'];
// Wie weit ein Gerät ist, nur aus dem, was über den MCP-Server lief. Eine neue Änderung im Projekt beginnt von vorn.
export function stagesOf(state, project, device) {
  let s = {};
  const mark = (e, ok = true) => (e.state === 'running' ? 'running' : e.state === 'done' ? (ok ? 'done' : null) : 'bad');
  for (const e of state.list(project).toReversed()) {
    const mine = e.device?.id === device;
    if (ANY_DEVICE.includes(e.action) && e.state === 'done') s = s.project ? { project: 'done' } : {};
    if (!mine) continue;
    if (e.kind === 'change') { if (e.state === 'done') s = { project: 'done' }; } else if (e.kind === 'read') { if (e.state === 'done') s.project ??= 'done'; } else if (e.action === 'geraetEntladen') { if (unloads(e)) s = s.project ? { project: s.project } : {}; } else if (e.action === 'programmierenStarten') {
      s.write = mark(e, e.result?.written === true);
      delete s.verify;
    } else if (e.action === 'geraetAuslesen') s.read = mark(e);
    else if (e.action === 'parameterVergleichen') {
      const stage = s.write === 'done' ? 'verify' : 'compare';
      const reading = e.state === 'running' && e.progress?.phase !== 'compare';
      // Nachgelesen ist erst, was auch so angekommen ist
      if (stage === 'verify') s.verify = e.state === 'done' && e.result?.equal === false ? 'bad' : mark(e, e.result?.equal === true);
      else {
        // Abgelehnt heißt: gar nicht erst gelesen. Bei einem Abbruch ist offen, wie weit das Lesen kam.
        if (e.state !== 'refused') s.read = reading ? 'running' : e.state === 'running' || e.state === 'done' ? 'done' : 'bad';
        if (reading || e.state === 'failed' || e.state === 'cancelled') delete s.compare; else s.compare = mark(e);
      }
    }
  }
  return STAGES.map((name) => ({ name, state: s[name] ?? null }));
}

// Der jüngste Vergleich und was seither geschah. `written`: Genau diese Unterschiede hat das Schreiben danach ins Gerät gebracht.
export function comparisonOf(state, project, device) {
  const all = state.list(project);
  const at = all.findIndex((e) => e.device?.id === device && e.action === 'parameterVergleichen' && e.state === 'done' && e.result);
  if (at < 0) return null;
  const later = all.slice(0, at);
  const compare = all[at];
  const writes = later.filter((e) => e.device?.id === device && e.action === 'programmierenStarten' && e.state !== 'refused' && e.state !== 'running');
  const written = writes.length === 1 && writes[0].basis === compare.id && writes[0].state === 'done' && writes[0].result?.written === true ? writes[0] : null;
  const changed = later.some((e) => e.kind === 'change' && e.state === 'done' && (e.device?.id === device || ANY_DEVICE.includes(e.action)));
  const unloaded = later.some((e) => e.device?.id === device && unloads(e));
  return { compare, written, outdated: changed || unloaded || (written ? written.outdated === true : writes.length > 0 || compare.outdated === true) };
}

// Haken oder Hinweis am Gerät: nur, solange der Vergleich noch gilt
export function verdictOf(state, project, device) {
  const c = comparisonOf(state, project, device);
  if (!c || c.outdated || c.written) return null;
  return c.compare.result.equal === true ? 'same' : c.compare.result.equal === false ? 'differs' : null;
}

export const tableType = (e) => ({ parameterVergleichen: 'compare', geraetAuslesen: 'links', linieScannen: 'scan', werteLesen: 'values', geraeteProgrammierenStarten: 'devices' }[e.action] ?? 'change');
// Woraus die Tabelle im Fokus besteht: das Jüngste, das Vorher und Nachher kennt
export function tableOf(state, project, device) {
  for (const e of deviceEntries(state, project, device)) {
    if (unloads(e)) return null;
    if (e.kind === 'write') {
      const basis = e.basis !== null && e.basis !== undefined ? state.entry(e.basis) : null;
      if (basis?.result?.rows?.length && (e.state === 'running' || (e.state === 'done' && e.result?.written))) return { type: e.state === 'running' ? 'writing' : 'written', ...basis.result };
    }
    if (e.result?.rows?.length) return { type: tableType(e), ...e.result };
    if (e.action === 'parameterVergleichen' && e.state === 'done') return null;
  }
  return null;
}
