// Das Testgerät der Suite, ergänzt um erfundene Parameter ohne Zugriff: einen Schalter, der ein Objekt und eine Einstellung freigibt, und einen mit geheim klingendem Namen.
import fs from 'node:fs';
import AdmZip from 'adm-zip';

const APP = 'M-00FA_A-AFC9-11-AFC9';
const id = (rest) => `${APP}_${rest}`;
export const SCHALTER = id('P-9001_R-1');
export const GEHEIM = id('P-9002_R-1');
export const ZEIT = id('P-9003_R-1');
export const OBJEKT = 'O-946';
// Hier steht der Schalter im Speicher des Geräts, hinter allem, was das Testgerät sonst belegt
export const STELLE = 486;

const speicher = (offset) => `<Memory CodeSegment="${id('RS-04-00000')}" Offset="${offset}" BitOffset="0" />`;
const parameter = (nr, text, offset, wert, mehr = '') => `<Parameter Id="${id(`P-${nr}`)}" Name="${text}" ParameterType="${id(nr === 9003 ? 'PT-Byte' : 'PT-Schalter')}" Text="${text}" Value="${wert}"${mehr}>${speicher(offset)}</Parameter>`;
const auswahl = `<ParameterType Id="${id('PT-Schalter')}" Name="Schalter"><TypeRestriction Base="Value" SizeInBit="8"><Enumeration Text="Aus" Value="0" Id="${id('PT-Schalter_EN-0')}" /><Enumeration Text="An" Value="1" Id="${id('PT-Schalter_EN-1')}" /></TypeRestriction></ParameterType>`;
const wenn = (ref, inhalt) => `<ParameterRefRef RefId="${ref}" /><choose ParamRefId="${ref}"><when test="1">${inhalt}</when></choose>`;
const EINFUEGEN = {
  '</ParameterTypes>': auswahl,
  '</Parameters>': parameter(9001, 'Werksdiagnose', STELLE, 0, ' Access="None"') + parameter(9002, 'Zugangscode aktiv', STELLE + 1, 0, ' Access="None"') + parameter(9003, 'Diagnosezeit', STELLE + 2, 10),
  '</ParameterRefs>': [9001, 9002, 9003].map((nr) => `<ParameterRef Id="${id(`P-${nr}_R-1`)}" RefId="${id(`P-${nr}`)}" />`).join(''),
  '</ComObjectTable>': `<ComObject Id="${id(OBJEKT)}" Name="Diagnose" Text="Diagnose" Number="946" FunctionText="Status" ObjectSize="1 Bit" ReadFlag="Enabled" WriteFlag="Disabled" CommunicationFlag="Enabled" TransmitFlag="Enabled" UpdateFlag="Disabled" ReadOnInitFlag="Disabled" DatapointType="DPST-1-1" Priority="Low" />`,
  '</ComObjectRefs>': `<ComObjectRef Id="${id(`${OBJEKT}_R-1`)}" RefId="${id(OBJEKT)}" />`,
  '</Dynamic>': `<Channel Id="${id('CH-900')}" Number="900" Name="Diagnose" Text="Diagnose"><ParameterBlock Id="${id('PB-900')}" Name="Diagnose" Text="Diagnose">${wenn(SCHALTER, `<ParameterRefRef RefId="${ZEIT}" /><ComObjectRefRef RefId="${id(`${OBJEKT}_R-1`)}" />`)}${wenn(GEHEIM, `<ParameterRefRef RefId="${ZEIT}" />`)}</ParameterBlock></Channel>`,
};

export const mitSchalter = () => erweitert(EINFUEGEN);

export function erweitert(einfuegen) {
  const zip = new AdmZip(fs.readFileSync('src/virtual/products/testdevice-07b0-prd-v11.knxprod'));
  const datei = `M-00FA/${APP}.xml`;
  let xml = zip.readAsText(datei).replaceAll('Size="486"', 'Size="496"');
  for (const [ende, neu] of Object.entries(einfuegen)) {
    if (xml.split(ende).length !== 2) throw new Error(`Testprodukt: ${ende} steht nicht genau einmal da`);
    xml = xml.replace(ende, () => neu + ende);
  }
  zip.updateFile(datei, Buffer.from(xml));
  return zip.toBuffer();
}
