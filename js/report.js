/**
 * Estimate report: every dimension, the optical flux of every design, the
 * thermal results of every holder and cooling, and the acquisition PC
 * requirements, as one PDF and one Excel workbook. No dependencies: a small
 * PDF 1.4 writer (standard Helvetica fonts, WinAnsi text, JPEG snapshots)
 * and a small XLSX writer (stored zip). Every value is an estimate.
 */
export const DISCLAIMER = 'ESTIMATES ONLY - not final or verified values. Every number comes from simulation (Monte Carlo ray tracing, ' +
  '2D finite-volume heat conduction) and from the parametric 3D model. Confirm against the final CAD, the component datasheets and measurements on the built instrument before use.';

/** Date and time on the clock of the reader, 2026-12-23 10:08. */
const clock = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16).replace('T', ' '); };

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */
const WIN = {'−': 0x2D, '•': 0x95, '°': 0xB0, 'µ': 0xB5, '×': 0xD7, '±': 0xB1, '²': 0xB2, '³': 0xB3, '·': 0xB7, '–': 0x96, '—': 0x97, '’': 0x92, '‘': 0x91,
  '“': 0x93, '”': 0x94, 'é': 0xE9, 'è': 0xE8, 'à': 0xE0, 'ç': 0xE7, 'ü': 0xFC, 'ö': 0xF6, 'ä': 0xE4, 'É': 0xC9, '€': 0x80, 'Ø': 0xD8, 'ø': 0xF8};
