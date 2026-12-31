// Versteckte Einstellungen eines Geräts: erst Warnung und Auswahl, dann die Vorschau, dann das Setzen über den Weg der Parameterseite.
import { t } from './i18n.js';
import { ask, messageBlocks, messageBox, YES_NO_SAFE } from './dialog.js';
import { askForm } from './form-dialog.js';
import { checkboxOn } from '../core/format.js';
import { atStandard, displayValue, standardOf } from '../core/logic.js';
import { summaryOf, valueFits } from '../core/multi-page.js';
import { comText, hiddenSwitches, previewSwitch, switchName, switchTargets, switchWorks, targetName } from '../device/hidden-switches.js';

export const offeredSwitches = (states) => hiddenSwitches(states[0].model).filter((ref) => states.every((st) => hiddenSwitches(st.model).includes(ref)));
export const switchesChanged = (st) => hiddenSwitches(st.model).some((ref) => !atStandard(st.model, st.defaults, ref, st.values[ref]));

// Mehrere im Baum markierte Geräte mit derselben Applikation gelten zusammen, wie auf der Parameterseite, aber nur im oberen Bereich
export function switchStatesOf(ctx, st, area) {
  if (st.prj == null) return [];
  const marked = area === 'main' ? ctx.multiDevices?.() : null;
  if (marked?.states[0] !== st) return [st];
  return marked.mismatch ? [] : marked.states;
}

// Nur Schreibweisen, die im Gerät als dieselbe Zahl ankommen, sonst unverändert
function cleaned(type, raw) {
  const text = String(raw).trim();
  return ['number', 'time'].includes(type.kind) && /^[+-]?\d+$/.test(text) ? String(BigInt(text.replace(/^\+/, ''))) : text;
}
const wellFormed = (type, text) => !['number', 'time'].includes(type.kind) || /^-?\d+$/.test(text);

const MAX_NAMES = 3;
function controlsOf({ model, values }, ref) {
  const names = switchTargets(model, ref).map((x) => targetName(model, values, x));
  const list = names.slice(0, MAX_NAMES).join(', ');
  if (!list) return '';
  return ` – ${names.length > MAX_NAMES ? t('steuert {list} und {n} weitere', { list, n: names.length - MAX_NAMES }) : t('steuert {list}', { list })}`;
}

function fieldOf(states, ref) {
  const [{ model, values, defaults }] = states;
  const { mixed, value } = summaryOf(values, states.map(() => ref), model, states.map((st) => st.values));
  const type = model.types[model.params[ref].type];
  const standard = String(standardOf(model, defaults, ref) ?? '');
  const works = states.every((st) => switchWorks(st.model, st.values, ref));
  const now = mixed ? '' : String(value);
  const choices = type.kind === 'enum' ? type.enums.map((e) => ({ value: String(e.v), label: e.text })) : type.kind === 'checkbox' ? [{ value: '0', label: t('Aus') }, { value: checkboxOn(type), label: t('Ein') }] : null;
  const name = `${switchName(model, values, ref)} (${t('Standard: {wert}', { wert: choices?.find((o) => o.value === standard)?.label ?? displayValue(model, { [ref]: standard }, ref) })})${controlsOf(states[0], ref)}`;
  // Eine Stelle, die gerade nicht gilt, bekommt im Gerät den Standard. Einen anderen Wert zu wählen, hätte keine Wirkung.
  const allowed = (v) => v === now || (wellFormed(type, v) && states.every((st) => valueFits(st.model, ref, v, st.values)) && (works || v === standard));
  return {
    key: ref, label: works ? name : `${name} – ${t('wirkt gerade nicht')}`, title: ref, value: now, clean: (v) => cleaned(type, v), disabled: !works && now === standard, allowed,
    ...(choices ? { type: 'select', options: [...(mixed ? [{ value: '', label: t('verschieden') }] : []), ...choices.filter((o) => allowed(o.value))] } : { placeholder: mixed ? t('verschieden') : '' }),
  };
}

const itemsOf = ({ params, coms }) => [...coms.map(comText), ...params];
function sectionsOf(r) {
  const parts = [
    { head: t('Das erscheint:'), items: itemsOf(r.appears) }, { head: t('Das verschwindet:'), items: itemsOf(r.gone) },
    { head: t('Das ändert sich mit:'), items: r.changed.map((x) => `${x.name}: ${x.before} → ${x.after}`) },
    { head: t('Das bleibt, aber mit anderer Auswahl:'), items: r.choices },
  ].filter((x) => x.items.length);
  return parts.length ? parts : [t('Sichtbar ändert sich dadurch nichts.')];
}

