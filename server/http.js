// Low-level request helpers shared by every route.

export const MAX_FORM_BYTES = 8192;
export const MAX_BACKUP_BYTES = 1048576;
const MAX_MULTIPART_PARTS = 16;
const HEADER_SEP = Buffer.from('\r\n\r\n');

export async function readBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function extractMultipartBoundary(contentTypeHeader) {
  if (typeof contentTypeHeader !== 'string') return null;
  const parts = contentTypeHeader.split(';');
  if (parts[0].trim().toLowerCase() !== 'multipart/form-data') return null;
  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i].trim();
    const eq = seg.indexOf('=');
    if (eq === -1) continue;
    const key = seg.slice(0, eq).trim().toLowerCase();
    if (key !== 'boundary') continue;
    let val = seg.slice(eq + 1).trim();
    if (val.startsWith('"')) {
      if (val.length < 2 || !val.endsWith('"')) return null;
      val = val.slice(1, -1);
    }
    if (!val || val.length > 70 || val.includes('\r') || val.includes('\n')) return null;
    return val;
  }
  return null;
}

function parseContentDisposition(headersText) {
  const lines = headersText.split('\r\n');
  let dispLine = null;
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    if (line.slice(0, colon).trim().toLowerCase() === 'content-disposition') {
      dispLine = line.slice(colon + 1).trim();
      break;
    }
  }
  if (!dispLine) return null;
  const firstSemi = dispLine.indexOf(';');
  if (firstSemi === -1) return null;
  if (dispLine.slice(0, firstSemi).trim().toLowerCase() !== 'form-data') return null;

  const params = new Map();
  let i = firstSemi + 1;
  while (i < dispLine.length) {
    while (i < dispLine.length && (dispLine[i] === ' ' || dispLine[i] === '\t' || dispLine[i] === ';')) {
      i++;
    }
    if (i >= dispLine.length) break;
    const eq = dispLine.indexOf('=', i);
    if (eq === -1) break;
    const key = dispLine.slice(i, eq).trim().toLowerCase();
    i = eq + 1;
    while (i < dispLine.length && (dispLine[i] === ' ' || dispLine[i] === '\t')) i++;
    let val = '';
    if (dispLine[i] === '"') {
      i++;
      while (i < dispLine.length && dispLine[i] !== '"') {
        if (dispLine[i] === '\\' && i + 1 < dispLine.length) i++;
        val += dispLine[i];
        i++;
      }
      if (dispLine[i] === '"') i++;
    } else {
      const semi = dispLine.indexOf(';', i);
      val = (semi === -1 ? dispLine.slice(i) : dispLine.slice(i, semi)).trim();
      i = semi === -1 ? dispLine.length : semi + 1;
    }
    if (key) params.set(key, val);
  }
  return params;
}

export function parseMultipartFormData(body, boundary) {
  const delim = Buffer.from(`--${boundary}`, 'latin1');
  const crlfDelim = Buffer.from(`\r\n--${boundary}`, 'latin1');
  let pos = body.indexOf(delim);
  if (pos === -1) return null;

  const fields = new Map();
  const files = new Map();
  let partCount = 0;

  while (pos !== -1) {
    pos += delim.length;
    if (pos + 2 <= body.length && body[pos] === 0x2d && body[pos + 1] === 0x2d) {
      return { fields, files };
    }
    if (pos + 2 > body.length || body[pos] !== 0x0d || body[pos + 1] !== 0x0a) {
      return null;
    }
    pos += 2;
    partCount += 1;
    if (partCount > MAX_MULTIPART_PARTS) return null;

    const headerEnd = body.indexOf(HEADER_SEP, pos);
    if (headerEnd === -1) return null;
    const earlyDelim = body.indexOf(crlfDelim, pos);
    if (earlyDelim !== -1 && earlyDelim < headerEnd) return null;
    const headersText = body.subarray(pos, headerEnd).toString('utf8');
    const contentStart = headerEnd + HEADER_SEP.length;

    const nextDelim = body.indexOf(crlfDelim, contentStart);
    if (nextDelim === -1) return null;

    const payload = body.subarray(contentStart, nextDelim);
    const disp = parseContentDisposition(headersText);
    if (!disp || !disp.has('name')) return null;

    const fieldName = disp.get('name');
    if (disp.has('filename')) {
      files.set(fieldName, { filename: disp.get('filename'), data: payload });
    } else {
      fields.set(fieldName, payload.toString('utf8'));
    }

    pos = nextDelim + 2;
  }

  return null;
}