const ASCII = {'→': '->', '←': '<-', 'Δ': 'd', '≥': '>=', '≤': '<=', '≈': '~', '…': '...', '◂': '<', '↗': '', '⟲': '', '✕': 'x', 'η': 'eta', 'θ': 'theta', ' ': ' '};
function winAnsi(text) {
  let out = '';
  for (const ch of String(text)) {
    if (ASCII[ch] !== undefined) { out += ASCII[ch]; continue; }
    const c = ch.charCodeAt(0);
    if (c < 128) out += ch;
    else if (WIN[ch]) out += String.fromCharCode(WIN[ch]);
    else out += '?';
  }
  return out;
}
const pdfStr = t => '(' + winAnsi(t).replace(/[\\()]/g, m => '\\' + m).replace(/[\x80-\xff]/g, m => '\\' + m.charCodeAt(0).toString(8).padStart(3, '0')) + ')';
// Approximate Helvetica advance widths (per 1000 em) for wrapping.
const narrow = 'iljtfI.,;:!|\'"()[] ', wide = 'mwMW@%';
function textWidth(t, size, bold = false) {
  let w = 0;
  for (const ch of winAnsi(t)) w += narrow.includes(ch) ? 290 : wide.includes(ch) ? 860 : /[A-Z0-9]/.test(ch) ? 640 : 540;
  return w * size / 1000 * (bold ? 1.06 : 1);
}
function wrap(t, size, width, bold) {
  const words = String(t).split(/\s+/), lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? cur + ' ' + w : w;
    if (textWidth(next, size, bold) > width && cur) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

/* ------------------------------------------------------------------ */
/* PDF                                                                 */
/* ------------------------------------------------------------------ */
function dataURLBytes(url) {
  const b = atob(url.split(',')[1]);
  const a = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
  return a;
}
function jpegSize(bytes) {
  for (let i = 2; i < bytes.length - 9;) {
    if (bytes[i] !== 0xFF) { i++; continue; }
    const m = bytes[i + 1], len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (m >= 0xC0 && m <= 0xC3) return {h: (bytes[i + 5] << 8) | bytes[i + 6], w: (bytes[i + 7] << 8) | bytes[i + 8]};
    i += 2 + len;
  }
  return {w: 1, h: 1};
}

class PdfDoc {
  constructor(title = 'KinoCam 3D roadmap - estimate report') {
    this.title = title;
    this.W = 595.28; this.H = 841.89; this.M = 42;
    this.pages = []; this.images = [];
    this.newPage();
  }
  newPage() {
    this.ops = [];
    this.pages.push(this.ops);
    this.y = this.H - this.M;
    // Footer: the estimate notice on every page.
    this.raw(`BT /F1 7 Tf 0.45 g ${this.M} 24 Td ${pdfStr('KinoCam · calculated values, not measured · page ' + this.pages.length)} Tj ET`);
  }
  raw(s) { this.ops.push(s); }
  need(h) { if (this.y - h < this.M + 12) this.newPage(); }
  text(t, {size = 9.5, bold = false, color = '0 g', indent = 0, gap = 2} = {}) {
    const lines = wrap(t, size, this.W - 2 * this.M - indent, bold);
    for (const l of lines) {
      this.need(size + gap);
      this.y -= size + gap;
      this.raw(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} ${this.M + indent} ${this.y.toFixed(2)} Td ${pdfStr(l)} Tj ET`);
    }
    this.y -= 4;      // clear the descenders before the next block
  }
  /** keep: room for the first rows below, so that no heading stands alone at the end of a page. */
  heading(t, size = 13, keep = 84) {
    this.need(size + 18 + keep);
    this.y -= 8;
    this.text(t, {size, bold: true, color: '0.12 0.13 0.16 rg'});
    this.raw(`0.86 0.28 0.13 RG 1 w ${this.M} ${(this.y - 3).toFixed(2)} m ${this.W - this.M} ${(this.y - 3).toFixed(2)} l S`);
    this.y -= 6;
  }
  box(t) {
    const lines = wrap(t, 8.6, this.W - 2 * this.M - 16, true), h = lines.length * 11 + 10;
    this.need(h + 6);
    this.raw(`1 0.95 0.9 rg 0.86 0.28 0.13 RG 0.8 w ${this.M} ${(this.y - h).toFixed(2)} ${this.W - 2 * this.M} ${h} re B`);
    let y = this.y - 13;
    for (const l of lines) { this.raw(`BT /F2 8.6 Tf 0.5 0.12 0.04 rg ${this.M + 8} ${y.toFixed(2)} Td ${pdfStr(l)} Tj ET`); y -= 11; }
    this.y -= h + 8;
  }
  table(head, rows, widths, {size = 7.6} = {}) {
    const total = widths.reduce((a, b) => a + b, 0), scale = (this.W - 2 * this.M) / total, ws = widths.map(w => w * scale);
    const drawRow = (cells, bold, shade) => {
      const wrapped = cells.map((c, i) => wrap(c ?? '', size, ws[i] - 6, bold));
      const h = Math.max(...wrapped.map(l => l.length)) * (size + 2) + 4;
      if (this.y - h < this.M + 12) { this.newPage(); if (!bold) drawRow(head, true, true); }
      if (shade) this.raw(`0.93 0.94 0.96 rg ${this.M} ${(this.y - h).toFixed(2)} ${this.W - 2 * this.M} ${h.toFixed(2)} re f`);
      let x = this.M;
      wrapped.forEach((lines, i) => {
        let y = this.y - size - 1.5;
        for (const l of lines) { this.raw(`BT /${bold ? 'F2' : 'F1'} ${size} Tf 0.1 g ${(x + 3).toFixed(2)} ${y.toFixed(2)} Td ${pdfStr(l)} Tj ET`); y -= size + 2; }
        x += ws[i];
      });
      this.raw(`0.82 G 0.3 w ${this.M} ${(this.y - h).toFixed(2)} m ${this.W - this.M} ${(this.y - h).toFixed(2)} l S`);
      this.y -= h;
    };
    drawRow(head, true, true);
    rows.forEach(r => drawRow(r.map(String), false, false));
    this.y -= 6;
  }
  image(dataURL, caption, maxH = 250) {
    if (!dataURL) return;
    const bytes = dataURLBytes(dataURL), {w, h} = jpegSize(bytes);
    const W = this.W - 2 * this.M, H = Math.min(maxH, W * h / w), Wd = H * w / h;
    this.need(H + 22);
    const name = 'Im' + this.images.length;
    this.images.push({name, bytes, w, h});
    this.y -= H;
    this.raw(`q ${Wd.toFixed(2)} 0 0 ${H.toFixed(2)} ${(this.M + (W - Wd) / 2).toFixed(2)} ${this.y.toFixed(2)} cm /${name} Do Q`);
    if (caption) this.text(caption, {size: 7.6, color: '0.4 g'});
    this.y -= 4;
  }
  build() {
    const enc = new TextEncoder(), chunks = [], offsets = [];
    let length = 0;
    const push = b => { const u = typeof b === 'string' ? latin1(b) : b; chunks.push(u); length += u.length; };
    const latin1 = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
    const objs = [];
    const add = body => { objs.push(body); return objs.length; };
    const font1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const font2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const imgIds = this.images.map(im => add({stream: im.bytes, dict: `<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>`}));
    const xobj = this.images.map((im, i) => `/${im.name} ${imgIds[i]} 0 R`).join(' ');
    const pagesId = objs.length + 1 + this.pages.length * 2 + 0;
    const pageIds = [];
    for (const ops of this.pages) {
      const content = ops.join('\n');
      const cid = add({stream: latin1(content), dict: `<< /Length ${content.length} >>`});
      pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Contents ${cid} 0 R /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >> /XObject << ${xobj} >> >> >>`));
    }
    const pid = add(`<< /Type /Pages /Kids [${pageIds.map(i => i + ' 0 R').join(' ')}] /Count ${pageIds.length} >>`);
    const cat = add(`<< /Type /Catalog /Pages ${pid} 0 R >>`);
    const info = add(`<< /Title ${pdfStr(this.title)} /Producer (KinoCam viewer) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z) >>`);
    if (pid !== pagesId) throw new Error('PDF object numbering');
    push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    objs.forEach((o, i) => {
      offsets.push(length);
      if (typeof o === 'string') push(`${i + 1} 0 obj\n${o}\nendobj\n`);
      else { push(`${i + 1} 0 obj\n${o.dict}\nstream\n`); push(o.stream); push('\nendstream\nendobj\n'); }
    });
    const xref = length;
    push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
    push(`trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF`);
    void enc;
    return new Blob(chunks, {type: 'application/pdf'});
  }
}

