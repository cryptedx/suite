import { N_ } from './i18n.js';

/** Meldung, wenn die App aus Vorsicht nicht ungesichert verbindet. Sie nennt den Ausweg. */
export const SECURE_ERROR_TEXT = {
  secureExpected: N_('Für diese Schnittstelle ist ein Zugang bekannt, sie nimmt aber keine gesicherte Verbindung an. Ungesichert verbindet sich die App nicht von selbst. Wurde die Schnittstelle zurückgesetzt: Einstellungen, Verbindungen, Eigene Tunnel, Protokoll UDP wählen.'),
};
