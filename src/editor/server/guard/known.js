// Sicherheitsmodule, deren Schutz die App schalten kann: Hersteller und Nummer der Applikation, dazu Objekte und Parameter.
// Eine Fassung, deren Objekte anders belegt sind, gilt als unbekannt statt geraten.
export const KNOWN = [{
  app: 'M-0083_A-0050',
  on: { com: 'O-227', size: '1 Bit', enabled: 'P-20_R-20' },
  off: { com: 'O-229', size: '14 Bytes', enabled: 'P-24_R-24', password: 'P-25_R-25' },
  status: { com: 'O-230', size: '1 Bit', enabled: 'P-29_R-29' },
  passwords: ['P-25', 'P-28'], // Ausschalten und Quittieren
}];

export const isGuardPassword = (ref) => KNOWN.some((k) => ref.startsWith(`${k.app}-`) && k.passwords.includes(ref.split('_')[2]));