/* ------------------------------------------------------------------ */
/* XLSX (stored zip)                                                   */
/* ------------------------------------------------------------------ */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  const u16 = v => [v & 255, (v >>> 8) & 255], u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const [name, text] of files) {
    const data = enc.encode(text), nm = enc.encode(name), crc = crc32(data);
    const head = [...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0)];
    parts.push(new Uint8Array(head), nm, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length),
      ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), nm);
    offset += head.length + nm.length + data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  return new Blob([...parts, ...central, end], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
const xml = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c])).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const colName = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
function sheetXml(rows, widths = []) {
  const cols = widths.length ? '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>' : '';
  const body = rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => {
    const ref = colName(ci) + (ri + 1), style = r.header ? ' s="1"' : r.note ? ' s="2"' : '';
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${style}><v>${+v.toPrecision(10)}</v></c>`;
    if (v == null || v === '') return '';
    return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  }).join('') + '</row>').join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${body}</sheetData></worksheet>`;
}
export function xlsx(sheets) {
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFB4320C"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EAEE"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows, s.widths)]),
  ];
  return zip(files);
}
const header = arr => Object.assign(arr, {header: true});
const note = arr => Object.assign(arr, {note: true});

/* ------------------------------------------------------------------ */
/* Report content                                                      */
/* ------------------------------------------------------------------ */
function opticsRows(data, choice, beltMm, filterFor = null) {
  const is40 = beltMm <= 45, rows = [], w = is40 ? '40' : '50';
  for (const p of data.presets) {
    if (p.camera_view !== 'clear') continue;
    const g = p.geometry || {};
    for (const band of ['uv', 'nir']) {
      const m = band === 'nir' ? (is40 ? p.metrics_nir_40mm : p.metrics_nir_50mm) : (is40 ? p.metrics_uv_40mm : p.metrics_uv_50mm);
      if (!m) continue;
      const scale = band === 'nir' ? (choice?.scale_nir ?? 1) : (choice?.scale_uv ?? 1);
      const hs = p['height_' + band], T = band === 'uv' && filterFor ? filterFor(p.id) : null;
      const transmission = band === 'uv' && filterFor ? T : 1;
      const meanAtBelt = transmission == null ? null : m.E_mean_W_cm2 * scale * transmission;
      rows.push({meanAtBelt, design: p.short, id: p.id, band: band.toUpperCase(), P: m.P_target_W * scale, eta: m.eta, U: m.U_minmax, Emean: m.E_mean_W_cm2 * scale,
        setback: band === 'uv' ? (p.pcb_setback_mm || 0) : 0, Epeak: m.E_peak_W_cm2 * scale, lift: g.mount_lift_mm ?? 0, clearance: g.clearance_mm, camMargin: g.keepout?.min_margin_to_16mm_f4_cone_mm,
        valley: hs ? hs.valley[w] * scale : null, crest: hs ? hs.crest[w] * scale : null, T, after: T != null ? m.P_target_W * scale * T : null});
    }
  }
  return rows;
}

