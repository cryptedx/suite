// Versteckte Schalter über den MCP-Server: sehen und umstellen nur mit eigener Freigabe je Projekt, Geheimes nie. Welche es gibt, sagt hidden-switches.js.
import { StoreError } from '../store/projects.js';
import { atStandard } from '../../../shared/core/logic.js';
import { hiddenSwitches, switchName, switchTargets, switchWorks, targetName } from '../../../shared/device/hidden-switches.js';
import { paramView, refuse } from './device.js';
import { koOf, tiedToSecrets, wholeDevice } from './hidden.js';
import { textValues } from './secrets.js';
import { valueOf } from './trial.js';

const PAGE = 'Versteckte Einstellungen';
const MAX_NAMES = 8;
// Merkt am Ergebnis, dass ein Schalter dabei war
export const SWITCHED = Symbol('Versteckte Einstellung geändert');
export const notAllowed = () => new StoreError(403, 'Versteckte Einstellungen darf der MCP-Server in diesem Projekt nicht sehen oder ändern. Freigeben kann das nur der Nutzer in der App: Einstellungen > MCP-Server.', { code: 'nichtFreigegeben' });
export const isSwitch = ({ model }, ref) => hiddenSwitches(model).includes(ref);
const nameOf = ({ model, values }, ref) => switchName(model, textValues(model, values), ref);

// Vor allem anderen: Freigabe, dann Sperre. Sonst verriete die Ablehnung etwas.
export function checkAllowed({ st }, refs, allowed) { if (!allowed && [...refs].some((ref) => isSwitch(st, ref))) throw notAllowed(); }

function guard(dev, ref, allowed) {
  checkAllowed(dev, [ref], allowed);
  const whole = wholeDevice(dev);
  if (whole.secrets.has(ref)) throw refuse(`Der Parameter „${nameOf(dev.st, ref)}“ ist nicht änderbar: gesperrt.`, 'gesperrterParameter', { ref });
  if (tiedToSecrets(whole).blocks(new Set([ref]))) throw refuse('Was dabei herauskommt, hängt an einem gesperrten Feld. Das geht nur im Fenster.', 'gesperrterParameter');
}

const viewed = (st, ref) => { const p = st.model.params[ref]; return { ref, p, type: st.model.types?.[p.type], page: PAGE, name: nameOf(st, ref), readOnly: false }; };
// Für `applyParams`: auf dem Stand nach den Werten davor. `used` sammelt, welche Schalter dabei waren: Danach kann einer mit seinem Modul verschwunden sein.
export const switchOf = (dev, allowed, used = new Set()) => (st, ref) => {
  if (!isSwitch(st, ref)) return undefined;
  guard({ ...dev, st }, ref, allowed);
  used.add(ref);
  return { ...viewed(st, ref), fits: (text) => {
    if (!switchWorks(st.model, st.values, ref) && !atStandard(st.model, st.defaults, ref, text)) throw refuse(`„${nameOf(st, ref)}“ wirkt gerade nicht. Dort geht nur der Standard.`, 'nichtAenderbar', { ref });
  } };
};

// Name und Wert für Vorher und Nachher
export const switchValues = (st, refs) => hiddenSwitches(st.model).filter((ref) => refs.has(ref)).map((ref) => ({ ref, name: nameOf(st, ref), seite: PAGE, ...valueOf(st, ref) }));

export function switchViews(dev) {
  const { st } = dev;
  const list = hiddenSwitches(st.model);
  if (!list.length) return [];
  const whole = wholeDevice(dev);
  const tied = tiedToSecrets(whole);
  const text = textValues(st.model, st.values);
  const open = ({ t, ref }) => (t === 'co' ? !tied.kos.has(koOf(st.model, st.model.coms[ref])) : !whole.locked.has(ref) && !tied.unsure(ref));
  return list.map((ref) => {
    const { seite, ...view } = paramView(st, viewed(st, ref), { assigned: new Set(), locked: whole.secrets });
    if (view.gesperrt) return view;
    const namen = switchTargets(st.model, ref).filter(open).map((x) => targetName(st.model, text, x));
    return { ...view, wirkt: switchWorks(st.model, st.values, ref), steuert: { gesamt: namen.length, namen: namen.slice(0, MAX_NAMES) } };
  });
}
