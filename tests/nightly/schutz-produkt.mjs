// Das Testgerät der Suite, ergänzt um einen erfundenen Sicherheitsmodus: ein Objekt zum Einschalten, eins für den Text, eins für den Status.
import { erweitert } from './schalter-produkt.mjs';

const APP = 'M-00FA_A-AFC9-11-AFC9';
const id = (rest) => `${APP}_${rest}`;
const param = (nr) => id(`P-${nr}_R-1`);
export const P = { ein: param(9101), textAus: param(9102), passwort: param(9103), status: param(9104) };
export const KO = { ein: 'O-951', text: 'O-952', status: 'O-953' };
export const PASSWORT = 'Erfunden-Text!';
export const MODUL = {
  app: 'M-00FA_A-AFC9',
  on: { com: KO.ein, size: '1 Bit', enabled: 'P-9101_R-1' },
  off: { com: KO.text, size: '14 Bytes', enabled: 'P-9102_R-1', password: 'P-9103_R-1' },
  status: { com: KO.status, size: '1 Bit', enabled: 'P-9104_R-1' },
};
const speicher = (offset) => `<Memory CodeSegment="${id('RS-04-00000')}" Offset="${offset}" BitOffset="0" />`;
const wahl = `<ParameterType Id="${id('PT-Schutz')}" Name="Schutz"><TypeRestriction Base="Value" SizeInBit="8"><Enumeration Text="nicht aktiv" Value="0" Id="${id('PT-Schutz_EN-0')}" /><Enumeration Text="aktiv" Value="1" Id="${id('PT-Schutz_EN-1')}" /></TypeRestriction></ParameterType>`;
// Länger als ein Telegramm fasst, damit die Prüfung der Länge etwas zu prüfen hat
const text = `<ParameterType Id="${id('PT-SchutzText')}" Name="SchutzText"><TypeText SizeInBit="128" /></ParameterType>`;
const parameter = (nr, name, type, offset, wert) => `<Parameter Id="${id(`P-${nr}`)}" Name="${name}" ParameterType="${id(type)}" Text="${name}" Value="${wert}">${speicher(offset)}</Parameter>`;
const objekt = (ko, funktion, size, flags) => `<ComObject Id="${id(ko)}" Name="Sicherheitsmodus" Text="Sicherheitsmodus" Number="${ko.slice(2)}" FunctionText="${funktion}" ObjectSize="${size}" ReadFlag="${flags.includes('R') ? 'Enabled' : 'Disabled'}" WriteFlag="${flags.includes('W') ? 'Enabled' : 'Disabled'}" CommunicationFlag="Enabled" TransmitFlag="${flags.includes('T') ? 'Enabled' : 'Disabled'}" UpdateFlag="Disabled" ReadOnInitFlag="Disabled" />`;
const zeigt = (ref, inhalt) => `<ParameterRefRef RefId="${ref}" /><choose ParamRefId="${ref}"><when test="1">${inhalt}</when></choose>`;
const ko = (x) => `<ComObjectRefRef RefId="${id(`${x}_R-1`)}" />`;

export const mitSchutz = () => erweitert({
  '</ParameterTypes>': wahl + text,
  // „Befehl“ klingt mit Absicht nicht nach Passwort: Gesperrt sein muss es trotzdem
  '</Parameters>': parameter(9101, 'Einschalten mit 1 Bit', 'PT-Schutz', 466, 1) + parameter(9102, 'Ausschalten mit Text', 'PT-Schutz', 467, 1) + parameter(9103, 'Befehl', 'PT-SchutzText', 470, '') + parameter(9104, 'Status', 'PT-Schutz', 468, 1),
  '</ParameterRefs>': [9101, 9102, 9103, 9104].map((nr) => `<ParameterRef Id="${param(nr)}" RefId="${id(`P-${nr}`)}" />`).join(''),
  '</ComObjectTable>': objekt(KO.ein, 'Aktivieren', '1 Bit', 'W') + objekt(KO.text, 'Befehl', '14 Bytes', 'W') + objekt(KO.status, 'Status', '1 Bit', 'RT'),
  '</ComObjectRefs>': Object.values(KO).map((x) => `<ComObjectRef Id="${id(`${x}_R-1`)}" RefId="${id(x)}" />`).join(''),
  '</Dynamic>': `<Channel Id="${id('CH-901')}" Number="901" Name="Schutz" Text="Schutz"><ParameterBlock Id="${id('PB-901')}" Name="Schutz" Text="Schutz">${zeigt(P.ein, ko(KO.ein))}${zeigt(P.textAus, `<ParameterRefRef RefId="${P.passwort}" />${ko(KO.text)}`)}${zeigt(P.status, ko(KO.status))}</ParameterBlock></Channel>`,
});
