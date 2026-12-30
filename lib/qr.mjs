// Small dependency-free QR Code encoder used for phone-linking QR codes.
// Byte mode only, error correction level M, versions 1–15, automatic mask choice.

const ECC_M = 0;
const MODE_BYTE = 0b0100;
const MAX_VERSION = 15;

// For each version 1–15 at ECC M: [blockCount, totalCodewords, dataCodewords] groups.
const RS_BLOCKS_M = [
  [[1, 26, 16]],
  [[1, 44, 28]],
  [[1, 70, 44]],
  [[2, 50, 32]],
  [[2, 67, 43]],
  [[4, 43, 27]],
  [[4, 49, 31]],
  [[2, 60, 38], [2, 61, 39]],
  [[3, 58, 36], [2, 59, 37]],
  [[4, 69, 43], [1, 70, 44]],
  [[1, 80, 50], [4, 81, 51]],
  [[6, 58, 36], [2, 59, 37]],
  [[8, 59, 37], [1, 60, 38]],
  [[4, 64, 40], [5, 65, 41]],
  [[5, 65, 41], [5, 66, 42]],
];

const ALIGNMENT_POSITIONS = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
];

function dataCodewordsFor(version) {
  let n = 0;
  for (const [count, , data] of RS_BLOCKS_M[version - 1]) n += count * data;
  return n;
}

function appendBits(bits, value, length) {
  for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

function buildDataCodewords(bytes, version) {
  const capacityBits = dataCodewordsFor(version) * 8;
  const countBits = version <= 9 ? 8 : 16;
  const bits = [];
  appendBits(bits, MODE_BYTE, 4);
  appendBits(bits, bytes.length, countBits);
  for (const b of bytes) appendBits(bits, b, 8);
  if (bits.length > capacityBits) throw new Error('QR data does not fit the selected version.');

  const terminator = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminator; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    out.push(v);
  }
  for (let pad = 0xec; out.length < capacityBits / 8; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function rsDivisor(degree) {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = new Uint8Array(divisor.length);
  for (const b of data) {
    const factor = b ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < result.length; i++) result[i] ^= gfMul(divisor[i], factor);
  }
  return result;
}

function addEccAndInterleave(data, version) {
  const groups = RS_BLOCKS_M[version - 1];
  const blocks = [];
  let offset = 0;
  for (const [count, total, dataCount] of groups) {
    const ecCount = total - dataCount;
    for (let i = 0; i < count; i++) {
      const dat = data.slice(offset, offset + dataCount);
      offset += dataCount;
      blocks.push({ dat, ec: rsRemainder(dat, rsDivisor(ecCount)) });
    }
  }
  const maxData = Math.max(...blocks.map((b) => b.dat.length));
  const maxEc = Math.max(...blocks.map((b) => b.ec.length));
  const out = [];
  for (let i = 0; i < maxData; i++) {
    for (const b of blocks) if (i < b.dat.length) out.push(b.dat[i]);
  }
  for (let i = 0; i < maxEc; i++) {
    for (const b of blocks) if (i < b.ec.length) out.push(b.ec[i]);
  }
  return out;
}

function formatBits(mask) {
  const data = (ECC_M << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

function maskBit(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return ((((x * y) % 2) + ((x * y) % 3)) % 2) === 0;
    case 7: return ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0;
    default: return false;
  }
}

function makeBase(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => Array(size).fill(false));
  const fn = Array.from({ length: size }, () => Array(size).fill(false));

  const setFn = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = !!dark;
    fn[y][x] = true;
  };

  // Finder patterns plus one-module light separators.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const dark = dist !== 2 && dist !== 4;
        setFn(cx + dx, cy + dy, dist <= 4 ? dark : false);
      }
    }
  }

  // Timing patterns.
  for (let i = 0; i < size; i++) {
    if (!fn[6][i]) setFn(i, 6, i % 2 === 0);
    if (!fn[i][6]) setFn(6, i, i % 2 === 0);
  }

  // Alignment patterns.
  const positions = ALIGNMENT_POSITIONS[version - 1];
  const last = positions.length - 1;
  for (let i = 0; i < positions.length; i++) {
    for (let j = 0; j < positions.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      const cx = positions[j];
      const cy = positions[i];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFn(cx + dx, cy + dy, dist !== 1);
        }
      }
    }
  }

  // Reserve format information areas (values are written after masking).
  for (let i = 0; i <= 5; i++) setFn(8, i, false);
  setFn(8, 7, false);
  setFn(8, 8, false);
  setFn(7, 8, false);
  for (let i = 9; i < 15; i++) setFn(14 - i, 8, false);
  for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, false);
  for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, false);
  setFn(8, size - 8, true); // fixed dark module

  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFn(a, b, false);
      setFn(b, a, false);
    }
  }
  return { size, modules, fn, setFn };
}

function writeFormat(modules, size, mask) {
  const bits = formatBits(mask);
  const bit = (i) => ((bits >>> i) & 1) !== 0;
  const put = (x, y, dark) => { modules[y][x] = !!dark; };
  for (let i = 0; i <= 5; i++) put(8, i, bit(i));
  put(8, 7, bit(6));
  put(8, 8, bit(7));
  put(7, 8, bit(8));
  for (let i = 9; i < 15; i++) put(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) put(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) put(8, size - 15 + i, bit(i));
  put(8, size - 8, true);
}

function writeVersion(base, version) {
  if (version < 7) return;
  const { size, setFn } = base;
  const bits = versionBits(version);
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFn(a, b, dark);
    setFn(b, a, dark);
  }
}