/** What the acquisition PC has to do at the current settings: [item, value]. */
const pcTable = (m, pc) => [
  ['Cameras', '2 × KinoCam (VIS + NIR, USB 3.0)'],
  ['Across-belt pitch', `${(m.dx_mm*1000).toFixed(2)} µm`],
  ['Scan', `${m.speed_mm_s} mm/s, ${m.exp_ms} ms, pitch ${m.step_mm.toFixed(4)} mm`],
  ['Capture rate', `${pc.fps.toFixed(1)} fps active`],
  ['Per camera link', `${pc.perCam.toFixed(0)} MB/s now, ${pc.perCamDesign.toFixed(0)} MB/s peak`],
  ['Both cameras', `${pc.total.toFixed(0)} MB/s (${(pc.total * 8 / 1000).toFixed(1)} Gb/s)`],
  ['Camera interface', `${pc.link}, one dedicated controller per camera`],
  ['Cube engine', `${pc.gflops.toFixed(1)} GFLOP/s sustained (GPU recommended)`],
  ['Cube stream out', `${pc.cube.toFixed(0)} MB/s calibrated hypercube`],
  ['VIS → NIR registration buffer', `${pc.delay.toFixed(1)} s (160 mm)`],
  ['RAM', `${Math.max(32, 2 * pc.ramMinGB)} GB (${pc.ramMinGB} GB minimum)`],
  ['Storage', `2 TB NVMe Gen4, raw ${pc.storageMBs.toFixed(0)} MB/s ≈ ${pc.recordMin.toFixed(0)} min`],
  ['Uplink to the client', `${pc.cube > 290 * .85 ? '10' : '2.5'} GbE`],
  ['Housing', 'fanless, sealed against flour dust, 0–50 °C, 24 VDC, encoder + trigger I/O'],
];

const MACHINE_NOTE = 'CALCULATED VALUES, nothing has been measured yet. Light: ray tracing of the mounted optics. Heat: 3D heat calculation in still air. ' +
  'Sizes: 3D models. Check them on the built machine before you rely on them.';
/**
 * Report of the machine as it stands in the viewer. ctx: {heads (rows of headTable), scan (rows), dims (rows), pc, metrics,
 * snapshots: [{url, caption, maxH}], notes}. Returns {pdf, xlsx}.
 */
