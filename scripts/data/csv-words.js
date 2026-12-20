/*
 * PC helper for expanding built-in word datasets using Microsoft Excel / Google Sheets CSV.
 * Usage:
 *   node scripts/data/csv-words.js template [out.csv]
 *   node scripts/data/csv-words.js export <categoryId> [out.csv]
 *   node scripts/data/csv-words.js check <file.csv>
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const CAT_DIR = path.join(ROOT, 'src', 'data', 'words', 'categories');
const BOM = '\uFEFF';

function esc(v) {
  const raw = String(v ?? '');
  const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function normKey(s) {
  return String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function parseCsv(text) {
  const src = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        q = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field.length === 0) q = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (src[i + 1] === '\n') i++;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (q) throw new Error('Unclosed quote in CSV file.');
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

const [, , cmd, arg1, arg2] = process.argv;

if (cmd === 'template') {
  const out = path.resolve(arg1 || path.join(__dirname, 'words-template.csv'));
  const lines = [
    'Category,Word,Difficulty,Related1,Related2',
    'food,Masala Dosa,easy,Idli,Uttapam',
    'food,Filter Coffee,easy,Tea,Cold Coffee',
  ];
  fs.writeFileSync(out, `${BOM}${lines.join('\r\n')}\r\n`, 'utf8');
  console.log('Wrote Excel CSV template:', out);
} else if (cmd === 'export') {
  if (!arg1) {
    console.error('Usage: node scripts/data/csv-words.js export <categoryId> [out.csv]');
    process.exit(1);
  }
  const tsPath = path.join(CAT_DIR, `${arg1}.ts`);
  if (!fs.existsSync(tsPath)) {
    console.error('Category file not found:', tsPath);
    process.exit(1);
  }
  const src = fs.readFileSync(tsPath, 'utf8');
  const lines = ['Category,Word,Difficulty,Related1,Related2'];
  const re = /word:\s*'((?:\\'|[^'])*)'\s*,\s*difficulty:\s*'(\w+)'\s*,\s*related:\s*\[([^\]]*)\]/g;
  let m;
  let count = 0;
  while ((m = re.exec(src))) {
    const word = m[1].replace(/\\'/g, "'");
    const diff = m[2];
    const rels = [...m[3].matchAll(/'((?:\\'|[^'])*)'/g)].map((x) => x[1].replace(/\\'/g, "'"));
    lines.push([arg1, word, diff, rels[0] || '', rels[1] || ''].map(esc).join(','));
    count++;
  }
  const out = path.resolve(arg2 || path.join(__dirname, `${arg1}.csv`));
  fs.writeFileSync(out, `${BOM}${lines.join('\r\n')}\r\n`, 'utf8');
  console.log(`Exported ${count} words from ${arg1} -> ${out}`);
} else if (cmd === 'check') {
  if (!arg1 || !fs.existsSync(arg1)) {
    console.error('Usage: node scripts/data/csv-words.js check <file.csv>');
    process.exit(1);
  }
  const rows = parseCsv(fs.readFileSync(arg1, 'utf8'));
  if (rows.length < 2) {
    console.error('CSV must have a header row and at least 1 data row.');
    process.exit(1);
  }
  const hdr = rows[0].map((c) => c.trim().toLowerCase());
  const idx = {
    category: hdr.indexOf('category'),
    word: hdr.indexOf('word'),
    difficulty: hdr.indexOf('difficulty'),
    related1: hdr.indexOf('related1'),
    related2: hdr.indexOf('related2'),
  };
  if (idx.category < 0 || idx.word < 0) {
    console.error('Missing required columns: Category, Word');
    process.exit(1);
  }
  const seen = new Set();
  const errors = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    const cat = (r[idx.category] || '').trim();
    const word = (r[idx.word] || '').trim();
    const diff = idx.difficulty >= 0 ? (r[idx.difficulty] || '').trim().toLowerCase() : 'medium';
    const rel1 = idx.related1 >= 0 ? (r[idx.related1] || '').trim() : '';
    const rel2 = idx.related2 >= 0 ? (r[idx.related2] || '').trim() : '';
    if (!cat) errors.push(`Line ${line}: empty Category`);
    if (!word) errors.push(`Line ${line}: empty Word`);
    if (!['easy', 'medium', 'hard'].includes(diff)) errors.push(`Line ${line}: invalid Difficulty "${diff}"`);
    const key = `${normKey(cat)}::${normKey(word)}`;
    if (cat && word && seen.has(key)) errors.push(`Line ${line}: duplicate Word "${word}" in "${cat}"`);
    seen.add(key);
    const wKey = normKey(word);
    if (rel1 && normKey(rel1) === wKey) errors.push(`Line ${line}: Related1 equals Word "${word}"`);
    if (rel2 && normKey(rel2) === wKey) errors.push(`Line ${line}: Related2 equals Word "${word}"`);
    if (rel1 && rel2 && normKey(rel1) === normKey(rel2)) errors.push(`Line ${line}: duplicate Related words`);
  }
  if (errors.length > 0) {
    console.error('CSV VALIDATION FAILED:\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log(`CSV OK: ${rows.length - 1} rows valid.`);
} else {
  console.log('Usage:');
  console.log('  node scripts/data/csv-words.js template [out.csv]');
  console.log('  node scripts/data/csv-words.js export <categoryId> [out.csv]');
  console.log('  node scripts/data/csv-words.js check <file.csv>');
}