function drawData(base, codewords) {
  const { size, modules, fn } = base;
  const total = codewords.length * 8;
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (!fn[y][x] && bitIndex < total) {
          const byte = codewords[bitIndex >>> 3];
          modules[y][x] = ((byte >>> (7 - (bitIndex & 7))) & 1) !== 0;
          bitIndex++;
        }
      }
    }
  }
}

function penalty(modules) {
  const size = modules.length;
  let score = 0;

  // Rule 1: runs of five or more same-colour modules.
  for (let y = 0; y < size; y++) {
    let runColor = modules[y][0];
    let runLen = 1;
    for (let x = 1; x < size; x++) {
      if (modules[y][x] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = modules[y][x];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let x = 0; x < size; x++) {
    let runColor = modules[0][x];
    let runLen = 1;
    for (let y = 1; y < size; y++) {
      if (modules[y][x] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = modules[y][x];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  // Rule 2: 2×2 blocks of the same colour.
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const c = modules[y][x];
      if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3;
    }
  }

  // Rule 3: finder-like 1:1:3:1:1 patterns with four light modules on one side.
  const p1 = '10111010000';
  const p2 = '00001011101';
  const check = (line) => {
    const s = line.map((b) => (b ? '1' : '0')).join('');
    for (let i = 0; i <= s.length - 11; i++) {
      const part = s.slice(i, i + 11);
      if (part === p1 || part === p2) score += 40;
    }
  };
  for (let y = 0; y < size; y++) check(modules[y]);
  for (let x = 0; x < size; x++) check(modules.map((row) => row[x]));

  // Rule 4: balance of dark and light modules.
  let dark = 0;
  for (const row of modules) for (const cell of row) if (cell) dark++;
  const total = size * size;
  score += Math.floor(Math.abs((dark * 100) / total - 50) / 5) * 10;

  return score;
}

function chooseVersion(bytes) {
  for (let version = 1; version <= MAX_VERSION; version++) {
    const countBits = version <= 9 ? 8 : 16;
    const needed = 4 + countBits + bytes.length * 8;
    if (needed <= dataCodewordsFor(version) * 8) return version;
  }
  throw new Error(`Text is too long for a QR code (maximum ${Math.floor((dataCodewordsFor(MAX_VERSION) * 8 - 20) / 8)} bytes).`);
}

/**
 * Encode text as a QR matrix. Byte mode, ECC M, versions 1–15.
 * Returns { text, version, size, mask, ecc, modules } with modules[y][x] booleans.
 */
export function encodeQr(text, { version: forcedVersion, mask: forcedMask } = {}) {
  const str = String(text ?? '');
  const bytes = new TextEncoder().encode(str);
  const version = forcedVersion || chooseVersion(bytes);
  if (version < 1 || version > MAX_VERSION) throw new Error(`QR version must be between 1 and ${MAX_VERSION}.`);
  if (forcedVersion && buildDataCodewords(bytes, version).length !== dataCodewordsFor(version)) {
    throw new Error('QR data does not fit the selected version.');
  }
  const data = buildDataCodewords(bytes, version);
  const codewords = addEccAndInterleave(data, version);

  const base = makeBase(version);
  writeVersion(base, version);
  drawData(base, codewords);

  const tryMask = (mask) => {
    const modules = base.modules.map((row) => row.slice());
    writeFormat(modules, base.size, mask);
    for (let y = 0; y < base.size; y++) {
      for (let x = 0; x < base.size; x++) {
        if (!base.fn[y][x] && maskBit(mask, x, y)) modules[y][x] = !modules[y][x];
      }
    }
    return modules;
  };

  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = null;
  if (forcedMask !== undefined) {
    if (!(forcedMask >= 0 && forcedMask <= 7)) throw new Error('QR mask must be between 0 and 7.');
    bestMask = forcedMask;
    bestModules = tryMask(forcedMask);
  } else {
    for (let mask = 0; mask < 8; mask++) {
      const modules = tryMask(mask);
      const score = penalty(modules);
      if (score < bestScore) {
        bestScore = score;
        bestMask = mask;
        bestModules = modules;
      }
    }
  }

  return {
    text: str,
    version,
    size: base.size,
    mask: bestMask,
    ecc: 'M',
    modules: bestModules,
  };
}

/** Convenience wrapper returning just the boolean matrix (modules[y][x]). */
export function qrMatrix(text, options = {}) {
  return encodeQr(text, options).modules;
}

/** Render a QR code as a self-contained SVG string with a 4-module quiet zone by default. */
export function qrSvg(text, options = {}) {
  return renderQrSvg(encodeQr(text, options), options);
}

export function renderQrSvg(qr, { margin = 4, size = 256, dark = '#000000', light = '#ffffff', title = '' } = {}) {
  const dim = qr.size + margin * 2;
  const parts = [];
  for (let y = 0; y < qr.size; y++) {
    let x = 0;
    while (x < qr.size) {
      if (!qr.modules[y][x]) {
        x++;
        continue;
      }
      let run = 1;
      while (x + run < qr.size && qr.modules[y][x + run]) run++;
      parts.push(`M${x + margin} ${y + margin}h${run}v1h-${run}z`);
      x += run;
    }
  }
  const label = title ? `<title>${escapeXml(title)}</title>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${Number(size) || 256}" height="${Number(size) || 256}" shape-rendering="crispEdges" role="img">${label}<rect width="${dim}" height="${dim}" fill="${escapeXml(light)}"/><path d="${parts.join('')}" fill="${escapeXml(dark)}"/></svg>`;
}

function escapeXml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