// `links`: je Gerät { Objekt: [Gruppenadressen] }, `describe`: macht daraus lesbare Texte
export async function openHiddenSwitches(states, { links, nameOf, describe, set, form = askForm, confirm = ask, blocks = messageBlocks, say = messageBox }) {
  const refs = offeredSwitches(states);
  if (!refs.length) return;
  const several = states.length > 1;
  const fields = refs.map((ref) => fieldOf(states, ref));
  const changed = (v) => fields.filter((f) => f.clean(v[f.key]) !== f.value);
  const values = await form({
    title: several ? t('Versteckte Einstellungen von {n} Geräten', { n: states.length }) : t('Versteckte Einstellungen: {name}', { name: nameOf(states[0]) }), icon: 'alert-outline', kind: 'warning',
    text: t('Diese Einstellungen hat der Hersteller nicht zum Ändern vorgesehen. Falsche Werte können das Gerät stören. Ändere nur, was du kennst.'),
    fields, okLabel: t('Vorschau'),
    validate: (v) => {
      const list = changed(v);
      if (list.length > 1) return t('Bitte nur eine Einstellung auf einmal ändern.');
      return list.every((f) => f.allowed(f.clean(v[f.key]))) ? '' : t('Der Wert passt nicht zu dieser Einstellung.');
    },
  });
  const [field] = values ? changed(values) : [];
  if (!field) return;
  const ref = field.key;
  const value = field.clean(values[ref]);
  // Während eine Frage offen ist, kann sich das Gerät ändern, etwa durch ein KI-Programm. Ein Ja gilt nur für das, was dasteht.
  const works = (st) => valueFits(st.model, ref, value, st.values) && (switchWorks(st.model, st.values, ref) || atStandard(st.model, st.defaults, ref, value));
  const look = () => (offeredSwitches(states).includes(ref) && states.every(works) ? states.map((st) => ({ st, r: previewSwitch(st, links(st), ref, value) })) : null);
  const same = (a, b) => JSON.stringify(a.map((x) => x.r)) === JSON.stringify(b.map((x) => x.r));
  let results = look();
  // Passt etwas nicht zusammen, sagt es der gewohnte Weg. Mit Berechnungen des Herstellers kann es trotzdem gehen, dann erst fragen.
  while (results?.every((x) => x.r || x.st.model.calcs?.length)) {
    const groups = Map.groupBy(results.map(({ st, r }) => ({ st, sections: r ? sectionsOf(r) : [t('Was sich dadurch ändert, lässt sich hier nicht vorhersagen.')] })), (x) => JSON.stringify(x.sections));
    const content = [...groups.values()].flatMap((g) => [...(several ? [t('Bei {names}:', { names: g.map((x) => nameOf(x.st)).join(', ') })] : []), ...g[0].sections]);
    for (const { st, r } of results) if (r?.links.length) content.push({ head: several ? t('Diese Verknüpfungen fallen weg bei {name}:', { name: nameOf(st) }) : t('Diese Verknüpfungen fallen weg:'), items: describe(st, r.links).map((k) => `${k.ko}  →  ${k.gas.join(', ')}`) });
    if (states[0].model.calcs?.length) content.push(t('Berechnungen des Herstellers laufen erst beim Setzen und können weitere Werte ändern.'));
    const label = field.options?.find((o) => o.value === value)?.label ?? value;
    const ok = await confirm(t('„{name}“ auf „{value}“ setzen?', { name: switchName(states[0].model, states[0].values, ref), value: label }), { title: t('Versteckte Einstellungen'), kind: 'warning', icon: 'alert-outline', buttons: YES_NO_SAFE(), content: blocks(content) });
    if (!ok) return;
    const now = look();
    const settled = now && same(now, results);
    results = now;
    if (settled) break;
  }
  if (!results) { await say(t('Das Gerät hat sich inzwischen geändert, es wurde nichts gesetzt.'), { title: t('Versteckte Einstellungen'), kind: 'warning' }); return; }
  // Was die Vorschau nannte, fragt der Weg der Parameterseite nicht noch einmal
  await set(states, ref, value, new Map(results.map(({ st, r }) => [st, new Set(r?.links.map((k) => k.com))])));
}