export function buildMachineReport({heads, scan, dims, pc, metrics: m, snapshots = [], notes = []}) {
  const stamp = clock();
  const d = new PdfDoc('KinoCam machine report');
  d.text('KinoCam', {size: 20, bold: true});
  d.text(`Machine report · ${stamp}`, {size: 9.5, color: '0.35 g'});
  d.y -= 6;
  d.box(MACHINE_NOTE);
  const [first, ...others] = snapshots;
  if (first) d.image(first.url, first.caption, first.maxH || 250);
  d.heading('1. Light heads');
  d.table(['', 'UV station', 'NIR station'], heads, [34, 36, 30], {size: 8});
  for (const s of others) d.image(s.url, s.caption, s.maxH || 250);
  d.heading('2. Scan');
  d.table(['Setting', 'Value'], scan, [44, 56], {size: 8.2});
  d.heading('3. Dimensions (mm)');
  d.table(['Group', 'Dimension', 'Value', 'Unit'], dims, [30, 48, 13, 7]);
  d.heading('4. Acquisition PC');
  d.table(['Item', 'Value'], pcTable(m, pc), [30, 70]);
  d.need(Math.min(420, 40 + 24 * notes.length));
  d.heading('5. Notes');
  for (const n of notes) d.text('• ' + n, {size: 8.6, indent: 4});
  const number = v => typeof v === 'string' && /^-?[\d.]+$/.test(v) ? Number(v) : v;
  return {pdf: d.build(), xlsx: xlsx([
    {name: 'Read me', widths: [120], rows: [header(['KinoCam · machine report · ' + stamp]), note([MACHINE_NOTE]), [], ...notes.map(n => [n])]},
    {name: 'Light heads', widths: [46, 52, 46], rows: [header(['Item', 'UV station', 'NIR station']), ...heads]},
    {name: 'Scan', widths: [40, 40], rows: [header(['Setting', 'Value']), ...scan]},
    {name: 'Dimensions', widths: [34, 56, 12, 8], rows: [note(['mm. X across the belt, Y downstream, Z up from the mean flour.']), header(['Group', 'Dimension', 'Value', 'Unit']), ...dims.map(r => [r[0], r[1], number(r[2]), r[3]])]},
    {name: 'PC', widths: [34, 70], rows: [header(['Item', 'Value']), ...pcTable(m, pc)]},
  ])};
}

/**
 * Build both files. ctx: {data (optics profiles), choice, beltMm, presetId,
 * filterT, dims (rows), thermal (getReportData()), pc (pcRequirements),
 * metrics, snapshots: [{url, caption}]}.
 */
