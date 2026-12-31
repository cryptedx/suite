// Der Text, der den Sicherheitsmodus ausschaltet, geht offen über den Bus. Die App merkt sich davon nur Nullen.
import { CEMI_BUSMON } from '../../../shared/core/busmonitor.js';

const TEXT_BYTES = 14;
const LENGTH = TEXT_BYTES + 1;
const GROUP = 0x80;
const isValue = (apci) => { const top = (apci & 0x3ff) >> 6; return top === 1 || top === 2; };

// Wo im Rahmen ein Gruppenwert mit 14 Byte steht; checksum nur bei rohen Rahmen vom Busmonitor
function textIn(b) {
  if (b.length < 2) return null;
  const o = 2 + b[1];
  const raw = b[0] === CEMI_BUSMON;
  const short = raw && !!(b[o] & 0x80);
  const src = short ? o + 1 : o + 2;
  const [flags, length] = short ? [b[src + 4], b[src + 4] & 0x0f] : [b[o + 1], b[src + 4]];
  const tpci = src + 5;
  const data = tpci + 2;
  const end = data + TEXT_BYTES;
  if (length !== LENGTH || !(flags & GROUP) || !isValue((b[tpci] << 8) | b[tpci + 1])) return null;
  return { group: (b[src + 2] << 8) | b[src + 3], start: data, end, from: o, checksum: raw && b.length > end };
}

export function createHiddenText({ groups }) {
  const known = new Set();
  const isHidden = (group) => {
    try { for (const g of groups()) known.add(g); } catch { }
    return known.has(group);
  };
  function frame(bytes) {
    const at = textIn(bytes);
    if (!at || !isHidden(at.group)) return bytes;
    const out = Uint8Array.from(bytes).fill(0, at.start, at.end);
    if (at.checksum) out[at.end] = 0xff ^ out.subarray(at.from, at.end).reduce((a, b) => a ^ b, 0);
    return out;
  }
  function telegram(t) {
    if (t?.data?.length !== TEXT_BYTES || !isHidden(t.dst)) return t;
    return { ...t, data: Array(TEXT_BYTES).fill(0), ...(t.raw && { raw: [...frame(Uint8Array.from(t.raw))] }) };
  }
  return { frame, telegram };
}
