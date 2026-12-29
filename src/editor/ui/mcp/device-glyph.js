import { el } from '../../../shared/ui/dom.js';

// Ein passendes Bild zum Namen des Geräts, nur Schmuck. Ohne Treffer das übliche Gerätezeichen der App.
const KINDS = [
  [/dimm|led|licht|light|lamp|leuchte/i, 'lightbulb-on-outline'], [/jalou|rollo|rolll|blind|shutter|markise|raffstore/i, 'blinds'],
  [/heiz|heat|fbh|stellantrieb|raumtemp|thermo|klima/i, 'radiator'], [/präsenz|praesenz|bewegung|motion|presence/i, 'motion-sensor'],
  [/wetter|weather|wind/i, 'weather-windy'], [/taster|push|button|tast|bedien|panel|display/i, 'gesture-tap-button'],
  [/binär|binaer|binary|eingang|kontakt|input/i, 'electric-switch'], [/logik|logic|modul|server|gateway/i, 'chip'],
  [/zähler|meter|energie|strom/i, 'meter-electric-outline'], [/router|koppler|coupler|schnittstelle|interface/i, 'router-network'],
  [/schalt|aktor|switch|actuator|relais/i, 'toggle-switch-outline'],
];
export const deviceGlyph = (name) => KINDS.find(([re]) => re.test(name ?? ''))?.[1] ?? 'network-outline';

// Die Zeichen der Symbolschrift, für SVG-Text
export function createGlyphs() {
  const known = new Map();
  return (name) => {
    if (!known.has(name)) {
      const probe = el('span', `mdi mdi-${name}`, { hidden: true });
      document.body.append(probe);
      known.set(name, getComputedStyle(probe, '::before').content.replace(/["']/g, ''));
      probe.remove();
    }
    return known.get(name);
  };
}