export function buildReport(ctx) {
  const stamp = clock();
  const fl = ctx.filter;      // {on, label, band} | null
  const optics = opticsRows(ctx.data, ctx.choice, ctx.beltMm, fl?.on ? ctx.filterFor : null);
  const m = ctx.metrics, pc = ctx.pc;
  const led = ctx.choice.led;
  const caseLine = `${led.model} · ${ctx.powerW} W per LED head (light and heat) · excitation filter ${fl?.on ? 'ON (' + fl.label + ')' : 'off'} · ` +
    `belt ${ctx.beltMm} mm · camera height ${m.height_mm} mm · Lab view ${(fl?.band || 'uv').toUpperCase()}`;
  /* ---------- PDF ---------- */
  const d = new PdfDoc();
  d.text('KinoCam · earlier 24-LED study', {size: 20, bold: true});
  d.text(`Kept for comparison. It does not describe the heads that are mounted now · ${stamp}`, {size: 9.5, color: '0.35 g'});
  d.text(caseLine, {size: 9, bold: true});
  d.y -= 6;
  d.box(DISCLAIMER);
  for (const s of ctx.snapshots || []) d.image(s.url, s.caption, s.maxH || 250);
  d.heading('1. Dimensions (mm)');
  d.table(['Tab', 'Group', 'Dimension', 'Value', 'Unit'], ctx.dims, [12, 22, 46, 12, 7]);
  d.heading('2. Optics and flux (UV ' + led.peak + ' nm / NIR 980 nm, in the ' + ctx.beltMm + ' × 4 mm line)');
  d.text(`Each head draws ${ctx.powerW} W across two 12-LED bars at ${ctx.powerW / 2} W each. The 24 ${led.vendor} ${led.model} LEDs emit ${ctx.choice.uv_flux_W.toFixed(2)} W UV ${led.vf ? 'at 25 °C solder' : 'at the reference efficiency'}. The NIR estimate assumes 24 LEDs at 980 nm and 42% efficiency, emitting ${ctx.choice.nir_flux_W.toFixed(2)} W. ` +
    `Mean irradiance includes any fitted filter. Input line power, efficiency, uniformity and valley / crest power (520 k rays each) refer to the unfiltered optic. ` +
    `Monte Carlo trace: ${(ctx.data.trace?.n_per_band / 1e6 || 2.08).toFixed(2)} M rays per band onto the mean flour plane; flour ${ctx.data.trace?.flour_pv_mm ?? 5} mm peak-to-valley; mirrors trimmed at ${ctx.data.trace?.required_clearance_mm ?? 3.5} mm, glass kept ≥ ${ctx.data.trace?.glass_clearance_mm ?? 7.5} mm above the mean flour.`, {size: 8.6});
  const fmt = v => v == null ? '–' : v.toFixed(2);
  d.table(['Design', 'Band', 'Raw (W)', fl?.on ? 'Filtered (W)' : 'Filter', '−2.5 / +2.5 mm (W)', 'Eff.', 'Unif.', 'E mean (W/cm²)', 'Lowest part (mm)'],
    optics.map(r => [r.design + (r.id === ctx.presetId ? ' (selected)' : ''), r.band, r.P.toFixed(2),
      fl?.on ? (r.band === 'UV' ? (r.after != null ? r.after.toFixed(2) + ' (' + (100 * r.T).toFixed(0) + ' %)' : 'not loaded') : 'none (NIR)') : 'off',
      r.valley == null ? '–' : fmt(r.valley) + ' / ' + fmt(r.crest), (100 * r.eta).toFixed(0) + ' %', (100 * r.U).toFixed(0) + ' %', fmt(r.meanAtBelt), r.clearance?.toFixed(2) ?? '–']),
    [24, 7, 9, 13, 15, 7, 7, 10, 10]);
  if (fl?.on && ctx.filterT) {
    d.text(`UV excitation uses ${fl.label} on the LED rows. Mean transmission is ${(100 * ctx.filterT.normal).toFixed(0)}% at normal incidence. ` +
      `The selected optic retains ${(100 * ctx.filterT.led).toFixed(0)}% of its unfiltered line power with the LED cover, or ${(100 * ctx.filterT.exit).toFixed(0)}% with an exit window instead. ` +
      'These estimates use the incidence angle of each sampled line ray. The NIR head has no excitation filter.', {size: 8.6});
  } else d.text('Excitation filter: not fitted in this case (the line powers above are unfiltered).', {size: 8.6});
  d.heading('3. Thermal (steady state, 2D model, 0.5 mm cells)');
  const th = ctx.thermal;
  if (th) {
    d.text(`Ambient ${th.ambientC} °C. The ${led.model} junction estimate includes the board dielectric and ${led.rth_js} K/W from solder to junction, with an 85 °C design target and a ${led.tj_max} °C UV limit. NIR uses 3.9 K/W and 130 °C as assumptions.`, {size: 8.6});
    d.table(['Head', 'Design', 'Cooling', 'Heat (W)', 'Tj (°C)', 'Holder max', 'R holder (K/W)', 'Mass (g)', 'Surface (cm²)', 'Coolant (°C)'],
      th.designs.map(r => [r.band.toUpperCase(), r.form.short, r.cooling, r.heatW.toFixed(1), r.tj.toFixed(1), r.tmax.toFixed(1), r.rSink.toFixed(2), r.mass_g.toFixed(0), r.area_cm2.toFixed(0), r.tWater ? r.tWater.toFixed(1) : '–']),
      [7, 22, 9, 8, 8, 9, 10, 8, 10, 9]);
  }
  d.heading('4. Acquisition PC (required)');
  if (pc) d.table(['Item', 'Value'], pcTable(m, pc), [30, 70]);
  // Keep the notes and the closing disclaimer together (no page holding the disclaimer alone).
  d.need(Math.min(560, 40 + 26 * (ctx.notes?.length || 0) + 90));
  d.heading('5. Notes');
  for (const n of ctx.notes || []) d.text('• ' + n, {size: 8.6, indent: 4});
  d.box(DISCLAIMER);
  const pdf = d.build();
  /* ---------- XLSX ---------- */
  const sheets = [
    {name: 'Read me', widths: [110], rows: [header(['KinoCam · earlier 24-LED study · ' + stamp]), note(['Kept for comparison. It does not describe the heads that are mounted now.']), note([DISCLAIMER]),
      [caseLine], ...(ctx.notes || []).map(n => [n])]},
    {name: 'Dimensions', widths: [14, 30, 52, 12, 8], rows: [note(['Estimates in mm, world frame (X across the belt, Y downstream, Z up from the mean flour).']), header(['Tab', 'Group', 'Dimension', 'Value', 'Unit']),
      ...ctx.dims.map(r => [r[0], r[1], r[2], Number.isFinite(parseFloat(r[3])) && !String(r[3]).includes('x') ? parseFloat(r[3]) : r[3], r[4]])]},
    {name: 'Optics flux', widths: [30, 8, 14, 12, 14, 14, 14, 10, 10, 16, 14, 14, 16, 16, 23, 16], rows: [note(['Only filtered watts and belt mean include filter loss. Other optical results use bare optics. ' + caseLine + '.']),
      header(['Design', 'Band', 'Raw line (W)', 'Filter T', 'Filtered (W)', 'Flour -2.5 mm (W)', 'Flour +2.5 mm (W)', 'Efficiency', 'Uniformity', 'Raw E (W/cm2)', 'Raw peak (W/cm2)', 'Head lift (mm)', 'Lowest part (mm)', 'Camera margin (mm)', 'Belt mean (W/cm2)', 'PCB setback (mm)']),
      ...optics.map(r => [r.design, r.band, r.P, fl?.on ? (r.T ?? (r.band === 'UV' ? 'not loaded' : 'none')) : 'off', r.after ?? '', r.valley ?? '', r.crest ?? '',
        r.eta, r.U, r.Emean, r.Epeak, r.lift, r.clearance ?? '', r.camMargin ?? '', r.meanAtBelt ?? '', r.setback]),
      ...(fl?.on && ctx.filterT ? [[], header(['Excitation filter fitted: ' + fl.label + ' (selected optic)', '', 'Transmission']), ['Normal incidence', '', ctx.filterT.normal], ['Cover window on the LEDs', '', ctx.filterT.led], ['Exit window', '', ctx.filterT.exit]]
        : [[], ['Excitation filter: not fitted']])]},
    {name: 'Thermal', widths: [8, 30, 10, 10, 10, 12, 14, 14, 10, 14, 14], rows: [note(['Steady-state estimates, 2D model, ambient ' + (th?.ambientC ?? 25) + ' °C.']),
      header(['Head', 'Design', 'Cooling', 'Heat (W)', 'Tj (°C)', 'Holder max (°C)', 'R holder (K/W)', 'R junction-air', 'Mass (g)', 'Surface (cm2)', 'Coolant (°C)']),
      ...(th?.designs || []).map(r => [r.band.toUpperCase(), r.form.short, r.cooling, r.heatW, r.tj, r.tmax, r.rSink, r.rJA, r.mass_g, r.area_cm2, r.tWater ?? ''])]},
    {name: 'PC', widths: [34, 60], rows: [note(['Estimated requirements for 2 cameras and live cubes.']), header(['Item', 'Value']),
      ...(pc ? [['Capture (fps)', pc.fps], ['USB 3.0 ports', 2]] : []),
      ['Belt speed (mm/s)',m.speed_mm_s],['Exposure (ms)',m.exp_ms],
      ['Across-belt pitch (µm)',1000*m.dx_mm],['Line pitch (mm)',m.step_mm],['Motion (mm)',m.dy_mm],
      ['Field of view (mm)',m.fov_x_mm],['Footprint (mm)',m.dy_eff_mm],['Unscanned (mm)',m.unsampled_mm],
      ...(pc ? [['Per camera link (MB/s, now)', pc.perCam], ['Per camera link (MB/s, peak)', pc.perCamDesign], ['Both cameras (MB/s)', pc.total],
        ['Camera interface', pc.link], ['Cube engine (GFLOP/s)', pc.gflops], ['Cube stream out (MB/s)', pc.cube],
        ['VIS-NIR buffer (s)', pc.delay], ['RAM minimum (GB)', pc.ramMinGB], ['Raw recording on 2 TB (min)', pc.recordMin]] : [])]},
  ];
  return {pdf, xlsx: xlsx(sheets)};
}

export const ROUGH_NOTE = 'LAYOUT DIMENSIONS of the machine as it stands in the viewer, measured on the 3D models of the mounted heads. Nothing has been built or ' +
  'measured yet. Sizes and upper heights are rounded UP to the next 5 mm, lower heights DOWN, so the envelope only grows. Leave margin for cables, tolerances and service.';
const up5 = v => Math.ceil(Math.round(v * 100) / 500 - 1e-9) * 5;   // ignores float noise (160.0000001 stays 160)
const dn5 = v => Math.floor(Math.round(v * 100) / 500 + 1e-9) * 5;  // lower bounds go down: the envelope only grows

/**
 * Dimensions-only report: envelopes of the cameras, the mounted light heads, one station and both stations.
 * rows: [{part, x, y, z, zFrom, zTo, note}] in mm (exact; rounded here).
 */
export function buildDimsReport({rows, snapshots = [], notes = [], heightMm}) {
  const stamp = clock();
  const fmtR = (v, r) => v == null ? '–' : String(r?.exact ? Math.round(v) : up5(v));
  const zr = r => r.zFrom == null ? '–' : `${dn5(r.zFrom)} → ${up5(r.zTo)}`;
  const d = new PdfDoc('KinoCam dimensions');
  d.text('KinoCam · dimensions', {size: 20, bold: true});
  d.text(`For the enclosure layout · ${stamp} · camera height ${heightMm} mm (range 200–400 mm)`, {size: 9.5, color: '0.35 g'});
  d.y -= 6;
  d.box(ROUGH_NOTE);
  d.text('Axes: X along the imaged line (across the belt), Y along the belt, Z up from the mean flour surface. Values in mm, rounded up to 5 mm.', {size: 8.6});
  d.table(['Part', 'X', 'Y', 'Z', 'Z above flour', 'Basis'], rows.map(r => [r.part, fmtR(r.x, r), fmtR(r.y, r), fmtR(r.z, r), zr(r), r.note || '']), [30, 7, 7, 7, 13, 36]);
  for (const sh of snapshots) d.image(sh.url, sh.caption, sh.maxH || 220);
  if (notes.length) { d.heading('Notes'); for (const n of notes) d.text('• ' + n, {size: 8.6, indent: 4}); }
  const pdf = d.build();
  const sheet = {name: 'Dimensions', widths: [40, 10, 10, 10, 14, 14, 70], rows: [
    header(['KinoCam · dimensions · ' + stamp]), note([ROUGH_NOTE]),
    ['Axes: X along the line, Y along the belt, Z up from the mean flour. mm, rounded up to 5 mm. Camera height ' + heightMm + ' mm.'], [],
    header(['Part', 'X (mm)', 'Y (mm)', 'Z (mm)', 'Z from (mm)', 'Z to (mm)', 'Basis']),
    ...rows.map(r => [r.part, ...['x', 'y', 'z'].map(k => r[k] == null ? '' : r.exact ? Math.round(r[k]) : up5(r[k])),
      r.zFrom == null ? '' : dn5(r.zFrom), r.zTo == null ? '' : up5(r.zTo), r.note || '']),
    [], ...notes.map(n => [n]),
  ]};
  return {pdf, xlsx: xlsx([sheet])};
}

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
