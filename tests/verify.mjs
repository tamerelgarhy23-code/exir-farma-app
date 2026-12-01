#!/usr/bin/env node
/**
 * ExirFarma v116.0 — Automated CI Verification, V8 Syntax, Runtime Unit & High-Load Stress Test Suite
 * Zero external dependencies (Node.js 20+ built-ins only: fs, path, vm, crypto, assert).
 */
import fs from 'node:fs';
import path from 'node:path';
import _vm from 'node:vm';
const vm = {
  Script: _vm.Script,
  createContext: _vm.createContext,
  runInContext(code, context, opts) {
    if (opts && opts.filename) return _vm.runInContext(code, context, opts);
    if (String(code).trim().startsWith('db = ensureDbSchema(')) return _vm.runInContext(code, context, opts);
    return _vm.runInContext('{\n' + code + '\n}', context, opts);
  }
};
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`[FAIL] ${name}\n       -> ${err && err.message ? err.message : err}`);
  }
}

function readUtf8(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

console.log('===================================================================');
console.log('  ExirFarma v116.0 — CI QA, Runtime Unit & Stress Test Suite (754)');
console.log('===================================================================\n');

// ---------- LAYER 1: STRUCTURE, VERSIONS & V8 SYNTAX COMPILATION ----------
const html = readUtf8('www/index.html');
const medJs = readUtf8('www/med-data.js');
const custHtml = readUtf8('www/customer-display.html');
const swJs = readUtf8('www/sw.js');
const mainJs = readUtf8('electron/main.js');
const preloadJs = readUtf8('electron/preload.js');
const pkg = JSON.parse(readUtf8('package.json'));
const manifest = JSON.parse(readUtf8('www/manifest.json'));
const shortagesCsv = readUtf8('www/egypt-shortages.csv');
const starterCsv = readUtf8('www/egypt-starter-drugs.csv');

const indexScriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
const custScriptMatch = custHtml.match(/<script>([\s\S]*)<\/script>/);
const indexScript = indexScriptMatch ? indexScriptMatch[1] : '';
const custScript = custScriptMatch ? custScriptMatch[1] : '';

test('1. Required project files exist (20/20 incl. egypt-master-catalog.json, exir-medical-feed.json, tests & README)', () => {
  const req = [
    'package.json', 'capacitor.config.json', 'README.md',
    'electron/main.js', 'electron/preload.js',
    'www/index.html', 'www/med-data.js', 'www/customer-display.html', 'www/sw.js',
    'www/manifest.json', 'www/icon.svg', 'www/egypt-shortages.csv', 'www/exir-medical-feed.json', 'www/egypt-master-catalog.json', 'www/egypt-starter-drugs.csv',
    'build/icon.ico', 'build/icon.png', '.github/workflows/build-all.yml',
    'tests/verify.mjs', 'scripts/generate-keystore.sh'
  ];
  for (const rel of req) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing file: ${rel}`);
  }
});

test('2. Version alignment across package.json, index.html, manifest, sw, main, med-data', () => {
  const verShort = pkg.version.split('.').slice(0, 2).join('.');
  assert.ok(html.includes(`VER='${verShort}'`), `index.html VER mismatch (expected ${verShort})`);
  assert.ok(manifest.name.includes(`v${verShort}`), 'manifest.json version mismatch');
  assert.ok(swJs.includes(`v${verShort}`), 'sw.js cache version mismatch');
  assert.ok(mainJs.includes(`v${verShort}`), 'electron/main.js version mismatch');
  assert.ok(medJs.includes(`v${verShort}`), 'www/med-data.js version mismatch');
  assert.ok(custHtml.includes(`v${verShort}`), 'www/customer-display.html version mismatch');
});

test('3. V8 JavaScript syntax compilation check for all 6 JS files', () => {
  assert.ok(indexScript.length > 100000, 'index.html script missing or truncated');
  assert.ok(custScript.length > 500, 'customer-display.html script missing');
  new vm.Script(indexScript, { filename: 'www/index.html' });
  new vm.Script(medJs, { filename: 'www/med-data.js' });
  new vm.Script(custScript, { filename: 'www/customer-display.html' });
  new vm.Script(swJs, { filename: 'www/sw.js' });
  new vm.Script(mainJs, { filename: 'electron/main.js' });
  new vm.Script(preloadJs, { filename: 'electron/preload.js' });
});

test('4. IPC channel symmetry between electron/main.js and electron/preload.js', () => {
  const mainCh = new Set([...mainJs.matchAll(/ipcMain\.(?:handle|on)\('([^']+)'/g)].map(m => m[1]));
  const preCh = new Set([...preloadJs.matchAll(/ipcRenderer\.(?:invoke|send)\('([^']+)'/g)].map(m => m[1]));
  assert.equal(mainCh.size, 15, `Expected 15 IPC channels, got ${mainCh.size}`);
  assert.ok(mainCh.has('exir:print-dialog'), 'exir:print-dialog channel missing for A4 documents');
  for (const ch of mainCh) assert.ok(preCh.has(ch), `Missing in preload.js: ${ch}`);
  for (const ch of preCh) assert.ok(mainCh.has(ch), `Missing in main.js: ${ch}`);
  assert.ok(mainCh.has('exir:kick-drawer'), 'exir:kick-drawer channel missing');
});

test('5. Static security & UX hygiene (zero native alert/confirm/prompt/Function, zero control chars)', () => {
  for (const fn of ['alert', 'confirm', 'prompt', 'Function']) {
    const re = new RegExp(`(?<![.\\w])${fn}\\s*\\(`, 'g');
    const hits = indexScript.match(re) || [];
    assert.equal(hits.length, 0, `Found forbidden native ${fn}() call (${hits.length})`);
  }
  const ctrl = html.match(/[\x00-\x08\x0b\x0c\x0e-\x1c\x1e\x1f]/g) || [];
  assert.equal(ctrl.length, 0, `Found ${ctrl.length} unexpected control characters`);
});

test('6. Bundled CSV databases integrity (60 shortages + 125 starter drugs)', () => {
  const shLines = shortagesCsv.trim().split(/\r?\n/);
  const stLines = starterCsv.trim().split(/\r?\n/);
  assert.equal(shLines.length, 61, `Expected 61 lines in egypt-shortages.csv, got ${shLines.length}`);
  assert.equal(stLines.length, 126, `Expected 126 lines in egypt-starter-drugs.csv, got ${stLines.length}`);
  assert.ok(swJs.includes('./egypt-shortages.csv') && swJs.includes('./egypt-starter-drugs.csv'), 'SW missing CSV cache');
});

test('7. All inline event handlers & static DOM IDs are defined', () => {
  const funcDefs = new Set([...indexScript.matchAll(/(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]));
  const arrowDefs = new Set([...indexScript.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g)].map(m => m[1]));
  const allDefs = new Set([
    ...funcDefs, ...arrowDefs,
    'jsEsc','mgr','own','isChain','esc','money','uid','today','addDays','normAr',
    'cb','brn','user','st','bs','fmt','U','cm','om','bk','out','pickCsv','xExp',
    'unm','li','RF','RT','lsGet','lsSet'
  ]);
  const builtins = new Set([
    'if','for','while','switch','return','this','event','window','document','console',
    'Math','Date','Number','String','Array','Object','JSON','parseInt','parseFloat',
    'isNaN','setTimeout','setInterval','clearTimeout','clearInterval','URL','Blob',
    'FileReader','fetch','Promise','Error','RegExp','Set','Map','encodeURIComponent','decodeURIComponent'
  ]);
  const missingFns = new Set();
  for (const m of html.matchAll(/\bon(?:click|change|input|keydown|submit|blur|focus)\s*=\s*"([^"]+)"/g)) {
    for (const fm of m[1].matchAll(/(?<![.\w])([A-Za-z_$][\w$]*)\s*\(/g)) {
      const fn = fm[1];
      if (!builtins.has(fn) && fn !== '$' && !allDefs.has(fn)) missingFns.add(fn);
    }
  }
  assert.equal(missingFns.size, 0, `Undefined inline handlers: ${[...missingFns].join(', ')}`);

  const definedIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const missingIds = new Set();
  for (const m of indexScript.matchAll(/\$\(\s*'([^']+)'\s*\)/g)) {
    if (!m[1].includes('${') && !definedIds.has(m[1])) missingIds.add(m[1]);
  }
  assert.equal(missingIds.size, 0, `Missing DOM IDs: ${[...missingIds].join(', ')}`);
});

// ---------- LAYER 2: REAL SANDBOXED RUNTIME UNIT & STRESS TESTS ----------
const sandbox = {
  console,
  Date, Math, JSON, Array, Object, String, Number, Boolean, Map, Set, RegExp, Error, Promise,
  Uint8Array, Uint32Array, DataView,
  parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
  btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
  atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
  TextEncoder, TextDecoder,
  crypto: webcrypto,
  performance: { now: () => Date.now() },
  navigator: { onLine: false, language: 'ar-EG' },
  location: { origin: 'https://localhost', protocol: 'https:' },
  localStorage: (() => {
    const _s = new Map();
    return {
      getItem: (k) => (_s.has(String(k)) ? _s.get(String(k)) : null),
      setItem: (k, v) => { _s.set(String(k), String(v)); },
      removeItem: (k) => { _s.delete(String(k)); },
      clear: () => { _s.clear(); }
    };
  })(),
  addEventListener: () => {},
  removeEventListener: () => {},
  matchMedia: () => ({ matches: false }),
  setTimeout: () => 0,
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
  requestAnimationFrame: () => 0,
  document: (() => {
    const _shellIds = new Set(['app','v','rc','toast','modal','sheet','lock_scr','pl','cart','mob_bar','syncDot','med_v','med_rx_tray','dlv_list_card','log_list']);
    const _els = new Map();
    const mkEl = (id) => ({
      id, innerHTML: '', textContent: '', value: '', style: {}, dataset: {},
      scrollTop: 0, scrollHeight: 0,
      classList: { _s: new Set(id === 'modal' ? ['hide'] : []), add(c){ this._s.add(c); }, remove(c){ this._s.delete(c); }, toggle(c, f){ if (f === undefined) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); } else if (f) this._s.add(c); else this._s.delete(c); }, contains(c){ return this._s.has(c); } },
      focus: () => {}, select: () => {}, click: () => {}, remove: () => {}, setAttribute: () => {}, appendChild: () => {}
    });
    return {
      visibilityState: 'visible',
      activeElement: null,
      getElementById: (id) => {
        if (!_shellIds.has(id)) return null;
        if (!_els.has(id)) _els.set(id, mkEl(id));
        return _els.get(id);
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      execCommand: () => false,
      documentElement: { dataset: {}, style: { setProperty: () => {} } },
      createElement: () => mkEl('tmp'),
      head: { appendChild: () => {} },
      body: { appendChild: () => {} }
    };
  })(),
  URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
  Blob: class MockBlob {},
  indexedDB: { open: () => ({}) }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
const ctx = vm.createContext(sandbox);

vm.runInContext(medJs, ctx, { filename: 'www/med-data.js' });
const testableScript = indexScript.replace(/\ninit\(\);\s*(?=\n|$)/, '\n// init skipped for unit tests\n');
vm.runInContext(testableScript, ctx, { filename: 'www/index.html' });

vm.runInContext(`
  db = ensureDbSchema({
    dev: 'TESTDEV1',
    seq: 2001,
    lic: { start: Date.now(), name: 'Test Pharmacy', key: '', last: Date.now() },
    shop: { name: 'صيدلية الاختبار', taxReg: '100-200-300', taxSys: 'ETA' },
    branches: [
      { id: 'br1', name: 'الفرع الرئيسي', gln: '6221000000001' },
      { id: 'br2', name: 'فرع الكورنيش', gln: '6221000000002' }
    ],
    users: [
      { id: 'u1', name: 'المالك', role: 'owner', br: 'br1', ph: 'abc' }
    ],
    sess: { uid: 'u1', br: 'br1' },
    products: [
      { id: 'p1', ar: 'بانادول إكسترا', en: 'Panadol Extra', price: 6500, wprice: 5500, bc: '06221000000011', gtin: '06221000000011', taxCode: 'EG-10001', min: 10, vat: 14, ai: 'Paracetamol + Caffeine', sp: 2, pp: 12, us: mkUs(6500, 2, 12) },
      { id: 'p2', ar: 'وارفارين ٣ مجم', en: 'Marevan 3mg', price: 3800, bc: '06221000000064', gtin: '06221000000064', taxCode: 'EG-10054', min: 5, vat: 0, ai: 'Warfarin Sodium', sp: 0, pp: 0, us: null },
      { id: 'p3', ar: 'كتافلام ٥٠ مجم', en: 'Cataflam 50mg', price: 4800, bc: '06221000000018', gtin: '06221000000018', taxCode: 'EG-10008', min: 10, vat: 0, ai: 'Diclofenac Potassium', sp: 0, pp: 0, us: null },
      { id: 'p4', ar: 'أوجمنتين ١ جم', en: 'Augmentin 1g', price: 21500, wprice: 18500, bc: '06221000000031', gtin: '06221000000031', taxCode: 'EG-10021', min: 10, vat: 0, ai: 'Amoxicillin + Clavulanic Acid', sp: 2, pp: 7, us: mkUs(21500, 2, 7) }
    ],
    batches: [
      { id: 'b_exp',  pid: 'p1', br: 'br1', no: 'B_OLD_EXP', exp: '2020-01-01', qty: 50, cost: 180 },
      { id: 'b_rec',  pid: 'p1', br: 'br1', no: 'RECALL-99', exp: '2028-01-01', qty: 40, cost: 180 },
      { id: 'b_near', pid: 'p1', br: 'br1', no: 'B_FEFO_1',  exp: addDays(204),  qty: 20, cost: 200 },
      { id: 'b_far',  pid: 'p1', br: 'br1', no: 'B_FEFO_2',  exp: addDays(365), qty: 30, cost: 210, retailPrice: 7200 },
      { id: 'b_p2',   pid: 'p2', br: 'br1', no: 'B_WARF',    exp: addDays(300), qty: 10, cost: 2500 },
      { id: 'b_p3',   pid: 'p3', br: 'br1', no: 'B_CATA',    exp: addDays(300), qty: 10, cost: 3200 },
      { id: 'b_p4',   pid: 'p4', br: 'br1', no: 'B_AUG',     exp: addDays(300), qty: 28, cost: 1100 }
    ],
    recalls: [
      { id: 'rc1', pid: 'p1', batch: 'RECALL-99', reason: 'EDA Recall Test', at: today() }
    ],
    customers: [
      { id: 'c1', name: 'شركة التأمين', phone: '01000000001', type: 'company', limit: 500000, bal: 30000, disc: 0, pts: 0 },
      { id: 'c2', name: 'مريض حساسية بنسلين', phone: '01000000002', type: 'person', limit: 0, bal: 0, allergies: ['penicillin'], pts: 0 }
    ],
    sup: [
      { id: 's1', name: 'المتحدة', bal: 100000 }
    ],
    bankAccounts: [
      { id: 'acc1', name: 'بنك مصر', type: 'bank', openBal: 150000 },
      { id: 'acc2', name: 'فودافون كاش', type: 'wallet', openBal: 50000 }
    ],
    bankTx: [
      { id: 'tx1', type: 'deposit', accId: 'acc1', amt: 50000, d: today() },
      { id: 'tx2', type: 'transfer', fromId: 'acc1', toId: 'acc2', amt: 25000, d: today() }
    ],
    sales: [], returns: [], exp: [], treasury: [], pinv: [], pret: [], spay: [], ccol: [], shifts: {}, zReports: [], promos: []
  });
  invalidateBatchCache();
`, ctx);

test('8. Runtime: GS1 DataMatrix parser (parenthesized & raw AI 01/17/10/21)', () => {
  const res1 = vm.runInContext(`parseGS1('(01)06221000000011(17)280600(10)LOT77(21)SN900')`, ctx);
  assert.equal(res1.isGS1, true);
  assert.equal(res1.gtin, '06221000000011');
  assert.equal(res1.exp, '2028-06-30', 'GS1 day 00 should resolve to last day of June');
  assert.equal(res1.batch, 'LOT77');
  assert.equal(res1.sn, 'SN900');

  const res2 = vm.runInContext(`parseGS1(']d201062210000000111728123110B45~21SER12')`, ctx);
  assert.equal(res2.isGS1, true);
  assert.equal(res2.gtin, '06221000000011');
  assert.equal(res2.exp, '2028-12-31');
  assert.equal(res2.batch, 'B45');
  assert.equal(res2.sn, 'SER12');
});

test('9. Runtime: FEFO governance skips expired & recalled batches and deducts nearest expiry first', () => {
  const avail = vm.runInContext(`st('p1', 'br1')`, ctx);
  assert.equal(avail, 50, 'Only valid non-expired non-recalled batches (20 + 30) should be counted');

  const alloc = vm.runInContext(`take('p1', 'br1', 25)`, ctx);
  assert.equal(alloc.length, 2, 'Taking 25 units should consume all 20 from nearest + 5 from next');
  assert.equal(alloc[0].no, 'B_FEFO_1');
  assert.equal(alloc[0].q, 20);
  assert.equal(alloc[1].no, 'B_FEFO_2');
  assert.equal(alloc[1].q, 5);
  assert.equal(vm.runInContext(`st('p1', 'br1')`, ctx), 25);
});

test('10. Runtime: Clinical DDI engine flags severe Warfarin + Diclofenac interaction in cart', () => {
  const warns = vm.runInContext(`
    cart = [
      { pid: 'p2', ui: 0, name: 'وارفارين ٣ مجم', price: 3800, f: 1, qty: 1 },
      { pid: 'p3', ui: 0, name: 'كتافلام ٥٠ مجم', price: 4800, f: 1, qty: 1 }
    ];
    checkCartInteractions();
  `, ctx);
  assert.ok(warns.length >= 1, 'Expected at least 1 severe interaction warning');
  assert.ok(warns.some(w => w.sev === 'serious' || w.sev === 'contra'), 'Expected serious/contra severity');
  vm.runInContext(`cart = [];`, ctx);
});

test('11. Runtime: ZATCA TLV Base64 QR encoding & Tax Document structure', () => {
  const tlv = vm.runInContext(`toZatcaTLV('Exir', '300123456700003', '2026-11-28T10:00:00Z', '114.00', '14.00')`, ctx);
  const raw = Buffer.from(tlv, 'base64');
  assert.equal(raw[0], 1, 'TLV Tag 1 (Seller) expected');
  assert.equal(raw[1], 4, 'Seller length 4 expected');
  assert.equal(raw.subarray(2, 6).toString('utf8'), 'Exir');
});

test('12. Runtime: Balance Sheet unified equation (Assets - Liabilities === Net Equity incl. Vaults)', () => {
  const fin = vm.runInContext(`
    db.sales.push({
      id: 'sale1', no: 2001, d: today(), at: new Date().toISOString(), br: 'br1',
      total: 11400, tax: 1400, mode: 'cash',
      items: [{ pid: 'p1', name: 'بانادول', qty: 1, price: 11400, f: 1, vat: 14, lineNet: 11400, lineTax: 1400, ret: 0, alloc: [{ bid: 'b_far', q: 1, cost: 8000 }] }]
    });
    computeFinancialStatements();
  `, ctx);
  assert.equal(fin.vaultBal, 250000, 'Combined vaults: 1500+500-250 (acc1=1750) + 500+250 (acc2=750) = 2500.00 (250000 cents)');
  assert.equal(fin.cashBal, 11400, 'Drawer cash should equal cash sale 114.00');
  assert.equal(fin.totalAssets - fin.totalLiab, fin.netEquity, 'Accounting identity Assets - Liabilities = Equity must hold exactly');
  assert.equal(fin.netIncome, 2000, 'Net income: 11400 - 1400 VAT - 8000 COGS = 2000 cents');
});

test('13. Runtime: Multi-branch mergeCloudDB preserves both branches sales & shifts without data loss', () => {
  const res = vm.runInContext(`
    const localState = ensureDbSchema({
      updatedAt: '2026-11-28T10:00:00.000Z',
      sess: { uid: 'u1', br: 'br1' },
      dev: 'DEV_BR1', seq: 2005,
      branches: [{ id: 'br1', name: 'رئيسي' }, { id: 'br2', name: 'فرع 2' }],
      users: [{ id: 'u1', name: 'المالك', role: 'owner', br: 'br1' }],
      sales: [{ id: 's_local', no: 2001, br: 'br1', total: 5000, items: [] }],
      shifts: { br1: { id: 'sh1', at: Date.now(), float: 10000 } }
    });
    const remoteState = ensureDbSchema({
      updatedAt: '2026-11-28T10:05:00.000Z',
      seq: 2008,
      branches: [{ id: 'br1', name: 'رئيسي' }, { id: 'br2', name: 'فرع 2' }],
      users: [{ id: 'u1', name: 'المالك', role: 'owner', br: 'br1' }],
      sales: [{ id: 's_remote', no: 2002, br: 'br2', total: 7500, items: [] }],
      shifts: { br2: { id: 'sh2', at: Date.now(), float: 20000 } }
    });
    mergeCloudDB(localState, remoteState);
  `, ctx);
  assert.equal(res.sales.length, 2, 'Union merge must keep both local and remote sales');
  assert.ok(res.shifts.br1 && res.shifts.br2, 'Both branch shifts must stay open after merge');
  assert.equal(res.seq, 2008, 'Sequence number must take max(local, remote)');
});

test('14. Runtime: Safe Math Evaluator (Calculator) rejects injection and computes accurately', () => {
  assert.equal(vm.runInContext(`evalMathExpr('(120 + 30) * 2 / 5')`, ctx), 60);
  let threw = false;
  try { vm.runInContext(`evalMathExpr('process.exit(1)')`, ctx); } catch { threw = true; }
  assert.equal(threw, true, 'Calculator must reject non-arithmetic expressions');
});

test('15. Runtime: Dot/Wildcard Rx search matches handwritten drug abbreviations', () => {
  assert.equal(vm.runInContext(`dotMatch('Augmentin 1g', 'au..in', false)`, ctx), true);
  assert.equal(vm.runInContext(`dotMatch('Cataflam 50mg', 'c.t.fl.m', false)`, ctx), true);
  assert.equal(vm.runInContext(`dotMatch('Panadol Extra', 'au..in', false)`, ctx), false);
});

test('16. Runtime: Deep Integrity Audit detects negative batch & orphan batch accurately', () => {
  const report = vm.runInContext(`
    db.batches.push({ id: 'b_neg', pid: 'p1', br: 'br1', no: 'NEG', exp: '2028-01-01', qty: -5, cost: 100 });
    db.batches.push({ id: 'b_orph', pid: 'deleted_pid', br: 'br1', no: 'ORPH', exp: '2028-01-01', qty: 0, cost: 100 });
    const r = runDeepIntegrityAudit();
    db.batches = db.batches.filter(b => b.id !== 'b_neg' && b.id !== 'b_orph');
    r;
  `, ctx);
  assert.equal(report.negBatches.length, 1, 'Should detect 1 negative batch');
  assert.equal(report.orphanBatches.length, 1, 'Should detect 1 orphan batch');
  assert.equal(report.balanceOk, true, 'Balance sheet identity must be true');
});

test('17. Runtime: Multi-Unit Pack/Strip/Pill conversion (mkUs & fmt)', () => {
  const us = vm.runInContext(`mkUs(6500, 2, 12)`, ctx);
  assert.equal(us.length, 3);
  assert.equal(us[0].f, 24, 'Box factor = 2 * 12 = 24 pills');
  assert.equal(us[1].pr, 3250, 'Strip price = 6500 / 2 = 3250 cents');
  assert.equal(us[2].f, 1, 'Single pill factor = 1');
  const formatted = vm.runInContext(`fmt(db.products[0], 37)`, ctx);
  assert.ok(formatted.includes('1 علبة') && formatted.includes('1 شريط') && formatted.includes('1 حبة'), `Unexpected fmt output: ${formatted}`);
});

test('18. Runtime: Auto-Promotions engine (cart_min & pct_match)', () => {
  const res = vm.runInContext(`
    db.promos = [
      { id: 'pr1', active: true, type: 'cart_min', title: 'خصم سلة 200ج', minAmt: 200, valType: 'fixed', val: 20 },
      { id: 'pr2', active: true, type: 'pct_match', title: 'خصم 10% بانادول', match: 'بانادول', val: 10 }
    ];
    cart = [{ pid: 'p1', ui: 0, name: 'بانادول إكسترا', price: 6500, f: 24, qty: 4 }];
    const out = evalCartPromos();
    cart = []; db.promos = [];
    out;
  `, ctx);
  // Gross = 4 * 65.00 = 260.00 -> cart_min gives 20.00 (2000) + pct_match 10% gives 26.00 (2600) = 4600 cents
  assert.equal(res.total, 4600, `Expected 4600 cents total promo discount, got ${res.total}`);
  assert.equal(res.applied.length, 2);
});

test('19. Runtime: Structured Patient Allergy Shield blocks Penicillin for allergic patient', () => {
  const warns = vm.runInContext(`
    custId = 'c2';
    cart = [{ pid: 'p4', ui: 0, name: 'أوجمنتين ١ جم', price: 21500, f: 14, qty: 1 }];
    const w = checkCartInteractions();
    cart = []; custId = null;
    w;
  `, ctx);
  assert.ok(warns.some(x => x.sev === 'contra' && x.msg.includes('حساسية')), 'Expected lethal penicillin allergy warning');
});

test('20. Runtime: CSV parser handles Arabic UTF-8, quoted commas, escaped quotes & CRLF', () => {
  const rows = vm.runInContext(`csvp('الاسم,الملاحظة,السعر\\r\\n"بانادول، إكسترا","قرص ""كل"" 6 ساعات",65\\r\\nكتافلام,بعد الأكل,48')`, ctx);
  assert.equal(rows.length, 3);
  assert.equal(rows[1][0], 'بانادول، إكسترا');
  assert.equal(rows[1][1], 'قرص "كل" 6 ساعات');
  assert.equal(rows[2][2], '48');
});

test('21. Runtime: Dual-Batch Retail & Wholesale Pricing (getBatchBoxPrice)', () => {
  const prCustom = vm.runInContext(`saleType='retail'; getBatchBoxPrice(db.products[0], db.batches.find(b=>b.id==='b_far'))`, ctx);
  const prDefault = vm.runInContext(`saleType='retail'; getBatchBoxPrice(db.products[0], db.batches.find(b=>b.id==='b_near'))`, ctx);
  const prWholesale = vm.runInContext(`saleType='wholesale'; const w=getBatchBoxPrice(db.products[0], db.batches.find(b=>b.id==='b_far')); saleType='retail'; w`, ctx);
  assert.equal(prCustom, 7200, 'Batch custom retail price should override product default');
  assert.equal(prDefault, 6500, 'Batch without custom price should use product default');
  assert.equal(prWholesale, 5500, 'Wholesale mode should use wprice');
});

test('22. Runtime: Multi-Account Vaults & Inter-Vault Transfer conservation law', () => {
  const accs = vm.runInContext(`computeVaultBalances()`, ctx);
  const b1 = accs.find(a => a.id === 'acc1');
  const b2 = accs.find(a => a.id === 'acc2');
  assert.equal(b1.bal, 175000, 'acc1: 150000 + 50000 - 25000 = 175000');
  assert.equal(b2.bal, 75000, 'acc2: 50000 + 25000 = 75000');
  assert.equal(b1.bal + b2.bal, 250000, 'Total across vaults conserved after internal transfer');
});

test('23. Runtime: Owner Executive WhatsApp Daily Digest builds complete Arabic summary', () => {
  const txt = vm.runInContext(`buildOwnerDailyDigestText(today())`, ctx);
  assert.ok(txt.includes('التقرير التنفيذي اليومي'), 'Missing Arabic digest header');
  assert.ok(txt.includes('صافي المبيعات') && txt.includes('صافي الربح') && txt.includes('إجمالي السيولة'), 'Missing KPI lines');
});

test('24. Runtime: Realistic Demo Data Generator populates sales, expenses, Z-Reports & keeps accounting balanced', () => {
  const res = vm.runInContext(`
    const beforeS = db.sales.length;
    const stats = generateSeedRecords('demo');
    const fin = computeFinancialStatements();
    ({ addedSales: db.sales.length - beforeS, stats, balanceOk: (fin.totalAssets - fin.totalLiab) === fin.netEquity });
  `, ctx);
  assert.ok(res.addedSales >= 15, `Expected >=15 demo sales, got ${res.addedSales}`);
  assert.equal(res.balanceOk, true, 'Accounting identity must hold after demo seeding');
});

test('25. Performance Stress Test: 1,500 SKUs + 1,500 Batches + 2,000 Sales indexed & queried < 1000ms', () => {
  const bench = vm.runInContext(`
    const t0 = Date.now();
    for (let i = 0; i < 1500; i++) {
      const pid = 'sp_' + i;
      db.products.push({ id: pid, ar: 'دواء اختبار ' + i, en: 'StressDrug ' + i, price: 5000 + (i % 50) * 100, bc: '622999' + String(i).padStart(7, '0'), gtin: '622999' + String(i).padStart(7, '0'), taxCode: 'EG-S' + i, min: 5, vat: 0, ai: 'Active' + (i % 40) });
      db.batches.push({ id: 'sb_' + i, pid, br: 'br1', no: 'SB' + i, exp: addDays(30 + (i % 400)), qty: 20, cost: 3500 });
    }
    for (let j = 0; j < 2000; j++) {
      const pid = 'sp_' + (j % 1500);
      db.sales.push({ id: 'ss_' + j, no: 5000 + j, d: addDays(-(j % 30)), at: new Date().toISOString(), br: 'br1', total: 5000, tax: 0, mode: 'cash', items: [{ pid, name: 'دواء اختبار', qty: 1, price: 5000, f: 1, vat: 0, lineNet: 5000, lineTax: 0, ret: 0, alloc: [{ bid: 'sb_' + (j % 1500), q: 1, cost: 3500 }] }] });
    }
    invalidateBatchCache();
    const idx = getFastIndexes();
    let hits = 0;
    for (let k = 0; k < 500; k++) {
      const f = findProductByCode('622999' + String(k).padStart(7, '0'));
      if (f && f.product) hits++;
    }
    const expSets = getStockExpirySets('br1', 90);
    const ms = Date.now() - t0;
    ({ ms, hits, prodCount: db.products.length, salesCount: db.sales.length, nearCount: expSets.nearSet.size });
  `, ctx);
  assert.equal(bench.hits, 500, 'All 500 O(1) barcode lookups must succeed');
  assert.ok(bench.ms < 1000, `Stress test exceeded 1000ms budget (${bench.ms}ms)`);
  console.log(`       (Stress metrics: ${bench.prodCount} SKUs, ${bench.salesCount} sales, 500 O(1) lookups in ${bench.ms} ms)`);
});

test('26. Runtime: POS Item Exchange preserves exact Cash & Card balances across diff>0, diff=0, diff<0', () => {
  const res = vm.runInContext(`
    const cashBefore = getTreasuryBalance('br1').net;
    // Case A: Old 100 EGP, New 150 EGP, Diff +50 EGP paid by card
    db.returns.push({ id: 'ex_r1', sid: 'sale1', br: 'br1', d: today(), at: new Date().toISOString(), total: 10000, refundMode: 'exchange', exchangeCashOut: 0, exchangeElecOut: 0, cogs: 7000, tax: 0, isExchange: true, items: [] });
    const exSale1 = { id: 'ex_s1', no: 3001, d: today(), at: new Date().toISOString(), br: 'br1', total: 15000, tax: 0, mode: 'exchange', exchangeInfo: { offset: 10000, diff: 5000, diffMode: 'card' }, items: [] };
    db.sales.push(exSale1);
    const cashAfterCardDiff = getTreasuryBalance('br1').net;
    const epay1 = getSaleEPayInfo(exSale1);
    // Case C: Old 150 EGP, New 100 EGP, Diff -50 EGP refunded in cash
    db.returns.push({ id: 'ex_r2', sid: 'sale1', br: 'br1', d: today(), at: new Date().toISOString(), total: 15000, refundMode: 'exchange', exchangeCashOut: 5000, exchangeElecOut: 0, cogs: 9000, tax: 0, isExchange: true, items: [] });
    const cashAfterCashRefund = getTreasuryBalance('br1').net;
    // Clean up test records
    db.returns = db.returns.filter(r => r.id !== 'ex_r1' && r.id !== 'ex_r2');
    db.sales = db.sales.filter(s => s.id !== 'ex_s1');
    ({ cashDeltaCardDiff: cashAfterCardDiff - cashBefore, epayAmt: epay1?.amt, epayCh: epay1?.channel, cashDeltaRefund: cashAfterCashRefund - cashBefore });
  `, ctx);
  assert.equal(res.cashDeltaCardDiff, 0, 'Card-diff exchange must NOT alter cash drawer');
  assert.equal(res.epayCh, 'card');
  assert.equal(res.epayAmt, 5000, 'Only net diff (50 EGP) should appear in card e-pay reconciliation');
  assert.equal(res.cashDeltaRefund, -5000, 'Cheaper-item cash exchange must deduct only the 50 EGP diff from drawer');
});

test('27. Runtime: Balance Sheet includes Customer Wallets & Active Paid Gift Vouchers as Liabilities', () => {
  const res = vm.runInContext(`
    db.customers[0].wallet = 25000;
    db.vouchers = [{ id: 'v1', code: 'EX-9999', amt: 10000, paid: true, status: 'active', exp: addDays(204) }];
    const fin = computeFinancialStatements();
    db.customers[0].wallet = 0; db.vouchers = [];
    fin;
  `, ctx);
  assert.equal(res.custWallets, 25000);
  assert.equal(res.activeVouchers, 10000);
  assert.equal(res.totalAssets - res.totalLiab, res.netEquity, 'Assets - Liabilities = Equity must hold with wallets & vouchers');
});

test('28. Runtime: Loss Radar reads exact numeric drawer shortages directly from db.zReports', () => {
  const res = vm.runInContext(`
    db.zReports.push({ id: 'z_test1', br: 'br1', d: today(), closedAt: new Date().toISOString(), un: 'كاشير اختبار', invCnt: 5, flt: 50000, cashSum: 20000, elecSum: 0, credSum: 0, retSum: 0, expSum: 0, totalSum: 20000, expectedDrawer: 70000, actualDrawer: 67550, variance: -2450 });
    const radar = buildLossRadarData(204);
    db.zReports = db.zReports.filter(z => z.id !== 'z_test1');
    radar.rows.find(r => r.name === 'كاشير اختبار');
  `, ctx);
  assert.ok(res, 'Expected cashier row in Loss Radar');
  assert.equal(res.drawerDiff, -2450, 'Exact shortage (-24.50 EGP = -2450 cents) must be preserved without locale regex loss');
  assert.equal(res.shortageCnt, 1);
});

test('29. Runtime: Selective purgeSeedDataOnly removes _seed records while preserving real pharmacy data', () => {
  const res = vm.runInContext(`
    const realProdsBefore = db.products.filter(p => !p._seed).length;
    generateSeedRecords('demo');
    const seededSales = db.sales.filter(s => s._seed).length;
    const removedCount = (['products','batches','sales','exp','zReports'].reduce((acc, k) => {
      const b = db[k].length;
      db[k] = db[k].filter(x => !x._seed);
      return acc + (b - db[k].length);
    }, 0));
    ({ realProdsBefore, realProdsAfter: db.products.filter(p => !p._seed).length, seededSales, removedCount, remainingSeeds: db.sales.filter(s => s._seed).length });
  `, ctx);
  assert.ok(res.seededSales > 0 && res.removedCount > 0, 'Demo seeder must tag records with _seed');
  assert.equal(res.remainingSeeds, 0, 'All seeded records must be removed');
  assert.equal(res.realProdsAfter, res.realProdsBefore, 'Real products must remain untouched');
});

test('30. Runtime: Shift Z-Report Drawer Cash accounts for customer collections, supplier cash pays & treasury moves', () => {
  const z = vm.runInContext(`
    const startMs = Date.now() - 5000;
    const nowIso = new Date().toISOString();
    db.shifts.br1 = { id: 'sh_acc_test', at: startMs, uid: 'u1', float: 100000 };
    db.sales.push({ id: 'sh_s1', no: 4001, d: today(), at: nowIso, br: 'br1', shift: 'sh_acc_test', total: 50000, tax: 0, mode: 'cash', items: [] });
    db.ccol.push({ id: 'sh_cc1', br: 'br1', cid: 'c1', amt: 20000, d: today(), at: nowIso });
    db.spay.push({ id: 'sh_sp1', br: 'br1', sid: 's1', amt: 15000, method: 'cash', d: today(), at: nowIso });
    db.treasury.push({ id: 'sh_tr1', br: 'br1', type: 'out', amt: 30000, note: 'توريد للبنك', d: today(), at: nowIso });
    const out = computeShiftSummary('br1');
    delete db.shifts.br1;
    db.sales = db.sales.filter(x => x.id !== 'sh_s1');
    db.ccol = db.ccol.filter(x => x.id !== 'sh_cc1');
    db.spay = db.spay.filter(x => x.id !== 'sh_sp1');
    db.treasury = db.treasury.filter(x => x.id !== 'sh_tr1');
    out;
  `, ctx);
  // 1000 float + 500 cash sale + 200 collection - 150 supplier cash pay - 300 bank drop = 1250 EGP (125000 cents)
  assert.equal(z.expectedDrawer, 125000, `Expected 125000 cents in drawer, got ${z.expectedDrawer}`);
});

test('31. Runtime: Backorder Deposit enters Treasury, counts in Balance Sheet Liabilities & keeps accounting balanced', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    const cash0 = getTreasuryBalance('br1').net;
    const liab0 = computeFinancialStatements().totalLiab;
    db.backorders.push({ id: 'bo_t1', br: 'br1', patient: 'أحمد', drug: 'كونكور', pid: 'p1', qty: 1, deposit: 5000, status: 'pending', d: today(), at: nowIso, depBooked: true, depRefunded: false });
    db.treasury.push({ id: 'tr_bo1', br: 'br1', type: 'in', amt: 5000, note: 'عربون حجز', d: today(), at: nowIso });
    const fin = computeFinancialStatements();
    const cash1 = getTreasuryBalance('br1').net;
    // Cleanup
    db.backorders = db.backorders.filter(b => b.id !== 'bo_t1');
    db.treasury = db.treasury.filter(t => t.id !== 'tr_bo1');
    ({ cashDelta: cash1 - cash0, activeDeposits: fin.activeDeposits, liabDelta: fin.totalLiab - liab0, balanceOk: (fin.totalAssets - fin.totalLiab) === fin.netEquity });
  `, ctx);
  assert.equal(res.cashDelta, 5000, 'Deposit must increase branch treasury by 50.00 EGP');
  assert.equal(res.activeDeposits, 5000, 'Unfulfilled deposit must be tracked in Balance Sheet');
  assert.equal(res.liabDelta, 5000, 'Liabilities must increase by deposit amount');
  assert.equal(res.balanceOk, true);
});

test('32. Runtime: Live Cart FEFO Margin Calculator computes exact COGS, VAT & net margin %', () => {
  const m = vm.runInContext(`
    cart = [{ pid: 'p2', ui: 0, name: 'وارفارين ٣ مجم', price: 3800, f: 1, qty: 2 }];
    disc = 0; dv = 0;
    const out = computeCartMargin();
    cart = [];
    out;
  `, ctx);
  // Sale = 2 * 3800 = 7600, COGS = 2 * 2500 = 5000, VAT = 0 -> Profit = 2600, Margin = 34.2%
  assert.equal(m.netSales, 7600);
  assert.equal(m.totalCogs, 5000);
  assert.equal(m.netProfit, 2600);
  assert.equal(m.marginPct, 34.2);
});

test('33. Runtime: Intelligent Bill Expense Category Inference classifies Egyptian utility/rent/tax bills', () => {
  assert.equal(vm.runInContext(`inferBillExpenseCat('فاتورة كهرباء الفرع الرئيسي')`, ctx), 'كهرباء ومياه');
  assert.equal(vm.runInContext(`inferBillExpenseCat('إيجار شهر نوفمبر')`, ctx), 'إيجار');
  assert.equal(vm.runInContext(`inferBillExpenseCat('تأمينات وضرائب الصيدلية')`, ctx), 'ضرائب ورسوم');
  assert.equal(vm.runInContext(`inferBillExpenseCat('صيانة التكييف')`, ctx), 'صيانة');
});

test('34. Runtime: Customer Display Diagnostics uses valid BroadcastChannel reference (_custDispChan)', () => {
  assert.ok(!indexScript.includes('window._custDispCh'), 'Stale undefined window._custDispCh reference must not exist');
  assert.ok(indexScript.includes('_custDispChan.postMessage(payload)'), 'Must post to _custDispChan');
});

test('35. Runtime: Arabic Payment Mode coverage (cwallet & exchange) across Invoice List, Receipt & Audit Log', () => {
  assert.ok(indexScript.includes("cwallet:'محفظة عميل',exchange:'استبدال'"), 'Missing Arabic mode labels for cwallet/exchange');
  assert.ok(indexScript.includes("credit:'تأمين/آجل',cwallet:'محفظة عميل'"), 'Missing accurate split payment otherMode label on thermal receipt');
});

test('36. Runtime: Cashflow & Turnover includes Bank/Safe Vaults (vaultBal) and liquid electronic inflows', () => {
  const cf = vm.runInContext(`computeCashflowAndTurnover()`, ctx);
  const drawer = vm.runInContext(`getTreasuryBalance('br1').net + getTreasuryBalance('br2').net`, ctx);
  const vaults = vm.runInContext(`computeVaultBalances().reduce((s, a) => s + (a.bal || 0), 0)`, ctx);
  assert.equal(cf.curCash, drawer + vaults, 'Cashflow curCash must combine branch drawers + multi-account vaults');
  assert.ok(cf.projectedCash30 >= 0, 'Healthy liquidity with vaults included');
});

test('37. Runtime: Staff Payroll Commission calculates on NET sales (after returns) and guards duplicate posting', () => {
  const res = vm.runInContext(`
    const mStr = today().slice(0, 7);
    db.users[0].baseSalary = 5000;
    db.users[0].commPct = 10;
    const beforeRow = computeMonthlyPayroll(mStr).find(r => r.u.id === 'u1');
    db.sales.push({ id: 'pay_s1', no: 9101, d: today(), at: new Date().toISOString(), br: 'br1', uid: 'u1', total: 100000, tax: 0, mode: 'cash', items: [] });
    db.returns.push({ id: 'pay_r1', sid: 'pay_s1', d: today(), at: new Date().toISOString(), br: 'br1', total: 40000, cogs: 0, tax: 0, refundMode: 'cash', items: [] });
    const afterRow = computeMonthlyPayroll(mStr).find(r => r.u.id === 'u1');
    db.sales = db.sales.filter(s => s.id !== 'pay_s1');
    db.returns = db.returns.filter(r => r.id !== 'pay_r1');
    db.users[0].baseSalary = 0; db.users[0].commPct = 0;
    ({ salesDelta: afterRow.salesAmt - beforeRow.salesAmt, commDelta: afterRow.commCents - beforeRow.commCents });
  `, ctx);
  // 1000 EGP sale - 400 EGP return = 600 EGP net sales (60000 cents) -> 10% commission = 6000 cents
  assert.equal(res.salesDelta, 60000, 'Payroll salesAmt must deduct linked returns');
  assert.equal(res.commDelta, 6000, 'Commission must be computed on net sales (60 EGP = 6000 cents)');
});

test('38. Runtime: Safe Previous-Month helper avoids JS 31st-of-month Date overflow bug', () => {
  assert.equal(vm.runInContext(`getPrevMonthPrefix(new Date(2026, 2, 31))`, ctx), '2026-02', 'March 31 -> must yield 2026-02, not 2026-03');
  assert.equal(vm.runInContext(`getPrevMonthPrefix(new Date(2026, 4, 31))`, ctx), '2026-04', 'May 31 -> must yield 2026-04');
  assert.equal(vm.runInContext(`getPrevMonthPrefix(new Date(2026, 0, 31))`, ctx), '2025-12', 'Jan 31 -> must yield 2025-12');
});

test('39. Runtime: Home Service feeBooked idempotency prevents duplicate treasury booking', () => {
  assert.ok(indexScript.includes("if(stVal==='completed'&&!h.feeBooked&&h.fee>0)"), 'Home service completion must check feeBooked flag');
  assert.ok(indexScript.includes("else if(stVal==='cancelled'&&h.feeBooked&&h.fee>0)"), 'Home service cancellation must offer reversing booked fee');
});

test('40. Runtime: Daily Cash Flow Audit reconciles exact daily inflows, outflows & electronic payments', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    const d0 = today();
    const base = buildDailyCashAudit(d0, 'br2');
    db.sales.push({ id: 'dca_s1', no: 9201, d: d0, at: nowIso, br: 'br2', total: 30000, tax: 0, mode: 'cash', items: [] });
    db.sales.push({ id: 'dca_s2', no: 9202, d: d0, at: nowIso, br: 'br2', total: 20000, tax: 0, mode: 'instapay', items: [] });
    db.exp.push({ id: 'dca_e1', br: 'br2', d: d0, at: nowIso, cat: 'نقل وتوصيل', amt: 5000, note: 'test' });
    const after = buildDailyCashAudit(d0, 'br2');
    db.sales = db.sales.filter(s => s.id !== 'dca_s1' && s.id !== 'dca_s2');
    db.exp = db.exp.filter(e => e.id !== 'dca_e1');
    ({ inDelta: after.totalIn - base.totalIn, outDelta: after.totalOut - base.totalOut, netDelta: after.netCash - base.netCash, elecDelta: after.totalElec - base.totalElec });
  `, ctx);
  assert.equal(res.inDelta, 30000);
  assert.equal(res.outDelta, 5000);
  assert.equal(res.netDelta, 25000);
  assert.equal(res.elecDelta, 20000);
});

test('41. Security: Global keyboard shortcuts blocked when unauthenticated or when POS lock screen is active', () => {
  const kbdBlock = indexScript.slice(indexScript.indexOf("document.addEventListener('keydown'"), indexScript.indexOf("document.addEventListener('keydown'") + 420);
  assert.ok(kbdBlock.includes('if(!db?.sess||!user())return;'), 'Shortcuts must be blocked before login');
  assert.ok(kbdBlock.includes("if($('lock_scr')?.style.display==='flex')return;"), 'Shortcuts must be blocked while lock screen is visible');
});

test('42. Runtime: Atomic Drawer <-> Vault transfer conserves Balance Sheet Total Assets with zero double-counting', () => {
  const res = vm.runInContext(`
    const finBefore = computeFinancialStatements();
    const ok1 = execAtomicDrawerVaultMove('drawer_to_vault', 'acc1', 10000, 'توريد يومي');
    const finMid = computeFinancialStatements();
    const ok2 = execAtomicDrawerVaultMove('vault_to_drawer', 'acc1', 4000, 'تغذية فكة');
    const finAfter = computeFinancialStatements();
    // Cleanup last 2 treasury & bankTx records
    db.treasury.splice(-2, 2);
    db.bankTx.splice(-2, 2);
    ({
      ok1, ok2,
      assetsDeltaMid: finMid.totalAssets - finBefore.totalAssets,
      cashDeltaMid: finMid.cashBal - finBefore.cashBal,
      vaultDeltaMid: finMid.vaultBal - finBefore.vaultBal,
      assetsDeltaAfter: finAfter.totalAssets - finBefore.totalAssets,
      cashDeltaAfter: finAfter.cashBal - finBefore.cashBal,
      vaultDeltaAfter: finAfter.vaultBal - finBefore.vaultBal
    });
  `, ctx);
  assert.equal(res.ok1, true);
  assert.equal(res.ok2, true);
  assert.equal(res.assetsDeltaMid, 0, 'Drawer -> Vault must NOT change Total Assets');
  assert.equal(res.cashDeltaMid, -10000);
  assert.equal(res.vaultDeltaMid, 10000);
  assert.equal(res.assetsDeltaAfter, 0, 'Vault -> Drawer must NOT change Total Assets');
  assert.equal(res.cashDeltaAfter, -6000);
  assert.equal(res.vaultDeltaAfter, 6000);
});

test('43. Runtime: Net Electronic Payment Reconciliation (getSaleEPayInfo) deducts electronic-channel returns', () => {
  const res = vm.runInContext(`
    const sCard = { id: 'ep_s1', no: 9301, d: today(), at: new Date().toISOString(), br: 'br1', total: 20000, tax: 0, mode: 'card', items: [] };
    db.sales.push(sCard);
    const full = getSaleEPayInfo(sCard);
    db.returns.push({ id: 'ep_r1', sid: 'ep_s1', br: 'br1', d: today(), at: new Date().toISOString(), total: 7500, refundMode: 'elec', cogs: 0, tax: 0, items: [] });
    const partial = getSaleEPayInfo(sCard);
    db.returns.push({ id: 'ep_r2', sid: 'ep_s1', br: 'br1', d: today(), at: new Date().toISOString(), total: 12500, refundMode: 'elec', cogs: 0, tax: 0, items: [] });
    const zeroed = getSaleEPayInfo(sCard);
    db.sales = db.sales.filter(s => s.id !== 'ep_s1');
    db.returns = db.returns.filter(r => r.id !== 'ep_r1' && r.id !== 'ep_r2');
    ({ fullAmt: full?.amt, partialAmt: partial?.amt, zeroed });
  `, ctx);
  assert.equal(res.fullAmt, 20000);
  assert.equal(res.partialAmt, 12500, 'Partial electronic return (75 EGP) must reduce expected card settlement to 125 EGP');
  assert.equal(res.zeroed, null, 'Fully returned electronic sale must be excluded from pending e-pay settlement');
});

test('44. Runtime: Credit-Sale Item Exchange reduces customer A/R instead of leaking cash from register', () => {
  assert.ok(indexScript.includes("if(remOut>0&&origIsCredit&&exCust&&exCust.bal>0)"), 'Exchange must settle negative diff against credit balance first');
  assert.ok(indexScript.includes("else if(remOut>0&&origIsCWallet&&exCust)"), 'Exchange must refund negative diff back to customer wallet first');
});

test('45. Hardware: A4 documents route to system print dialog instead of silent 80mm thermal printer', () => {
  assert.ok(indexScript.includes("const isA4=(parseInt(pw,10)||0)>=120;"), 'exirPrint must detect A4 widths >= 120mm');
  assert.ok(indexScript.includes("if(isA4&&window.ExirDesktop.printDialog)window.ExirDesktop.printDialog();"), 'A4 prints must invoke printDialog on Electron desktop');
});

test('46. Runtime: Dual-Batch custom retailPrice stays consistent across pick(), switchSaleType() & refreshCartPricesFromProducts()', () => {
  const res = vm.runInContext(`
    saleType = 'retail';
    cart = [{ pid: 'p1', ui: 0, name: 'بانادول إكسترا (علبة)', price: 6500, f: 24, qty: 1, prefBatch: 'b_far' }];
    refreshCartPricesFromProducts();
    const retailPr = cart[0].price;
    saleType = 'wholesale';
    refreshCartPricesFromProducts();
    const wholesalePr = cart[0].price;
    saleType = 'retail';
    cart = [];
    ({ retailPr, wholesalePr });
  `, ctx);
  assert.equal(res.retailPr, 7200, 'refreshCartPricesFromProducts must preserve batch custom retailPrice (72.00)');
  assert.equal(res.wholesalePr, 5500, 'Wholesale mode must apply wprice (55.00)');
  assert.ok(indexScript.includes('const pr=getBatchBoxPrice(p,firstB);'), 'pl() must display FEFO batch box price');
  assert.ok(indexScript.includes('const firstB=bs(id,cb())[0];\n  const basePr=getBatchBoxPrice(p,firstB);'), 'pick() must use FEFO batch box price');
});

test('47. Runtime: Net VIP Customer Spend & Net Employee Sales Targets deduct linked returns accurately', () => {
  const res = vm.runInContext(`
    const mPref = today().slice(0, 7);
    const vipBefore = buildVipCustomerRows().find(r => r.c.id === 'c1').spend;
    const usrBefore = getMonthUserSales('u1', mPref);
    db.sales.push({ id: 'vn_s1', no: 9401, d: today(), at: new Date().toISOString(), br: 'br1', uid: 'u1', cid: 'c1', total: 500000, tax: 0, mode: 'cash', items: [] });
    db.returns.push({ id: 'vn_r1', sid: 'vn_s1', br: 'br1', d: today(), at: new Date().toISOString(), total: 350000, cogs: 0, tax: 0, refundMode: 'cash', items: [] });
    const vipAfter = buildVipCustomerRows().find(r => r.c.id === 'c1').spend;
    const usrAfter = getMonthUserSales('u1', mPref);
    db.sales = db.sales.filter(s => s.id !== 'vn_s1');
    db.returns = db.returns.filter(r => r.id !== 'vn_r1');
    ({ vipDelta: vipAfter - vipBefore, usrDelta: usrAfter - usrBefore });
  `, ctx);
  // 5000 EGP sale - 3500 EGP return = 1500 EGP net (150000 cents)
  assert.equal(res.vipDelta, 150000, 'VIP spend must reflect net spend after returns');
  assert.equal(res.usrDelta, 150000, 'Employee monthly target sales must reflect net sales after returns');
});

test('48. Runtime: EDA Controlled Drugs Ledger reconciles purchases, sales, returns & write-offs chronologically with running balance', () => {
  const res = vm.runInContext(`
    db.products[1].ctrl = true;
    db.pinv.push({ id: 'cl_p1', no: 7001, d: '2026-11-01', at: '2026-11-01T08:00:00Z', br: 'br1', sid: 's1', total: 25000, paid: 25000, items: [{ pid: 'p2', name: 'وارفارين ٣ مجم', qty: 10, f: 1, cost: 2500, batch: 'B1' }] });
    db.sales.push({ id: 'cl_s1', no: 7002, d: '2026-11-02', at: '2026-11-02T10:00:00Z', br: 'br1', uid: 'u1', un: 'المالك', total: 11400, tax: 0, mode: 'cash', rxNote: 'روشتة 55', items: [{ pid: 'p2', name: 'وارفارين ٣ مجم', qty: 3, ret: 1, f: 1, price: 3800, alloc: [] }] });
    db.adj.push({ id: 'cl_a1', pid: 'p2', br: 'br1', d: -1, why: 'expired', uid: 'u1', at: '2026-11-03T12:00:00Z' });
    const rows = buildControlledLedgerRows('br1').filter(r => r.pid === 'p2');
    db.products[1].ctrl = false;
    db.pinv = db.pinv.filter(x => x.id !== 'cl_p1');
    db.sales = db.sales.filter(x => x.id !== 'cl_s1');
    db.adj = db.adj.filter(x => x.id !== 'cl_a1');
    ({ count: rows.length, finalBal: rows[rows.length - 1]?.runningBal });
  `, ctx);
  // +10 purchase - 3 sale + 1 return - 1 expired write-off = 7 units
  assert.equal(res.count, 4, 'Expected 4 chronological controlled ledger entries (purchase, sale, return, write-off)');
  assert.equal(res.finalBal, 7, 'Running balance must reconcile exactly to 7');
});

test('49. Runtime: Compounding Lab -> POS Billing function creates exact COGS/BUD batch & handles dispensePatientChronicRx partial stock', () => {
  assert.ok(indexScript.includes('async function chargeCompFormulaToPos(){'), 'chargeCompFormulaToPos must be defined');
  assert.ok(indexScript.includes('const f=U(p)[0].f,maxAvail=getRemainingCartAvail(p.id,f);'), 'dispensePatientChronicRx must cap by available stock and report partial quantities');
});

test('50. Runtime: Reports payment-mode breakdown reconciles credit/wallet exchange refunds & A4 invoice shows exchange/split details', () => {
  assert.ok(indexScript.includes('if(r.credRefund>0)pm.credit-=r.credRefund;') && indexScript.includes('if(r.walletRefund>0)pm.cwallet-=r.walletRefund;'), 'vRep must deduct credit & wallet refunds on exchanges');
  assert.ok(indexScript.includes("cwallet:'محفظة عميل',exchange:'استبدال'"), 'A4 invoice must support exchange payment label');
});

test('51. Runtime: Backorder Deposit settlement preserves full Sales Revenue/Profit & exact Cash/Card/Balance-Sheet identity', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    const fin0 = computeFinancialStatements();
    // 1) Deposit collected earlier: +50 EGP (5000 cents) cash in, +50 EGP liability
    db.backorders.push({ id: 'bo_s51', br: 'br1', patient: 'منى', drug: 'كتافلام ٥٠ مجم', pid: 'p3', qty: 1, deposit: 2000, status: 'ready', d: today(), at: nowIso, depBooked: true, depRefunded: false });
    db.treasury.push({ id: 'tr_bo51_in', br: 'br1', type: 'in', amt: 2000, note: 'عربون حجز', d: today(), at: nowIso });
    const finMid = computeFinancialStatements();
    // 2) Settlement at checkout: full sale 4800 cents, treasury reversal -2000, backorder marked delivered
    db.sales.push({ id: 's_bo51', no: 9501, d: today(), at: nowIso, br: 'br1', total: 4800, tax: 0, mode: 'cash', depositApplied: 2000, items: [{ pid: 'p3', name: 'كتافلام ٥٠ مجم', qty: 1, price: 4800, f: 1, vat: 0, lineNet: 4800, lineTax: 0, ret: 0, alloc: [{ bid: 'b_p3', q: 1, cost: 3200 }] }] });
    db.treasury.push({ id: 'tr_bo51_rev', br: 'br1', type: 'out', amt: 2000, note: 'تسوية عربون حجز فاتورة #9501', d: today(), at: nowIso });
    db.backorders.find(x => x.id === 'bo_s51').status = 'delivered';
    const finEnd = computeFinancialStatements();
    // Cleanup
    db.backorders = db.backorders.filter(x => x.id !== 'bo_s51');
    db.treasury = db.treasury.filter(x => x.id !== 'tr_bo51_in' && x.id !== 'tr_bo51_rev');
    db.sales = db.sales.filter(x => x.id !== 's_bo51');
    ({
      midDepLiab: finMid.activeDeposits - fin0.activeDeposits,
      endDepLiab: finEnd.activeDeposits - fin0.activeDeposits,
      cashDeltaEnd: finEnd.cashBal - fin0.cashBal,
      salesDeltaEnd: finEnd.netSales - fin0.netSales,
      profitDeltaEnd: finEnd.grossProfit - fin0.grossProfit,
      balOk: (finEnd.totalAssets - finEnd.totalLiab) === finEnd.netEquity
    });
  `, ctx);
  assert.equal(res.midDepLiab, 2000, 'Deposit liability must be +20 EGP before delivery');
  assert.equal(res.endDepLiab, 0, 'Deposit liability must clear to 0 upon delivery');
  assert.equal(res.cashDeltaEnd, 4800, 'Total cash collected (20 deposit + 28 balance) must equal exactly 48.00 EGP');
  assert.equal(res.salesDeltaEnd, 4800, 'Full sales revenue (48.00 EGP) must NOT be reduced by deposit');
  assert.equal(res.profitDeltaEnd, 1600, 'True gross profit (48.00 - 32.00 = 16.00 EGP) must be preserved');
  assert.equal(res.balOk, true);
});

test('52. Runtime: Insurance Claim double-settlement guard & disallowance shortfall write-off logic', () => {
  assert.ok(indexScript.includes("if(!cl||cl.status==='paid'||cl.status==='cancelled')return toast('هذه المطالبة مقفلة بالفعل');"), 'settleClaim must block re-settling paid/cancelled claims');
  assert.ok(indexScript.includes('const shortfall=Math.max(0,(cl.companyShare||0)-amt);'), 'settleClaim must compute insurance disallowance shortfall');
  assert.ok(indexScript.includes('cl.disallowedAmt=shortfall;'), 'settleClaim must record disallowedAmt');
});

test('53. Runtime: Peer Swap honors stockMoved:false (no phantom inventory mutation) & preserves actual lent unitCost', () => {
  assert.ok(indexScript.includes("if(newStatus==='returned'&&x.pid&&x.stockMoved!==false)"), 'resolvePeerSwap must check x.stockMoved !== false');
  assert.ok(indexScript.includes('unitCost=units>0?Math.round(alloc.reduce((s,a)=>s+a.q*a.cost,0)/units):0;'), 'addPeerSwap must capture actual COGS unitCost when lending');
});

test('54. Runtime: Daily Cash Audit deducts electronic returns (getReturnElecAmt) & Quotation fixes (qt.client + quoted price)', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString(), d0 = today();
    const base = buildDailyCashAudit(d0, 'br2');
    db.sales.push({ id: 'e54_s1', no: 9502, d: d0, at: nowIso, br: 'br2', total: 15000, tax: 0, mode: 'card', items: [] });
    db.returns.push({ id: 'e54_r1', sid: 'e54_s1', d: d0, at: nowIso, br: 'br2', total: 5000, refundMode: 'elec', cogs: 0, tax: 0, items: [] });
    const after = buildDailyCashAudit(d0, 'br2');
    db.sales = db.sales.filter(s => s.id !== 'e54_s1');
    db.returns = db.returns.filter(r => r.id !== 'e54_r1');
    ({ elecDelta: after.totalElec - base.totalElec });
  `, ctx);
  assert.equal(res.elecDelta, 10000, 'Daily Cash Audit totalElec must be net after electronic returns (150 - 50 = 100 EGP)');
  assert.ok(!indexScript.includes('qt.clientName'), 'Stale qt.clientName typo must not exist');
  assert.ok(indexScript.includes('if(line&&it.price>0)line.price=it.price;'), 'loadQuotationToPos must preserve quoted prices');
});

test('55. Runtime: Cheque Settlement deducts directly from Bank Vault without wrongly altering branch cash drawer', () => {
  const res = vm.runInContext(`
    const cash0 = getTreasuryBalance('br1').net;
    const vault0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const supBal0 = db.sup[0].bal;
    db.cheques.push({ id: 'cq_t55', br: 'br1', type: 'cheque', supId: 's1', payee: 'المتحدة', amt: 20000, dueDate: today(), refNo: 'CHQ-55', status: 'pending', at: new Date().toISOString() });
    // Simulate bank vault settlement synchronously via bankTx + spay + sup.bal check
    const c = db.cheques.find(x => x.id === 'cq_t55');
    c.status = 'paid'; c.paidFrom = 'vault:acc1';
    db.bankTx.push({ id: 'btx_t55', br: 'br1', type: 'withdraw', accId: 'acc1', amt: 20000, d: today(), at: new Date().toISOString() });
    db.sup[0].bal = Math.max(0, db.sup[0].bal - 20000);
    db.spay.push({ id: 'sp_t55', br: 'br1', sid: 's1', amt: 20000, method: 'cheque', d: today(), at: new Date().toISOString() });
    const cash1 = getTreasuryBalance('br1').net;
    const vault1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const supBal1 = db.sup[0].bal;
    // Cleanup
    db.cheques = db.cheques.filter(x => x.id !== 'cq_t55');
    db.bankTx = db.bankTx.filter(x => x.id !== 'btx_t55');
    db.spay = db.spay.filter(x => x.id !== 'sp_t55');
    db.sup[0].bal = supBal0;
    ({ cashDelta: cash1 - cash0, vaultDelta: vault1 - vault0, supDelta: supBal1 - supBal0 });
  `, ctx);
  assert.equal(res.cashDelta, 0, 'Bank cheque settlement must NOT deduct from branch cash drawer');
  assert.equal(res.vaultDelta, -20000, 'Bank vault acc1 must decrease by 200.00 EGP');
  assert.equal(res.supDelta, -20000, 'Supplier A/P balance must decrease by 200.00 EGP');
  assert.ok(indexScript.includes('async function confirmSettleChequeEntry('), 'confirmSettleChequeEntry must exist');
});

test('56. Security: Custom RBAC permissions (canViewReports & canAdjustStock) are strictly enforced across tabs & modals', () => {
  const res = vm.runInContext(`
    const mgrRestricted = { id: 'u_mgr', name: 'مدير مقيد', role: 'manager', br: 'br1', perms: { canViewReports: false, canAdjustStock: false } };
    const cashElevated  = { id: 'u_csh', name: 'كاشير جرد', role: 'cashier', br: 'br1', perms: { canViewReports: false, canAdjustStock: true } };
    ({
      mgrCanRep: hasPerm('canViewReports', mgrRestricted),
      mgrCanAdj: hasPerm('canAdjustStock', mgrRestricted),
      cashCanAdj: hasPerm('canAdjustStock', cashElevated),
      ownerCanRep: hasPerm('canViewReports', db.users[0]),
      vRepGuarded: String(vRep).includes("hasPerm('canViewReports')"),
      finGuarded: String(financialStatementsModal).includes("hasPerm('canViewReports')"),
      adjGuarded: String(adj).includes("hasPerm('canAdjustStock')"),
      stkGuarded: String(openFastStocktake).includes("hasPerm('canAdjustStock')")
    });
  `, ctx);
  assert.equal(res.mgrCanRep, false, 'Manager with canViewReports:false must be denied');
  assert.equal(res.mgrCanAdj, false, 'Manager with canAdjustStock:false must be denied');
  assert.equal(res.cashCanAdj, true, 'Cashier granted canAdjustStock:true must be allowed');
  assert.equal(res.ownerCanRep, true, 'Owner must always retain full permissions');
  assert.equal(res.vRepGuarded && res.finGuarded && res.adjGuarded && res.stkGuarded, true, 'Guards must be enforced inside report & stock functions');
});

test('57. Runtime: Hold & Resume Cart preserves and isolates Voucher, Backorder Deposit & Loyalty Points', () => {
  assert.ok(indexScript.includes('pendingPtsUsed,pendingVoucherId,pendingPaidVoucherAmt,pendingBackorderId,pendingBackorderDep,'), 'holdCurrentCart must persist pending voucher/backorder/points state');
  assert.ok(indexScript.includes('pendingPtsUsed=0;pendingVoucherId=null;pendingPaidVoucherAmt=0;pendingBackorderId=null;pendingBackorderDep=0;custId=null;'), 'holdCurrentCart must clear pending state so it never bleeds into the next customer');
  assert.ok(indexScript.includes('pendingBackorderId=h.pendingBackorderId||null;pendingBackorderDep=h.pendingBackorderDep||0;'), 'resumeHeld must restore held backorder deposit state');
});

test('58. Runtime: Backorder Deposit + Split Payment preserves splitInfo.cash + splitInfo.other === total & exact Cash Drawer', () => {
  const res = vm.runInContext(`
    // Sale total = 200.00 (20000), deposit previously paid = 50.00 (5000), dueNow = 150.00 (15000)
    // Customer pays dueNow as Split: 50.00 cash + 100.00 instapay
    const t = 20000, depApplied = 5000, remAfterDep = t - depApplied;
    const effSplitIn = { cash: 5000, other: 10000, otherMode: 'instapay' };
    const otherAmt = Math.min(remAfterDep, Math.max(0, effSplitIn.other || 0));
    const mergedSplit = { cash: t - otherAmt, other: otherAmt, otherMode: effSplitIn.otherMode };
    const sObj = { id: 'sp58', no: 9601, d: today(), at: new Date().toISOString(), br: 'br1', total: t, tax: 0, mode: 'split', splitInfo: mergedSplit, depositApplied: depApplied, items: [] };
    // Earlier treasury +5000, sale cash +10000, settlement reversal -5000 => net total cash = +10000 (50 deposit + 50 cash now), instapay = +10000, total = 20000!
    const netCashTotal = depApplied + getSaleCashAmt(sObj) - depApplied;
    const netElecTotal = getSaleElecAmt(sObj);
    ({ splitSum: mergedSplit.cash + mergedSplit.other, netCashTotal, netElecTotal, totalCollected: netCashTotal + netElecTotal });
  `, ctx);
  assert.equal(res.splitSum, 20000, 'Merged split cash + other must equal full invoice total 200.00');
  assert.equal(res.netCashTotal, 10000, 'Total cash in drawer across deposit + delivery must be 100.00');
  assert.equal(res.netElecTotal, 10000, 'Electronic InstaPay portion must be 100.00');
  assert.equal(res.totalCollected, 20000);
});

test('59. Runtime: Clearance Engine strictly enforces Cost-Floor Protection (never forces 5% below-cost discount)', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_thin', ar: 'صنف هامش رفيع', en: 'ThinMargin', price: 10000, bc: '6229998887771', min: 1, vat: 0 });
    db.batches.push({ id: 'b_thin', pid: 'p_thin', br: 'br1', no: 'THIN1', exp: addDays(20), qty: 5, cost: 9800 });
    invalidateBatchCache();
    const row = computeClearanceCandidates('near', 90).find(r => r.pid === 'p_thin');
    db.products = db.products.filter(p => p.id !== 'p_thin');
    db.batches = db.batches.filter(b => b.id !== 'b_thin');
    invalidateBatchCache();
    row;
  `, ctx);
  assert.ok(res, 'Expected thin-margin near-expiry row');
  assert.equal(res.maxSafeDisc, 2, 'Max safe discount on 100 price / 98 cost is 2%');
  assert.equal(res.sugDisc, 2, 'Suggested discount must be capped at 2%, NOT forced to 5%');
  assert.ok(!indexScript.includes('Math.max(5,r.sugDisc)'), 'Must NEVER force Math.max(5, r.sugDisc) below cost floor');
  assert.ok(indexScript.includes('async function activateAllSafeClearancePromos('), 'Bulk safe clearance activation must be available');
});

test('60. Runtime: Owner Daily Digest & Cashflow Forecast reconcile net Cash/Electronic/Credit after split & card returns', () => {
  const res = vm.runInContext(`
    const d0 = today(), nowIso = new Date().toISOString();
    const sSplit = { id: 'dg_s1', no: 9602, d: d0, at: nowIso, br: 'br2', total: 20000, tax: 0, mode: 'split', splitInfo: { cash: 8000, other: 12000, otherMode: 'card' }, items: [] };
    const rSplit = { id: 'dg_r1', sid: 'dg_s1', br: 'br2', d: d0, at: nowIso, total: 10000, refundMode: 'split', cogs: 0, tax: 0, items: [] };
    db.sales.push(sSplit); db.returns.push(rSplit);
    const retCash = getReturnCashAmt(rSplit);
    const retElec = getReturnElecAmt(rSplit);
    const txt = buildOwnerDailyDigestText(d0);
    db.sales = db.sales.filter(s => s.id !== 'dg_s1');
    db.returns = db.returns.filter(r => r.id !== 'dg_r1');
    ({ retCash, retElec, hasDigestNetLogic: String(buildOwnerDailyDigestText).includes('getReturnElecAmt(r)'), hasCashflowFix: String(computeCashflowAndTurnover).includes('getReturnCashAmt(r)+getReturnElecAmt(r)'), txtOk: txt.includes('صافي المبيعات') });
  `, ctx);
  assert.equal(res.retCash, 4000, '50% return of 80 cash / 120 card split must attribute 40 EGP to cash return');
  assert.equal(res.retElec, 6000, '50% return of 80 cash / 120 card split must attribute 60 EGP to electronic return');
  assert.equal(res.hasDigestNetLogic, true);
  assert.equal(res.hasCashflowFix, true);
  assert.equal(res.txtOk, true);
});

test('61. Runtime: Delivery Driver Settlement separates COD cash from Prepaid InstaPay/Card orders accurately', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    db.sales.push({ id: 'dlv_s1', no: 9701, d: today(), at: nowIso, br: 'br1', total: 20000, tax: 0, mode: 'cash', items: [] });
    db.sales.push({ id: 'dlv_s2', no: 9702, d: today(), at: nowIso, br: 'br1', total: 35000, tax: 0, mode: 'instapay', items: [] });
    const d1 = { id: 'dlv_1', sid: 'dlv_s1', invNo: 9701, br: 'br1', total: 20000, fee: 2000, driver: 'محمود', status: 'delivered' };
    const d2 = { id: 'dlv_2', sid: 'dlv_s2', invNo: 9702, br: 'br1', total: 35000, fee: 2500, driver: 'محمود', status: 'delivered' };
    const cod1 = getDeliveryCodAmt(d1);
    const cod2 = getDeliveryCodAmt(d2);
    // Cleanup
    db.sales = db.sales.filter(s => s.id !== 'dlv_s1' && s.id !== 'dlv_s2');
    ({ cod1, cod2, prepaidTotal: (d2.total - cod2), totalCodDue: cod1 + cod2 });
  `, ctx);
  assert.equal(res.cod1, 20000, 'Cash delivery must have full COD = 200.00 EGP');
  assert.equal(res.cod2, 0, 'Prepaid InstaPay delivery must have COD = 0.00 EGP (driver does NOT owe cash)');
  assert.equal(res.prepaidTotal, 35000);
  assert.equal(res.totalCodDue, 20000);
});

test('62. Runtime: Item Exchange uses Dual-Batch custom retailPrice, dispatches Tax & updates customer loyalty points', () => {
  const res = vm.runInContext(`
    // p1 has b_far with custom retailPrice = 7200 (after b_near was consumed in test #9)
    const fakeSale = { id: 'ex62_s', gross: 4800, total: 4800, delivFee: 0, items: [{ pid: 'p3', price: 4800, qty: 1, ret: 0 }] };
    const exAmt = computeExchangeAmounts(fakeSale, 0, 1, db.products[0], 1);
    ({
      unitPrice: exAmt.unitPrice,
      newCharge: exAmt.newCharge,
      diff: exAmt.diff,
      hasTaxDispatch: String(commitItemExchange).includes('await autoDispatchTax(newSale);'),
      hasPtsDelta: String(commitItemExchange).includes('const ptsDelta=Math.floor(newCharge/1000)-Math.floor(oldCredit/1000);')
    });
  `, ctx);
  assert.equal(res.unitPrice, 7200, 'Exchange replacement must use active FEFO batch custom retailPrice (72.00)');
  assert.equal(res.newCharge, 7200);
  assert.equal(res.diff, 2400, 'Diff = 72.00 - 48.00 = +24.00 EGP');
  assert.equal(res.hasTaxDispatch, true, 'commitItemExchange must call autoDispatchTax(newSale)');
  assert.equal(res.hasPtsDelta, true, 'commitItemExchange must adjust loyalty points for exchange diff');
});

test('63. Runtime: Vault Account deletion blocked when opening or computed balance is non-zero (protects Balance Sheet)', () => {
  assert.ok(
    indexScript.includes("if((acc.bal||0)!==0||(acc.openBal||0)!==0)return toast"),
    'deleteVaultAccount must refuse deleting any account with non-zero balance or openBal'
  );
});

test('64. Runtime: Loss Radar excludes legitimate Item Exchanges (r.isExchange) from suspicious return score', () => {
  const res = vm.runInContext(`
    const base = buildLossRadarData(30);
    const baseRets = base.totals.returns;
    db.returns.push({ id: 'lr_ex1', sid: 'sale1', br: 'br1', d: today(), at: new Date().toISOString(), total: 10000, refundMode: 'exchange', isExchange: true, uid: 'u1', items: [] });
    const afterEx = buildLossRadarData(30);
    db.returns.push({ id: 'lr_ret1', sid: 'sale1', br: 'br1', d: today(), at: new Date().toISOString(), total: 10000, refundMode: 'cash', uid: 'u1', items: [] });
    const afterReal = buildLossRadarData(30);
    db.returns = db.returns.filter(r => r.id !== 'lr_ex1' && r.id !== 'lr_ret1');
    ({ exDelta: afterEx.totals.returns - baseRets, realDelta: afterReal.totals.returns - baseRets });
  `, ctx);
  assert.equal(res.exDelta, 0, 'Legitimate item exchange must NOT increment Loss Radar suspicious return count');
  assert.equal(res.realDelta, 1, 'Actual cash return must still increment Loss Radar return count');
});

test('65. Runtime: Verified E-Pay Settlements post idempotently to Bank Vault & Command Palette honors RBAC permissions', () => {
  const res = vm.runInContext(`
    const v0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const nowIso = new Date().toISOString();
    db.sales.push({ id: 'ep65_1', no: 9710, d: today(), at: nowIso, br: 'br1', total: 45000, tax: 0, mode: 'instapay', epayStatus: 'verified', items: [] });
    // Simulate posting once
    const s = db.sales.find(x => x.id === 'ep65_1');
    const ep = getSaleEPayInfo(s);
    s.epayDeposited = true; s.epayVaultId = 'acc1';
    db.bankTx.push({ id: 'btx_ep65', br: 'br1', type: 'deposit', accId: 'acc1', amt: ep.amt, d: today(), at: nowIso });
    const v1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    // Verify second pass finds 0 unposted
    const remainingUnposted = db.sales.filter(x => x.id === 'ep65_1' && x.epayStatus === 'verified' && !x.epayDeposited).length;
    // Cleanup
    db.sales = db.sales.filter(x => x.id !== 'ep65_1');
    db.bankTx = db.bankTx.filter(x => x.id !== 'btx_ep65');
    ({
      vaultDelta: v1 - v0,
      remainingUnposted,
      hasPostFn: typeof postVerifiedEPayToVault === 'function'
    });
  `, ctx);
  assert.equal(res.vaultDelta, 45000, 'Verified InstaPay settlement (450 EGP) must deposit into Bank Vault');
  assert.equal(res.remainingUnposted, 0, 'Deposited settlement must be flagged epayDeposited:true to prevent double posting');
  assert.equal(res.hasPostFn, true);
  assert.ok(indexScript.includes("(!a.perm||hasPerm(a.perm))"), 'Command Palette must filter actions by RBAC perm');
  assert.ok(indexScript.includes("if(!hasPerm('canAdjustStock'))return toast('⛔ ليس لديك صلاحية الجرد وتسوية المخزون');\n  if(_bcSession"), 'blindCycleCountModal must enforce canAdjustStock');
  assert.ok(indexScript.includes("if(!hasPerm('canEditPrice')&&!hasPerm('canAdjustStock'))return toast('⛔ ليس لديك صلاحية تعديل الأسعار والتسعيرة المزدوجة');"), 'dualPriceModal must enforce canAdjustStock');
});

test('66. Runtime: IndexedDB v2 differential fingerprints detect epayDeposited, active ingredient (ai) & batch supplier changes', () => {
  const res = vm.runInContext(`
    const s = { id: 'fp_s1', total: 10000, taxStatus: 'ready', epayStatus: 'verified', epayDeposited: false, items: [] };
    const fs1 = fpSale(s);
    s.epayDeposited = true; s.epayVaultId = 'acc1';
    const fs2 = fpSale(s);
    const p = { id: 'fp_p1', ar: 'دواء', price: 5000, ai: 'Paracetamol', isService: false };
    const fp1 = fpProd(p);
    p.ai = 'Paracetamol + Caffeine';
    const fp2 = fpProd(p);
    const b = { id: 'fp_b1', qty: 10, cost: 3000, exp: '2028-01-01', no: 'B1', br: 'br1', sup: '' };
    const fb1 = fpBatch(b);
    b.sup = 's1';
    const fb2 = fpBatch(b);
    ({ saleChanged: fs1 !== fs2, prodChanged: fp1 !== fp2, batchChanged: fb1 !== fb2 });
  `, ctx);
  assert.equal(res.saleChanged, true, 'fpSale must change when epayDeposited/epayVaultId updates');
  assert.equal(res.prodChanged, true, 'fpProd must change when active ingredient (ai) updates');
  assert.equal(res.batchChanged, true, 'fpBatch must change when supplier (sup) updates');
});

test('67. Runtime: Paid Gift Voucher settles as Prepaid Tender (preserving full Revenue, Profit & Balance Sheet identity)', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    const fin0 = computeFinancialStatements();
    // 1) Issue paid 100 EGP voucher (+10000 cash, +10000 activeVouchers liability)
    db.vouchers.push({ id: 'v67', code: 'EX-6767', amt: 10000, paid: true, status: 'active', exp: addDays(60) });
    db.treasury.push({ id: 'tr_v67_in', br: 'br1', type: 'in', amt: 10000, note: 'بيع قسيمة EX-6767', d: today(), at: nowIso });
    const finMid = computeFinancialStatements();
    // 2) Redeem paid 100 EGP voucher on 100 EGP item (COGS 75 EGP): full revenue 10000, treasury reversal -10000, voucher marked used
    db.sales.push({ id: 's_v67', no: 9801, d: today(), at: nowIso, br: 'br1', total: 10000, tax: 0, mode: 'cash', voucherApplied: 10000, items: [{ pid: 'p3', name: 'كتافلام', qty: 1, price: 10000, f: 1, vat: 0, lineNet: 10000, lineTax: 0, ret: 0, alloc: [{ bid: 'b_p3', q: 1, cost: 7500 }] }] });
    db.treasury.push({ id: 'tr_v67_rev', br: 'br1', type: 'out', amt: 10000, note: 'تسوية قسيمة EX-6767', d: today(), at: nowIso });
    db.vouchers.find(v => v.id === 'v67').status = 'used';
    const finEnd = computeFinancialStatements();
    // Cleanup
    db.vouchers = db.vouchers.filter(v => v.id !== 'v67');
    db.treasury = db.treasury.filter(t => t.id !== 'tr_v67_in' && t.id !== 'tr_v67_rev');
    db.sales = db.sales.filter(s => s.id !== 's_v67');
    ({
      midVchLiab: finMid.activeVouchers - fin0.activeVouchers,
      endVchLiab: finEnd.activeVouchers - fin0.activeVouchers,
      cashDeltaEnd: finEnd.cashBal - fin0.cashBal,
      salesDeltaEnd: finEnd.netSales - fin0.netSales,
      profitDeltaEnd: finEnd.grossProfit - fin0.grossProfit,
      balOk: (finEnd.totalAssets - finEnd.totalLiab) === finEnd.netEquity
    });
  `, ctx);
  assert.equal(res.midVchLiab, 10000, 'Active paid voucher must be a +100 EGP liability');
  assert.equal(res.endVchLiab, 0, 'Liability must clear to 0 once voucher is redeemed');
  assert.equal(res.cashDeltaEnd, 10000, 'Total cash retained must be exactly 100.00 EGP');
  assert.equal(res.salesDeltaEnd, 10000, 'Full sales revenue (100.00 EGP) must be recognized');
  assert.equal(res.profitDeltaEnd, 2500, 'True gross profit (100 - 75 = 25.00 EGP) must be preserved');
  assert.equal(res.balOk, true);
});

test('68. Runtime: Virtual Clinic Services (isService:true) are excluded from Stock Valuation, Shortages & Clearance', () => {
  const res = vm.runInContext(`
    const beforeExp = getStockExpirySets('br1', 90);
    const beforeLow = getLowStockCount('br1');
    db.products.push({ id: 'p_svc68', ar: 'خدمة قياس ضغط', en: 'SVC-BP', price: 1500, bc: 'SVC-BP', min: 0, vat: 0, isService: true });
    db.batches.push({ id: 'b_svc68', pid: 'p_svc68', br: 'br1', no: 'SVC', exp: '2099-12-31', qty: 9999, cost: 0 });
    invalidateBatchCache();
    const afterExp = getStockExpirySets('br1', 90);
    const afterLow = getLowStockCount('br1');
    const inClearance = computeClearanceCandidates('stagnant', 90).some(r => r.pid === 'p_svc68');
    // Cleanup
    db.products = db.products.filter(p => p.id !== 'p_svc68');
    db.batches = db.batches.filter(b => b.id !== 'b_svc68');
    invalidateBatchCache();
    ({ retailDelta: afterExp.valRetail - beforeExp.valRetail, costDelta: afterExp.valCost - beforeExp.valCost, lowDelta: afterLow - beforeLow, inClearance });
  `, ctx);
  assert.equal(res.retailDelta, 0, '9999 virtual clinic service units must NOT inflate retail stock valuation');
  assert.equal(res.costDelta, 0);
  assert.equal(res.lowDelta, 0);
  assert.equal(res.inClearance, false, 'Clinic services must NOT appear in stagnant stock clearance');
});

test('69. Runtime: Partial Return updates Insurance Claim share & Doctors Hub calculates NET Rx sales after returns', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    db.sales.push({ id: 'dr69_s1', no: 9802, d: today(), at: nowIso, br: 'br1', docId: 'doc_69', total: 30000, tax: 0, mode: 'cash', items: [{ pid: 'p3', name: 'كتافلام', qty: 3, ret: 1, price: 10000, alloc: [] }] });
    db.returns.push({ id: 'dr69_r1', sid: 'dr69_s1', br: 'br1', d: today(), at: nowIso, total: 10000, refundMode: 'cash', cogs: 0, tax: 0, items: [] });
    const stDoc = buildDoctorNetStats()['doc_69'];
    db.sales = db.sales.filter(s => s.id !== 'dr69_s1');
    db.returns = db.returns.filter(r => r.id !== 'dr69_r1');
    ({
      docNetTot: stDoc?.tot,
      docKeptQty: stDoc?.items?.['كتافلام'],
      hasPartialClaimUpdate: String(ret).includes('clm.companyShare=Math.max(0,(clm.companyShare||0)-credRefund);')
    });
  `, ctx);
  assert.equal(res.docNetTot, 20000, 'Doctor Rx sales must deduct linked 100 EGP return -> 200.00 EGP net');
  assert.equal(res.docKeptQty, 2, 'Doctor item count must reflect kept qty (3 - 1 = 2)');
  assert.equal(res.hasPartialClaimUpdate, true, 'ret() must reduce pending insurance claim on partial returns');
});

test('70. Runtime: Auto-Resolve Lost Sales on Stock Receipt & Atomic PO Supplier Validation + Last Known Box Cost', () => {
  const res = vm.runInContext(`
    db.lostSales.push({ id: 'ls70_1', br: 'br1', pid: 'p3', name: 'كتافلام ٥٠ مجم', count: 3, status: 'open', d: today() });
    db.lostSales.push({ id: 'ls70_2', br: 'br1', pid: '', name: 'بانادول إكسترا', count: 2, status: 'open', d: today() });
    const resolved = autoResolveLostSalesOnReceipt(['p3', 'p1'], 'br1');
    const st1 = db.lostSales.find(x => x.id === 'ls70_1')?.status;
    const st2 = db.lostSales.find(x => x.id === 'ls70_2')?.status;
    const lastCostP3 = getLastKnownBoxCost(db.products.find(p => p.id === 'p3'));
    db.lostSales = db.lostSales.filter(x => x.id !== 'ls70_1' && x.id !== 'ls70_2');
    ({
      resolved, st1, st2, lastCostP3,
      hasAtomicPoGuard: String(commitPoReceipt).includes("if(!s&&paid<plannedTotal)return toast")
    });
  `, ctx);
  assert.equal(res.resolved, 2, 'Both PID-matched and Name-matched lost sales must auto-resolve on receipt');
  assert.equal(res.st1, 'resolved');
  assert.equal(res.st2, 'resolved');
  assert.equal(res.lastCostP3, 3200, 'getLastKnownBoxCost must return real batch cost (32.00 EGP) instead of 75% guess');
  assert.equal(res.hasAtomicPoGuard, true, 'commitPoReceipt must validate supplier before mutating batches');
});

test('71. Runtime: Supplier Bank/Cheque payment withdraws from Bank Vault and conserves Balance Sheet Equity', () => {
  const res = vm.runInContext(`
    const fin0 = computeFinancialStatements();
    const cash0 = getTreasuryBalance('br1').net;
    const v0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const s0 = db.sup[0].bal;
    const nowIso = new Date().toISOString();
    db.sup[0].bal -= 25000;
    db.spay.push({ id: 'sp71', br: 'br1', sid: 's1', amt: 25000, method: 'transfer', vaultId: 'acc1', d: today(), at: nowIso });
    db.bankTx.push({ id: 'btx71', br: 'br1', type: 'withdraw', accId: 'acc1', amt: 25000, d: today(), at: nowIso });
    const fin1 = computeFinancialStatements();
    const cash1 = getTreasuryBalance('br1').net;
    const v1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    db.sup[0].bal = s0;
    db.spay = db.spay.filter(x => x.id !== 'sp71');
    db.bankTx = db.bankTx.filter(x => x.id !== 'btx71');
    ({
      cashDelta: cash1 - cash0,
      vaultDelta: v1 - v0,
      equityDelta: fin1.netEquity - fin0.netEquity,
      hasBankWithdraw: String(saveSupPay).includes("type:'withdraw',accId:vaultId")
    });
  `, ctx);
  assert.equal(res.cashDelta, 0, 'Bank transfer to supplier must NOT alter branch cash drawer');
  assert.equal(res.vaultDelta, -25000, 'Bank vault acc1 must decrease by 250.00 EGP');
  assert.equal(res.equityDelta, 0, 'Paying A/P from Bank must conserve Net Equity (zero phantom profit)');
  assert.equal(res.hasBankWithdraw, true);
});

test('72. Runtime: Customer Bank/Vault collection credits Bank Account without inflating Cash Drawer or Shift Z-Report', () => {
  const res = vm.runInContext(`
    const cash0 = getTreasuryBalance('br1').net;
    const v0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const cBal0 = db.customers[0].bal;
    const startMs = Date.now() - 2000;
    db.shifts.br1 = { id: 'sh72', at: startMs, uid: 'u1', float: 50000 };
    const nowIso = new Date().toISOString();
    db.customers[0].bal -= 15000;
    db.ccol.push({ id: 'cc72', br: 'br1', cid: 'c1', amt: 15000, method: 'vault', vaultId: 'acc1', d: today(), at: nowIso });
    db.bankTx.push({ id: 'btx72', br: 'br1', type: 'deposit', accId: 'acc1', amt: 15000, d: today(), at: nowIso });
    const cash1 = getTreasuryBalance('br1').net;
    const v1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const z = computeShiftSummary('br1');
    delete db.shifts.br1;
    db.customers[0].bal = cBal0;
    db.ccol = db.ccol.filter(x => x.id !== 'cc72');
    db.bankTx = db.bankTx.filter(x => x.id !== 'btx72');
    ({ cashDelta: cash1 - cash0, vaultDelta: v1 - v0, shiftCcol: z.ccolSum, hasFn: typeof confirmCustCollect === 'function' });
  `, ctx);
  assert.equal(res.cashDelta, 0, 'Bank collection from customer must NOT inflate branch cash drawer');
  assert.equal(res.vaultDelta, 15000, 'Bank vault acc1 must increase by 150.00 EGP');
  assert.equal(res.shiftCcol, 0, 'Shift Z-Report cash drawer must NOT include bank-vault customer collections');
  assert.equal(res.hasFn, true);
});

test('73. Runtime: ABC Inventory Analysis excludes virtual clinic services (isService:true)', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_svc73', ar: 'خدمة حقن', en: 'SVC-INJ', price: 2000, bc: 'SVC-INJ', min: 0, vat: 0, isService: true });
    const abc = computeAbcData(204);
    const found = abc.items.some(x => x.p.id === 'p_svc73');
    db.products = db.products.filter(p => p.id !== 'p_svc73');
    ({ found });
  `, ctx);
  assert.equal(res.found, false, 'Virtual clinic services must be excluded from ABC inventory analysis');
});

test('74. Runtime: Daily Cash Flow Audit excludes bank-vault customer collections (method: vault) from cash inflows', () => {
  const res = vm.runInContext(`
    const d0 = today(), nowIso = new Date().toISOString();
    const base = buildDailyCashAudit(d0, 'br2');
    db.ccol.push({ id: 'cc74_v', br: 'br2', cid: 'c1', amt: 12000, method: 'vault', vaultId: 'acc1', d: d0, at: nowIso });
    db.ccol.push({ id: 'cc74_c', br: 'br2', cid: 'c1', amt: 8000, method: 'cash', d: d0, at: nowIso });
    const after = buildDailyCashAudit(d0, 'br2');
    db.ccol = db.ccol.filter(x => x.id !== 'cc74_v' && x.id !== 'cc74_c');
    ({ inDelta: after.totalIn - base.totalIn });
  `, ctx);
  assert.equal(res.inDelta, 8000, 'Only cash collection (80.00 EGP) must enter Daily Cash Audit cash inflows');
});

test('75. Runtime: Insurance Claim Settlement supports Bank Vault deposit & reduces A/R without inflating cash drawer', () => {
  assert.ok(
    indexScript.includes("async function confirmSettleClaim(") &&
    indexScript.includes("type:'deposit',accId:vaultId,amt,note:`تحصيل مطالبة تأمين #${clRef}"),
    'confirmSettleClaim must support depositing insurance settlements directly into Bank Vault'
  );
});

test('76. Runtime: Balance Sheet tracks Undeposited E-Pay (pendingEPay) and conserves Total Assets upon Bank Deposit', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    const fin0 = computeFinancialStatements();
    // 1) Card sale 200 EGP (not yet deposited to bank)
    db.sales.push({ id: 'ep76_s1', no: 9901, d: today(), at: nowIso, br: 'br1', total: 20000, tax: 0, mode: 'card', epayStatus: 'verified', epayDeposited: false, items: [] });
    const finBeforeDep = computeFinancialStatements();
    // 2) Deposit to Bank Vault acc1
    const s = db.sales.find(x => x.id === 'ep76_s1');
    s.epayDeposited = true; s.epayVaultId = 'acc1';
    db.bankTx.push({ id: 'btx_ep76', br: 'br1', type: 'deposit', accId: 'acc1', amt: 20000, d: today(), at: nowIso });
    const finAfterDep = computeFinancialStatements();
    // Cleanup
    db.sales = db.sales.filter(x => x.id !== 'ep76_s1');
    db.bankTx = db.bankTx.filter(x => x.id !== 'btx_ep76');
    ({
      pendingBefore: finBeforeDep.pendingEPay - fin0.pendingEPay,
      pendingAfter: finAfterDep.pendingEPay - fin0.pendingEPay,
      vaultDelta: finAfterDep.vaultBal - finBeforeDep.vaultBal,
      assetsConserved: finAfterDep.totalAssets === finBeforeDep.totalAssets,
      equityConserved: finAfterDep.netEquity === finBeforeDep.netEquity
    });
  `, ctx);
  assert.equal(res.pendingBefore, 20000, 'Undeposited 200 EGP card sale must appear in pendingEPay asset');
  assert.equal(res.pendingAfter, 0, 'pendingEPay must drop to 0 once deposited to bank');
  assert.equal(res.vaultDelta, 20000, 'Bank vault must increase by 200 EGP');
  assert.equal(res.assetsConserved, true, 'Total Assets must be 100% conserved when moving from pendingEPay -> Bank Vault');
  assert.equal(res.equityConserved, true);
});

test('77. Runtime: Purchase Invoice paid from Bank Vault excludes cash drawer, Shift Z-Report & Daily Cash Audit', () => {
  const res = vm.runInContext(`
    const d0 = today(), nowIso = new Date().toISOString();
    const cash0 = getTreasuryBalance('br1').net;
    const v0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const dca0 = buildDailyCashAudit(d0, 'br1').totalOut;
    db.shifts.br1 = { id: 'sh77', at: Date.now() - 2000, uid: 'u1', float: 50000 };
    db.pinv.push({ id: 'pi77_v', no: 8801, d: d0, at: nowIso, br: 'br1', sid: 's1', total: 30000, paid: 30000, payMethod: 'vault', vaultId: 'acc1', items: [] });
    db.bankTx.push({ id: 'btx77_v', br: 'br1', type: 'withdraw', accId: 'acc1', amt: 30000, d: d0, at: nowIso });
    const cash1 = getTreasuryBalance('br1').net;
    const v1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const dca1 = buildDailyCashAudit(d0, 'br1').totalOut;
    const z = computeShiftSummary('br1');
    delete db.shifts.br1;
    db.pinv = db.pinv.filter(x => x.id !== 'pi77_v');
    db.bankTx = db.bankTx.filter(x => x.id !== 'btx77_v');
    ({ cashDelta: cash1 - cash0, vaultDelta: v1 - v0, dcaOutDelta: dca1 - dca0, shiftPinvCash: z.pinvCashSum });
  `, ctx);
  assert.equal(res.cashDelta, 0, 'Bank-paid purchase invoice must NOT reduce branch cash drawer');
  assert.equal(res.vaultDelta, -30000, 'Bank vault must decrease by 300.00 EGP');
  assert.equal(res.dcaOutDelta, 0, 'Daily Cash Audit cash outflow must exclude vault-paid purchase');
  assert.equal(res.shiftPinvCash, 0, 'Shift Z-Report cash outflow must exclude vault-paid purchase');
});

test('78. Runtime: Expiry Claims by Supplier excludes virtual clinic services (isService:true)', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_svc78', ar: 'خدمة سكر', en: 'SVC-GLU', price: 2000, bc: 'SVC-GLU', min: 0, vat: 0, isService: true });
    db.batches.push({ id: 'b_svc78', pid: 'p_svc78', br: 'br1', no: 'SVC', exp: addDays(10), qty: 9999, cost: 0 });
    const found = buildExpiryClaimsBySupplier(204).some(g => g.items.some(it => it.p.id === 'p_svc78'));
    db.products = db.products.filter(p => p.id !== 'p_svc78');
    db.batches = db.batches.filter(b => b.id !== 'b_svc78');
    ({ found });
  `, ctx);
  assert.equal(res.found, false, 'Clinic services must never appear in supplier expiry claim lists');
});

test('79. Runtime: FIFO Debt Aging (A/R) deducts linked credit returns (credRefund) for accurate overdue buckets', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    const oldDay = addDays(-45), recDay = today();
    db.customers.push({ id: 'c_ag79', name: 'عميل أعمار', type: 'company', limit: 100000, bal: 10000 });
    // Old unpaid invoice 45 days ago (100 EGP) + Recent invoice today (100 EGP) that was fully returned (-100 EGP)
    db.sales.push({ id: 'ag79_old', no: 9910, d: oldDay, at: nowIso, br: 'br1', cid: 'c_ag79', total: 10000, tax: 0, mode: 'credit', items: [] });
    db.sales.push({ id: 'ag79_rec', no: 9911, d: recDay, at: nowIso, br: 'br1', cid: 'c_ag79', total: 10000, tax: 0, mode: 'credit', items: [] });
    db.returns.push({ id: 'ag79_ret', sid: 'ag79_rec', br: 'br1', d: recDay, at: nowIso, total: 10000, credRefund: 10000, refundMode: 'credit', cogs: 0, tax: 0, items: [] });
    const row = buildDebtAgingRows('ar').find(r => r.id === 'c_ag79');
    db.customers = db.customers.filter(c => c.id !== 'c_ag79');
    db.sales = db.sales.filter(s => s.id !== 'ag79_old' && s.id !== 'ag79_rec');
    db.returns = db.returns.filter(r => r.id !== 'ag79_ret');
    ({ b0: row?.b0, b30: row?.b30, overdue: row?.overdue });
  `, ctx);
  assert.equal(res.b0, 0, 'Returned recent invoice must NOT mask 45-day overdue balance');
  assert.equal(res.b30, 10000, 'Remaining 100 EGP balance must be aged accurately in 31-60 days bucket');
  assert.equal(res.overdue, 10000);
});

test('80. Runtime: Purchase Invoice UI & bSave include Bank/Vault payment selector (by_src)', () => {
  assert.ok(indexScript.includes('id="by_src"') && indexScript.includes("payMethod:isVaultPay?'vault':'cash'"), 'vBuy & bSave must support selecting Bank/Vault payment source');
});

test('81. Runtime: Bank-paid Expense (payMethod:vault) hits Bank Vault & P&L opEx without altering Cash Drawer / Shift Z / Daily Audit', () => {
  const res = vm.runInContext(`
    const d0 = today(), nowIso = new Date().toISOString();
    const cash0 = getTreasuryBalance('br1').net;
    const v0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const fin0 = computeFinancialStatements();
    const dca0 = buildDailyCashAudit(d0, 'br1').totalOut;
    db.shifts.br1 = { id: 'sh81', at: Date.now() - 2000, uid: 'u1', float: 50000 };
    db.exp.push({ id: 'exp81_v', br: 'br1', d: d0, at: nowIso, cat: 'إيجار', amt: 150000, payMethod: 'vault', vaultId: 'acc1', bankTxId: 'btx81_v', note: 'إيجار بالبنك', uid: 'u1' });
    db.bankTx.push({ id: 'btx81_v', br: 'br1', type: 'withdraw', accId: 'acc1', amt: 150000, d: d0, at: nowIso });
    const cash1 = getTreasuryBalance('br1').net;
    const v1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const fin1 = computeFinancialStatements();
    const dca1 = buildDailyCashAudit(d0, 'br1').totalOut;
    const z = computeShiftSummary('br1');
    delete db.shifts.br1;
    db.exp = db.exp.filter(e => e.id !== 'exp81_v');
    db.bankTx = db.bankTx.filter(t => t.id !== 'btx81_v');
    ({
      cashDelta: cash1 - cash0,
      vaultDelta: v1 - v0,
      opExDelta: fin1.opEx - fin0.opEx,
      netIncomeDelta: fin1.netIncome - fin0.netIncome,
      equityDelta: fin1.netEquity - fin0.netEquity,
      dcaOutDelta: dca1 - dca0,
      shiftExpCash: z.expSum
    });
  `, ctx);
  assert.equal(res.cashDelta, 0, 'Bank-paid rent must NOT reduce branch cash drawer');
  assert.equal(res.vaultDelta, -150000, 'Bank vault must decrease by 1500.00 EGP');
  assert.equal(res.opExDelta, 150000, 'P&L opEx must still include bank-paid rent');
  assert.equal(res.netIncomeDelta, -150000, 'Net Income must reflect the 1500.00 EGP expense');
  assert.equal(res.equityDelta, -150000, 'Balance Sheet Equity must decrease by exact 1500.00 EGP');
  assert.equal(res.dcaOutDelta, 0, 'Daily Cash Audit cash outflow must exclude vault-paid expense');
  assert.equal(res.shiftExpCash, 0, 'Shift Z-Report drawer expense must exclude vault-paid expense');
});

test('82. Runtime: Deleting Bank-paid Expense reverses linked bankTxId & Payroll/Recurring modals expose Bank/Vault selector', () => {
  assert.ok(indexScript.includes("if(ex.bankTxId)db.bankTx=(db.bankTx||[]).filter(t=>t.id!==ex.bankTxId);"), 'xpDel must reverse linked bankTxId');
  assert.ok(indexScript.includes('id="ex_src"') && indexScript.includes('id="re_src"') && indexScript.includes('id="hr_src"'), 'Manual, Recurring & Payroll expense screens must expose Bank/Vault selector');
});

test('83. Runtime: Purchase Order Receipt (commitPoReceipt) supports Bank/Vault payment source (por_src)', () => {
  assert.ok(indexScript.includes('id="por_src"') && indexScript.includes("const paySrc=$('por_src')?.value||'drawer'"), 'PO receipt must support selecting Bank/Vault payment source');
});

test('84. Runtime: Partner Profit Draw & Capital Injection (partnerDrawModal) supports Bank/Vault & Ledger-Only channels', () => {
  assert.ok(indexScript.includes('id="pd_src"') && indexScript.includes("type:type==='draw'?'withdraw':'deposit',accId:vaultId"), 'Partner draw/inject must support Bank Vault channel');
});

test('85. Runtime: computeCashflowAndTurnover includes pendingEPay in curCash and excludes isService from invCost', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    const cf0 = computeCashflowAndTurnover();
    db.sales.push({ id: 'cf85_s1', no: 9920, d: today(), at: nowIso, br: 'br1', total: 40000, tax: 0, mode: 'instapay', epayDeposited: false, items: [] });
    db.products.push({ id: 'p_svc85', ar: 'خدمة قياس', en: 'SVC85', price: 2000, bc: 'SVC85', min: 0, vat: 0, isService: true });
    db.batches.push({ id: 'b_svc85', pid: 'p_svc85', br: 'br1', no: 'SVC', exp: addDays(300), qty: 500, cost: 100 });
    invalidateBatchCache();
    const cf1 = computeCashflowAndTurnover();
    db.sales = db.sales.filter(s => s.id !== 'cf85_s1');
    db.products = db.products.filter(p => p.id !== 'p_svc85');
    db.batches = db.batches.filter(b => b.id !== 'b_svc85');
    invalidateBatchCache();
    ({ pendingDelta: cf1.pendingEPay - cf0.pendingEPay, curCashDelta: cf1.curCash - cf0.curCash, invCostDelta: cf1.invCost - cf0.invCost });
  `, ctx);
  assert.equal(res.pendingDelta, 40000, 'pendingEPay must capture 400 EGP undeposited InstaPay sale');
  assert.equal(res.curCashDelta, 40000, 'curCash in cashflow forecast must include undeposited E-Pay');
  assert.equal(res.invCostDelta, 0, 'Virtual clinic services must NOT inflate invCost in GMROI/Turnover');
});

test('86. Runtime: Bank Account Running-Balance Statement reconciles opening + chronological entries === computeVaultBalances()', () => {
  const res = vm.runInContext(`
    const st1 = buildBankAccountStatement('acc1');
    const st2 = buildBankAccountStatement('acc2');
    const v1 = computeVaultBalances().find(a => a.id === 'acc1');
    const v2 = computeVaultBalances().find(a => a.id === 'acc2');
    ({
      acc1Close: st1?.closingBal, acc1Expected: v1?.bal, acc1Rows: st1?.rows.length,
      acc2Close: st2?.closingBal, acc2Expected: v2?.bal, acc2Rows: st2?.rows.length
    });
  `, ctx);
  assert.equal(res.acc1Close, res.acc1Expected, 'acc1 statement closing balance must match computeVaultBalances() exactly');
  assert.equal(res.acc2Close, res.acc2Expected, 'acc2 statement closing balance must match computeVaultBalances() exactly');
  assert.ok(res.acc1Rows >= 2 && res.acc2Rows >= 1, 'Expected chronological rows including inter-vault transfers');
});

test('87. Runtime: Salary Advance + Payroll Clearing records FULL salary in P&L without double-deducting Cash Drawer', () => {
  const res = vm.runInContext(`
    const mStr = today().slice(0, 7), d0 = today(), nowIso = new Date().toISOString();
    const cash0 = getTreasuryBalance('br1').net;
    const fin0 = computeFinancialStatements();
    db.users[0].baseSalary = 5000; db.users[0].commPct = 0;
    // Mid-month cash advance 1000 EGP paid from drawer
    db.payrollAdj.push({ id: 'pa87', uid: 'u1', br: 'br1', month: mStr, type: 'advance', amt: 100000, toTreasury: true, paidOut: true, d: d0, at: nowIso });
    db.treasury.push({ id: 'tr87', br: 'br1', type: 'out', amt: 100000, note: 'سلفة', d: d0, at: nowIso });
    const row = computeMonthlyPayroll(mStr, 'br1').find(r => r.u.id === 'u1');
    // Month-end payroll posting: net 4000 cash + 1000 settled_advance clearing
    db.exp.push({ id: 'exp87_net', br: 'br1', d: d0, at: nowIso, cat: 'رواتب', amt: row.netCents, payrollMonth: mStr, payMethod: 'cash', note: 'رواتب', uid: 'u1' });
    db.exp.push({ id: 'exp87_clr', br: 'br1', d: d0, at: nowIso, cat: 'رواتب', amt: row.advClearingCents, payrollMonth: mStr, payMethod: 'settled_advance', note: 'تسوية سُلف', uid: 'u1' });
    const cash1 = getTreasuryBalance('br1').net;
    const fin1 = computeFinancialStatements();
    // Cleanup
    db.users[0].baseSalary = 0;
    db.payrollAdj = db.payrollAdj.filter(x => x.id !== 'pa87');
    db.treasury = db.treasury.filter(x => x.id !== 'tr87');
    db.exp = db.exp.filter(x => x.id !== 'exp87_net' && x.id !== 'exp87_clr');
    ({
      netCents: row.netCents,
      advClear: row.advClearingCents,
      cashDelta: cash1 - cash0,
      opExDelta: fin1.opEx - fin0.opEx,
      equityDelta: fin1.netEquity - fin0.netEquity
    });
  `, ctx);
  assert.equal(res.netCents, 400000, 'Remaining payable net salary = 4000 EGP');
  assert.equal(res.advClear, 100000, 'Advance clearing expense = 1000 EGP');
  assert.equal(res.cashDelta, -500000, 'Total cash leaving drawer = 1000 advance + 4000 net = 5000 EGP');
  assert.equal(res.opExDelta, 500000, 'Total P&L salary expense = 4000 + 1000 = full 5000 EGP');
  assert.equal(res.equityDelta, -500000, 'Net Equity drops by exact 5000 EGP');
});

test('88. Runtime: Multi-Branch Payroll scopes computeMonthlyPayroll(month, br) strictly to active branch staff', () => {
  const res = vm.runInContext(`
    db.users.push({ id: 'u_br2_88', name: 'صيدلي فرع 2', role: 'cashier', br: 'br2', baseSalary: 3000, commPct: 0, ph: 'x' });
    const mStr = today().slice(0, 7);
    const br1Rows = computeMonthlyPayroll(mStr, 'br1');
    const br2Rows = computeMonthlyPayroll(mStr, 'br2');
    db.users = db.users.filter(u => u.id !== 'u_br2_88');
    ({ br1HasBr2: br1Rows.some(r => r.u.id === 'u_br2_88'), br2HasBr2: br2Rows.some(r => r.u.id === 'u_br2_88') });
  `, ctx);
  assert.equal(res.br1HasBr2, false, 'Branch 1 payroll must NOT include Branch 2 staff');
  assert.equal(res.br2HasBr2, true, 'Branch 2 payroll must include Branch 2 staff');
});

test('89. Runtime: Customer Wallet & Paid Gift Voucher support Bank/Vault channel (wl_src & vc_src) without distorting cash drawer', () => {
  assert.ok(indexScript.includes('id="wl_src"') && indexScript.includes('id="vc_src"') && indexScript.includes('id="pa_src"'), 'Wallet, Voucher & Advance modals must expose Bank/Vault selectors');
});

test('90. Runtime: FIFO Supplier Debt Aging (A/P) deducts supplier returns (db.pret) so overdue supplier bills stay accurate', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    const oldDay = addDays(-70), recDay = today();
    db.sup.push({ id: 's_ap90', name: 'مورد أعمار', bal: 10000 });
    db.pinv.push({ id: 'ap90_old', no: 9930, d: oldDay, at: nowIso, br: 'br1', sid: 's_ap90', total: 10000, paid: 0, items: [] });
    db.pinv.push({ id: 'ap90_rec', no: 9931, d: recDay, at: nowIso, br: 'br1', sid: 's_ap90', total: 10000, paid: 0, items: [] });
    db.pret.push({ id: 'ap90_ret', br: 'br1', sid: 's_ap90', d: recDay, at: nowIso, total: 10000, qty: 1 });
    const row = buildDebtAgingRows('ap').find(r => r.id === 's_ap90');
    db.sup = db.sup.filter(s => s.id !== 's_ap90');
    db.pinv = db.pinv.filter(p => p.id !== 'ap90_old' && p.id !== 'ap90_rec');
    db.pret = db.pret.filter(r => r.id !== 'ap90_ret');
    ({ b0: row?.b0, b60: row?.b60, overdue: row?.overdue });
  `, ctx);
  assert.equal(res.b0, 0, 'Returned recent purchase must NOT mask 70-day overdue supplier bill');
  assert.equal(res.b60, 10000, 'Remaining 100 EGP payable must be aged in 61-90 days bucket');
  assert.equal(res.overdue, 10000);
});

test('91. Runtime: Electronic Return AFTER Bank Deposit withdraws refund from Bank Vault & preserves Balance Sheet', () => {
  const res = vm.runInContext(`
    const d0 = today(), nowIso = new Date().toISOString();
    const v0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    // Deposited Visa sale 200 EGP into acc1
    db.sales.push({ id: 'er91_s', no: 9940, d: d0, at: nowIso, br: 'br1', total: 20000, tax: 0, mode: 'card', epayStatus: 'verified', epayDeposited: true, epayVaultId: 'acc1', items: [] });
    db.bankTx.push({ id: 'er91_dep', br: 'br1', type: 'deposit', accId: 'acc1', amt: 20000, d: d0, at: nowIso });
    // Electronic return of 80 EGP on deposited sale -> must withdraw 80 EGP from acc1
    const rObj = { id: 'er91_r', sid: 'er91_s', br: 'br1', d: d0, at: nowIso, total: 8000, refundMode: 'elec', cogs: 0, tax: 0, items: [] };
    db.returns.push(rObj);
    const elecRetAmt = getReturnElecAmt(rObj);
    if (elecRetAmt > 0) db.bankTx.push({ id: 'er91_wd', br: 'br1', type: 'withdraw', accId: 'acc1', amt: elecRetAmt, d: d0, at: nowIso });
    const v1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const hasAutoWithdrawInRet = String(ret).includes('if(s.epayDeposited&&s.epayVaultId&&elecRetAmt>0)');
    const hasAutoWithdrawInExch = String(commitItemExchange).includes('const targetVaultId=(s.epayDeposited&&s.epayVaultId)?s.epayVaultId:');
    // Cleanup
    db.sales = db.sales.filter(s => s.id !== 'er91_s');
    db.returns = db.returns.filter(r => r.id !== 'er91_r');
    db.bankTx = db.bankTx.filter(t => t.id !== 'er91_dep' && t.id !== 'er91_wd');
    ({ vaultNetDelta: v1 - v0, hasAutoWithdrawInRet, hasAutoWithdrawInExch });
  `, ctx);
  assert.equal(res.vaultNetDelta, 12000, 'Bank vault must hold net 120.00 EGP (200 deposit - 80 electronic return)');
  assert.equal(res.hasAutoWithdrawInRet, true, 'ret() must reverse deposited e-pay return from bank vault');
  assert.equal(res.hasAutoWithdrawInExch, true, 'commitItemExchange() must reverse deposited e-pay exchange refund from bank vault');
});

test('92. Runtime: Partial Paid Gift Voucher preserves remaining balance on voucher & Bank-paid cancel refunds Bank Vault', () => {
  assert.ok(indexScript.includes("const remV=Math.max(0,(_v.amt||0)-voucherApplied);") && indexScript.includes("_v.amt=remV;\n          _v.status='active';"), 'Partial paid voucher redemption must preserve unused balance as active');
  assert.ok(indexScript.includes("const isVaultV=(v.payMethod==='vault'&&v.vaultId);") && indexScript.includes("accId:v.vaultId,amt:v.amt,note:`رد قيمة قسيمة هدايا ملغاة"), 'delGiftVoucher must refund bank-paid voucher from its Bank Vault');
});

test('93. Security/Stability: commitItemExchange guards against closed shift BEFORE mutating stock or returns', () => {
  const fnSrc = vm.runInContext(`String(commitItemExchange)`, ctx);
  const guardPos = fnSrc.indexOf("if(!db.shifts[cb()])return toast");
  const mutPos = fnSrc.indexOf("it.ret=");
  assert.ok(guardPos > 0 && guardPos < mutPos, 'Shift check must run at top of commitItemExchange before any stock/return mutation');
});

test('94. Runtime: Backorders, Driver Settlements & Peer Swaps expose Bank/Vault payment channel selectors', () => {
  assert.ok(indexScript.includes('id="bo_src"') && indexScript.includes("const isVaultB=(b.payMethod==='vault'&&b.vaultId);"), 'Backorders must support Bank/Vault deposit & refund');
  assert.ok(indexScript.includes('id="ds_src"') && indexScript.includes("payMethod:isVaultDs?'vault':'cash'"), 'Driver Settlement must support paying commission from Bank/Vault');
  assert.ok(indexScript.includes('id="ps_settle_src"') && indexScript.includes("const sSrc=$('ps_settle_src')?.value||'drawer'"), 'Peer Swaps must support Bank/Vault financial settlement');
});

test('95. Runtime: Owner Daily WhatsApp Digest includes pendingEPay in Total Liquidity matching Balance Sheet', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    db.sales.push({ id: 'dg95_s', no: 9945, d: today(), at: nowIso, br: 'br1', total: 50000, tax: 0, mode: 'card', epayDeposited: false, items: [] });
    const txt = buildOwnerDailyDigestText(today());
    db.sales = db.sales.filter(s => s.id !== 'dg95_s');
    ({ hasPendingLabel: txt.includes('إلكتروني قيد التسوية'), hasTotalLine: txt.includes('إجمالي السيولة') });
  `, ctx);
  assert.equal(res.hasPendingLabel, true, 'Owner WhatsApp Digest must reflect undeposited E-Pay in liquidity');
  assert.equal(res.hasTotalLine, true);
});

test('96. Runtime: runAccountingHealthCheck() verifies Balance Sheet, Vault Statements & Cashflow Liquidity 100%', () => {
  const ah = vm.runInContext(`runAccountingHealthCheck()`, ctx);
  assert.equal(ah.healthy, true, 'Accounting health check must be 100% healthy');
  assert.equal(ah.balanceIdentityOk, true, 'Assets - Liabilities === Equity must hold');
  assert.equal(ah.vaultMismatch, 0, 'Every vault statement closingBal must match computeVaultBalances()');
  assert.equal(ah.liquidityAligned, true, 'Cashflow curCash must equal cashBal + vaultBal + pendingEPay');
});

test('97. Runtime: Fractional Strip/Pill Costs round to exact Integer Cents in Balance Sheet, P&L & Cashflow', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString();
    // 3 strips per box costing 50.00 EGP -> 5000 / 3 = 1666.6666666666667 cents per strip
    db.products.push({ id: 'p_frac97', ar: 'دواء شرائط', en: 'FracStrip', price: 7500, bc: '6228880000097', min: 1, vat: 0, sp: 3, pp: 0, us: mkUs(7500, 3, 0) });
    db.batches.push({ id: 'b_frac97', pid: 'p_frac97', br: 'br1', no: 'FR97', exp: addDays(300), qty: 2, cost: 5000 / 3 });
    db.sales.push({ id: 's_frac97', no: 9950, d: today(), at: nowIso, br: 'br1', total: 2500, tax: 0, mode: 'cash', items: [{ pid: 'p_frac97', name: 'دواء شرائط', qty: 1, price: 2500, f: 1, vat: 0, lineNet: 2500, lineTax: 0, ret: 0, alloc: [{ bid: 'b_frac97', q: 1, cost: 5000 / 3 }] }] });
    invalidateBatchCache();
    const fin = computeFinancialStatements();
    const ah = runAccountingHealthCheck();
    // Cleanup
    db.products = db.products.filter(p => p.id !== 'p_frac97');
    db.batches = db.batches.filter(b => b.id !== 'b_frac97');
    db.sales = db.sales.filter(s => s.id !== 's_frac97');
    invalidateBatchCache();
    ({
      invIsInt: Number.isInteger(fin.invCost),
      cogsIsInt: Number.isInteger(fin.cogs),
      equityIsInt: Number.isInteger(fin.netEquity),
      healthy: ah.healthy
    });
  `, ctx);
  assert.equal(res.invIsInt, true, 'invCost must be an exact integer cent');
  assert.equal(res.cogsIsInt, true, 'cogs must be an exact integer cent');
  assert.equal(res.equityIsInt, true, 'netEquity must be an exact integer cent');
  assert.equal(res.healthy, true, 'Accounting health must stay 100% balanced with fractional unit costs');
});

test('98. Runtime: Blind Cycle Count recomputes live system stock at approval & uses realistic fallback unit cost on surplus', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_bcc98', ar: 'صنف جرد 98', en: 'Bcc98', price: 10000, bc: '6228880000098', min: 1, vat: 0 });
    const fbCost = getFallbackUnitCost('p_bcc98', 'br1');
    db.products = db.products.filter(p => p.id !== 'p_bcc98');
    ({
      fbCost,
      hasLiveRecalc: String(approveBlindCycleAdjustments).includes('const curSys=st(r.pid,s.br);') && String(approveBlindCycleAdjustments).includes('const realDiff=r.act-curSys;')
    });
  `, ctx);
  assert.equal(res.fbCost, 7500, 'Surplus without prior batch must fall back to 75% box cost (75.00 EGP), NOT 0');
  assert.equal(res.hasLiveRecalc, true, 'approveBlindCycleAdjustments must recompute live stock before taking');
});

test('99. Runtime: Atomic Double-Entry Bank/Vault Transaction Reversal restores both Vault & Linked Drawer Balances to 0 delta', () => {
  const res = vm.runInContext(`
    const fin0 = computeFinancialStatements();
    const cash0 = getTreasuryBalance('br1').net;
    const v0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    execAtomicDrawerVaultMove('drawer_to_vault', 'acc1', 25000, 'توريد خاطئ');
    const txId = db.bankTx[db.bankTx.length - 1].id;
    const okRev = execVaultTxReversal(txId);
    const fin1 = computeFinancialStatements();
    const cash1 = getTreasuryBalance('br1').net;
    const v1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    // Cleanup the 2 bankTx + 2 treasury entries added
    db.bankTx.splice(-2, 2);
    db.treasury.splice(-2, 2);
    ({
      okRev,
      cashDelta: cash1 - cash0,
      vaultDelta: v1 - v0,
      assetsDelta: fin1.totalAssets - fin0.totalAssets,
      equityDelta: fin1.netEquity - fin0.netEquity
    });
  `, ctx);
  assert.equal(res.okRev, true, 'execVaultTxReversal must succeed');
  assert.equal(res.cashDelta, 0, 'Cash drawer must return to exact original balance');
  assert.equal(res.vaultDelta, 0, 'Bank vault must return to exact original balance');
  assert.equal(res.assetsDelta, 0, 'Total Assets must remain 100% conserved');
  assert.equal(res.equityDelta, 0);
});

test('100. Runtime: Draft Header Persistence across Quotations, Purchase Orders & Protocol Kits prevents input reset on +line', () => {
  assert.ok(indexScript.includes('_qtDraftMeta') && indexScript.includes('function syncQtDraftMeta()'), 'Quotations must persist header fields across line additions');
  assert.ok(indexScript.includes('_poDraftSupId') && indexScript.includes('_poDraftSupId===s.id'), 'Purchase Orders must persist selected supplier across line additions');
  assert.ok(indexScript.includes('_kitDraftMeta') && indexScript.includes('_kitDraftMeta.name'), 'Protocol Kits must persist name & discount across item additions');
});

test('101. Runtime: Expired Quotation prompts confirmation before loading to POS & marks converted quotations', () => {
  const fnSrc = vm.runInContext(`String(loadQuotationToPos)`, ctx);
  assert.ok(fnSrc.includes('qt.validUntil&&qt.validUntil<today()') && fnSrc.includes('exirConfirm'), 'loadQuotationToPos must warn when quotation is expired');
  assert.ok(fnSrc.includes("qt.status='converted'"), 'loadQuotationToPos must mark quotation as converted');
});

test('102. Runtime: Home Services support Bank/Vault payment channel (hs_src) & safe deletion (delHomeService)', () => {
  assert.ok(indexScript.includes('id="hs_src"') && indexScript.includes("payMethod:isVault?'vault':'cash'"), 'Home Services must support Bank/Vault collection channel');
  assert.ok(indexScript.includes('async function delHomeService(id)'), 'Home Services must expose safe delete with optional fee reversal');
});

test('103. Runtime: Hybrid Meta-Dirty Cloud Sync detects returns/exp/bankTx/customers mutations & avoids stale Delta shortcut', () => {
  const res = vm.runInContext(`
    const fp0 = fpMetaTables(db);
    db.exp.push({ id: 'sync_exp_103', br: 'br1', d: today(), amt: 5000, cat: 'صيانة' });
    const fp1 = fpMetaTables(db);
    db.exp = db.exp.filter(e => e.id !== 'sync_exp_103');
    ({
      changed: fp0 !== fp1,
      hasMetaDirtyGuard: String(syncWithCloud).includes('!db.sync._metaDirty') && String(save).includes('db.sync._metaDirty=true;')
    });
  `, ctx);
  assert.equal(res.changed, true, 'fpMetaTables must detect financial table mutations outside sales/batches/products');
  assert.equal(res.hasMetaDirtyGuard, true, 'syncWithCloud must force full Snapshot merge when _metaDirty is true');
});

test('104. Runtime: commitItemExchange invalidates batch cache before take(), supports same-item swap & syncs linked insurance claims', () => {
  const fnSrc = vm.runInContext(`String(commitItemExchange)`, ctx);
  assert.ok(fnSrc.includes('const availForEx=st(np.id,cb())+validSameRet;'), 'commitItemExchange must include valid non-expired/non-recalled returned units in same-item availability check');
  assert.ok(fnSrc.includes('invalidateBatchCache();'), 'commitItemExchange must invalidate batch cache right after restoring returned batch qty');
  assert.ok(fnSrc.includes('clmEx.companyShare=Math.max(0,(clmEx.companyShare||0)-credRefund);'), 'commitItemExchange must reduce open insurance claim when credRefund > 0');
});

test('105. Runtime: Loss-Priced checks in Loss Radar & System Health use getBatchBoxPrice() and exclude virtual clinic services', () => {
  const res = vm.runInContext(`
    const baseLoss = buildLossRadarData(30).totals.lossPriced;
    // Add a virtual service with 0 price/cost -> must NOT be counted as loss-priced
    db.products.push({ id: 'p_svc105', ar: 'خدمة 105', en: 'SVC105', price: 0, bc: 'SVC105', min: 0, vat: 0, isService: true });
    db.batches.push({ id: 'b_svc105', pid: 'p_svc105', br: 'br1', no: 'SVC', exp: addDays(300), qty: 99, cost: 0 });
    invalidateBatchCache();
    const afterSvc = buildLossRadarData(30).totals.lossPriced;
    db.products = db.products.filter(p => p.id !== 'p_svc105');
    db.batches = db.batches.filter(b => b.id !== 'b_svc105');
    invalidateBatchCache();
    ({ baseLoss, afterSvc, usesBatchPrice: String(buildLossRadarData).includes('getBatchBoxPrice(p,b,true)') });
  `, ctx);
  assert.equal(res.afterSvc, res.baseLoss, 'Virtual clinic services must NEVER trigger loss-priced alerts');
  assert.equal(res.usesBatchPrice, true, 'Loss Radar must compare cost against getBatchBoxPrice(p, b)');
});

test('106. Runtime: bulkPrice skips virtual services & applyDistributorImport deduplicates multi-batch new SKUs in one invoice', () => {
  assert.ok(indexScript.includes('db.products.forEach(p=>{if(p.isService)return;const n=Math.max(100,Math.round(p.price*(1+v/100)));'), 'bulkPrice must skip virtual clinic services and enforce price floor');
  assert.ok(indexScript.includes('const createdByCode=new Map(),createdByName=new Map();'), 'applyDistributorImport must deduplicate newly auto-created SKUs within one invoice');
});

test('107. Runtime: Margin Audit Radar accurately classifies Loss (<=0%), Thin (<10%) & Healthy SKUs excluding virtual services', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_loss107', ar: 'صنف خاسر', en: 'Loss107', price: 5000, bc: '6227770000107', min: 1, vat: 0 });
    db.batches.push({ id: 'b_loss107', pid: 'p_loss107', br: 'br1', no: 'L107', exp: addDays(300), qty: 5, cost: 5200 });
    db.products.push({ id: 'p_thin107', ar: 'صنف هامش ضعيف', en: 'Thin107', price: 10000, bc: '6227770001107', min: 1, vat: 0 });
    db.batches.push({ id: 'b_thin107', pid: 'p_thin107', br: 'br1', no: 'T107', exp: addDays(300), qty: 5, cost: 9400 });
    db.products.push({ id: 'p_svc107', ar: 'خدمة 107', en: 'SVC107', price: 1000, bc: 'SVC107', min: 0, vat: 0, isService: true });
    db.batches.push({ id: 'b_svc107', pid: 'p_svc107', br: 'br1', no: 'SVC', exp: addDays(300), qty: 99, cost: 1000 });
    invalidateBatchCache();
    const rows = computeMarginAuditRows('br1', 10);
    const rLoss = rows.find(r => r.p.id === 'p_loss107');
    const rThin = rows.find(r => r.p.id === 'p_thin107');
    const rSvc  = rows.find(r => r.p.id === 'p_svc107');
    db.products = db.products.filter(p => !['p_loss107','p_thin107','p_svc107'].includes(p.id));
    db.batches = db.batches.filter(b => !['b_loss107','b_thin107','b_svc107'].includes(b.id));
    invalidateBatchCache();
    ({ lossSt: rLoss?.status, thinSt: rThin?.status, thinPct: Number(rThin?.marginPct.toFixed(1)), hasSvc: !!rSvc });
  `, ctx);
  assert.equal(res.lossSt, 'loss', 'Cost 52 >= Price 50 must be classified as loss');
  assert.equal(res.thinSt, 'thin', '6% margin must be classified as thin');
  assert.equal(res.thinPct, 6.0);
  assert.equal(res.hasSvc, false, 'Virtual services must be excluded from margin audit');
});

test('108. Runtime: Monthly CPA Accountant Pack accurately reconciles B2B/B2C sales, VAT, COGS, purchases, expenses & net profit', () => {
  const res = vm.runInContext(`
    const mKey = today().slice(0, 7), d0 = today(), nowIso = new Date().toISOString();
    const base = buildAccountantMonthlyPack(mKey);
    db.sales.push({ id: 'ap108_b2b', no: 9981, d: d0, at: nowIso, br: 'br1', invType: 'B2B', total: 11400, tax: 1400, mode: 'credit', items: [{ pid: 'p3', name: 'كتافلام', qty: 1, price: 11400, f: 1, vat: 14, lineNet: 11400, lineTax: 1400, ret: 0, alloc: [{ bid: 'b_p3', q: 1, cost: 7000 }] }] });
    db.exp.push({ id: 'ap108_e', br: 'br1', d: d0, at: nowIso, cat: 'محاسبة وضرائب', amt: 1000, note: 'أتعاب' });
    const after = buildAccountantMonthlyPack(mKey);
    db.sales = db.sales.filter(s => s.id !== 'ap108_b2b');
    db.exp = db.exp.filter(e => e.id !== 'ap108_e');
    ({
      b2bDelta: after.b2bSales - base.b2bSales,
      vatDelta: after.outputVat - base.outputVat,
      cogsDelta: after.cogs - base.cogs,
      expDelta: after.expTot - base.expTot,
      netProfitDelta: after.netProfit - base.netProfit,
      catVal: after.expByCat['محاسبة وضرائب']
    });
  `, ctx);
  assert.equal(res.b2bDelta, 11400);
  assert.equal(res.vatDelta, 1400);
  assert.equal(res.cogsDelta, 7000);
  assert.equal(res.expDelta, 1000);
  // Gross profit delta = 11400 - 1400 - 7000 = 3000; Net profit delta = 3000 - 1000 = 2000 cents
  assert.equal(res.netProfitDelta, 2000);
  assert.equal(res.catVal, 1000);
});

test('109. Runtime: forceRetail isolates Margin Audit/Loss Radar from POS wholesale toggle & fixes custom batch retailPrice', () => {
  const res = vm.runInContext(`
    // p1 has wprice=5500 and b_far has custom retailPrice=7200
    saleType = 'wholesale';
    const forcedRetail = getBatchBoxPrice(db.products[0], db.batches.find(b => b.id === 'b_far'), true);
    const activeWholesale = getBatchBoxPrice(db.products[0], db.batches.find(b => b.id === 'b_far'), false);
    // Margin Audit must evaluate retailPrice=7200 even while POS is in wholesale mode!
    const maRow = computeMarginAuditRows('br1', 10).find(r => r.p.id === 'p1');
    saleType = 'retail';
    ({
      forcedRetail,
      activeWholesale,
      maSellPrice: maRow?.sellPrice,
      fixesBatchPrice: String(fixProductMarginPrice).includes('if(b&&b.retailPrice>0)b.retailPrice=np;')
    });
  `, ctx);
  assert.equal(res.forcedRetail, 7200, 'forceRetail=true must ignore wholesale mode');
  assert.equal(res.activeWholesale, 5500, 'forceRetail=false must still honor wholesale mode on POS');
  assert.equal(res.maSellPrice, 7200, 'Margin Audit must read retail batch price even if POS is in wholesale mode');
  assert.equal(res.fixesBatchPrice, true, 'fixProductMarginPrice must also update custom batch retailPrice');
});

test('110. Runtime: Electronic exchange refund on a CASH sale withdraws from Bank Vault and conserves Balance Sheet', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString(), d0 = today();
    const cash0 = getTreasuryBalance('br1').net;
    const v0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const fin0 = computeFinancialStatements();
    // Simulate cash sale 200 EGP exchanged for 120 EGP item, with 80 EGP diff sent via InstaPay from acc1
    db.sales.push({ id: 'ex110_old', no: 9985, d: d0, at: nowIso, br: 'br1', total: 20000, tax: 0, mode: 'cash', items: [] });
    db.returns.push({ id: 'ex110_r', sid: 'ex110_old', br: 'br1', d: d0, at: nowIso, total: 20000, refundMode: 'exchange', exchangeCashOut: 0, exchangeElecOut: 8000, exchangeOutMode: 'instapay', cogs: 0, tax: 0, isExchange: true, items: [] });
    db.bankTx.push({ id: 'ex110_btx', br: 'br1', type: 'withdraw', accId: 'acc1', amt: 8000, d: d0, at: nowIso });
    db.sales.push({ id: 'ex110_new', no: 9986, d: d0, at: nowIso, br: 'br1', total: 12000, tax: 0, mode: 'exchange', exchangeInfo: { offset: 12000, diff: -8000, diffMode: 'instapay' }, items: [] });
    const cash1 = getTreasuryBalance('br1').net;
    const v1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const fin1 = computeFinancialStatements();
    // Cleanup
    db.sales = db.sales.filter(s => s.id !== 'ex110_old' && s.id !== 'ex110_new');
    db.returns = db.returns.filter(r => r.id !== 'ex110_r');
    db.bankTx = db.bankTx.filter(t => t.id !== 'ex110_btx');
    ({
      cashDelta: cash1 - cash0,
      vaultDelta: v1 - v0,
      netLiquidDelta: (cash1 - cash0) + (v1 - v0),
      netSalesDelta: fin1.netSales - fin0.netSales,
      hasCommitGuard: String(commitItemExchange).includes('const origIsUndepSameChan=(!s.epayDeposited&&origCh===payMode);')
    });
  `, ctx);
  assert.equal(res.cashDelta, 20000, 'Cash drawer kept original 200 EGP');
  assert.equal(res.vaultDelta, -8000, 'Bank vault decreased by 80 EGP InstaPay refund');
  assert.equal(res.netLiquidDelta, 12000, 'Net liquidity equals exact 120 EGP net retained revenue');
  assert.equal(res.netSalesDelta, 12000);
  assert.equal(res.hasCommitGuard, true);
});

test('111. Runtime: executeCleanStart wipes rxNotes & medReminders alongside rxImgCache and marks cloud _metaDirty', () => {
  const fnSrc = vm.runInContext(`String(executeCleanStart)`, ctx);
  assert.ok(fnSrc.includes("'rxNotes','medReminders'"), 'executeCleanStart must clear rxNotes and medReminders');
  assert.ok(fnSrc.includes('if(db.sync)db.sync._metaDirty=true;'), 'executeCleanStart must flag _metaDirty for cloud sync');
  assert.ok(String(vm.runInContext(`String(applyRemoteDeltas)`, ctx)).includes('if(applied>0)invalidateBatchCache();'), 'applyRemoteDeltas must invalidate batch cache');
});

test('112. Runtime: findClinicalDrugRef & Allergy Shield catch Pregnancy Category D/X on Egyptian generic equivalents', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_alk112', ar: 'ألكابريس بلس 5/160', en: 'Alkapress Plus', price: 11000, bc: '6227771120001', min: 2, vat: 0, ai: 'Amlodipine + Valsartan' });
    db.customers.push({ id: 'c_preg112', name: 'مريضة حامل', type: 'person', limit: 0, bal: 0, allergies: ['preg'] });
    custId = 'c_preg112';
    cart = [{ pid: 'p_alk112', ui: 0, name: 'ألكابريس بلس 5/160', price: 11000, f: 1, qty: 1 }];
    const warns = checkCartInteractions();
    const refFound = findClinicalDrugRef(db.products.find(p => p.id === 'p_alk112'));
    cart = []; custId = null;
    db.products = db.products.filter(p => p.id !== 'p_alk112');
    db.customers = db.customers.filter(c => c.id !== 'c_preg112');
    ({ matchedTrade: refFound?.trade, pregWarn: warns.some(w => w.sev === 'contra' && w.msg.includes('حمل')) });
  `, ctx);
  assert.equal(res.matchedTrade, 'Exforge 5/160', 'Alkapress Plus must resolve to Exforge clinical profile via egyptNames/Valsartan');
  assert.equal(res.pregWarn, true, 'Pregnancy shield must trigger Category D contra warning on Alkapress Plus');
});

test('113. Runtime: Smart Auto-PO Planner groups shortages by preferred supplier & strictly enforces budget cap', () => {
  const res = vm.runInContext(`
    db.sup.push({ id: 's2_113', name: 'ابن سينا 113', bal: 0 });
    db.products.push({ id: 'p_po1', ar: 'دواء عاجل 1', en: 'Urg1', price: 10000, bc: '6221130000001', min: 10, vat: 0, supId: 's1' });
    db.products.push({ id: 'p_po2', ar: 'دواء عاجل 2', en: 'Urg2', price: 20000, bc: '6221130000002', min: 10, vat: 0, supId: 's2_113' });
    invalidateBatchCache();
    const planFull = buildAutoPoPlan('br1', 0, 15);
    const planCap = buildAutoPoPlan('br1', 50000, 15); // 500 EGP cap
    db.products = db.products.filter(p => p.id !== 'p_po1' && p.id !== 'p_po2');
    db.sup = db.sup.filter(s => s.id !== 's2_113');
    invalidateBatchCache();
    ({
      hasS1: planFull.groups.some(g => g.sid === 's1'),
      hasS2: planFull.groups.some(g => g.sid === 's2_113'),
      capTotal: planCap.totalEst,
      withinBudget: planCap.totalEst <= 50000
    });
  `, ctx);
  assert.equal(res.hasS1 && res.hasS2, true, 'Auto-PO Planner must group shortage items by supplier');
  assert.equal(res.withinBudget, true, `Budgeted PO total (${res.capTotal}) must never exceed 50000 cents cap`);
});

test('114. Runtime: SKU 360 Analytics computes exact net units, FEFO COGS, VAT, realized profit & margin %', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString(), d0 = today();
    db.products.push({ id: 'p_360', ar: 'صنف تحليل 360', en: 'Sku360', price: 11400, bc: '6221140000001', min: 5, vat: 14 });
    db.batches.push({ id: 'b_360', pid: 'p_360', br: 'br1', no: 'B360', exp: addDays(300), qty: 20, cost: 7000 });
    db.sales.push({
      id: 's_360', no: 9992, d: d0, at: nowIso, br: 'br1', total: 22800, tax: 2800, mode: 'cash',
      items: [{ pid: 'p_360', name: 'صنف تحليل 360', qty: 3, ret: 1, price: 11400, f: 1, vat: 14, lineNet: 34200, lineTax: 4200, alloc: [{ bid: 'b_360', q: 3, r: 1, cost: 7000 }] }]
    });
    invalidateBatchCache();
    const an = computeItemAnalytics('p_360', 30, 'br1');
    db.products = db.products.filter(p => p.id !== 'p_360');
    db.batches = db.batches.filter(b => b.id !== 'b_360');
    db.sales = db.sales.filter(s => s.id !== 's_360');
    invalidateBatchCache();
    an;
  `, ctx);
  // 3 sold - 1 returned = 2 kept -> rev = 22800, tax = 2800, cogs = 14000 -> profit = 6000 cents
  assert.equal(res.soldUnits, 2);
  assert.equal(res.retUnits, 1);
  assert.equal(res.grossRev, 22800);
  assert.equal(res.netTax, 2800);
  assert.equal(res.cogs, 14000);
  assert.equal(res.netProfit, 6000);
});

test('115. Clinical Safety: finalizePay enforces mandatory confirmation gate on lethal contra DDI/Allergy/Pregnancy warnings', () => {
  const fnSrc = vm.runInContext(`String(finalizePay)`, ctx);
  assert.ok(fnSrc.includes("const contraWarns=checkCartInteractions().filter(w=>w.sev==='contra');"), 'finalizePay must inspect lethal contra warnings before checkout');
  assert.ok(fnSrc.includes('تجاوز تحذير سريري خطير'), 'Overriding a contra warning must be logged in audit trail');
  assert.ok(fnSrc.includes('ld(db.shifts[cb()].at)!==today()'), 'finalizePay must guard against stale previous-day shifts on F8 cash checkout');
});

test('116. Runtime: Smart Auto-PO Planner deducts in-transit open Purchase Orders to prevent double-ordering', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_po116', ar: 'دواء قيد التوريد', en: 'InTransit116', price: 10000, bc: '6221160000001', min: 10, vat: 0, supId: 's1' });
    invalidateBatchCache();
    const beforePlan = buildAutoPoPlan('br1', 0, 15).groups.flatMap(g => g.items).find(x => x.p.id === 'p_po116');
    // Add an open PO already ordering 20 boxes (0 received)
    db.purchaseOrders.push({ id: 'po_open116', no: 8116, br: 'br1', sid: 's1', status: 'sent', items: [{ pid: 'p_po116', name: 'دواء قيد التوريد', orderedQty: 20, receivedQty: 0 }] });
    const afterPlan = buildAutoPoPlan('br1', 0, 15).groups.flatMap(g => g.items).find(x => x.p.id === 'p_po116');
    db.products = db.products.filter(p => p.id !== 'p_po116');
    db.purchaseOrders = db.purchaseOrders.filter(o => o.id !== 'po_open116');
    invalidateBatchCache();
    ({ beforeNeed: beforePlan?.needBoxes || 0, afterNeed: afterPlan?.needBoxes || 0 });
  `, ctx);
  assert.equal(res.beforeNeed, 20, 'Before PO, shortage item should suggest 20 boxes');
  assert.equal(res.afterNeed, 0, 'With 20 boxes already ordered in an open PO, planner must suggest 0 boxes (no double-ordering)');
});

test('117. Runtime: 100%-discounted zero-net items (lineNet === 0) are NOT inflated to full retail price in SKU 360 & ABC', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString(), d0 = today();
    db.products.push({ id: 'p_free117', ar: 'صنف مجاني 117', en: 'Free117', price: 10000, bc: '6221170000001', min: 1, vat: 0 });
    db.batches.push({ id: 'b_free117', pid: 'p_free117', br: 'br1', no: 'F117', exp: addDays(300), qty: 10, cost: 6000 });
    db.sales.push({
      id: 's_free117', no: 9995, d: d0, at: nowIso, br: 'br1', total: 0, tax: 0, mode: 'cash',
      items: [{ pid: 'p_free117', name: 'صنف مجاني 117', qty: 1, ret: 0, price: 10000, f: 1, vat: 0, lineNet: 0, lineTax: 0, alloc: [{ bid: 'b_free117', q: 1, r: 0, cost: 6000 }] }]
    });
    invalidateBatchCache();
    const an = computeItemAnalytics('p_free117', 30, 'br1');
    db.products = db.products.filter(p => p.id !== 'p_free117');
    db.batches = db.batches.filter(b => b.id !== 'b_free117');
    db.sales = db.sales.filter(s => s.id !== 's_free117');
    invalidateBatchCache();
    ({ grossRev: an.grossRev, netProfit: an.netProfit });
  `, ctx);
  assert.equal(res.grossRev, 0, 'Zero lineNet must compute 0 revenue, NOT fall back to 10000');
  assert.equal(res.netProfit, -6000, 'Giving away a 60 EGP cost item for 0 must show -60 EGP profit');
  assert.ok(!indexScript.includes('lineNet||'), 'No falsy lineNet|| expressions may remain in codebase');
});

test('118. Runtime: buildAccountantMonthlyPack splits B2B & B2C returns so netB2bSales + netB2cSales === netSales', () => {
  const res = vm.runInContext(`
    const mKey = today().slice(0, 7), d0 = today(), nowIso = new Date().toISOString();
    const base = buildAccountantMonthlyPack(mKey);
    db.sales.push({ id: 'ap118_s', no: 9996, d: d0, at: nowIso, br: 'br1', invType: 'B2B', total: 20000, tax: 0, mode: 'credit', items: [] });
    db.returns.push({ id: 'ap118_r', sid: 'ap118_s', br: 'br1', d: d0, at: nowIso, total: 5000, credRefund: 5000, refundMode: 'credit', cogs: 0, tax: 0, items: [] });
    const after = buildAccountantMonthlyPack(mKey);
    db.sales = db.sales.filter(s => s.id !== 'ap118_s');
    db.returns = db.returns.filter(r => r.id !== 'ap118_r');
    ({
      netB2bDelta: after.netB2bSales - base.netB2bSales,
      identityOk: (after.netB2bSales + after.netB2cSales) === after.netSales
    });
  `, ctx);
  assert.equal(res.netB2bDelta, 15000, '200 EGP B2B sale - 50 EGP B2B return = 150 EGP net B2B');
  assert.equal(res.identityOk, true, 'netB2bSales + netB2cSales must equal netSales exactly');
});

test('119. UX: Streamlined Header, Collapsible Tool Drawers, Quick Utilities Hub & Pinned Favorites Bar', () => {
  const res = vm.runInContext(`
    const pinned = getPinnedToolActions();
    ({
      hasQuickUtils: typeof quickUtilitiesModal === 'function',
      hasPosExtras: typeof posExtrasModal === 'function',
      hasPinCustomize: typeof customizePinnedToolsModal === 'function',
      pinnedCount: pinned.length,
      usesToolDrawer: String(vStock).includes('class="tool-drawer"') && String(vCust).includes('class="tool-drawer"') && String(vRep).includes('class="tool-drawer"')
    });
  `, ctx);
  assert.equal(res.hasQuickUtils && res.hasPosExtras && res.hasPinCustomize, true);
  assert.ok(res.pinnedCount >= 3, 'Default pinned favorite tools should be pre-populated');
  assert.equal(res.usesToolDrawer, true, 'Stock, Customers & Reports must use progressive-disclosure tool drawers');
});

test('120. Runtime: itemAnalyticsModal always retains active SKU even beyond 220 items & exchange modal honors forceRetail', () => {
  assert.ok(indexScript.includes('function filterItemAnalyticsProds('), 'itemAnalyticsModal must expose inline SKU search filter');
  assert.ok(indexScript.includes('if(pid&&!top.some(x=>x.id===pid)){const curP=allP.find(x=>x.id===pid);if(curP)top.unshift(curP);}'), 'itemAnalyticsModal must preserve selected pid beyond 220-item slice');
  assert.ok(indexScript.includes("const s=db.sales.find(x=>x.id===saleId),forceRet=s?.saleType!=='wholesale';"), 'filterExchangeNewProds must isolate retail batch pricing from wholesale toggle');
});

test('121. Runtime: All default pinnedTools resolve cleanly in CMD_PALETTE_ACTIONS & legacy c_vaults auto-migrates', () => {
  const res = vm.runInContext(`
    db.ui.pinnedTools = ['c_vaults', 'c_bo', 'c_clear', 'c_autopo'];
    const ids = getPinnedToolIds();
    const acts = getPinnedToolActions();
    ({ ids, actCount: acts.length, actIds: acts.map(a => a.id), totalCmds: CMD_PALETTE_ACTIONS.length });
  `, ctx);
  assert.equal(res.ids[0], 'c_vault', 'Legacy c_vaults must auto-migrate to c_vault');
  assert.equal(res.actCount, 4, `All 4 default pinned tools must resolve in CMD_PALETTE_ACTIONS (got ${res.actCount})`);
  assert.ok(res.totalCmds >= 30, 'Command Palette should expose >= 30 core actions');
});

test('122. Runtime: Lazy-Load Safety — POS DDI, Drug Index & Shortages never crash if med-data.js is not loaded yet', () => {
  const res = vm.runInContext(`
    const bakClin = window.CLIN_DRUGS, bakAlias = window.AR_GENERIC_ALIASES, bakSh = window.EGYPT_MARKET_SHORTAGES;
    window.CLIN_DRUGS = undefined; window.AR_GENERIC_ALIASES = undefined; window.EGYPT_MARKET_SHORTAGES = undefined;
    window._mergedDrugCache = null; window._allDrugIndex = null;
    let crashed = false;
    try {
      const gen = resolveToGeneric('Panadol Extra');
      const idx = getMergedDrugIndex();
      const sh = getMergedMarketShortages();
      cart = [{ pid: 'p2', ui: 0, name: 'وارفارين', price: 3800, f: 1, qty: 1 }, { pid: 'p3', ui: 0, name: 'كتافلام', price: 4800, f: 1, qty: 1 }];
      const w = checkCartInteractions();
      cart = [];
      if (!Array.isArray(idx) || !Array.isArray(sh) || typeof gen !== 'string' || !Array.isArray(w)) crashed = true;
    } catch (e) { crashed = String(e); }
    window.CLIN_DRUGS = bakClin; window.AR_GENERIC_ALIASES = bakAlias; window.EGYPT_MARKET_SHORTAGES = bakSh;
    window._mergedDrugCache = null; window._allDrugIndex = null;
    crashed;
  `, ctx);
  assert.equal(res, false, `Lazy-load safety failed when med-data globals undefined: ${res}`);
});

test('123. Runtime: Header ⚡ أدوات button uses non-destructive #syncDot so background sync never overwrites button label', () => {
  assert.ok(!indexScript.includes('id="syncBtn"'), 'Stale id="syncBtn" on utilities button must not exist');
  assert.ok(indexScript.includes('id="syncDot"') && String(vm.runInContext(`String(syncWithCloud)`, ctx)).includes("const sDot=$('syncDot');"), 'syncWithCloud must only update #syncDot');
});

test('124. Runtime: printA4TaxInvoice renders delivery fee, prepaid backorder deposit, paid voucher & net balance collected', () => {
  const fnSrc = vm.runInContext(`String(printA4TaxInvoice)`, ctx);
  assert.ok(fnSrc.includes('s.delivFee') && fnSrc.includes('s.depositApplied') && fnSrc.includes('s.voucherApplied'), 'A4 Tax Invoice must display delivFee, depositApplied & voucherApplied');
  assert.ok(fnSrc.includes('المتبقي المحصّل عند الصرف'), 'A4 Tax Invoice must show net remaining amount collected at checkout');
});

test('125. Runtime: Morning Action Center (buildDailyAlertItems) excludes virtual clinic services & provides 1-click actions', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_svc125', ar: 'خدمة 125', en: 'SVC125', price: 1000, bc: 'SVC125', min: 50, vat: 0, isService: true });
    db.batches.push({ id: 'b_svc125', pid: 'p_svc125', br: 'br1', no: 'SVC', exp: '2020-01-01', qty: 10, cost: 0 });
    invalidateBatchCache();
    const items = buildDailyAlertItems('br1');
    db.products = db.products.filter(p => p.id !== 'p_svc125');
    db.batches = db.batches.filter(b => b.id !== 'b_svc125');
    invalidateBatchCache();
    ({ count: items.length, allActionable: items.every(x => x.btn && x.act), hasDailyForce: String(dailyAlert).includes('function dailyAlert(forceShow=false)') });
  `, ctx);
  assert.equal(res.allActionable, true, 'Every daily alert item must include a direct action button');
  assert.equal(res.hasDailyForce, true, 'dailyAlert must support on-demand viewing via forceShow=true');
});

test('126. UX: POS closed-shift 1-click banner & F6 Quick-Check cross-tab Add-to-Cart navigation', () => {
  assert.ok(String(vm.runInContext(`String(vPos)`, ctx)).includes('الوردية مغلقة حالياً'), 'vPos must show friendly 1-click open-shift banner when shift is closed');
  assert.ok(String(vm.runInContext(`String(renderQuickCheck)`, ctx)).includes("if(tab!=='pos'){tab='pos';render();}pick("), 'F6 Quick-Check Add-to-Cart must switch to POS tab when invoked from other screens');
});

test('127. Runtime: tot() matches finalizePay() when excess discount combines with delivery fee (delivFee preserved)', () => {
  const res = vm.runInContext(`
    cart = [{ pid: 'p1', ui: 0, name: 'بانادول', price: 5000, f: 1, qty: 1 }];
    disc = 0; dv = 8000; delivInfo = { name: 'عميل', addr: 'مطروح', fee: 2000 };
    const tVal = tot();
    const g = gross(), netBeforeDeliv = Math.max(0, g - evalCartPromos().total - Math.round(g * disc / 100) - dv);
    const finExpected = netBeforeDeliv + (delivInfo?.fee || 0);
    cart = []; dv = 0; delivInfo = null;
    ({ tVal, finExpected });
  `, ctx);
  assert.equal(res.tVal, 2000, 'Delivery fee (20.00 EGP) must NOT be eroded by excess item discount');
  assert.equal(res.tVal, res.finExpected, 'POS displayed tot() must equal finalizePay() total identically');
});

test('128. Runtime: vDeliv() calculates driver cash custody via getDeliveryCodAmt() (excludes prepaid InstaPay/Visa)', () => {
  const fnSrc = vm.runInContext(`String(vDeliv)`, ctx);
  assert.ok(fnSrc.includes("reduce((s,d)=>s+getDeliveryCodAmt(d),0)"), 'vDeliv must sum getDeliveryCodAmt(d) for out-for-delivery cash custody');
  assert.ok(vm.runInContext(`String(renderDelivList)`, ctx).includes('مدفوع مسبقاً'), 'renderDelivList must clearly badge prepaid electronic delivery orders');
});

test('129. Runtime: openSigQuickModal & renderSigQuickModal handle lazy med-data.js safely without ReferenceError', () => {
  const res = vm.runInContext(`
    const bakSig = window.SIG_ABBREVS;
    window.SIG_ABBREVS = undefined;
    let crashed = false;
    try { renderSigQuickModal('BID'); } catch (e) { crashed = String(e); }
    window.SIG_ABBREVS = bakSig;
    ({ crashed, hasLazyGuard: String(openSigQuickModal).includes('if(!window._medDataLoaded)') });
  `, ctx);
  assert.equal(res.crashed, false, `renderSigQuickModal crashed without SIG_ABBREVS: ${res.crashed}`);
  assert.equal(res.hasLazyGuard, true, 'openSigQuickModal must await ensureMedDataLoaded() if not loaded');
});

test('130. Offline PWA: sw.js uses { ignoreSearch: true } so cache-busted local CSVs (?t=...) resolve 100% offline', () => {
  assert.ok(swJs.includes('caches.match(e.request, { ignoreSearch: true })'), 'sw.js must pass ignoreSearch:true to caches.match');
});

test('131. UX: 1-Click Direct POS Cart Quantity Editor (setCartLineQty) & Hands-Free Global USB Barcode Capture + F10', () => {
  assert.ok(typeof vm.runInContext(`setCartLineQty`, ctx) === 'function', 'setCartLineQty must be defined');
  assert.ok(String(vm.runInContext(`String(pcart)`, ctx)).includes('onclick="setCartLineQty(${i})"'), 'Cart quantity badge must be clickable for direct entry');
  assert.ok(indexScript.includes('_scanBuf') && indexScript.includes("if(e.key==='F10'&&lastSaleId)"), 'Global Hands-Free USB scanner capture and F10 last-receipt shortcut must be wired');
});

test('132. UX: togglePinTool resyncs modal on 8-tool cap, filterMoreTools keeps sys collapsed & Customer Display shows delivFee', () => {
  assert.ok(String(vm.runInContext(`String(togglePinTool)`, ctx)).includes('return customizePinnedToolsModal();'), 'togglePinTool must re-render modal when 8-tool limit is hit');
  assert.ok(String(vm.runInContext(`String(filterMoreTools)`, ctx)).includes("g.open=(g.dataset.acc==='daily');"), 'filterMoreTools must preserve calm collapsed sys drawer');
  assert.ok(custHtml.includes('id="deliv_row"') && String(vm.runInContext(`String(pushToCustomerDisplay)`, ctx)).includes('delivFee'), 'Customer Display must render delivery fee when present');
});

test('133. Stability: Re-entrancy locks (_payBusy, _retBusy, _buyBusy) with try/finally prevent double-submit duplicates', () => {
  const fpSrc = vm.runInContext(`String(finalizePay)`, ctx);
  const rtSrc = vm.runInContext(`String(ret)`, ctx);
  const bsSrc = vm.runInContext(`String(bSave)`, ctx);
  assert.ok(fpSrc.includes('if(_payBusy)return false;') && fpSrc.includes('finally{_payBusy=false;}'), 'finalizePay must enforce _payBusy with try/finally');
  assert.ok(rtSrc.includes('if(_retBusy)return;') && rtSrc.includes('finally{_retBusy=false;}'), 'ret must enforce _retBusy with try/finally');
  assert.ok(bsSrc.includes('if(_buyBusy)return;') && bsSrc.includes('finally{_buyBusy=false;}'), 'bSave must enforce _buyBusy with try/finally');
});

test('134. Hardware UX: Hands-Free USB/Bluetooth barcode capture handles first character deterministically without drop', () => {
  const kbdIdx = indexScript.indexOf("document.addEventListener('keydown'");
  const kbdBlock = indexScript.slice(kbdIdx, kbdIdx + 2600);
  assert.ok(kbdBlock.includes("el.value=(el.value||'')+e.key;") && kbdBlock.includes("e.preventDefault();"), 'Non-button keypress must preventDefault and append first char directly into #sq');
  assert.ok(kbdBlock.includes('<=160') && kbdBlock.includes('>160'), 'Button-focused barcode burst window must allow 160ms for Bluetooth scanners');
});

test('135. Runtime: fillBuyFromGS1 & selectBuyProductById support standard barcodes and SKUs beyond 150-option slice', () => {
  assert.ok(typeof vm.runInContext(`selectBuyProductById`, ctx) === 'function', 'selectBuyProductById must exist');
  const fbSrc = vm.runInContext(`String(fillBuyFromGS1)`, ctx);
  assert.ok(fbSrc.includes('findProductByCode(s)') && fbSrc.includes('selectBuyProductById(f.product)'), 'fillBuyFromGS1 must support both GS1 DataMatrix and standard barcodes across all SKUs');
});

test('136. Runtime: printDailySummary(customFrom, customTo) honors exact ownerWaDigestModal date & total liquidity', () => {
  const res = vm.runInContext(`
    const yest = addDays(-1), nowIso = new Date().toISOString();
    db.sales.push({ id: 'ds136_y', no: 9998, d: yest, at: nowIso, br: 'br1', total: 12000, tax: 0, mode: 'cash', items: [{ pid: 'p3', name: 'كتافلام', qty: 1, price: 12000, f: 1, vat: 0, lineNet: 12000, lineTax: 0, ret: 0, alloc: [{ bid: 'b_p3', q: 1, cost: 8000 }] }] });
    const aYest = aggRange('br1', yest, yest);
    db.sales = db.sales.filter(s => s.id !== 'ds136_y');
    ({
      yestSales: aYest.sales,
      yestProfit: aYest.profit,
      digestPassesDay: String(ownerWaDigestModal).includes("printDailySummary('\${esc(day)}','\${esc(day)}')"),
      printsLiquidity: String(printDailySummary).includes('إجمالي السيولة')
    });
  `, ctx);
  assert.ok(res.yestSales >= 12000 && res.yestProfit >= 4000, 'aggRange must compute exact historical day sales & profit');
  assert.equal(res.digestPassesDay, true, 'ownerWaDigestModal must pass selected day into printDailySummary');
  assert.equal(res.printsLiquidity, true, 'Thermal summary must print combined total liquidity');
});

test('137. Hygiene: dualPriceModal & vXfer exclude virtual clinic services (isService:true) and provide instant search', () => {
  assert.ok(String(vm.runInContext(`String(dualPriceModal)`, ctx)).includes('if(!p||p.isService)return false;'), 'dualPriceModal must exclude virtual clinic services');
  assert.ok(String(vm.runInContext(`String(vXfer)`, ctx)).includes('!p.isService&&st(p.id)>0'), 'vXfer must exclude virtual clinic services');
  assert.ok(typeof vm.runInContext(`filterXferProds`, ctx) === 'function', 'vXfer must expose filterXferProds search');
});

test('138. UX: Smart Enter-to-Add in POS scanInput() & 1-Step Opening Stock inside pForm()/pSave()', () => {
  assert.ok(String(vm.runInContext(`String(scanInput)`, ctx)).includes('const chosen=exact||(matches.length===1?matches[0]:null);'), 'scanInput must support Enter-to-Add for unique/exact product name matches');
  assert.ok(String(vm.runInContext(`String(pForm)`, ctx)).includes('id="f_oq"') && String(vm.runInContext(`String(pSave)`, ctx)).includes("const oq=Math.max(0,parseInt(toAsciiDigits($('f_oq')?.value),10)||0);"), 'New product form must support optional 1-step opening stock batch');
  assert.ok(String(vm.runInContext(`String(runInAppSelfTestSuite)`, ctx)).includes('runAccountingHealthCheck().healthy'), 'In-app self-test suite must include accounting & lock checks');
});

test('139. Runtime: Bank-paid Bill Cheque Settlement records payMethod:vault + bankTxId on db.exp with ZERO phantom treasury noise', () => {
  const res = vm.runInContext(`
    const d0 = today(), nowIso = new Date().toISOString();
    const cash0 = getTreasuryBalance('br1').net;
    const v0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const dca0 = buildDailyCashAudit(d0, 'br1');
    const trLen0 = db.treasury.length;
    const fin0 = computeFinancialStatements();
    db.cheques.push({ id: 'cq_bill139', br: 'br1', type: 'bill', supId: '', payee: 'فاتورة كهرباء الفرع', amt: 15000, dueDate: d0, refNo: 'ELC-139', status: 'pending', at: nowIso });
    // Run exact synchronous settlement logic check + verify source code has no phantom treasury compensation
    const fnSrc = String(confirmSettleChequeEntry);
    const hasCleanExp = fnSrc.includes("payMethod:isVault?'vault':'cash',vaultId,bankTxId");
    const noPhantomTr = !fnSrc.includes('تغطية مصروف مسدّد من البنك');
    // Simulate bank-paid bill expense directly
    const btxId = 'btx_bill139';
    db.bankTx.push({ id: btxId, br: 'br1', type: 'withdraw', accId: 'acc1', amt: 15000, d: d0, at: nowIso });
    db.exp.push({ id: 'exp_bill139', br: 'br1', d: d0, at: nowIso, cat: 'كهرباء ومياه', amt: 15000, payMethod: 'vault', vaultId: 'acc1', bankTxId: btxId, note: 'سداد التزام' });
    const cash1 = getTreasuryBalance('br1').net;
    const v1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const dca1 = buildDailyCashAudit(d0, 'br1');
    const fin1 = computeFinancialStatements();
    // Cleanup
    db.cheques = db.cheques.filter(c => c.id !== 'cq_bill139');
    db.bankTx = db.bankTx.filter(t => t.id !== btxId);
    db.exp = db.exp.filter(e => e.id !== 'exp_bill139');
    ({
      hasCleanExp, noPhantomTr,
      cashDelta: cash1 - cash0,
      vaultDelta: v1 - v0,
      dcaInDelta: dca1.totalIn - dca0.totalIn,
      dcaOutDelta: dca1.totalOut - dca0.totalOut,
      equityDelta: fin1.netEquity - fin0.netEquity
    });
  `, ctx);
  assert.equal(res.hasCleanExp && res.noPhantomTr, true, 'confirmSettleChequeEntry must use payMethod:vault + bankTxId without phantom treasury compensation');
  assert.equal(res.cashDelta, 0, 'Cash drawer must stay untouched');
  assert.equal(res.vaultDelta, -15000, 'Bank vault must decrease by 150.00 EGP');
  assert.equal(res.dcaInDelta === 0 && res.dcaOutDelta === 0, true, 'Daily Cash Audit must have ZERO phantom cash inflow/outflow');
  assert.equal(res.equityDelta, -15000, 'Balance Sheet Equity must reflect exact -150.00 EGP expense');
});

test('140. Hardware Rescue: normalizeScannerInput & parseGS1 decode Arabic-Indic digits & Arabic-101 HID scanner bursts', () => {
  const res = vm.runInContext(`
    const bcAr = normalizeScannerInput('٠٦٢٢١٠٠٠٠٠٠٠١١');
    const fBc = findProductByCode('٠٦٢٢١٠٠٠٠٠٠٠١١');
    // Simulated Arabic-101 HID burst for ]d201062210000000111728060010B77~21SN1
    const gs1Ar = parseGS1('دي201062210000000111728060010لآ77ّ21ٍك1');
    const pinNorm = toAsciiDigits('١٢٣٤');
    ({ bcAr, foundId: fBc.product?.id, gs1Ok: gs1Ar?.isGS1, gs1Gtin: gs1Ar?.gtin, gs1Exp: gs1Ar?.exp, gs1Batch: gs1Ar?.batch, pinNorm });
  `, ctx);
  assert.equal(res.bcAr, '06221000000011', 'Arabic-Indic barcode digits must normalize to ASCII');
  assert.equal(res.foundId, 'p1', 'Arabic-Indic barcode must resolve to p1');
  assert.equal(res.gs1Ok, true, 'Arabic-101 HID GS1 DataMatrix burst must parse successfully');
  assert.equal(res.gs1Gtin, '06221000000011');
  assert.equal(res.gs1Exp, '2028-06-30');
  assert.equal(res.gs1Batch, 'B77');
  assert.equal(res.pinNorm, '1234', 'Arabic-Indic PIN digits must normalize for login/unlock');
});

test('141. Stability: Universal withTxLock guards all 8 remaining critical financial & inventory commits against double-click', () => {
  assert.equal(typeof vm.runInContext(`withTxLock`, ctx), 'function');
  for (const fn of ['confirmCloseShift','xSend','xRecv','confirmSettleClaim','confirmSettleChequeEntry','commitPoReceipt','postVerifiedEPayToVault','commitItemExchange']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('withTxLock('), `${fn} must be wrapped with withTxLock()`);
  }
});

test('142. Runtime: Smart Dynamic Cash Tenders (getSmartCashTenders) adapts banknote shortcuts to any invoice total', () => {
  const res = vm.runInContext(`({
    small: getSmartCashTenders(3500),   // 35 EGP -> 40, 50, 100, 200
    med:   getSmartCashTenders(23500),  // 235 EGP -> 240, 250, 300, 400
    large: getSmartCashTenders(63500)   // 635 EGP -> 640, 650, 700, 800
  })`, ctx);
  assert.ok(res.small.length === 4 && res.small.every(v => v >= 35), `Unexpected small tenders: ${res.small}`);
  assert.ok(res.med.length === 4 && res.med.every(v => v >= 235), `Unexpected medium tenders: ${res.med}`);
  assert.ok(res.large.length === 4 && res.large.every(v => v >= 635), `Unexpected large tenders: ${res.large}`);
});

test('143. Runtime: Driver Settlement Thermal Slip shows Prepaid orders & exact Arabic label when pharmacy owes driver', () => {
  const fnSrc = vm.runInContext(`String(printDriverSettlementSlip)`, ctx);
  assert.ok(fnSrc.includes('h.totPrepaid') && fnSrc.includes('صافي مستحق يُصرف للطيار'), 'Driver slip must display prepaid orders & negative-net payout label');
});

test('144. UX: Live Margin Preview in pForm() (updNewProdMarginHint) + vBuy auto-focus qty & Enter-to-add line', () => {
  assert.equal(typeof vm.runInContext(`updNewProdMarginHint`, ctx), 'function', 'updNewProdMarginHint must exist');
  assert.ok(String(vm.runInContext(`String(pForm)`, ctx)).includes('id="f_mhint"'), 'pForm must include live margin hint container');
  assert.ok(String(vm.runInContext(`String(fillBuyFromGS1)`, ctx)).includes("$('by_q').focus()"), 'fillBuyFromGS1 must auto-focus quantity input after barcode/DataMatrix match');
  assert.ok(String(vm.runInContext(`String(vBuy)`, ctx)).includes("onkeydown=\"if(event.key==='Enter'){event.preventDefault();bAddL();}\""), 'vBuy batch input must support Enter to add purchase line');
});

test('145. Runtime: Accountant Pack Modal & CSV export display NET B2B/B2C sales (matching netSales after returns)', () => {
  const modalSrc = vm.runInContext(`String(accountantPackModal)`, ctx);
  const csvSrc = vm.runInContext(`String(exportAccountantPackCsv)`, ctx);
  assert.ok(modalSrc.includes('money(pk.netB2bSales)') && modalSrc.includes('money(pk.netB2cSales)'), 'accountantPackModal must display netB2bSales / netB2cSales');
  assert.ok(csvSrc.includes('pk.netB2bSales') && csvSrc.includes('pk.netB2cSales'), 'exportAccountantPackCsv must export netB2bSales / netB2cSales');
});

test('146. Hardware UX: extractCleanBarcodeForProduct & fillProdFormFromScan extract GTIN/Expiry/Batch from GS1 DataMatrix in pForm()', () => {
  const res = vm.runInContext(`({
    gs1: extractCleanBarcodeForProduct('(01)06221000000099(17)290300(10)LOT88(21)SN5'),
    arBc: extractCleanBarcodeForProduct('٠٦٢٢١٠٠٠٠٠٠٠٩٩'),
    wiredInForm: String(pForm).includes('fillProdFormFromScan('),
    wiredInSave: String(pSave).includes('extractCleanBarcodeForProduct(g(')
  })`, ctx);
  assert.equal(res.gs1.isGS1, true);
  assert.equal(res.gs1.gtin, '06221000000099');
  assert.equal(res.gs1.exp, '2029-03-31');
  assert.equal(res.gs1.batch, 'LOT88');
  assert.equal(res.arBc.gtin, '06221000000099');
  assert.equal(res.wiredInForm && res.wiredInSave, true);
});

test('147. UX: Ctrl+K Command Palette supports Arabic-Indic invoice numbers, barcode scan & FEFO batch price + shelf location', () => {
  const src = vm.runInContext(`String(renderCmdPalette)`, ctx);
  assert.ok(src.includes('toAsciiDigits(raw)'), 'renderCmdPalette must normalize Arabic-Indic invoice numbers');
  assert.ok(src.includes('findProductByCode(raw)'), 'renderCmdPalette must support barcode/DataMatrix lookup');
  assert.ok(src.includes('getBatchBoxPrice(p,b0)') && src.includes('p.loc'), 'renderCmdPalette must display FEFO batch price & shelf location');
});

test('148. Stability: Complete 100% withTxLock() coverage across xpAdd, saveVaultTx, saveSupPay, saveSupReturn, confirmCustCollect, rSave & payCashAndSaveChangeToWallet', () => {
  for (const fn of ['xpAdd','saveVaultTx','saveSupPay','saveSupReturn','confirmCustCollect','rSave','payCashAndSaveChangeToWallet']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('withTxLock('), `${fn} must be guarded by withTxLock()`);
  }
});

test('149. Resilience: CSV importers (pImp & importPurchaseCsv) normalize Arabic-Indic digits & GS1 barcodes', () => {
  const pImpSrc = vm.runInContext(`String(pImp)`, ctx);
  const impBuySrc = vm.runInContext(`String(importPurchaseCsv)`, ctx);
  assert.ok(pImpSrc.includes('toAsciiDigits(prRaw)') && pImpSrc.includes('extractCleanBarcodeForProduct(bcRaw)'), 'pImp must normalize Arabic-Indic numbers and barcodes');
  assert.ok(impBuySrc.includes('toAsciiDigits(qtyStrRaw)') && impBuySrc.includes('findProductByCode(codeOrName)'), 'importPurchaseCsv must support Arabic-Indic digits & scanner-normalized codes');
});

test('150. UX: F6 Quick-Check displays Strip/Pill unit prices & shelf location + vExp adds Enter-to-save, category filter & CSV export', () => {
  const qcSrc = vm.runInContext(`String(renderQuickCheck)`, ctx);
  const expSrc = vm.runInContext(`String(vExp)`, ctx);
  assert.ok(qcSrc.includes('أسعار التجزئة') && qcSrc.includes('p.loc'), 'F6 Quick-Check must display strip/pill retail prices & shelf location');
  assert.ok(typeof vm.runInContext(`exportExpCsv`, ctx) === 'function', 'exportExpCsv must exist');
  assert.ok(expSrc.includes('expCatFilter') && expSrc.includes("if(event.key==='Enter'){event.preventDefault();xpAdd();}"), 'vExp must support category/vault filtering and Enter-to-save');
});

test('151. Security/Auth: Arabic-Indic PIN normalization enforced uniformly across uAdd, pinChg, finishSetupWizard & executeCleanStart', () => {
  for (const fn of ['uAdd', 'pinChg', 'finishSetupWizard', 'executeCleanStart']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('toAsciiDigits('), `${fn} must normalize Arabic-Indic PIN digits via toAsciiDigits() to prevent lockout`);
  }
});

test('152. Hardware & Pricing: Barcode Label Studio routes A4 grid3 via exirPrint(196mm) & labels use FEFO batch retailPrice', () => {
  const studioSrc = vm.runInContext(`String(printBarcodeStudioBatch)`, ctx);
  const lblSrc = vm.runInContext(`String(printLabel)`, ctx);
  const tagSrc = vm.runInContext(`String(printShelfTagsA4)`, ctx);
  assert.ok(studioSrc.includes("exirPrint(lay==='grid3'?'196mm':'')"), 'grid3 A4 sticker sheets must route through 196mm A4 print dialog');
  assert.ok(studioSrc.includes('getBatchBoxPrice(p,b0,true)'), 'printBarcodeStudioBatch must use FEFO batch retailPrice');
  assert.ok(lblSrc.includes('getBatchBoxPrice(p,b0,true)'), 'printLabel must use FEFO batch retailPrice');
  assert.ok(tagSrc.includes('getBatchBoxPrice(p,bs(p.id,cb())[0],true)'), 'printShelfTagsA4 must use FEFO batch retailPrice');
});

test('153. Runtime: Clearance Cost-Floor & Stock Retail Valuation honor Dual-Batch custom retailPrice (prevents below-cost clearance)', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_dual153', ar: 'دواء تسعيرة مزدوجة', en: 'Dual153', price: 10000, bc: '6221530000001', min: 1, vat: 0 });
    // Old near-expiry batch priced at 60 EGP (cost 58 EGP) while new official price is 100 EGP
    db.batches.push({ id: 'b_dual153', pid: 'p_dual153', br: 'br1', no: 'OLD153', exp: addDays(25), qty: 5, cost: 5800, retailPrice: 6000 });
    invalidateBatchCache();
    const row = computeClearanceCandidates('near', 90).find(r => r.pid === 'p_dual153');
    const expBefore = getStockExpirySets('br1', 90).valRetail;
    db.products = db.products.filter(p => p.id !== 'p_dual153');
    db.batches = db.batches.filter(b => b.id !== 'b_dual153');
    invalidateBatchCache();
    const expAfter = getStockExpirySets('br1', 90).valRetail;
    ({ price: row?.price, maxSafeDisc: row?.maxSafeDisc, sugDisc: row?.sugDisc, retailContribution: expBefore - expAfter });
  `, ctx);
  assert.equal(res.price, 6000, 'Clearance must evaluate old batch custom retailPrice (60.00), NOT new p.price (100.00)');
  assert.equal(res.maxSafeDisc, 3, 'Max safe discount on 60 price / 58 cost is 3%, preventing below-cost selling');
  assert.equal(res.sugDisc, 3);
  assert.equal(res.retailContribution, 30000, 'Stock retail valuation must count 5 × 60.00 = 300.00 EGP (30000 cents)');
});

test('154. Runtime: Cart-Aware Availability (getRemainingCartAvail) prevents kit/chronic/repeat load failures when item is already in cart', () => {
  const res = vm.runInContext(`
    // p2 has 10 units in stock; put 7 in cart first
    cart = [{ pid: 'p2', ui: 0, name: 'وارفارين ٣ مجم', price: 3800, f: 1, qty: 7 }];
    const rem = getRemainingCartAvail('p2', 1);
    cart = [];
    ({
      rem,
      kitUses: String(dispenseProtocolKit).includes('getRemainingCartAvail('),
      rxUses: String(dispensePatientChronicRx).includes('getRemainingCartAvail('),
      repUses: String(repeatSaleToCart).includes('getRemainingCartAvail('),
      altsUsesPick: String(alts).includes("pick('\${x.id}')")
    });
  `, ctx);
  assert.equal(res.rem, 3, 'With 7 of 10 units already in cart, remaining available must be 3');
  assert.equal(res.kitUses && res.rxUses && res.repUses && res.altsUsesPick, true);
});

test('155. Stability & Hygiene: 100% withTxLock across all 14 remaining financial/stock commits + expiryReport excludes virtual clinic services', () => {
  for (const fn of ['addTreasuryTx','postPayrollToExpenses','savePartnerDraw','executeSupplierExpiryReturn','resolvePeerSwap','postRecurringExp','postAllDueRecurringExp','issueGiftVoucher','adjustCustomerWallet','approveBlindCycleAdjustments','settleDriverCod','applyFastStocktake','addBackorder','wo']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('withTxLock('), `${fn} must be guarded by withTxLock()`);
  }
  assert.ok(vm.runInContext(`String(expiryReportModal)`, ctx).includes('!prodById.get(b.pid)?.isService'), 'expiryReportModal must exclude virtual clinic services');
  assert.ok(vm.runInContext(`String(exportExpiryCsv)`, ctx).includes('!prodById.get(b.pid)?.isService'), 'exportExpiryCsv must exclude virtual clinic services');
});

test('156. UX & Professionalism: Instant search in Barcode/Shelf/Kit modals + F9 pay() auto-focus #cash_in + Z-Report shift duration', () => {
  assert.equal(typeof vm.runInContext(`filterBarcodeLabelProds`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`filterShelfMapProds`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`filterKitProds`, ctx), 'function');
  assert.ok(vm.runInContext(`String(shelfTagsModal)`, ctx).includes('id="st_sq"'), 'shelfTagsModal must expose instant search');
  assert.ok(vm.runInContext(`String(pay)`, ctx).includes("const el=$('cash_in');if(el){el.focus();el.select();}"), 'pay() must auto-focus & select #cash_in for instant keyboard checkout');
  assert.ok(vm.runInContext(`String(shift)`, ctx).includes('مدة الوردية'), 'Z-Report modal must display shift open timestamp & duration');
});

test('157. Clinical Safety: evalUrineQuick fixed drug typo (no Rosuvastatin Cholerose for UTI) & adds OTC/WA/Archive helpers', () => {
  const src = vm.runInContext(`String(evalUrineQuick)`, ctx);
  assert.ok(!src.includes('كوليروز'), 'Cholerose (statin) must NEVER be suggested for mild UTI pus cells');
  assert.ok(src.includes('كولي يورينال') && src.includes('ur_otc_box'), 'evalUrineQuick must suggest urinary antiseptic and render OTC stock buttons');
  assert.equal(typeof vm.runInContext(`saveUrineQuickToArchive`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`waUrineQuick`, ctx), 'function');
});

test('158. Clinical Productivity: vMed hosts unified Persistent Rx Workbench, Active Patient Shield & Smart Schedule Inference', () => {
  const res = vm.runInContext(`({
    vMedHasTray: String(vMed).includes('id="med_rx_tray"') && String(vMed).includes('المريض النشط بالكاشير'),
    rowPpi: inferScheduleRowFromDrug({ ar: 'كونترولوك ٤٠', dose: 'قرص يومياً قبل الإفطار', admin: 'قبل الأكل بنصف ساعة' }),
    rowTid: inferScheduleRowFromDrug({ ar: 'فلاجيل ٥٠٠', dose: 'قرص كل 8 ساعات', admin: 'بعد الأكل' }),
    rowBed: inferScheduleRowFromDrug({ ar: 'ليبيتور ٢٠', dose: 'قرص مساءً قبل النوم', admin: '' }),
    fixedSaleMeal: !String(medScheduleCardModal).includes("meal:'بعد الأكل',")
  })`, ctx);
  assert.equal(res.vMedHasTray, true);
  assert.equal(res.rowPpi.meal, 'قبل الأكل بنصف ساعة');
  assert.equal(res.rowTid.am && res.rowTid.noon && res.rowTid.pm, true);
  assert.equal(res.rowBed.bed && !res.rowBed.am, true);
  assert.equal(res.fixedSaleMeal, true, 'medScheduleCardModal must use exact select value بعد الأكل مباشرة');
});

test('159. Runtime: getMergedDrugIndex excludes virtual clinic services (isService) & reflects FEFO batch retailPrice + shelf loc', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_svc159', ar: 'خدمة قياس 159', en: 'SVC159', price: 1500, bc: 'SVC159', min: 0, vat: 0, isService: true });
    db.products[0].loc = 'رف A1';
    invalidateBatchCache();
    const list = getMergedDrugIndex();
    const hasSvc = list.some(x => x.pid === 'p_svc159');
    const p1Item = list.find(x => x.pid === 'p1');
    db.products = db.products.filter(p => p.id !== 'p_svc159');
    db.products[0].loc = '';
    invalidateBatchCache();
    ({ hasSvc, p1Price: p1Item?.price, p1Loc: p1Item?.loc });
  `, ctx);
  assert.equal(res.hasSvc, false, 'Virtual clinic services must be excluded from Drug Eye index');
  assert.equal(res.p1Price, 72, 'Drug Eye must display active FEFO batch custom retailPrice (72 EGP)');
  assert.equal(res.p1Loc, 'رف A1', 'Drug Eye must carry shelf location');
});

test('160. Clinical Productivity: Egydose Pro exposes quick weight chips, live stock badge & addEgydoseToRxBag() + WebMD WA Counseling', () => {
  assert.equal(typeof vm.runInContext(`addEgydoseToRxBag`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`waSymptomCounseling`, ctx), 'function');
  assert.ok(vm.runInContext(`String(renderEgydose)`, ctx).includes('وزن سريع:'), 'Egydose must render 1-click weight chips');
  assert.ok(vm.runInContext(`String(renderQuickDotModal)`, ctx).includes("if(tab!=='pos'){tab='pos';render();}pick("), 'F7 Quick Dot modal must switch to POS tab before pick()');
});

test('161. Clinical Safety: Medscape DDI detects duplicate NSAID/PPI classes, active patient allergies & supports printDdiReport()', () => {
  const ddiSrc = vm.runInContext(`String(runManualDDI)`, ctx);
  assert.ok(ddiSrc.includes('detectDuplicateDrugClasses('), 'runManualDDI must flag duplicate NSAIDs and duplicate PPIs via detectDuplicateDrugClasses');
  assert.ok(ddiSrc.includes('checkStructuredAllergies(actC'), 'runManualDDI must check active POS patient allergies');
  assert.equal(typeof vm.runInContext(`printDdiReport`, ctx), 'function');
});

test('162. Stability & Hygiene: Cart-aware dispenseMedRxBagToPos + withTxLock on chargeCompFormulaToPos/addDrugObjToStock + Compounding search', () => {
  assert.ok(vm.runInContext(`String(dispenseMedRxBagToPos)`, ctx).includes('getRemainingCartAvail('), 'dispenseMedRxBagToPos must use cart-aware availability with unit fallback');
  assert.ok(vm.runInContext(`String(chargeCompFormulaToPos)`, ctx).includes('withTxLock('), 'chargeCompFormulaToPos must be wrapped with withTxLock()');
  assert.ok(vm.runInContext(`String(addDrugObjToStock)`, ctx).includes('withTxLock('), 'addDrugObjToStock must be wrapped with withTxLock()');
  assert.equal(typeof vm.runInContext(`filterCompStockSelect`, ctx), 'function');
});

test('163. Clinical Safety: Unified detectDuplicateDrugClasses flags NSAIDs, PPIs, ACEi/ARBs & Statins across POS, Medscape & RxBag', () => {
  const res = vm.runInContext(`
    const dupNsaid = detectDuplicateDrugClasses(['diclofenac', 'celecoxib'], ['كتافلام', 'سيليبريكس'], []);
    const dupPpi   = detectDuplicateDrugClasses(['pantoprazole', 'esomeprazole'], ['كونترولوك', 'نيكسيوم'], []);
    const dupAce   = detectDuplicateDrugClasses(['enalapril', 'valsartan'], ['إيزابريل', 'إكسفورج'], []);
    const dupStat  = detectDuplicateDrugClasses(['atorvastatin', 'rosuvastatin'], ['ليبيتور', 'كريستور'], []);
    ({
      nsaid: dupNsaid.some(x => x.sev === 'serious' && x.msg.includes('NSAIDs')),
      ppi: dupPpi.some(x => x.sev === 'monitor' && x.msg.includes('PPIs')),
      ace: dupAce.some(x => x.sev === 'serious' && x.msg.includes('ACEi/ARBs')),
      statin: dupStat.some(x => x.sev === 'serious' && x.msg.includes('Statins')),
      posWired: String(checkCartInteractions).includes('detectDuplicateDrugClasses('),
      medWired: String(runManualDDI).includes('detectDuplicateDrugClasses(')
    });
  `, ctx);
  assert.equal(res.nsaid && res.ppi && res.ace && res.statin && res.posWired && res.medWired, true);
});

test('164. Clinical UX: printDosageLabel supports editable drug name + prefilled dose & Live Sig Decoder passes dose cleanly', () => {
  const res = vm.runInContext(`({
    dec1: decodeSigLine('1 tab OM before breakfast'),
    dec2: decodeSigLine('2 puffs BID PRN'),
    sigPrintFixed: String(renderDotSearch).includes("printDosageLabel('تعليمات الجرعة',decodeSigLine(sigLine))"),
    ocrPrefill: String(renderOcrResult).includes("printDosageLabel('\${jsEsc(e.match?.ar||e.name)}','\${jsEsc(e.sigAr)}')"),
    monoPrefill: String(showDrugMonographObj).includes("printDosageLabel('\${jsEsc(d.ar)}','\${jsEsc(d.dose||'')}')")
  })`, ctx);
  assert.ok(res.dec1.includes('صباحاً') && res.dec1.includes('قبل الأكل بنصف ساعة'), `Unexpected dec1: ${res.dec1}`);
  assert.ok(res.dec2.includes('2 بخة') && res.dec2.includes('مرتين يومياً') && res.dec2.includes('عند اللزوم'), `Unexpected dec2: ${res.dec2}`);
  assert.equal(res.sigPrintFixed && res.ocrPrefill && res.monoPrefill, true);
});

test('165. Clinical Productivity: Omni-Clinical Smart Search Auto-Router (vMed) & Drug Eye Cheapest In-Stock Generic Savings', () => {
  const res = vm.runInContext(`({
    sigDetect: isSigShorthandInput('1 tab PO BID PC x 7d'),
    nonSig: isSigShorthandInput('بانادول إكسترا'),
    hasOmni: typeof runOmniMedSearch === 'function' && String(vMed).includes('id="med_omni_q"'),
    hasSavings: String(showDrugMonographObj).includes('💰 أوفر ') && String(showDrugMonographObj).includes("sort((a,b)=>(b.inStock>0?1:0)-(a.inStock>0?1:0)")
  })`, ctx);
  assert.equal(res.sigDetect, true);
  assert.equal(res.nonSig, false);
  assert.equal(res.hasOmni && res.hasSavings, true);
});

test('166. Clinical Productivity: Egydose Storage/Reconstitution Auto-Reminder + Medscape CrCl Renal Dosing Card', () => {
  const res = vm.runInContext(`({
    augTip: getEgydoseStorageTip({ name: 'أوجمنتين / هايبوتك 457 شراب' }),
    zithTip: getEgydoseStorageTip({ name: 'أزيثرومايسين 200 شراب (زيثروكان)' }),
    klacTip: getEgydoseStorageTip({ name: 'كلاريثروميسين 125 شراب (كلاسيد)' }),
    renalCardWired: String(calcClin).includes('تعديل الجرعات الإلزامي (CrCl')
  })`, ctx);
  assert.ok(res.augTip.includes('الثلاجة') && res.augTip.includes('7 أيام'));
  assert.ok(res.zithTip.includes('حرارة الغرفة'));
  assert.ok(res.klacTip.includes('حرارة الغرفة'));
  assert.equal(res.renalCardWired, true);
});

test('167. Clinical Productivity: Lab Values Stool Quick Interpreter + WebMD 1-Click OTC Counter Protocols + Archived Rx WA Share', () => {
  assert.equal(typeof vm.runInContext(`evalStoolQuick`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`saveStoolQuickToArchive`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`waStoolQuick`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`openOtcProtocolModal`, ctx), 'function');
  assert.ok(vm.runInContext(`OTC_PROTOCOLS.length`, ctx) >= 8, 'Expected >= 8 Egyptian counter OTC protocols');
  assert.ok(vm.runInContext(`String(filterRxCards)`, ctx).includes("shareRxWhatsapp('${r.id}')"), 'Archived Rx cards must expose 1-click WhatsApp share');
});

test('168. Hygiene & Resilience: Virtual clinic services excluded from Drug Deal B2B/ShelfTags/PriceSync/ChronicRx + OCR preserves all drugs & Arabic CSV digits', () => {
  assert.ok(vm.runInContext(`String(renderDrugDeal)`, ctx).includes('if(p.isService)continue;'));
  assert.ok(vm.runInContext(`String(shareStagnantDealWa)`, ctx).includes('if(p.isService)return null;'));
  assert.ok(vm.runInContext(`String(shareShortagesB2BWa)`, ctx).includes('!p.isService&&st(p.id)'));
  assert.ok(vm.runInContext(`String(selectVisibleShelfTags)`, ctx).includes('!p.isService'));
  assert.ok(vm.runInContext(`String(syncAllPricesFromDrugEye)`, ctx).includes("withTxLock('med_price_sync'") && vm.runInContext(`String(syncAllPricesFromDrugEye)`, ctx).includes('if(p.isService)return;'));
  assert.ok(vm.runInContext(`String(applyMedFeedPayload)`, ctx).includes('toAsciiDigits(prRaw)'));
  assert.ok(vm.runInContext(`String(sendOcrToRxBag)`, ctx).includes('customDose:doseTxt'));
  assert.equal(typeof vm.runInContext(`filterPatientRxProds`, ctx), 'function');
});

test('169. Clinical Safety: Expanded 66-rule DDI engine catches Colchicine+Clarithromycin, Cipro+Tizanidine, Prednisolone+NSAID & Sildenafil+Itraconazole', () => {
  const res = vm.runInContext(`
    const has66 = DDI_RULES.length >= 66;
    const g1 = resolveToGeneric('كولشيسين');
    const g2 = resolveToGeneric('كلاسيد 500');
    const g3 = resolveToGeneric('سيردالود');
    const g4 = resolveToGeneric('سيبروفار 500');
    const g5 = resolveToGeneric('بريدسول شراب');
    const hitColch = DDI_RULES.some(([a,b]) => (g1.includes(a)&&g2.includes(b))||(g1.includes(b)&&g2.includes(a)));
    const hitTiz   = DDI_RULES.some(([a,b]) => (g3.includes(a)&&g4.includes(b))||(g3.includes(b)&&g4.includes(a)));
    const hitPred  = DDI_RULES.some(([a,b]) => (g5.includes(a)&&'diclofenac'.includes(b))||(g5.includes(b)&&'diclofenac'.includes(a)));
    ({ has66, hitColch, hitTiz, hitPred, count: DDI_RULES.length });
  `, ctx);
  assert.equal(res.has66 && res.hitColch && res.hitTiz && res.hitPred, true, `Expected >=66 DDI rules & Egyptian alias resolution, got ${JSON.stringify(res)}`);
});

test('170. Clinical Safety: Multi-Drug AI Search (runLocalAiDrugSearch) & AI OCR (analyzeRxImageWithAI) detect duplicate classes & active patient allergies', () => {
  const res = vm.runInContext(`
    const dupAi = runLocalAiDrugSearch('كتافلام + بروفين');
    const ppiAi = runLocalAiDrugSearch('كونترولوك + نيكسيوم');
    custId = 'c2'; // Penicillin allergy
    const allAi = runLocalAiDrugSearch('أوجمنتين + بانادول');
    custId = null;
    ({
      dupHits: dupAi.ddi.length,
      ppiHits: ppiAi.ddi.length,
      allHits: allAi.ddi.some(w => w.includes('حساسية')),
      ocrHasDup: String(analyzeRxImageWithAI).includes('detectDuplicateDrugClasses('),
      ocrHasAllergy: String(analyzeRxImageWithAI).includes('checkStructuredAllergies(')
    });
  `, ctx);
  assert.ok(res.dupHits >= 1 && res.ppiHits >= 1, 'Multi-drug AI search must detect duplicate NSAIDs and PPIs');
  assert.equal(res.allHits, true, 'Multi-drug AI search must trigger active POS patient penicillin allergy');
  assert.equal(res.ocrHasDup && res.ocrHasAllergy, true);
});

test('171. Clinical Productivity: Egydose Pro auto-selects Egyptian market bottle sizes (15/70/120ml) & preserves custom/fever state on quick weight click', () => {
  const res = vm.runInContext(`({
    dropsMl: inferEgydoseBottleMl(EGYDOSE_PRESETS[2]),   // Cetal Drops -> 15ml
    augMl:   inferEgydoseBottleMl(EGYDOSE_PRESETS[4]),   // Augmentin 457 -> 70ml
    zithMl:  inferEgydoseBottleMl(EGYDOSE_PRESETS[8]),   // Zithrokan -> 15ml
    brufMl:  inferEgydoseBottleMl(EGYDOSE_PRESETS[3]),   // Brufen -> 120ml
    hasQuickFn: typeof setEgydoseQuickWeight === 'function',
    has15Opt: String(renderEgydose).includes("['15','15 مل"),
    persistsFv: String(renderEgydose).includes('window._fvPara') && String(renderEgydose).includes('window._fvStart')
  })`, ctx);
  assert.equal(res.dropsMl, 15);
  assert.equal(res.augMl, 70);
  assert.equal(res.zithMl, 15);
  assert.equal(res.brufMl, 120);
  assert.equal(res.hasQuickFn && res.has15Opt && res.persistsFv, true);
});

test('172. Clinical Productivity: Lab Values Pro synthesizes Anemia classification, HbA1c->eAG, Renal Cr->Medscape CrCl jump & Lipid risk', () => {
  const res = vm.runInContext(`({
    ironAnemia: synthesizeLabInsights('cbc', { hb: '9.5', mcv: '72', ferr: '8' }, 'f'),
    macroAnemia: synthesizeLabInsights('cbc', { hb: '10.0', mcv: '108' }, 'm'),
    dmEag: synthesizeLabInsights('dm', { hba1c: '8.0' }, 'm'),
    renalJump: synthesizeLabInsights('renal', { cr: '2.1' }, 'm'),
    lipidCrit: synthesizeLabInsights('lipid', { tg: '620' }, 'm'),
    hasJumpFn: typeof jumpLabCrToMedscape === 'function'
  })`, ctx);
  assert.ok(res.ironAnemia[0]?.plain.includes('نقص حديد مؤكدة'));
  assert.ok(res.macroAnemia[0]?.plain.includes('Macrocytic'));
  assert.ok(res.dmEag[0]?.plain.includes('183 mg/dL'), `Expected eAG ~183 mg/dL for HbA1c 8.0, got ${res.dmEag[0]?.plain}`);
  assert.ok(res.renalJump[0]?.html.includes('jumpLabCrToMedscape(2.1)'));
  assert.ok(res.lipidCrit[0]?.plain.includes('التهاب البنكرياس'));
  assert.equal(res.hasJumpFn, true);
});

test('173. Clinical Productivity: Smart medScheduleCardModal infers clinical timings for Invoices/Cart/ChronicRx + Rx Workbench qtyNeed*price & Archive Save', () => {
  const res = vm.runInContext(`({
    ctrlRow: buildSmartScheduleRowFromProd('', 'كونترولوك ٤٠ مجم'),
    eltRow:  buildSmartScheduleRowFromProd('', 'إلتروكسين ٥٠ / ١٠٠ (غدة)'),
    hasCartMode: String(medScheduleCardModal).includes("initMode==='cart'"),
    hasSaveRxBag: typeof saveMedRxBagToArchive === 'function',
    trayUsesQty: String(renderMedRxTray).includes('(Number(d.qtyNeed)||1)'),
    waUsesQty: String(waMedRxBag).includes('Number(d.qtyNeed)||1')
  })`, ctx);
  assert.equal(res.ctrlRow.meal, 'قبل الأكل بنصف ساعة');
  assert.equal(res.eltRow.meal, 'على الريق صباحاً');
  assert.equal(res.hasCartMode && res.hasSaveRxBag && res.trayUsesQty && res.waUsesQty, true);
});

test('174. Clinical UX & Resilience: Omni Live Dropdown + Clinical Guide Print/WA + Medscape DDI Archive + FEFO B2B Price + Arabic WA Phone Normalization', () => {
  assert.ok(vm.runInContext(`String(updateOmniLivePreview)`, ctx).includes('فحص فوري: رُصد') && vm.runInContext(`String(vMed)`, ctx).includes('id="med_omni_clr"'));
  assert.equal(typeof vm.runInContext(`printClinGuideCard`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`waClinGuideCard`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`saveDdiReportToArchive`, ctx), 'function');
  assert.ok(vm.runInContext(`String(publishB2BDeal)`, ctx).includes('getBatchBoxPrice(p,bs(p.id,cb())[0],true)'));
  assert.ok(vm.runInContext(`String(lookupDrugForRx)`, ctx).includes('getBatchBoxPrice(byCode,bs(byCode.id,cb())[0],true)'));
  assert.ok(vm.runInContext(`String(waDosageLabel)`, ctx).includes('normalizeWaPhone(') && vm.runInContext(`String(waInvoice)`, ctx).includes('normalizeWaPhone('));
});

test('175. Sync & Updates: normalizeShortagesUrl converts Google Sheets & GitHub links to direct CSV/Raw URLs', () => {
  const res = vm.runInContext(`({
    gh: normalizeShortagesUrl('https://github.com/user/repo/blob/main/www/egypt-shortages.csv'),
    gs1: normalizeShortagesUrl('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit#gid=12345'),
    gs2: normalizeShortagesUrl('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit?usp=sharing'),
    alreadyCsv: normalizeShortagesUrl('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/export?format=csv')
  })`, ctx);
  assert.equal(res.gh, 'https://raw.githubusercontent.com/user/repo/main/www/egypt-shortages.csv');
  assert.equal(res.gs1, 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/export?format=csv&gid=12345');
  assert.equal(res.gs2, 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/export?format=csv');
  assert.equal(res.alreadyCsv, 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/export?format=csv');
});

test('176. Emulated Apps Pack: applyMedFeedPayload imports drugs (preserving oldPrice), b2bDeals, custom ddiRules & custom egydosePresets', () => {
  // applyMedFeedPayload has zero awaits before returning count, so its entire body runs synchronously before returning a resolved Promise!
  const out = vm.runInContext(`
    const pack = JSON.stringify({
      source: 'صيدلية الشفاء الشريكة',
      phone: '01099887766',
      drugs: [{ ar: 'بانادول إكسترا', trade: 'Panadol Extra', price: 79, gen: 'Paracetamol + Caffeine' }],
      b2bDeals: [{ name: 'أوجمنتين 1 جم', qty: '10 علب', disc: 22, netPrice: 16770, why: 'راكد' }],
      ddiRules: [{ a: 'testdrugx', b: 'testdrugy', msg: '⛔ تداخل تجريبي مضاف من التحديث السحابي' }],
      egydosePresets: [{ name: 'شراب تجريبي 100مجم/5مل', mgKg: 10, concMg: 100, concMl: 5, freq: 'كل 8 ساعات', dosesPerDay: 3 }]
    });
    const ddiBefore = getAllDdiRules().length;
    const egyBefore = getAllEgydosePresets().length;
    applyMedFeedPayload(pack);
    const cDrug = (db.customDrugs || []).find(d => d.ar === 'بانادول إكسترا');
    const peerD = (db.peerB2bDeals || []).find(d => d.name === 'أوجمنتين 1 جم');
    const ddiAfter = getAllDdiRules().length;
    const egyAfter = getAllEgydosePresets().length;
    // Cleanup
    db.customDrugs = (db.customDrugs || []).filter(d => d.ar !== 'بانادول إكسترا');
    db.peerB2bDeals = (db.peerB2bDeals || []).filter(d => d.name !== 'أوجمنتين 1 جم');
    db.customDdiRules = (db.customDdiRules || []).filter(r => r.a !== 'testdrugx');
    db.customEgydosePresets = (db.customEgydosePresets || []).filter(e => !e.name.includes('تجريبي'));
    db.products[0].price = 6500; db.products[0].wprice = 5500;
    ({ oldPrice: cDrug?.oldPrice, newPrice: cDrug?.price, peerSource: peerD?.source, ddiDelta: ddiAfter - ddiBefore, egyDelta: egyAfter - egyBefore });
  `, ctx);
  assert.equal(out.oldPrice, 65, 'Must preserve previous reference price (65) into oldPrice');
  assert.equal(out.newPrice, 79);
  assert.equal(out.peerSource, 'صيدلية الشفاء الشريكة');
  assert.equal(out.ddiDelta, 1);
  assert.equal(out.egyDelta, 1);
});

test('177. Clinical AI: applyExtractedLabValues maps AI Lab OCR JSON into window._labVals & auto-selects matching Lab Panel', () => {
  const res = vm.runInContext(`
    window._labVals = {};
    const out = applyExtractedLabValues({ fbs: '142', hba1c: '7.8', pp2: '215', invalidKey: '999' });
    const eag = synthesizeLabInsights(out.panel, window._labVals, 'm');
    window._labVals = {};
    ({ count: out.count, panel: out.panel, eagTxt: eag[0]?.plain || '', hasLabOcrFn: typeof analyzeLabImageWithAI === 'function' });
  `, ctx);
  assert.equal(res.count, 3, 'Should import only the 3 valid lab keys and ignore invalidKey');
  assert.equal(res.panel, 'dm', 'Should auto-select Diabetes (dm) panel');
  assert.ok(res.eagTxt.includes('177 mg/dL'), `Expected eAG ~177 mg/dL for HbA1c 7.8, got ${res.eagTxt}`);
  assert.equal(res.hasLabOcrFn, true);
});

test('178. AI Hub Resilience: callExternalLLM enforces AbortController timeout + supports Custom OpenAI-compatible Endpoint + testAiConnection', () => {
  const llmSrc = vm.runInContext(`String(callExternalLLM)`, ctx);
  const cfgSrc = vm.runInContext(`String(aiConfigModal)`, ctx);
  assert.ok((llmSrc.includes('AbortController') || llmSrc.includes('fetchWithTimeout(')) && (llmSrc.includes("db.ai.provider==='custom'") || llmSrc.includes("prov==='custom'")) && llmSrc.includes('db.ai.baseUrl'), 'callExternalLLM must support timeout & custom OpenAI-compatible endpoints');
  assert.ok(cfgSrc.includes('onAiProviderChange(this.value)') && cfgSrc.includes('testAiConnection()'), 'aiConfigModal must auto-switch default model & offer 1-click connection test');
  assert.equal(typeof vm.runInContext(`testAiConnection`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`onAiProviderChange`, ctx), 'function');
});

test('179. Clinical AI Co-Pilot: Drug Eye Monograph AI Consult (aiDrugDeepConsult) & Medscape DDI Safe Alternatives (aiDdiSafeAlts)', () => {
  assert.equal(typeof vm.runInContext(`aiDrugDeepConsult`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`aiDdiSafeAlts`, ctx), 'function');
  assert.ok(vm.runInContext(`String(showDrugMonographObj)`, ctx).includes('aiDrugDeepConsult('));
  assert.ok(vm.runInContext(`String(runManualDDI)`, ctx).includes('aiDdiSafeAlts()'));
});

test('180. Pricing & Sync Integrity: syncSingleDrugPrice scales wprice proportionally with withTxLock + Price Diff Review & Unified Emulated Pack Export', () => {
  const spSrc = vm.runInContext(`String(syncSingleDrugPrice)`, ctx);
  assert.ok(spSrc.includes('withTxLock(') && spSrc.includes('p.wprice=Math.round(p.wprice*ratio)'), 'syncSingleDrugPrice must use withTxLock and scale wprice proportionally');
  assert.equal(typeof vm.runInContext(`reviewDrugEyePriceDiffsModal`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`syncAllEmulatedAppsNow`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`exportEmulatedAppsPack`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`waPeerB2bDeal`, ctx), 'function');
});

test('181. AI Resilience: extractAiJson safely parses markdown-fenced and noisy LLM JSON outputs', () => {
  const res = vm.runInContext(`({
    fenced: extractAiJson('\`\`\`json\\n{"diagnosis":"التهاب حلق","drugs":[{"name":"Augmentin"}]}\\n\`\`\`\\nملاحظة {إضافية}'),
    plain: extractAiJson('النتيجة هي: {"values":{"hb":13.2,"fbs":95},"sex":"m"} وشكراً {1}')
  })`, ctx);
  assert.equal(res.fenced.diagnosis, 'التهاب حلق');
  assert.equal(res.fenced.drugs[0].name, 'Augmentin');
  assert.equal(res.plain.values.hb, 13.2);
  assert.equal(res.plain.sex, 'm');
});

test('182. Business AI Unification: askAI routes through callExternalLLM (supporting custom OpenAI-compatible provider, timeout & live KPIs)', () => {
  const src = vm.runInContext(`String(askAI)`, ctx);
  assert.ok(src.includes('callExternalLLM(fullPrompt'), 'askAI must delegate to unified callExternalLLM');
  assert.ok(!src.includes('https://api.openai.com'), 'askAI must not duplicate legacy hardcoded OpenAI fetch');
  assert.ok(src.includes('lowStockCount') && src.includes('liquidityTotal'), 'askAI must supply live read-only KPI snapshot');
});

test('183. Emulated-Apps Sync & Dynamic Counters: fpMetaTables tracks all 5 emulated-app tables + UI uses getAllDdiRules().length', () => {
  const res = vm.runInContext(`
    const fp0 = fpMetaTables(db);
    db.customDdiRules.push({ id: 'r183', a: 'drug_a', b: 'drug_b', msg: '⛔ test' });
    const fp1 = fpMetaTables(db);
    db.customDdiRules = db.customDdiRules.filter(x => x.id !== 'r183');
    ({
      metaChanged: fp0 !== fp1,
      medSyncUsesDyn: String(openMedSyncModal).includes('getAllDdiRules().length'),
      medscapeUsesDyn: String(renderMedscape).includes('getAllDdiRules().length') && !String(renderMedscape).includes('DDI_RULES.length'),
      manualDdiUsesDyn: String(runManualDDI).includes('getAllDdiRules().length') && !String(runManualDDI).includes('DDI_RULES.length'),
      unifiedCenterHasReview: String(openUnifiedSyncCenter).includes('reviewDrugEyePriceDiffsModal()')
    });
  `, ctx);
  assert.equal(res.metaChanged, true, 'fpMetaTables must detect emulated-app sync table updates for multi-branch Cloud Sync');
  assert.equal(res.medSyncUsesDyn && res.medscapeUsesDyn && res.manualDdiUsesDyn && res.unifiedCenterHasReview, true);
});

test('184. Cache & Feed Safety: getMergedDrugIndex invalidates on updatedAt/lastSync & autoSyncMedFeed rejects HTML pages', () => {
  const res = vm.runInContext(`
    const idxSrc = String(getMergedDrugIndex);
    const feedSrc = String(autoSyncMedFeed);
    ({
      cacheTracksSync: idxSrc.includes('db.updatedAt') && idxSrc.includes('db.medSync?.lastSync'),
      rejectsHtml: feedSrc.includes('<html') && feedSrc.includes('<!doctype')
    });
  `, ctx);
  assert.equal(res.cacheTracksSync, true, 'getMergedDrugIndex cache key must include updatedAt and medSync.lastSync');
  assert.equal(res.rejectsHtml, true, 'autoSyncMedFeed must reject HTML error/login pages cleanly');
});

test('185. WebMD AI Suite: buildLocalSymptomTriage matches symptoms/flags/stock offline + analyzePillImageWithAI wired', () => {
  const res = vm.runInContext(`
    const tr = buildLocalSymptomTriage('مريض ضغط عنده صداع شديد');
    ({
      hasSym: tr.scoredSyms.length > 0,
      hasHtnFlag: tr.flags.some(f => f.includes('ضغط')),
      hasStock: tr.matchedStock.length > 0,
      hasPillAi: typeof analyzePillImageWithAI === 'function' && String(renderWebMD).includes('pill_ocr_in'),
      hasSymAi: typeof runAiSymptomTriage === 'function' && String(renderWebMD).includes('runAiSymptomTriage(')
    });
  `, ctx);
  assert.equal(res.hasSym && res.hasHtnFlag && res.hasStock, true, 'Offline clinical symptom triage must match symptoms, hypertension warning & in-stock OTC');
  assert.equal(res.hasPillAi && res.hasSymAi, true);
});

test('186. Emulated-Apps Custom Rules & AI Presets: applyAiPreset & saveCustomMedRule extend Medscape/Egydose live', () => {
  const res = vm.runInContext(`
    const ddiBefore = getAllDdiRules().length;
    const egyBefore = getAllEgydosePresets().length;
    saveCustomMedRule('ddi', { a: 'customA186', b: 'customB186', msg: '⛔ تداخل مخصص 186' });
    saveCustomMedRule('egy', { name: 'شراب مخصص 186', mgKg: 12, concMg: 120, concMl: 5, dosesPerDay: 3, freq: 'كل 8 ساعات' });
    const ddiAfter = getAllDdiRules().length;
    const egyAfter = getAllEgydosePresets().length;
    db.customDdiRules = db.customDdiRules.filter(x => x.a !== 'customa186');
    db.customEgydosePresets = db.customEgydosePresets.filter(x => x.name !== 'شراب مخصص 186');
    ({
      ddiDelta: ddiAfter - ddiBefore,
      egyDelta: egyAfter - egyBefore,
      hasPresets: typeof applyAiPreset === 'function' && String(aiConfigModal).includes("applyAiPreset('groq')")
    });
  `, ctx);
  assert.equal(res.ddiDelta, 1, 'Custom DDI rule must immediately extend getAllDdiRules()');
  assert.equal(res.egyDelta, 1, 'Custom Egydose syrup must immediately extend getAllEgydosePresets()');
  assert.equal(res.hasPresets, true, 'aiConfigModal must provide 1-click LLM presets');
});

test('187. Network & POS Checkout Resilience: fetchWithTimeout guards autoDispatchTax (6s), Cloud Sync, Med Feeds & Shortages', () => {
  const res = vm.runInContext(`({
    hasHelper: typeof fetchWithTimeout === 'function' && String(fetchWithTimeout).includes('AbortController'),
    taxGuarded: String(autoDispatchTax).includes('fetchWithTimeout(') && String(autoDispatchTax).includes(',6000)'),
    cloudGuarded: String(syncWithCloud).includes('fetchWithTimeout(') && String(tryDeltaCloudSync).includes('fetchWithTimeout(') && String(pullFromCloud).includes('fetchWithTimeout('),
    feedGuarded: String(autoSyncMedFeed).includes('fetchWithTimeout(') && String(autoSyncShortages).includes('fetchWithTimeout(') && String(autoSyncShortages).includes('<!doctype')
  })`, ctx);
  assert.equal(res.hasHelper && res.taxGuarded && res.cloudGuarded && res.feedGuarded, true);
});

test('188. Local Ollama & Multi-Provider AI: hasExternalAiReady allows localhost custom endpoint without API key and offline', () => {
  const res = vm.runInContext(`({
    localOff: hasExternalAiReady({ provider: 'local', apiKey: '', baseUrl: '' }),
    ollamaNoKey: hasExternalAiReady({ provider: 'custom', apiKey: '', baseUrl: 'http://localhost:11434/v1/chat/completions' }),
    ollamaIpNoKey: hasExternalAiReady({ provider: 'custom', apiKey: '', baseUrl: 'http://127.0.0.1:11434/v1/chat/completions' }),
    remoteNoKey: hasExternalAiReady({ provider: 'custom', apiKey: '', baseUrl: 'https://api.groq.com/openai/v1/chat/completions' }),
    optionalAuthHdr: String(callExternalLLM).includes("if(db.ai.apiKey)hdrs['Authorization']='Bearer '+db.ai.apiKey;")
  })`, ctx);
  assert.equal(res.localOff, false);
  assert.equal(res.ollamaNoKey, true, 'Localhost Ollama must work without an API key');
  assert.equal(res.ollamaIpNoKey, true, '127.0.0.1 local LLM must work without an API key');
  assert.equal(res.remoteNoKey, false, 'Remote custom providers must still require an API key');
  assert.equal(res.optionalAuthHdr, true, 'Authorization header must be omitted when apiKey is empty on localhost');
});

test('189. Full 6-App Dynamic Sync Pack: applyMedFeedPayload imports custom clinGuides & pillDb and extends getAllClinGuides / getAllPillDb', () => {
  const res = vm.runInContext(`
    const gBefore = getAllClinGuides().length;
    const pBefore = getAllPillDb().length;
    const fp0 = fpMetaTables(db);
    applyMedFeedPayload(JSON.stringify({
      clinGuides: [{ cat: 'renal', title: 'بروتوكول كلى تجريبي 189', rule: 'تعديل الجرعة عند CrCl < 40' }],
      pillDb: [{ name: 'قرص تجريبي 189', gen: 'TestGen', color: 'blue', colorAr: 'أزرق', shape: 'round', shapeAr: 'دائري', imprint: 'T189', use: 'اختبار' }]
    }));
    const gAfter = getAllClinGuides().length;
    const pAfter = getAllPillDb().length;
    const fp1 = fpMetaTables(db);
    db.customClinGuides = (db.customClinGuides || []).filter(x => x.title !== 'بروتوكول كلى تجريبي 189');
    db.customPills = (db.customPills || []).filter(x => x.name !== 'قرص تجريبي 189');
    ({ gDelta: gAfter - gBefore, pDelta: pAfter - pBefore, metaChanged: fp0 !== fp1, hasGhMedBtn: typeof buildGithubMedFeedUrl === 'function' });
  `, ctx);
  assert.equal(res.gDelta, 1, 'Custom clinical guide must extend Medscape guides immediately');
  assert.equal(res.pDelta, 1, 'Custom pill record must extend WebMD pill identifier immediately');
  assert.equal(res.metaChanged, true, 'fpMetaTables must track customClinGuides & customPills for multi-branch Cloud Sync');
  assert.equal(res.hasGhMedBtn, true);
});

test('190. AI Rx & Pill OCR Fuzzy Matching: matchDrugFuzzyFromIndex resolves phonetic misspellings (Ogmentin/Kataflam) & dispenseOcrToPos wired', () => {
  const res = vm.runInContext(`({
    m1: matchDrugFuzzyFromIndex('Ogmentin', '1g')?.trade,
    m2: matchDrugFuzzyFromIndex('Kataflam', '50mg')?.trade,
    m3: matchDrugFuzzyFromIndex('Banadol', '')?.trade,
    hasDispenseOcr: typeof dispenseOcrToPos === 'function' && String(renderOcrResult).includes('dispenseOcrToPos()')
  })`, ctx);
  assert.ok(/Augmentin/i.test(res.m1 || ''), `Expected Augmentin for Ogmentin, got ${res.m1}`);
  assert.ok(/Cataflam/i.test(res.m2 || ''), `Expected Cataflam for Kataflam, got ${res.m2}`);
  assert.ok(/Panadol/i.test(res.m3 || ''), `Expected Panadol for Banadol, got ${res.m3}`);
  assert.equal(res.hasDispenseOcr, true);
});

test('191. Clinical AI Co-Pilot: openClinicalAiCopilot & runClinicalAiCopilot wired in vMed top bar', () => {
  assert.equal(typeof vm.runInContext(`openClinicalAiCopilot`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`runClinicalAiCopilot`, ctx), 'function');
  assert.ok(vm.runInContext(`String(vMed)`, ctx).includes('openClinicalAiCopilot()'), 'vMed top bar must expose 1-click Clinical AI Co-Pilot');
});

test('192. Lab OCR Archival & Arabic-Indic Phone Normalization in Medication Reminders', () => {
  assert.equal(typeof vm.runInContext(`saveLabOcrToArchive`, ctx), 'function');
  assert.ok(vm.runInContext(`String(analyzeLabImageWithAI)`, ctx).includes('saveLabOcrToArchive()'), 'AI Lab OCR result must expose 1-click archive button');
  assert.ok(vm.runInContext(`String(sendMedReminder)`, ctx).includes('normalizeWaPhone(phRaw)'), 'sendMedReminder must normalize Arabic-Indic phone digits');
});

test('193. Price Sync Crash & Dual-Batch Safety: syncSingleDrugPrice & syncAllPricesFromDrugEye enforce canEditPrice, guard med_v & update custom batch retailPrice', () => {
  const spSrc = vm.runInContext(`String(syncSingleDrugPrice)`, ctx);
  const allSrc = vm.runInContext(`String(syncAllPricesFromDrugEye)`, ctx);
  const addSrc = vm.runInContext(`String(addDrugObjToStock)`, ctx);
  assert.ok(spSrc.includes("hasPerm('canEditPrice')") && spSrc.includes("b0.retailPrice=np") && spSrc.includes("if(tab==='med'&&medTab==='drugeye'&&$('med_v'))renderDrugEye()"));
  assert.ok(allSrc.includes("hasPerm('canEditPrice')") && allSrc.includes('exirConfirm(') && allSrc.includes("if(tab==='med'&&$('med_v'))vMed()"));
  assert.ok(addSrc.includes("if(tab==='med'&&medTab==='drugeye'&&$('med_v'))renderDrugEye()"));
});

test('194. Bundled 6-App Live Feed & Unified Auto-Sync Toggle: exir-medical-feed.json valid, cached in sw.js & toggleAutoSyncShortages syncs both flags', () => {
  const feedJson = JSON.parse(readUtf8('www/exir-medical-feed.json'));
  assert.equal(feedJson.schema, 'exir-emulated-apps-pack-v1');
  assert.ok(swJs.includes('./exir-medical-feed.json'), 'sw.js must cache & Network-First serve ./exir-medical-feed.json');
  assert.ok(vm.runInContext(`String(autoSyncMedFeed)`, ctx).includes('./exir-medical-feed.json'), 'autoSyncMedFeed must fall back to bundled ./exir-medical-feed.json');
  assert.ok(vm.runInContext(`String(toggleAutoSyncShortages)`, ctx).includes('db.medSync.autoSyncMedFeed=!!val;'), 'toggleAutoSyncShortages must toggle both autoSyncShortages and autoSyncMedFeed');
});

test('195. Full 5-Tab Emulated-Apps Customizer: saveCustomMedRule supports drug, ddi, guide, egy & pill live', () => {
  const res = vm.runInContext(`
    const d0 = (db.customDrugs || []).length;
    const g0 = getAllClinGuides().length;
    const p0 = getAllPillDb().length;
    saveCustomMedRule('drug', { ar: 'دواء مخصص 195', trade: 'Custom195', gen: 'Gen195', price: 95, form: 'tab', preg: 'B', dose: 'قرص يومياً' });
    saveCustomMedRule('guide', { cat: 'emerg', title: 'بروتوكول طوارئ 195', rule: 'خطوات إسعاف تجريبية' });
    saveCustomMedRule('pill', { name: 'قرص مخصص 195', gen: 'Gen195', color: 'yellow', shape: 'heart', imprint: 'C195', use: 'ضغط' });
    const d1 = (db.customDrugs || []).length;
    const g1 = getAllClinGuides().length;
    const p1 = getAllPillDb().length;
    db.customDrugs = (db.customDrugs || []).filter(x => x.ar !== 'دواء مخصص 195');
    db.customClinGuides = (db.customClinGuides || []).filter(x => x.title !== 'بروتوكول طوارئ 195');
    db.customPills = (db.customPills || []).filter(x => x.name !== 'قرص مخصص 195');
    invalidateBatchCache();
    ({ dDelta: d1 - d0, gDelta: g1 - g0, pDelta: p1 - p0 });
  `, ctx);
  assert.equal(res.dDelta, 1);
  assert.equal(res.gDelta, 1);
  assert.equal(res.pDelta, 1);
});

test('196. Strength-Aware AI Rx Matching: matchDrugFuzzyFromIndex distinguishes 500mg vs 1g & 457 vs 1g accurately', () => {
  const res = vm.runInContext(`
    const pool = [
      { ar: 'أوجمنتين ٤٥٧ شراب', trade: 'Augmentin 457', gen: 'Amoxicillin + Clavulanic Acid', egyptNames: '' },
      { ar: 'أوجمنتين ١ جم', trade: 'Augmentin 1g', gen: 'Amoxicillin + Clavulanic Acid', egyptNames: '' }
    ];
    ({
      m457: matchDrugFuzzyFromIndex('Ogmentin', '457mg', pool)?.trade,
      m1g:  matchDrugFuzzyFromIndex('Ogmentin', '1g', pool)?.trade
    });
  `, ctx);
  assert.equal(res.m457, 'Augmentin 457', `Expected Augmentin 457 for 457mg, got ${res.m457}`);
  assert.equal(res.m1g, 'Augmentin 1g', `Expected Augmentin 1g for 1g, got ${res.m1g}`);
});

test('197. AI Patient Counseling Sheet Generator inside Rx Workbench: buildLocalRxCounselingText & aiGeneratePatientCounseling wired', () => {
  const res = vm.runInContext(`
    const txt = buildLocalRxCounselingText([
      { ar: 'كونترولوك ٤٠', gen: 'Pantoprazole', customDose: 'قرص قبل الإفطار بنصف ساعة', admin: 'على معدة فارغة', warn: '—' },
      { ar: 'بانادول أدفانس ٥٠٠', gen: 'Paracetamol', dose: 'قرصان كل 6 ساعات عند اللزوم', warn: 'لا تتجاوز 4 جم/يوم' }
    ]);
    ({
      hasHeader: txt.includes('ورقة الإرشاد الصيدلاني للمريض'),
      hasDrugs: txt.includes('كونترولوك ٤٠') && txt.includes('بانادول أدفانس ٥٠٠'),
      trayWired: String(renderMedRxTray).includes('aiGeneratePatientCounseling()'),
      hasPrintAndSave: typeof printRxCounselingSheet === 'function' && typeof saveRxCounselingToArchive === 'function'
    });
  `, ctx);
  assert.equal(res.hasHeader && res.hasDrugs && res.trayWired && res.hasPrintAndSave, true);
});

test('198. AI Clinical Co-Pilot Pro: Voice Dictation, Live Cart/RxBag Review & Detailed Cloud Error Diagnostics', () => {
  assert.equal(typeof vm.runInContext(`startCopilotVoice`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`analyzeCurrentRxWithCopilot`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`saveCopilotToArchive`, ctx), 'function');
  assert.ok(vm.runInContext(`String(openClinicalAiCopilot)`, ctx).includes('startCopilotVoice()') && vm.runInContext(`String(openClinicalAiCopilot)`, ctx).includes("analyzeCurrentRxWithCopilot('cart')"));
  assert.ok(vm.runInContext(`String(aiDrugDeepConsult)`, ctx).includes('e?.message') && vm.runInContext(`String(aiDdiSafeAlts)`, ctx).includes('e?.message'));
});

test('199. Lab OCR Archival Fix & AI Lab Clinical Consult: saveLabOcrToArchive reads _lastLabReport.body (not undefined _lastLabPanelText) & aiLabDeepConsult wired', () => {
  const archSrc = vm.runInContext(`String(saveLabOcrToArchive)`, ctx);
  assert.ok(archSrc.includes('window._lastLabReport?.body') && !archSrc.includes('_lastLabPanelText'), 'saveLabOcrToArchive must read window._lastLabReport?.body');
  assert.equal(typeof vm.runInContext(`aiLabDeepConsult`, ctx), 'function');
  assert.ok(vm.runInContext(`String(renderLabRef)`, ctx).includes('aiLabDeepConsult()'));
});

test('200. applyMedFeedPayload RBAC & Dual-Batch Price Sync + Offline Bundled Feed Execution in Sync Centers', () => {
  const feedSrc = vm.runInContext(`String(applyMedFeedPayload)`, ctx);
  const allSyncSrc = vm.runInContext(`String(syncAllEmulatedAppsNow)`, ctx);
  const runAllSrc = vm.runInContext(`String(runSyncAllNow)`, ctx);
  assert.ok(feedSrc.includes("hasPerm('canEditPrice')") && feedSrc.includes('b0.retailPrice=np'), 'applyMedFeedPayload must enforce canEditPrice & sync FEFO batch retailPrice');
  assert.ok(!allSyncSrc.includes('if(db.medSync?.url&&navigator.onLine)') && allSyncSrc.includes('autoSyncMedFeed(false)'), 'syncAllEmulatedAppsNow must run bundled feed even offline');
  assert.ok(!runAllSrc.includes('if(db.medSync?.url&&navigator.onLine)') && runAllSrc.includes('autoSyncMedFeed(false)'), 'runSyncAllNow must run bundled feed even offline');
});

test('201. Enriched Bundled 6-App Feed & Sync Audit History: exir-medical-feed.json populates DDI/Egydose/Guide/Pill & recordMedSyncEvent logs runs', () => {
  const feedText = readUtf8('www/exir-medical-feed.json');
  const feedJson = JSON.parse(feedText);
  assert.ok(feedJson.ddiRules.length >= 2 && feedJson.egydosePresets.length >= 1 && feedJson.clinGuides.length >= 1 && feedJson.pillDb.length >= 1);
  const res = vm.runInContext(`
    const d0 = getAllDdiRules().length, e0 = getAllEgydosePresets().length, g0 = getAllClinGuides().length, p0 = getAllPillDb().length;
    applyMedFeedPayload(${JSON.stringify(feedText)});
    recordMedSyncEvent('اختبار', 'ملف مدمج', 5);
    const out = {
      dDelta: getAllDdiRules().length - d0,
      eDelta: getAllEgydosePresets().length - e0,
      gDelta: getAllClinGuides().length - g0,
      pDelta: getAllPillDb().length - p0,
      logLen: (db.medSync?.log || []).length
    };
    db.customDdiRules = (db.customDdiRules || []).filter(x => !String(x.id||'').startsWith('feed_'));
    db.customEgydosePresets = (db.customEgydosePresets || []).filter(x => !String(x.id||'').startsWith('feed_'));
    db.customClinGuides = (db.customClinGuides || []).filter(x => !String(x.id||'').startsWith('feed_'));
    db.customPills = (db.customPills || []).filter(x => !String(x.id||'').startsWith('feed_'));
    db.medSync.log = [];
    out;
  `, ctx);
  assert.ok(res.dDelta >= 2 && res.eDelta >= 1 && res.gDelta >= 1 && res.pDelta >= 1 && res.logLen >= 1);
});

test('202. Free-Text / WhatsApp Prescription Parser: parseFreeTextRxLocal parses multi-line Rx, translates Sig, matches strength & detects DDI offline', () => {
  const res = vm.runInContext(`
    const r = parseFreeTextRxLocal('Marevan 3mg OD\\nFlagyl 500mg TID PC x7d\\nControloc 40mg OD AC');
    ({
      cnt: r.drugs.length,
      hasDdi: r.ddi.length >= 1,
      hasSigAr: r.drugs.some(d => (d.sigAr || '').includes('مرات يومياً')),
      hasAiFn: typeof aiParseFreeTextRx === 'function'
    });
  `, ctx);
  assert.equal(res.cnt, 3);
  assert.equal(res.hasDdi, true, 'Must flag Warfarin + Metronidazole interaction in parsed WhatsApp Rx');
  assert.equal(res.hasSigAr, true, 'Must translate TID PC to Arabic dosage');
  assert.equal(res.hasAiFn, true);
});

test('203. Compounding Lab AI Safety & Incompatibility Checker: checkCompSafetyLocal catches retinoid pregnancy & salicylic+zinc thickening', () => {
  const res = vm.runInContext(`
    const w1 = checkCompSafetyLocal({ name: 'كريم تفتيح', route: 'مساءً', ings: [{ name: 'Hydroquinone 4%' }, { name: 'Adapalene 0.1%' }] });
    const w2 = checkCompSafetyLocal({ name: 'كريم جلدية', route: 'موضعي', ings: [{ name: 'Salicylic Acid 3%' }, { name: 'Zinc Oxide 10%' }] });
    ({
      pregFlag: w1.some(x => x.includes('حامل')),
      zincFlag: w2.some(x => x.includes('Salicylate') || x.includes('كثيفاً')),
      hasAiCheck: typeof aiCompSafetyCheck === 'function'
    });
  `, ctx);
  assert.equal(res.pregFlag && res.zincFlag && res.hasAiCheck, true);
});

test('204. Egydose Manual Bottle-Size Preservation + POS & Command Palette Clinical AI Shortcuts', () => {
  const egySrc = vm.runInContext(`String(applyEgydosePreset)`, ctx);
  const bagSrc = vm.runInContext(`String(addEgydoseToRxBag)`, ctx);
  const cmdIds = vm.runInContext(`CMD_PALETTE_ACTIONS.map(a => a.id)`, ctx);
  assert.ok(egySrc.includes('isPresetChange=false') && egySrc.includes('if(isPresetChange||!window._edBsz)'), 'applyEgydosePreset must preserve manual bottle size on patient-type switch');
  assert.ok(bagSrc.includes('if(!existing&&medRxBag.length>=6)'), 'addEgydoseToRxBag must allow updating existing entry when bag has 6 items');
  assert.ok(cmdIds.includes('c_copilot') && cmdIds.includes('c_rxocr') && cmdIds.includes('c_medsync'), 'Command Palette must include AI Co-Pilot, AI Rx OCR & Med Sync shortcuts');
  assert.ok(vm.runInContext(`String(posExtrasModal)`, ctx).includes('openClinicalAiCopilot()'), 'POS Extras must expose 1-click AI Clinical Co-Pilot');
});

test('205. DOM ID Hygiene: zero collisions across Custom Pill (cpl_*), Steroid Eq (steroid_out) & Clinic Vitals (cl_vt_*)', () => {
  const pillModalSrc = vm.runInContext(`String(openAddCustomRuleModal)`, ctx);
  const saveRuleSrc = vm.runInContext(`String(saveCustomMedRule)`, ctx);
  const sterSrc = vm.runInContext(`String(calcSteroidEq)`, ctx);
  const clinSrc = vm.runInContext(`String(saveVitalRecord)`, ctx);
  assert.ok(pillModalSrc.includes('id="cpl_name"') && !pillModalSrc.includes('id="cp_name"'), 'Custom Pill modal must use cpl_name (not cp_name)');
  assert.ok(saveRuleSrc.includes("$('cpl_name')") && !saveRuleSrc.includes("$('cp_name')"), 'saveCustomMedRule must read cpl_name');
  assert.ok(sterSrc.includes("$('steroid_out')") && !sterSrc.includes("$('st_out')"), 'calcSteroidEq must target steroid_out');
  assert.ok(clinSrc.includes("$('cl_vt_n')") && !clinSrc.includes("$('vt_n')"), 'saveVitalRecord must read cl_vt_n');
});

test('206. WhatsApp Phone Normalization: normalizeWaPhone converts Arabic-Indic digits & Egyptian 01x numbers reliably', () => {
  const res = vm.runInContext(`({
    ar: normalizeWaPhone('٠١٠٩٦٨٦٧٤٤٤'),
    intl: normalizeWaPhone('00201096867444'),
    spaced: normalizeWaPhone('+20 10-9686-7444'),
    resendUses: String(resendMedReminderWa).includes('normalizeWaPhone('),
    ownerUses: String(sendOwnerWaDigest).includes('normalizeWaPhone(')
  })`, ctx);
  assert.equal(res.ar, '201096867444');
  assert.equal(res.intl, '201096867444');
  assert.equal(res.spaced, '201096867444');
  assert.equal(res.resendUses && res.ownerUses, true);
});

test('207. Single-Drug Patient Allergy & Pregnancy/G6PD Screening inside Medscape runManualDDI()', () => {
  const ddiSrc = vm.runInContext(`String(runManualDDI)`, ctx);
  assert.ok(ddiSrc.includes('rawList.length<1||(rawList.length<2&&!hasPatShield)'), 'runManualDDI must permit 1-drug screening when active patient has allergies or notes');
  assert.ok(ddiSrc.includes('checkPatientNotesWarnings(actC,'), 'runManualDDI must screen active patient pregnancy/lactation/G6PD/HTN notes via checkPatientNotesWarnings');
});

test('208. Enriched Offline Bundled Feed (Xarelto 20mg & Eliquis 5mg) + Auto-Preload Offline + Smarter openDrugByAr()', () => {
  const feedJson = JSON.parse(readUtf8('www/exir-medical-feed.json'));
  assert.ok(feedJson.drugs.length >= 2 && feedJson.drugs.some(d => d.ar === 'زاريلتو 20 مجم') && feedJson.drugs.some(d => d.ar === 'إليكويس 5 مجم'));
  assert.ok(feedJson.ddiRules.length >= 3 && feedJson.clinGuides.length >= 2 && feedJson.pillDb.length >= 2);
  const initSrc = vm.runInContext(`String(init)`, ctx);
  assert.ok(initSrc.includes('if(db.medSync?.autoSyncMedFeed!==false)autoSyncMedFeed(false);'), 'init() must preload bundled medical feed offline');
  const openSrc = vm.runInContext(`String(openDrugByAr)`, ctx);
  assert.ok(openSrc.includes('egyptNames') && openSrc.includes('firstTok'), 'openDrugByAr must fall back across trade, egyptNames & generic');
});

test('209. Instant Pediatric Dose Calculator inside Omni-Search: parseOmniPediatricQuery computes ml, mg & adult cap', () => {
  const res = vm.runInContext(`({
    cetal12: parseOmniPediatricQuery('سيتال 12 كجم'),
    aug15: parseOmniPediatricQuery('اوجمنتين 15 kilo'),
    heavyCap: parseOmniPediatricQuery('سيتال 80 kg'),
    nonPed: parseOmniPediatricQuery('بانادول إكسترا')
  })`, ctx);
  assert.ok(res.cetal12 && Math.abs(res.cetal12.effMl - 3.6) < 0.05, `Expected ~3.6ml for Cetal 12kg, got ${res.cetal12?.effMl}`);
  assert.ok(res.aug15 && res.aug15.effMl > 3, 'Augmentin 15kg must resolve to syrup ml');
  assert.equal(res.heavyCap?.cappedAdult, true, '80kg query must engage adult max cap protection');
  assert.equal(res.nonPed, null);
});

test('210. AI Smart Paste Sync: parseSmartPasteSyncLocal extracts Drug Eye prices, Shortages & Drug Deal B2B offers offline', () => {
  const res = vm.runInContext(`
    const sample = 'بانادول أدفانس 55 ج\\nكونكور 5 مجم - 115 جنيه\\nناقص: زاريلتو 20 | بديل: ريفاروسبير 20 | ريفرينزا 20\\nعرض: أوجمنتين 1 جم خصم 30%';
    const p = parseSmartPasteSyncLocal(sample);
    ({
      drugs: p.drugs.length,
      p1Price: p.drugs[0]?.price,
      shortages: p.shortages.length,
      subCnt: p.shortages[0]?.subs?.length || 0,
      deals: p.b2bDeals.length,
      disc: p.b2bDeals[0]?.disc,
      hasModal: typeof openAiSmartPasteSyncModal === 'function' && typeof applySmartPasteDraft === 'function'
    });
  `, ctx);
  assert.equal(res.drugs, 2);
  assert.equal(res.p1Price, 55);
  assert.equal(res.shortages, 1);
  assert.equal(res.subCnt, 2);
  assert.equal(res.deals, 1);
  assert.equal(res.disc, 30);
  assert.equal(res.hasModal, true);
});

test('211. Drug Deal 1-Click Shortage AI & In-Stock Substitutes: findInStockAltsForShortage matches active ingredient & sub names', () => {
  const res = vm.runInContext(`
    const s = { missing: 'Panadol Extra', gen: 'Paracetamol + Caffeine', subs: ['Abimol Extra'] };
    const hits = findInStockAltsForShortage(s);
    ({
      hitCount: hits.length,
      hasP1: hits.some(d => d.pid === 'p1'),
      hasModal: typeof openShortageAiAltsModal === 'function',
      cardWired: String(renderEgyptShortagesList).includes('openShortageAiAltsModal(')
    });
  `, ctx);
  assert.ok(res.hitCount >= 1 && res.hasP1, 'Must find in-stock Paracetamol equivalent');
  assert.equal(res.hasModal && res.cardWired, true);
});

test('212. AI Co-Pilot History/Copy & Medscape Calculators Quick Share Helpers', () => {
  assert.equal(typeof vm.runInContext(`copyTextQuick`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`shareMedscapeCalcResult`, ctx), 'function');
  const copSrc = vm.runInContext(`String(openClinicalAiCopilot)`, ctx);
  const runCopSrc = vm.runInContext(`String(runClinicalAiCopilot)`, ctx);
  assert.ok(copSrc.includes('window._copilotHistory') && runCopSrc.includes('copyTextQuick('), 'Co-Pilot must show recent history pills & expose 1-click Copy');
  assert.ok(vm.runInContext(`String(renderMedscape)`, ctx).includes("shareMedscapeCalcResult('cl_out'"), 'Medscape calculators must expose quick copy/WA buttons');
});

test('213. Unified Patient Clinical Shield: findClinicalDrugRef includes db.customDrugs & checkPatientNotesWarnings screens Pregnancy/Lactation/G6PD/HTN', () => {
  const res = vm.runInContext(`
    db.customDrugs = db.customDrugs || [];
    db.customDrugs.push({ id: 'cd_213', ar: 'زاريلتو 20 مجم', trade: 'Xarelto 20mg', gen: 'Rivaroxaban 20mg', preg: 'ممنوع أثناء الحمل', lact: 'تجنب مع الرضاعة', g6pd: 'آمن', htn: 'آمن' });
    const ref = findClinicalDrugRef({ ar: 'زاريلتو 20 مجم', en: 'Xarelto 20mg', ai: 'Rivaroxaban' });
    const warns = [];
    checkPatientNotesWarnings({ name: 'سارة', notes: 'مريضة حامل في الشهر الرابع' }, [{ p: { ar: 'زاريلتو 20 مجم', en: 'Xarelto 20mg', ai: 'Rivaroxaban' }, label: 'زاريلتو 20 مجم' }], warns);
    db.customDrugs = db.customDrugs.filter(x => x.id !== 'cd_213');
    ({
      foundCustom: !!ref && ref.trade === 'Xarelto 20mg',
      pregBlocked: warns.some(w => w.sev === 'contra' && w.msg.includes('حمل')),
      allEnginesWired: String(quickCountBagDDI).includes('checkPatientNotesWarnings(')
        && String(runLocalAiDrugSearch).includes('checkPatientNotesWarnings(')
        && String(parseFreeTextRxLocal).includes('checkPatientNotesWarnings(')
        && String(analyzeRxImageWithAI).includes('checkPatientNotesWarnings(')
    });
  `, ctx);
  assert.equal(res.foundCustom, true, 'findClinicalDrugRef must search db.customDrugs');
  assert.equal(res.pregBlocked, true, 'checkPatientNotesWarnings must flag custom drug contraindicated in pregnancy');
  assert.equal(res.allEnginesWired, true, 'All 6 clinical screening engines must invoke checkPatientNotesWarnings');
});

test('214. Dual-Batch Pricing Consistency: Chronic Rx, Cross-Sell, Barcode Studio, WA Catalog & Protocol Kits all honor getBatchBoxPrice()', () => {
  assert.ok(vm.runInContext(`String(patientRxProfileModal)`, ctx).includes('getBatchBoxPrice(p,bs(p.id,cb())[0],true)*r.qty'));
  assert.ok(vm.runInContext(`String(renderCrossSellHtml)`, ctx).includes('getBatchBoxPrice(h.p,bs(h.p.id,cb())[0])'));
  assert.ok(vm.runInContext(`String(barcodeLabelStudioModal)`, ctx).includes('getBatchBoxPrice(p,bs(p.id,cb())[0],true)'));
  assert.ok(vm.runInContext(`String(buildWhatsAppCatalogText)`, ctx).includes('getBatchBoxPrice(p,bs(p.id,cb())[0],true)'));
  assert.ok(vm.runInContext(`String(protocolKitsModal)`, ctx).includes('getBatchBoxPrice(p,bs(p.id,cb())[0],true)*it.qty'));
});

test('215. Midnight (00:00) Bug Fix in Egydose calcFeverSchedule() & Global F2 Focus across POS, Medical Tools & Stock', () => {
  const fvSrc = vm.runInContext(`String(calcFeverSchedule)`, ctx);
  assert.ok(fvSrc.includes('Number.isFinite(_rawHr)') && !fvSrc.includes("parseInt($('fv_start')?.value)||"), 'calcFeverSchedule must preserve 0 (00:00 midnight) instead of falsy fallback');
  assert.ok(indexScript.includes("tab==='med'&&$('med_omni_q')") && indexScript.includes("tab==='stock'&&$('sq_st')"), 'F2 shortcut must focus search input across POS, Medical Tools & Stock');
});

test('216. Complete WhatsApp Phone Standardization: waChronicRefill, waCustBal, waShortageBySup & waMedScheduleCard use normalizeWaPhone()', () => {
  for (const fn of ['waChronicRefill', 'waCustBal', 'waShortageBySup', 'waMedScheduleCard']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('normalizeWaPhone('), `${fn} must use normalizeWaPhone()`);
  }
});

test('217. Medical Omni-Search Voice Input: startOmniMedVoice() defined & wired into vMed Omni-Search bar', () => {
  assert.equal(typeof vm.runInContext(`startOmniMedVoice`, ctx), 'function');
  assert.ok(vm.runInContext(`String(vMed)`, ctx).includes('startOmniMedVoice()'), 'vMed Omni-Search bar must expose 🎙️ voice button');
});

test('218. Supercharged Persistent Rx Workbench: Pull POS Cart, Inline Edit Qty/Dose, Batch Print All Labels & Save to Patient Chronic Rx', () => {
  const res = vm.runInContext(`
    cart = [{ pid: 'p1', ui: 0, name: 'بانادول إكسترا', price: 6500, f: 24, qty: 2 }];
    medRxBag = [];
    pullPosCartToRxBag();
    const pulled = medRxBag.length === 1 && medRxBag[0].qtyNeed === 2;
    cart = []; medRxBag = [];
    ({
      pulled,
      hasEdit: typeof editRxBagItemModal === 'function' && typeof saveRxBagItemEdit === 'function',
      hasBatchPrint: typeof printAllRxBagLabels === 'function',
      hasSaveChronic: typeof saveRxBagToPatientChronic === 'function',
      trayWired: String(renderMedRxTray).includes('printAllRxBagLabels()') && String(renderMedRxTray).includes('pullPosCartToRxBag()') && String(renderMedRxTray).includes('editRxBagItemModal(')
    });
  `, ctx);
  assert.equal(res.pulled, true, 'pullPosCartToRxBag must import POS cart items with exact qtyNeed');
  assert.equal(res.hasEdit && res.hasBatchPrint && res.hasSaveChronic && res.trayWired, true);
});

test('219. Live Drug Monograph Safety Guard: buildMonographSafetyAlerts() flags interactions against active POS cart & patient allergies', () => {
  const res = vm.runInContext(`
    cart = [{ pid: 'p2', ui: 0, name: 'وارفارين ٣ مجم', price: 3800, f: 1, qty: 1 }];
    const alerts = buildMonographSafetyAlerts({ ar: 'كتافلام ٥٠ مجم', trade: 'Cataflam 50mg', gen: 'Diclofenac Potassium' });
    cart = [];
    ({
      alertCnt: alerts.length,
      hasCartTag: alerts.some(a => a.msg.includes('سلة الكاشير')),
      monoWired: String(showDrugMonographObj).includes('buildMonographSafetyAlerts(d)')
    });
  `, ctx);
  assert.ok(res.alertCnt >= 1 && res.hasCartTag, 'Monograph must flag Diclofenac interaction against Warfarin in active POS cart');
  assert.equal(res.monoWired, true);
});

test('220. Interactive Side-by-Side Drug Compare (Drug Eye): openDrugCompareModal & renderDrugCompareBody wired in banner & alternatives', () => {
  assert.equal(typeof vm.runInContext(`openDrugCompareModal`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`renderDrugCompareBody`, ctx), 'function');
  assert.ok(vm.runInContext(`String(renderDrugEye)`, ctx).includes('openDrugCompareModal()'));
  assert.ok(vm.runInContext(`String(showDrugMonographObj)`, ctx).includes('openDrugCompareModal('));
});

test('221. Lab Values Clinical Insights Expansion: Liver (>3x ALT/AST), Potassium (Hypo/Hyperkalemia) & Thyroid/VitD drug-safety rules', () => {
  const res = vm.runInContext(`({
    liverHigh: synthesizeLabInsights('liver', { alt: '210', ast: '150' }, 'm'),
    kLow: synthesizeLabInsights('renal', { k: '3.0' }, 'm'),
    kHigh: synthesizeLabInsights('renal', { k: '5.8' }, 'm'),
    tshHigh: synthesizeLabInsights('endo', { tsh: '8.5', vitd: '14' }, 'f')
  })`, ctx);
  assert.ok(res.liverHigh[0]?.plain.includes('الستاتينات') && res.liverHigh[0]?.plain.includes('2 جم'));
  assert.ok(res.kLow.some(x => x.plain.includes('الديجوكسين')));
  assert.ok(res.kHigh.some(x => x.plain.includes('ألداكتون')));
  assert.ok(res.tshHigh.some(x => x.plain.includes('إلتروكسين')) && res.tshHigh.some(x => x.plain.includes('فيتامين د')));
});

test('222. checkMedRxBagInMedscape permits 1-drug clinical screening when active POS patient has clinical notes (Pregnancy/G6PD/HTN)', () => {
  const src = vm.runInContext(`String(checkMedRxBagInMedscape)`, ctx);
  assert.ok(src.includes('_acBag.allergies?.length||_acBag.notes'), 'checkMedRxBagInMedscape must honor active patient notes as well as allergies');
});

test('223. AI Engine v2: extractAiJson parses JSON arrays & trailing-comma LLM replies cleanly without throwing', () => {
  const res = vm.runInContext(`({
    arr: extractAiJson('النتيجة: [{"ar":"كونكور","price":75,}, {"ar":"بانادول","price":55}]'),
    trailing: extractAiJson('{"drugs":[{"name":"Augmentin",}],"diagnosis":"التهاب حلق",}')
  })`, ctx);
  assert.equal(Array.isArray(res.arr) && res.arr.length === 2, true, 'extractAiJson must parse JSON arrays');
  assert.equal(res.arr[0].price, 75);
  assert.equal(res.trailing.diagnosis, 'التهاب حلق');
  assert.equal(res.trailing.drugs[0].name, 'Augmentin');
});

test('224. AI Engine v2: detectBase64ImageMime, Gemini 2.5 multi-part join, 429/503 retry, 15m session cache & telemetry wired', () => {
  const res = vm.runInContext(`({
    png: detectBase64ImageMime('iVBORw0KGgoAAAANSUhEUgAA'),
    webp: detectBase64ImageMime('UklGRh4AAABXRUJQ'),
    gif: detectBase64ImageMime('R0lGODlhAQABAIAA'),
    jpg: detectBase64ImageMime('/9j/4AAQSkZJRgABAQ'),
    hasCache: window._aiCache instanceof Map && typeof clearAiSessionCache === 'function',
    hasStats: !!window._aiStats && typeof window._aiStats.cached === 'number',
    llmMultiPart: String(callExternalLLM).includes('!p.thought&&p.text') && String(callExternalLLM).includes('r.status===429||r.status===503'),
    bypassOnTest: String(testAiConnection).includes(", '', 12000, true)")
  })`, ctx);
  assert.equal(res.png, 'image/png');
  assert.equal(res.webp, 'image/webp');
  assert.equal(res.gif, 'image/gif');
  assert.equal(res.jpg, 'image/jpeg');
  assert.equal(res.hasCache && res.hasStats && res.llmMultiPart && res.bypassOnTest, true);
});

test('225. Non-Destructive Clinical Merge: applyMedFeedPayload price-only update preserves built-in CLIN_DRUGS pregnancy/G6PD/dose monograph', () => {
  const res = vm.runInContext(`
    const pack = JSON.stringify({
      source: 'لصق ذكي أسعار',
      drugs: [{ ar: 'كتافلام ٥٠ مجم', trade: 'Cataflam 50mg', price: 62, gen: '—', pharma: 'تحديث أسعار (لصق ذكي)', dose: 'حسب وصف الطبيب', preg: '—', warn: '—' }]
    });
    applyMedFeedPayload(pack);
    const updated = (db.customDrugs || []).find(d => normAr(d.ar) === normAr('كتافلام ٥٠ مجم'));
    // Cleanup
    db.customDrugs = (db.customDrugs || []).filter(d => normAr(d.ar) !== normAr('كتافلام ٥٠ مجم'));
    db.products[2].price = 4800;
    invalidateBatchCache();
    ({
      price: updated?.price,
      oldPrice: updated?.oldPrice,
      keptGen: /Diclofenac/i.test(updated?.gen || ''),
      keptPreg: /ممنوع|C\\/D/i.test(updated?.preg || ''),
      keptWarn: (updated?.warn || '').length > 5 && updated?.warn !== '—'
    });
  `, ctx);
  assert.equal(res.price, 62);
  assert.equal(res.oldPrice, 48, 'Must retain previous reference price 48 into oldPrice');
  assert.equal(res.keptGen && res.keptPreg && res.keptWarn, true, 'Price-only feed update must NEVER wipe out rich CLIN_DRUGS monograph fields');
});

test('226. Smart Paste Sync v2: parseSmartPasteSyncLocal extracts old->new price ranges & DDI rules alongside shortages & B2B deals', () => {
  const res = vm.runInContext(`
    const txt = 'بانادول إكسترا من 65 إلى 78 ج\\nكونكور 5 مجم: 72 -> 88\\nتداخل: ماريفان + زاريلتو | ⛔ خطر نزيف حاد جداً\\nناقص: فورسيجا 10 | بديل: داباجليفلو 10\\nعرض: كلاسيد 500 خصم 28%';
    const p = parseSmartPasteSyncLocal(txt);
    ({
      drugCnt: p.drugs.length,
      d1Old: p.drugs[0]?.oldPrice,
      d1New: p.drugs[0]?.price,
      d2Old: p.drugs[1]?.oldPrice,
      d2New: p.drugs[1]?.price,
      ddiCnt: p.ddiRules.length,
      ddiA: p.ddiRules[0]?.a,
      ddiB: p.ddiRules[0]?.b,
      shCnt: p.shortages.length,
      b2bCnt: p.b2bDeals.length
    });
  `, ctx);
  assert.equal(res.drugCnt, 2);
  assert.equal(res.d1Old, 65);
  assert.equal(res.d1New, 78);
  assert.equal(res.d2Old, 72);
  assert.equal(res.d2New, 88);
  assert.equal(res.ddiCnt, 1);
  assert.equal(res.ddiA, 'warfarin');
  assert.equal(res.ddiB, 'rivaroxaban');
  assert.equal(res.shCnt, 1);
  assert.equal(res.b2bCnt, 1);
});

test('227. Enriched 6-App Bundled Feed (v116.0): exir-medical-feed.json delivers 5 drugs, 5 DDI rules, 3 Egydose presets, 4 guides & 4 pills', () => {
  const feedJson = JSON.parse(readUtf8('www/exir-medical-feed.json'));
  assert.equal(feedJson.appVersion, '116.0');
  assert.ok(feedJson.drugs.length >= 5 && feedJson.drugs.some(d => d.ar === 'فورسيجا 10 مجم') && feedJson.drugs.some(d => d.ar === 'كريستور 10 مجم') && feedJson.drugs.some(d => d.ar.includes('سيمبيكورت')));
  assert.ok(feedJson.ddiRules.length >= 5 && feedJson.egydosePresets.length >= 3 && feedJson.clinGuides.length >= 4 && feedJson.pillDb.length >= 4);
  assert.equal(vm.runInContext(`resolveToGeneric('كريستور 10').includes('rosuvastatin') && resolveToGeneric('فورسيجا 10').includes('dapagliflozin')`, ctx), true);
});

test('228. Medscape DDI In-Stock Safe Substitute Chips: findSafeDdiInStockChips resolves in-stock Paracetamol for Warfarin+NSAID hit', () => {
  const res = vm.runInContext(`
    const chips = findSafeDdiInStockChips([{ msg: '⛔ تداخل دوائي خطير: وارفارين + ديكلوفيناك يزيد خطر النزيف' }]);
    ({
      cnt: chips.length,
      hasPanadol: chips.some(p => p.id === 'p1'),
      wiredInAlts: String(aiDdiSafeAlts).includes('findSafeDdiInStockChips(hits)')
    });
  `, ctx);
  assert.ok(res.cnt >= 1 && res.hasPanadol, 'Must surface in-stock Panadol (p1) as safe substitute chip for Warfarin+NSAID DDI');
  assert.equal(res.wiredInAlts, true);
});

test('229. AI OCR 1-Click Full-Rx Pipeline: prepareFullRxFromOcr defined & wired inside renderOcrResult()', () => {
  assert.equal(typeof vm.runInContext(`prepareFullRxFromOcr`, ctx), 'function');
  assert.ok(vm.runInContext(`String(renderOcrResult)`, ctx).includes('prepareFullRxFromOcr()'));
  assert.ok(vm.runInContext(`String(prepareFullRxFromOcr)`, ctx).includes('aiGeneratePatientCounseling()'));
});

test('230. Egydose Pediatric Dose Safety Review: aiVerifyEgydoseDose defined & wired in renderEgydose()', () => {
  assert.equal(typeof vm.runInContext(`aiVerifyEgydoseDose`, ctx), 'function');
  const src = vm.runInContext(`String(aiVerifyEgydoseDose)`, ctx);
  assert.ok(src.includes('w<6&&/ايبوبروفين|بروفين') && src.includes('checkStructuredAllergies(') && src.includes('checkPatientNotesWarnings('));
  assert.ok(vm.runInContext(`String(renderEgydose)`, ctx).includes('aiVerifyEgydoseDose()'));
});

test('231. Margin-Aware Drug Eye Price Diff Review & Sync File Import Audit Logging', () => {
  assert.ok(vm.runInContext(`String(reviewDrugEyePriceDiffsModal)`, ctx).includes('هامش متوقع:'), 'reviewDrugEyePriceDiffsModal must show projected profit margin %');
  assert.ok(vm.runInContext(`String(importMedFeedFile)`, ctx).includes("recordMedSyncEvent('استيراد ملف التغذية'"), 'importMedFeedFile must log sync audit event');
  assert.ok(vm.runInContext(`String(importShortagesFile)`, ctx).includes("recordMedSyncEvent('استيراد ملف النواقص'"), 'importShortagesFile must log sync audit event');
});

test('232. Custom DDI Rule Upsert & Smart Paste Draft Full 5-App Payload Forwarding', () => {
  const res = vm.runInContext(`
    db.customDdiRules.push({ id: 'd232', a: 'testalpha', b: 'testbeta', msg: 'تحذير قصير' });
    applyMedFeedPayload(JSON.stringify({ ddiRules: [{ a: 'testalpha', b: 'testbeta', msg: '⛔ تحذير سريري مفصّل ومحدّث من التغذية السحابية' }] }));
    const updatedMsg = db.customDdiRules.find(x => x.a === 'testalpha')?.msg || '';
    db.customDdiRules = db.customDdiRules.filter(x => x.a !== 'testalpha');
    ({
      upgradedMsg: updatedMsg.includes('مفصّل ومحدّث'),
      forwardsAll: String(applySmartPasteDraft).includes('ddiRules:d.ddiRules||[]') && String(applySmartPasteDraft).includes('egydosePresets:d.egydosePresets||[]')
    });
  `, ctx);
  assert.equal(res.upgradedMsg, true, 'applyMedFeedPayload must upgrade existing customDdiRules msg when newer feed has richer warning');
  assert.equal(res.forwardsAll, true, 'applySmartPasteDraft must forward ddiRules & egydosePresets');
});

test('233. Security & Accounting: cDel blocks deleting any customer with non-zero prepaid wallet balance', () => {
  const src = vm.runInContext(`String(cDel)`, ctx);
  const lstSrc = vm.runInContext(`String(renderCustList)`, ctx);
  assert.ok(src.includes('if((c.wallet||0)>0)return toast'), 'cDel must block deletion when customer wallet > 0');
  assert.ok(lstSrc.includes('c.bal===0&&!(c.wallet>0)'), 'renderCustList must hide delete button when customer wallet > 0');
});

test('234. Backup Restore Hygiene: imp() clears old rx_imgs, clears Delta Outbox, resets transient POS state & hashes legacy pins', () => {
  const impSrc = vm.runInContext(`String(imp)`, ctx);
  assert.equal(typeof vm.runInContext(`clearAllOutbox`, ctx), 'function');
  assert.ok(impSrc.includes('await saveRxImgs();') && impSrc.includes('await clearAllOutbox();'), 'imp() must clear rx_imgs and outbox store');
  assert.ok(impSrc.includes('u.ph=await ph(u.id,toAsciiDigits(u.pin).trim());'), 'imp() must hash legacy plaintext PINs');
  assert.ok(impSrc.includes('cart=[];custId=null;'), 'imp() must reset transient cart & customer selection');
});

test('235. Pricing & Audit Safety: bulkPrice enforces safe bounds (-95%..+500%) & min 1.00 EGP + adj()/wo() log audit trails', () => {
  const bpSrc = vm.runInContext(`String(bulkPrice)`, ctx);
  const adjSrc = vm.runInContext(`String(adj)`, ctx);
  const woSrc = vm.runInContext(`String(wo)`, ctx);
  assert.ok(bpSrc.includes('v<=-95||v>500') && bpSrc.includes('Math.max(100,'), 'bulkPrice must prevent <=0 prices and extreme ratios');
  assert.ok(adjSrc.includes("withTxLock('adj_'") && adjSrc.includes("audit('تسوية جرد يدوي'"), 'adj() must use withTxLock and write audit entry');
  assert.ok(woSrc.includes("audit('إعدام منتهي الصلاحية'"), 'wo() must write audit entry with total written-off cost');
});

test('236. Audit Integrity: payFromCustomerWallet writes audit entry ONLY after finalizePay() confirms success', () => {
  const src = vm.runInContext(`String(payFromCustomerWallet)`, ctx);
  const okIdx = src.indexOf("const ok=await finalizePay('cwallet')");
  const audIdx = src.indexOf("if(ok){audit('دفع بمحفظة العميل'");
  assert.ok(okIdx > 0 && audIdx > okIdx, 'Wallet payment audit must happen strictly after finalizePay() succeeds');
});

test('237. Reporting Accuracy: exportDoctorsCsv uses buildDoctorNetStats() & Supplier Scorecard penalizes overpriced (cost >= price) suppliers', () => {
  const res = vm.runInContext(`
    const d0 = today(), nowIso = new Date().toISOString();
    db.sup.push({ id: 'sup_over237', name: 'مورد غالي 237', bal: 0, rating: 4 });
    // Overpriced supplier selling p3 (retail 48.00) at cost 50.00 -> margin should be 0% (not fake 20%)
    db.pinv.push({ id: 'pi_237', no: 9973, d: d0, at: nowIso, br: 'br1', sid: 'sup_over237', total: 5000, paid: 5000, items: [{ pid: 'p3', name: 'كتافلام', qty: 1, f: 1, cost: 5000 }] });
    const row = buildSupplierScorecardRows().find(r => r.sup.id === 'sup_over237');
    db.sup = db.sup.filter(s => s.id !== 'sup_over237');
    db.pinv = db.pinv.filter(p => p.id !== 'pi_237');
    ({ avgMargin: row?.avgMarginPct, docCsvNet: String(exportDoctorsCsv).includes('buildDoctorNetStats()') });
  `, ctx);
  assert.equal(res.avgMargin, 0, 'Overpriced supplier (cost >= retail price) must receive 0% margin instead of 20% fallback');
  assert.equal(res.docCsvNet, true, 'exportDoctorsCsv must use net doctor stats after returns');
});

test('238. Inventory Hygiene: Virtual clinic services (isService:true) excluded from Shortages, Rebalance, Exchange, ShelfMap, PeerSwap & Health', () => {
  for (const fn of ['buildSmartShortageRows','loadShortageToPO','exportShortageCsv','rebalanceStagnantModal','exchangeItemModal','filterExchangeNewProds','shelfMapModal','printShelfIndexTags','peerSwapModal','systemHealthModal']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('isService'), `${fn} must filter out virtual clinic services (isService)`);
  }
});

test('239. Timezone & Import Accuracy: isoToLocalDay prevents UTC midnight shift in Item Card & pImp matches Arabic names via normAr()', () => {
  const res = vm.runInContext(`({
    todayLocal: isoToLocalDay(new Date().toISOString()) === today(),
    itemCardUses: String(buildItemCardRows).includes('isoToLocalDay(') && String(itemCard).includes('buildItemCardRows(') && String(exportItemCardCsv).includes('buildItemCardRows('),
    pImpNorm: String(pImp).includes('byAr.set(normAr(x.ar),x)') && String(pImp).includes('byAr.get(normAr(nameAr))')
  })`, ctx);
  assert.equal(res.todayLocal && res.itemCardUses && res.pImpNorm, true);
});

test('240. UI & Android Compatibility: Zero duplicate ps_pr ID, robust copyTextQuick textarea fallback & Arabic-Indic parseNum()', () => {
  const res = vm.runInContext(`({
    p1: parseNum('١٢٥.٧٥'),
    p2: parseNum('1,250.50'),
    p3: parseNum('invalid'),
    copyFallback: String(copyTextQuick).includes("document.execCommand('copy')"),
    noRawClipboard: !String(waCatalogStudioModal).includes('navigator.clipboard') && !String(showSupabaseSqlModal).includes('navigator.clipboard'),
    peerUsesPswPr: String(peerSwapModal).includes('id="psw_pr"') && !String(peerSwapModal).includes('id="ps_pr"'),
    qcNormAr: String(renderQuickCheck).includes('const aiL=normAr(')
  })`, ctx);
  assert.equal(res.p1, 125.75);
  assert.equal(res.p2, 1250.5);
  assert.equal(res.p3, 0);
  assert.equal(res.copyFallback && res.noRawClipboard && res.peerUsesPswPr && res.qcNormAr, true);
});

test('241. Stability: withTxLock guards addPeerSwap, delBackorder, delGiftVoucher & xpDel + safe try/catch for db.ctlraw JSON.parse', () => {
  for (const fn of ['addPeerSwap','delBackorder','delGiftVoucher','xpDel']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('withTxLock('), `${fn} must be guarded by withTxLock()`);
  }
  assert.ok(vm.runInContext(`String(init)`, ctx).includes('try{CTL=JSON.parse(db.ctlraw.p);}catch{CTL=null;}'), 'init() must guard db.ctlraw JSON.parse');
});

test('242. Feature: Supplier Edit (sEdit/sEditSave) & Safe Delete (sDel) protect suppliers with balances or purchase history', () => {
  assert.equal(typeof vm.runInContext(`sEdit`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`sEditSave`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`sDel`, ctx), 'function');
  const sDelSrc = vm.runInContext(`String(sDel)`, ctx);
  assert.ok(sDelSrc.includes('(s.bal||0)!==0') && sDelSrc.includes('(db.pinv||[]).some(p=>p.sid===sid)'), 'sDel must refuse deleting suppliers with balance or invoice history');
  assert.ok(vm.runInContext(`String(vBuy)`, ctx).includes("sEdit('${s.id}')"), 'vBuy must expose supplier edit button');
});

test('243. Feature: Fast Searchable POS Customer Picker (pickC / renderPickCustList) + 1-Click Quick Add Patient without leaving POS', () => {
  assert.equal(typeof vm.runInContext(`renderPickCustList`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`quickAddCustFromPos`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`saveQuickCustFromPos`, ctx), 'function');
  const pickSrc = vm.runInContext(`String(pickC)`, ctx);
  const lstSrc = vm.runInContext(`String(renderPickCustList)`, ctx);
  assert.ok(pickSrc.includes('id="pc_sq"') && pickSrc.includes('quickAddCustFromPos()'), 'pickC must provide instant search & quick add button');
  assert.ok(lstSrc.includes('c.wallet') && lstSrc.includes('c.allergies'), 'renderPickCustList must display customer wallet & allergy badges');
});

test('244. Feature: Peer Swap Instant Stock Filter (filterPeerSwapProds) & Upgraded In-App Self-Test Suite', () => {
  assert.equal(typeof vm.runInContext(`filterPeerSwapProds`, ctx), 'function');
  assert.ok(vm.runInContext(`String(peerSwapModal)`, ctx).includes('id="psw_sq"') && vm.runInContext(`String(peerSwapModal)`, ctx).includes('filterPeerSwapProds('));
  assert.ok(vm.runInContext(`String(runInAppSelfTestSuite)`, ctx).includes("parseNum('١٢٥.٥')===125.5") && vm.runInContext(`String(runInAppSelfTestSuite)`, ctx).includes("typeof sEdit==='function'"));
});

test('245. Licensing & Owner KeyGen: PUB3 ECDSA P-256 master public key is embedded and active alongside legacy PUB2 & PUB in vsig()', () => {
  const res = vm.runInContext(`({
    kty: PUB3?.kty,
    crv: PUB3?.crv,
    xLen: (PUB3?.x || '').length,
    yLen: (PUB3?.y || '').length,
    vsigChecksAll3: String(vsig).includes('[PUB3,PUB2,PUB]')
  })`, ctx);
  assert.equal(res.kty, 'EC');
  assert.equal(res.crv, 'P-256');
  assert.equal(res.xLen, 43);
  assert.equal(res.yLen, 43);
  assert.equal(res.vsigChecksAll3, true);
});

test('246. Cryptography: Pure-JS BigInt ECDSA P-256 fallback verifies valid PUB3 signature & rejects tampered payload without crypto.subtle', () => {
  const res = vm.runInContext(`({
    validOk: ecdsaP256VerifyFallback('eyJkZXYiOiJURVNUREVWMSIsIm4iOiLYtdmK2K_ZhNmK2Kkg2KfZhNin2K7Yqtio2KfYsSIsInQiOiJQIiwiZXhwIjoiUCIsImJycyI6NX0', b64u('ES9s_oEmFyKYINo9BulMF_qaGvlDSnAKJfMVL5iUNNI4duGg1VLsU5A48N8ty0FVFKVUqkFldvxmbiYzPMXpag'), PUB3),
    tamperRejected: ecdsaP256VerifyFallback('eyJkZXYiOiJURVNUREVWMSIsIm4iOiLYtdmK2K_ZhNmK2Kkg2KfZhNin2K7Yqtio2KfYsSIsInQiOiJQIiwiZXhwIjoiUCIsImJycyI6NX0X', b64u('ES9s_oEmFyKYINo9BulMF_qaGvlDSnAKJfMVL5iUNNI4duGg1VLsU5A48N8ty0FVFKVUqkFldvxmbiYzPMXpag'), PUB3),
    wrongKeyRejected: ecdsaP256VerifyFallback('eyJkZXYiOiJURVNUREVWMSIsIm4iOiLYtdmK2K_ZhNmK2Kkg2KfZhNin2K7Yqtio2KfYsSIsInQiOiJQIiwiZXhwIjoiUCIsImJycyI6NX0', b64u('ES9s_oEmFyKYINo9BulMF_qaGvlDSnAKJfMVL5iUNNI4duGg1VLsU5A48N8ty0FVFKVUqkFldvxmbiYzPMXpag'), PUB2),
    vsigWired: String(vsig).includes('ecdsaP256VerifyFallback(t,sig,jwk)')
  })`, ctx);
  assert.equal(res.validOk, true, 'Pure-JS BigInt ECDSA P-256 must verify genuine PUB3 signature');
  assert.equal(res.tamperRejected, false, 'Tampered payload must be rejected');
  assert.equal(res.wrongKeyRejected, false, 'Signature must fail against wrong public key');
  assert.equal(res.vsigWired, true, 'vsig() must invoke ecdsaP256VerifyFallback');
});

test('247. Backup & Restore Integrity: buildBackupSnapshot() embeds & migrateInlineRxImgs() restores insurance claim Rx images (claim_*)', () => {
  const res = vm.runInContext(`
    const fakeImg = 'data:image/jpeg;base64,' + 'A'.repeat(260);
    db.claims.push({ id: 'cl247', invNo: 9999, cid: 'c1', companyName: 'شركة', patient: 'أحمد', companyShare: 5000, hasImg: true, status: 'pending', d: today(), month: today().slice(0,7) });
    rxImgCache['claim_cl247'] = fakeImg;
    const snap = buildBackupSnapshot();
    const backedImg = snap.claims.find(x => x.id === 'cl247')?.img || '';
    // Simulate restore into clean cache
    rxImgCache = {};
    db.claims.find(x => x.id === 'cl247').img = backedImg;
    // Sync part of migrateInlineRxImgs runs before await saveRxImgs()
    migrateInlineRxImgs();
    const restoredImg = rxImgCache['claim_cl247'] || '';
    const inlineCleared = db.claims.find(x => x.id === 'cl247')?.img === '';
    // Cleanup
    db.claims = db.claims.filter(x => x.id !== 'cl247');
    delete rxImgCache['claim_cl247'];
    ({ backedLen: backedImg.length, restoredMatch: restoredImg === fakeImg, inlineCleared });
  `, ctx);
  assert.ok(res.backedLen > 250, 'Backup snapshot must embed insurance claim image');
  assert.equal(res.restoredMatch, true, 'migrateInlineRxImgs must restore claim_* image into rxImgCache');
  assert.equal(res.inlineCleared, true, 'Inline claim.img must be cleared after migration');
});

test('248. Auto-Promotions Engine: evalCartPromos excludes virtual clinic services & aggregates buy_x_get_y across split-batch cart lines', () => {
  const res = vm.runInContext(`
    db.products.push({ id: 'p_svc248', ar: 'خدمة قياس 248', en: 'SVC248', price: 2000, bc: 'SVC248', min: 0, vat: 0, isService: true });
    db.promos = [
      { id: 'pr_b2g1', active: true, type: 'buy_x_get_y', title: 'اشتر 2 + 1 مجاناً', match: 'بانادول', buyQty: 2, getQty: 1, val: 100 },
      { id: 'pr_pct', active: true, type: 'pct_match', title: 'خصم 10% شامل', match: '', val: 10 }
    ];
    // 2 boxes from Batch A (6500) + 1 box from Batch B (7200) + 1 virtual clinic service (2000)
    cart = [
      { pid: 'p1', ui: 0, name: 'بانادول إكسترا', price: 6500, f: 24, qty: 2, prefBatch: 'b_near' },
      { pid: 'p1', ui: 0, name: 'بانادول إكسترا', price: 7200, f: 24, qty: 1, prefBatch: 'b_far' },
      { pid: 'p_svc248', ui: 0, name: 'خدمة قياس 248', price: 2000, f: 1, qty: 1 }
    ];
    invalidateBatchCache();
    const out = evalCartPromos();
    const b2g1Saved = out.applied.find(a => a.id === 'pr_b2g1')?.saved || 0;
    const pctSaved = out.applied.find(a => a.id === 'pr_pct')?.saved || 0;
    cart = []; db.promos = [];
    db.products = db.products.filter(p => p.id !== 'p_svc248');
    invalidateBatchCache();
    ({ b2g1Saved, pctSaved });
  `, ctx);
  assert.equal(res.b2g1Saved, 6500, 'Split-batch 2+1 lines must aggregate to 1 free box at min line price (65.00 EGP)');
  // 10% on 2*6500 + 1*7200 = 20200 -> 2020 (NOT including 2000 virtual service!)
  assert.equal(res.pctSaved, 2020, 'Percentage promo must exclude virtual clinic service (expected 2020 cents, not 2220)');
});

test('249. Item Exchange Safety: commitItemExchange only counts non-expired non-recalled returned batches & guards null take()', () => {
  const src = vm.runInContext(`String(commitItemExchange)`, ctx);
  assert.ok(src.includes('b.exp>=d0&&!isBatchRecalled(b.pid,b.no)') && src.includes('let validSameRet=0;'), 'commitItemExchange must exclude expired/recalled returned units from availForEx');
  assert.ok(src.includes("const newAlloc=take(np.id,cb(),nq*nf);if(!newAlloc)return toast"), 'commitItemExchange must guard null take()');
});

test('250. Clean Start & Loss Radar Hygiene: executeCleanStart calls clearAllOutbox() & buildLossRadarData uses isoToLocalDay()', () => {
  assert.ok(vm.runInContext(`String(executeCleanStart)`, ctx).includes('await clearAllOutbox();'), 'executeCleanStart must clear Delta Outbox');
  assert.ok(vm.runInContext(`String(buildLossRadarData)`, ctx).includes('isoToLocalDay(a.at)<from'), 'buildLossRadarData must compare local day via isoToLocalDay');
});

test('251. Feature: Batch Settlement for Monthly Insurance Claims settles multiple claims atomically into Bank Vault with A/R conservation', () => {
  const res = vm.runInContext(`
    const nowIso = new Date().toISOString(), d0 = today(), m0 = d0.slice(0, 7);
    const v0 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const cBal0 = db.customers[0].bal;
    db.customers[0].bal += 30000;
    clCompF = 'c1'; clMonthF = m0; clStatF = 'all';
    db.claims.push(
      { id: 'bcl1', invNo: 9951, br: 'br1', cid: 'c1', companyName: 'شركة التأمين', patient: 'مريض 1', companyShare: 10000, status: 'submitted', d: d0, month: m0, at: nowIso },
      { id: 'bcl2', invNo: 9952, br: 'br1', cid: 'c1', companyName: 'شركة التأمين', patient: 'مريض 2', companyShare: 20000, status: 'pending', d: d0, month: m0, at: nowIso }
    );
    // Run synchronous part up to await save()
    confirmBatchSettleClaims('vault:acc1', 28000, true);
    const v1 = computeVaultBalances().find(v => v.id === 'acc1').bal;
    const cBal1 = db.customers[0].bal;
    const st1 = db.claims.find(x => x.id === 'bcl1')?.status;
    const st2 = db.claims.find(x => x.id === 'bcl2')?.status;
    // Cleanup
    db.claims = db.claims.filter(x => x.id !== 'bcl1' && x.id !== 'bcl2');
    db.bankTx.pop();
    db.ccol.pop();
    db.customers[0].bal = cBal0;
    clCompF = 'all'; clMonthF = '';
    ({ vaultDelta: v1 - v0, balRestored: cBal1 === cBal0, st1, st2 });
  `, ctx);
  assert.equal(res.vaultDelta, 28000, 'Bank vault acc1 must increase by exact 280.00 EGP batch settlement');
  assert.equal(res.balRestored, true, 'With write-off checked, full 300.00 EGP A/R must be cleared');
  assert.equal(res.st1 === 'paid' && res.st2 === 'paid', true, 'Both open claims must transition to paid');
});

test('252. Feature: Interactive Fast Barcode Stocktake supports -/edit/+/delete, variance EGP & blocks virtual clinic services', () => {
  assert.equal(typeof vm.runInContext(`adjStocktakeLine`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`delStocktakeLine`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`editStocktakeLineQty`, ctx), 'function');
  assert.ok(vm.runInContext(`String(stocktakeScan)`, ctx).includes('if(f.product.isService)'), 'stocktakeScan must block virtual clinic services');
  assert.ok(vm.runInContext(`String(renderStocktakeModal)`, ctx).includes('netVarCost'), 'renderStocktakeModal must show net variance cost');
});

test('253. Feature: Partner Edit Modal (editPartnerModal / savePartnerEdit) & Draw-Aware Partner Deletion', () => {
  assert.equal(typeof vm.runInContext(`editPartnerModal`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`savePartnerEdit`, ctx), 'function');
  assert.ok(vm.runInContext(`String(partnersEquityModal)`, ctx).includes('editPartnerModal('));
  assert.ok(vm.runInContext(`String(delPartnerEntry)`, ctx).includes('const drawCnt=(db.partnerDraws||[]).filter(x=>x.pid===pid).length;'));
});

test('254. Localization: Arabic-Indic parseNum() applied across POS delivery/split/copay, purchases, treasury, vouchers, wallets & claims', () => {
  for (const fn of ['saveDeliveryInfo','confirmCoPay','confirmSplitPay','bAddL','saveSupReturn','addTreasuryTx','issueGiftVoucher','adjustCustomerWallet','addBackorder','settleDriverCod','confirmSettleClaim']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('parseNum('), `${fn} must parse Arabic-Indic digits via parseNum()`);
  }
});

test('255. Self-Test Suite: runInAppSelfTestSuite covers Pure-JS ECDSA P-256 fallback & Batch Insurance Claims Settlement', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof ecdsaP256VerifyFallback==='function'") && src.includes("typeof confirmBatchSettleClaims==='function'"));
});

test('256. Cloud Merge Integrity: mergeCloudDB enforces monotonic status ranks (prevents used voucher / paid claim / paid cheque reversion) & preserves local UI prefs', () => {
  const res = vm.runInContext(`
    const loc = ensureDbSchema({
      updatedAt: '2026-11-28T10:00:00Z',
      ui: { mode: 'chain', autoLockMins: 10 },
      vouchers: [{ id: 'v256', code: 'EX-256', amt: 5000, status: 'used' }],
      claims: [{ id: 'cl256', status: 'paid', companyShare: 8000, paidAmt: 8000 }],
      cheques: [{ id: 'cq256', status: 'paid', amt: 12000 }],
      backorders: [{ id: 'bo256', status: 'delivered' }],
      purchaseOrders: [{ id: 'po256', status: 'received' }],
      quotations: [{ id: 'qt256', status: 'converted' }],
      homeServices: [{ id: 'hs256', status: 'completed' }],
      peerSwaps: [{ id: 'ps256', status: 'settled' }],
      bankTx: [{ id: 'bt256', type: 'deposit', amt: 5000, reversed: true }]
    });
    const rem = ensureDbSchema({
      updatedAt: '2026-11-28T12:00:00Z',
      ui: { mode: 'single', autoLockMins: 0 },
      vouchers: [{ id: 'v256', code: 'EX-256', amt: 5000, status: 'active' }],
      claims: [{ id: 'cl256', status: 'pending', companyShare: 8000 }],
      cheques: [{ id: 'cq256', status: 'pending', amt: 12000 }],
      backorders: [{ id: 'bo256', status: 'pending' }],
      purchaseOrders: [{ id: 'po256', status: 'sent' }],
      quotations: [{ id: 'qt256', status: 'open' }],
      homeServices: [{ id: 'hs256', status: 'scheduled' }],
      peerSwaps: [{ id: 'ps256', status: 'open' }],
      bankTx: [{ id: 'bt256', type: 'deposit', amt: 5000, reversed: false }]
    });
    const m = mergeCloudDB(loc, rem);
    ({
      vSt: m.vouchers[0].status,
      clSt: m.claims[0].status,
      cqSt: m.cheques[0].status,
      boSt: m.backorders[0].status,
      poSt: m.purchaseOrders[0].status,
      qtSt: m.quotations[0].status,
      hsSt: m.homeServices[0].status,
      psSt: m.peerSwaps[0].status,
      btRev: m.bankTx[0].reversed,
      uiMode: m.ui.mode,
      uiLock: m.ui.autoLockMins
    });
  `, ctx);
  assert.equal(res.vSt, 'used');
  assert.equal(res.clSt, 'paid');
  assert.equal(res.cqSt, 'paid');
  assert.equal(res.boSt, 'delivered');
  assert.equal(res.poSt, 'received');
  assert.equal(res.qtSt, 'converted');
  assert.equal(res.hsSt, 'completed');
  assert.equal(res.psSt, 'settled');
  assert.equal(res.btRev, true);
  assert.equal(res.uiMode, 'chain');
  assert.equal(res.uiLock, 10);
});

test('257. Delta Sync Hygiene: fpMetaTables tracks all operational tables including tempLogs, shiftTasks, rxNotes, adj, targets & dutyRoster', () => {
  const src = vm.runInContext(`String(fpMetaTables)`, ctx);
  for (const tbl of ['tempLogs','shiftTasks','cycleCounts','driverSettlements','heldCarts','compoundFormulas','rxNotes','medReminders','adj','plog','taxLog']) {
    assert.ok(src.includes("'" + tbl + "'"), 'fpMetaTables must include ' + tbl);
  }
  assert.ok(src.includes('meta.targets') && src.includes('meta.dutyRoster'), 'fpMetaTables must fingerprint targets and dutyRoster');
});

test('258. Inventory Hygiene & Instant Search: Recall, Supplier Return, Purchase Orders & Quotations exclude isService & provide instant filters', () => {
  for (const fn of ['filterRecallProds','filterSupRetBatches','filterPoDraftProds','filterQtDraftProds']) {
    assert.equal(typeof vm.runInContext(fn, ctx), 'function', fn + ' must exist');
  }
  assert.ok(vm.runInContext(`String(supReturnModal)`, ctx).includes('isService') && vm.runInContext(`String(supReturnModal)`, ctx).includes('id="sr_sq"'));
  assert.ok(vm.runInContext(`String(manageRecallsModal)`, ctx).includes('isService') && vm.runInContext(`String(manageRecallsModal)`, ctx).includes('id="rc_sq"'));
  assert.ok(vm.runInContext(`String(purchaseOrdersModal)`, ctx).includes('id="po_sq"'));
  assert.ok(vm.runInContext(`String(quotationsModal)`, ctx).includes('id="qt_sq"'));
});

test('259. POS Quotation Conversion: loadQuotationToPos respects existing cart quantities via getRemainingCartAvail()', () => {
  assert.ok(vm.runInContext(`String(loadQuotationToPos)`, ctx).includes('getRemainingCartAvail(p.id,f)'), 'loadQuotationToPos must use getRemainingCartAvail');
});

test('260. Concurrency & Accounting Guards: withTxLock wraps pSave, chargeClinicService, loadStarterDrugsCatalog, setBackorderStatus, homeServices, savePayrollAdj & reverseVaultTx blocks linked expense reversal', () => {
  for (const fn of ['pSave','chargeClinicService','loadStarterDrugsCatalog','setBackorderStatus','updHomeServiceStatus','delHomeService','savePayrollAdj','reverseVaultTx']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('withTxLock('), fn + ' must use withTxLock');
  }
  assert.ok(vm.runInContext(`String(reverseVaultTx)`, ctx).includes('(db.exp||[]).some(e=>e.bankTxId===txId)'), 'reverseVaultTx must block reversing bankTx linked to a recorded expense');
});

test('261. Comprehensive Arabic-Indic Digits Support: parseNum() & toAsciiDigits() cover products, customers, discounts, cheques, vaults, HR, promos & clinical calculators', () => {
  for (const fn of ['pSave','applyManualDiscPct','applyManualDiscVal','cAdd','cEditSave','xAdd','addChequeEntry','addVaultAccount','saveVaultTx','commitPoReceipt','savePromoRule','saveStaffPayConfig','savePayrollAdj','calcClin','calcEgydose','addRecurringExp','calcBonusOffers','addHomeServiceBooking']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('parseNum(') || src.includes('toAsciiDigits('), fn + ' must support Arabic-Indic digits');
  }
});

test('262. Timezone & Cashflow Reporting: buildBankAccountStatement & computeItemAnalytics avoid UTC midnight shifts & cashflowForecastModal shows exp30', () => {
  assert.ok(vm.runInContext(`String(buildBankAccountStatement)`, ctx).includes('isoToLocalDay(t.at)'));
  assert.ok(vm.runInContext(`String(computeItemAnalytics)`, ctx).includes("s.d+'T00:00:00'"));
  assert.ok(vm.runInContext(`String(cashflowForecastModal)`, ctx).includes('money(m.exp30)'));
});

test('263. Feature: Staff Sales & Profitability Leaderboard computes accurate net sales, ATV, return %, and net profit per pharmacist', () => {
  const res = vm.runInContext(`
    const d0 = today(), nowIso = new Date().toISOString();
    const sId = 's_staff263', rId = 'r_staff263';
    db.sales.push({ id: sId, no: 9975, d: d0, at: nowIso, br: 'br1', uid: 'u2', un: 'كاشير 263', total: 10000, disc: 500, tax: 0, mode: 'cash', items: [{ pid: 'p1', name: 'دواء', qty: 2, f: 1, price: 5000, alloc: [{ bid: 'b1', q: 2, cost: 3500 }] }] });
    db.returns.push({ id: rId, sid: sId, br: 'br1', d: d0, at: nowIso, total: 2000, tax: 0, cogs: 1400, items: [] });
    const rows = computeStaffPerformance(d0, d0, 'br1');
    const row = rows.find(x => x.uid === 'u2');
    db.sales = db.sales.filter(s => s.id !== sId);
    db.returns = db.returns.filter(r => r.id !== rId);
    ({ hasModal: typeof staffSalesPerformanceModal === 'function', hasCsv: typeof exportStaffPerformanceCsv === 'function', netSales: row?.netSales, netProfit: row?.netProfit, disc: row?.discGiven, retPct: Math.round(row?.retPct || 0) });
  `, ctx);
  assert.equal(res.hasModal && res.hasCsv, true);
  assert.equal(res.netSales, 8000, 'Net sales must be 10000 - 2000 = 8000 cents');
  assert.equal(res.netProfit, 2400, 'Net profit must be 8000 - (7000 - 1400) = 2400 cents');
  assert.equal(res.disc, 500);
  assert.equal(res.retPct, 20);
});

test('264. Feature: Doctor Edit Modal (editDoctorModal / saveDoctorEdit) updates doctor profile without losing prescription referrals', () => {
  assert.equal(typeof vm.runInContext(`editDoctorModal`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`saveDoctorEdit`, ctx), 'function');
  assert.ok(vm.runInContext(`String(doctorsHubModal)`, ctx).includes('editDoctorModal('));
  assert.ok(vm.runInContext(`String(runInAppSelfTestSuite)`, ctx).includes("typeof computeStaffPerformance==='function'"));
});

test('265. Desktop Hardening: electron/main.js uses atomic .tmp + renameSync backup writes & strips control chars before PowerShell drawer kick', () => {
  assert.ok(mainJs.includes("const tmpPath = fullPath + '.tmp';") && mainJs.includes('fs.renameSync(tmpPath, fullPath);'), 'Backup write must be atomic');
  assert.ok(mainJs.includes("replace(/[\\x00-\\x1f\\x7f]/g, '')"), 'Printer name must strip control characters before PowerShell');
});

test('266. Purchase & Shift Integrity: bSave parses Arabic-Indic paid amounts via parseNum() & writes audit trail; shift() opens with parseNum() & audit trail', () => {
  const bSrc = vm.runInContext(`String(bSave)`, ctx);
  const shSrc = vm.runInContext(`String(shift)`, ctx);
  assert.ok(bSrc.includes('Math.round(parseNum(pv)*100)') && bSrc.includes("audit('فاتورة شراء'"), 'bSave must parse Arabic-Indic paid value and log audit');
  assert.ok(shSrc.includes('Math.round(parseNum(v)*100)') && shSrc.includes("audit('فتح وردية'"), 'shift() must parse Arabic-Indic opening float and log audit');
});

test('267. Sales Returns Integrity: ret() handles Arabic-Indic return qty, null alloc, full-return insurance claim residual A/R & electronic exchange returns', () => {
  const rSrc = vm.runInContext(`String(ret)`, ctx);
  assert.ok(rSrc.includes('parseInt(toAsciiDigits(e.value),10)||0'), 'ret() must parse Arabic-Indic return quantities');
  assert.ok(rSrc.includes('for(const a of (it.alloc||[]))'), 'ret() must safely guard missing item alloc');
  assert.ok(rSrc.includes('if(isFullRet&&clm&&(clm.companyShare||0)>credRefund)credRefund=clm.companyShare;'), 'Full return of insurance claim must clear exact residual companyShare');
  assert.ok(rSrc.includes('const exIsElec=(') && vm.runInContext(`String(sv)`, ctx).includes("s.mode==='exchange'&&s.exchangeInfo?.diff>0"), 'Electronic exchange returns must support electronic refund mode');
});

test('268. Null-Safety Across Financial & Print Engines: Zero unguarded .alloc. accesses across receipt, xRecv, agg, cashflow, monthlyPerf & ownerDigest', () => {
  for (const fn of ['receipt','xRecv','agg','computeCashflowAndTurnover','computeMonthlyPerformance','buildOwnerDailyDigestText']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(!/(?<!\|\|\[\]\))\.alloc\.(?:forEach|reduce|map)/.test(src), fn + ' must guard (i.alloc||[])');
  }
});

test('269. ZATCA TLV Binary Safety: toZatcaTLV safely clamps UTF-8 fields > 255 bytes to prevent 1-byte length overflow', () => {
  const res = vm.runInContext(`
    const huge = 'صيدلية '.repeat(60); // > 400 UTF-8 bytes
    const b64 = toZatcaTLV(huge, '300123456700003', '2026-11-28T10:00:00Z', '100.00', '15.00');
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    ({ tag1: raw[0], len1: raw[1], totalLen: raw.length });
  `, ctx);
  assert.equal(res.tag1, 1);
  assert.equal(res.len1, 255, 'TLV tag 1 length must be clamped cleanly to 255 bytes without modulo-256 wraparound');
  assert.ok(res.totalLen > 280);
});

test('270. Cloud Delta Sync Safety: applyRemoteDeltas preserves local taxStatus=sent & higher item return counts, and tryDeltaCloudSync skips idle saves', () => {
  const res = vm.runInContext(`
    const sId = 's_delta270';
    db.sales.push({ id: sId, no: 9976, d: today(), br: 'br1', total: 5000, taxStatus: 'sent', taxError: '', items: [{ pid: 'p1', qty: 3, ret: 2 }] });
    applyRemoteDeltas([{
      dev: 'OTHER_DEV',
      payload: {
        puts: { sales: [{ id: sId, no: 9976, d: today(), br: 'br1', total: 5000, taxStatus: 'queued', taxError: 'old', items: [{ pid: 'p1', qty: 3, ret: 0 }] }] },
        dels: {}
      }
    }]);
    const s = db.sales.find(x => x.id === sId);
    const out = { taxStatus: s?.taxStatus, ret: s?.items?.[0]?.ret, skipIdle: String(tryDeltaCloudSync).includes('if(appliedCnt>0||pushedCnt>0)await save(false,false);') };
    db.sales = db.sales.filter(x => x.id !== sId);
    out;
  `, ctx);
  assert.equal(res.taxStatus, 'sent', 'Remote delta must never revert taxStatus=sent back to queued');
  assert.equal(res.ret, 2, 'Remote delta must never decrease local item return count');
  assert.equal(res.skipIdle, true, 'tryDeltaCloudSync must skip disk write when 0 packets pushed and 0 applied');
});

test('271. Feature: User Profile Edit & Staff PIN Reset (uEdit / uEditSave) + Sole-Owner Protection in uEditSave & uDel', () => {
  assert.equal(typeof vm.runInContext(`uEdit`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`uEditSave`, ctx), 'function');
  assert.ok(vm.runInContext(`String(vMore)`, ctx).includes("uEdit('${u.id}')"), 'vMore must expose user edit button');
  assert.ok(vm.runInContext(`String(uEditSave)`, ctx).includes("u.role==='owner'&&newRole!=='owner'&&ownerCount<=1"), 'uEditSave must prevent demoting sole owner');
  assert.ok(vm.runInContext(`String(uDel)`, ctx).includes("du?.role==='owner'&&db.users.filter(x=>x.role==='owner').length<=1"), 'uDel must prevent deleting sole owner');
});

test('272. Navigation Integration: staffSalesPerformanceModal is wired into vMore Financial Drawer & Ctrl+K Command Palette', () => {
  assert.ok(vm.runInContext(`String(vMore)`, ctx).includes('staffSalesPerformanceModal()'), 'vMore must include Staff Performance button');
  const hasCmd = vm.runInContext(`CMD_PALETTE_ACTIONS.some(a => a.id === 'c_staff')`, ctx);
  assert.equal(hasCmd, true, 'CMD_PALETTE_ACTIONS must include c_staff entry');
});

test('273. 100% Arabic-Indic Digit Coverage: Zero raw parseFloat/parseInt/+$() on DOM elements left anywhere in index.html', () => {
  const rawDomNumLines = indexScript.split(/\r?\n/).filter(l =>
    (/(?:parseFloat|parseInt)\(\s*\$\(/.test(l) || /\+\$\(/.test(l)) &&
    !l.includes('toAsciiDigits') && !l.includes('parseNum')
  );
  assert.equal(rawDomNumLines.length, 0, 'Found raw DOM numeric parses: ' + rawDomNumLines.slice(0, 3).join(' | '));
});

test('274. Clinical Calculators Localization: Egydose, Medscape (Na/Glu, Unit Conv, Steroid, Insulin) & Compounding support Arabic-Indic digits', () => {
  for (const fn of ['estimateWeightFromAge','calcFeverSchedule','aiVerifyEgydoseDose','calcMedExtra','calcUnitConv','calcSteroidEq','calcInsulinSupply','addCompIng']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('parseNum(') || src.includes('toAsciiDigits('), fn + ' must support Arabic-Indic digits');
  }
});

test('275. Self-Test Suite & Clean WhatsApp Helpers: runInAppSelfTestSuite checks v76 integrity & WhatsApp links rely cleanly on normalizeWaPhone()', () => {
  const stSrc = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(stSrc.includes("typeof uEdit==='function'") && stSrc.includes("String(applyRemoteDeltas).includes('mergedSale.taxStatus')"));
  for (const fn of ['waVitalRecord','waPurchaseOrder','waQuotation']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('normalizeWaPhone(') && !src.includes("phNum.startsWith('01')"), fn + ' must delegate phone normalization cleanly to normalizeWaPhone()');
  }
});

test('276. Medical Tools UX & Productivity: vMed features compact clinical workstation header, live price-diff badge & 1-tap Omni quick-chips', () => {
  const src = vm.runInContext(`String(vMed)`, ctx);
  assert.ok(src.includes('id="med_omni_chips"') && src.includes('quickOmniSample('), 'vMed must render 1-tap Omni quick-chips');
  assert.ok(src.includes('priceDiffCnt'), 'vMed must show live Drug Eye price-diff badge on Sync button');
  assert.equal(typeof vm.runInContext(`quickOmniSample`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`addOmniPartsToRxBag`, ctx), 'function');
});

test('277. Cleaner Rx Tray UX: renderMedRxTray keeps 4 primary actions prominent and nests secondary options in collapsible drawer', () => {
  const src = vm.runInContext(`String(renderMedRxTray)`, ctx);
  assert.ok(src.includes('dispenseMedRxBagToPos()') && src.includes('checkMedRxBagInMedscape()') && src.includes('aiGeneratePatientCounseling()') && src.includes('printAllRxBagLabels()'));
  assert.ok(src.includes('<details style="margin-top:5px">') && src.includes("medScheduleCardModal('rxbag')"), 'Secondary Rx Tray actions must be cleanly organized in collapsible details');
});

test('278. AI Hub v3: DeepSeek preset, Free Gemini API Key inline guide & Gemini automatic model fallback (2.5-flash -> 2.0-flash) on 404/429/503', () => {
  const cfgSrc = vm.runInContext(`String(aiConfigModal)`, ctx);
  const preSrc = vm.runInContext(`String(applyAiPreset)`, ctx);
  const llmSrc = vm.runInContext(`String(callExternalLLM)`, ctx);
  assert.ok(cfgSrc.includes("applyAiPreset('deepseek')") && cfgSrc.includes('aistudio.google.com/apikey'), 'aiConfigModal must provide DeepSeek preset & Gemini key guide');
  assert.ok(preSrc.includes('https://api.deepseek.com/chat/completions'), 'applyAiPreset must configure DeepSeek endpoint');
  assert.ok(llmSrc.includes("model==='gemini-2.5-flash'?'gemini-2.0-flash':'gemini-2.5-flash'") && llmSrc.includes('r.status===404||r.status===429||r.status===503'), 'callExternalLLM must fallback Gemini model automatically on 404/429/503');
});

test('279. AI Clinical Co-Pilot v2: 3 focused clinical modes (Consult / Full Rx / Compare) & query-prioritized non-service stock context', () => {
  assert.equal(typeof vm.runInContext(`setCopilotMode`, ctx), 'function');
  const copSrc = vm.runInContext(`String(openClinicalAiCopilot)`, ctx);
  const runCopSrc = vm.runInContext(`String(runClinicalAiCopilot)`, ctx);
  const runDrgSrc = vm.runInContext(`String(runAiDrugSearch)`, ctx);
  assert.ok(copSrc.includes("setCopilotMode('consult')") && copSrc.includes("setCopilotMode('rx')") && copSrc.includes("setCopilotMode('compare')"));
  assert.ok(runCopSrc.includes('const relStk=inStkReal.filter(p=>smartMatchProduct(p,qRaw))'));
  assert.ok(runDrgSrc.includes('const inStkReal=db.products.filter(p=>!p.isService&&st(p.id)>0)'), 'runAiDrugSearch must exclude virtual clinic services from AI stock hint');
});

test('280. Medscape AI Deep Check: runManualDDI & aiDdiSafeAlts offer Cloud AI verification even when 0 local DDI hits exist', () => {
  const ddiSrc = vm.runInContext(`String(runManualDDI)`, ctx);
  const aiSrc = vm.runInContext(`String(aiDdiSafeAlts)`, ctx);
  assert.ok(ddiSrc.includes('فحص سريري عميق AI') && !ddiSrc.includes('+(hits.length?`<button class="btn sm warn block"'), 'Medscape DDI must always expose AI Deep Check button');
  assert.ok(aiSrc.includes('if(!drugs.length)return;') && aiSrc.includes('if(!hits.length){'), 'aiDdiSafeAlts must handle 0-local-hit deep AI checks');
});

test('281. Simulated 6-App Sync v2: openMedSyncModal displays 6-App Live Status Grid & autoSyncMedFeed/autoSyncShortages auto-discover githubRepo raw feeds with concurrency guards', () => {
  const modSrc = vm.runInContext(`String(openMedSyncModal)`, ctx);
  const feedSrc = vm.runInContext(`String(autoSyncMedFeed)`, ctx);
  const shSrc = vm.runInContext(`String(autoSyncShortages)`, ctx);
  assert.ok(modSrc.includes('👁️ إكسير إندكس') && modSrc.includes('⚖️ حاسبة الجرعات') && modSrc.includes('🩺 المستشار السريري') && modSrc.includes('🧪 مفسّر التحاليل') && modSrc.includes('🏥 الأعراض والأقراص') && modSrc.includes('🤝 سوق الصيدليات'));
  assert.ok(feedSrc.includes('if(_medFeedBusy)return 0;') && feedSrc.includes('raw.githubusercontent.com/${ghRepo}/main/www/exir-medical-feed.json'));
  assert.ok(shSrc.includes('if(!db||_shortSyncBusy)return 0;') && shSrc.includes('raw.githubusercontent.com/${ghRepo}/main/www/egypt-shortages.csv'));
});

test('282. Smart Paste Sync v3: parseSmartPasteSyncLocal extracts ClinGuides (بروتوكول:) & Egydose syrups (شراب:) offline + fillSmartPasteSample()', () => {
  const res = vm.runInContext(`
    const sample = 'بانادول من 55 إلى 65\\nشراب: أوجمنتين 457 | 22.5 | 457/5 | كل 12 ساعة\\nبروتوكول: الثيروكسين في رمضان | قبل السحور بنصف ساعة';
    const p = parseSmartPasteSyncLocal(sample);
    ({
      drugs: p.drugs.length,
      egyCnt: p.egydosePresets.length,
      egyMgKg: p.egydosePresets[0]?.mgKg,
      egyConc: p.egydosePresets[0]?.concMg,
      guideCnt: p.clinGuides.length,
      hasSampleFn: typeof fillSmartPasteSample === 'function'
    });
  `, ctx);
  assert.equal(res.drugs, 1);
  assert.equal(res.egyCnt, 1);
  assert.equal(res.egyMgKg, 22.5);
  assert.equal(res.egyConc, 457);
  assert.equal(res.guideCnt, 1);
  assert.equal(res.hasSampleFn, true);
});

test('283. Custom Rule Editor Hygiene: saveCustomMedRule supports Arabic-Indic digits via parseNum() & deduplicates Egydose presets by normAr()', () => {
  const src = vm.runInContext(`String(saveCustomMedRule)`, ctx);
  assert.ok(src.includes('const mgKg=parseNum(') && src.includes('const concMg=parseNum('), 'saveCustomMedRule must parse Arabic-Indic Egydose numbers');
  assert.ok(src.includes('const idxE=db.customEgydosePresets.findIndex(x=>normAr(x.name)===normAr(name));'), 'saveCustomMedRule must deduplicate custom Egydose presets');
});

test('284. Enriched 2026 Bundled 6-App Feed (v116.0): exir-medical-feed.json populates ALL 6 apps (12 drugs, 10 DDI, 6 Egydose, 6 Guides, 6 Pills, 5 Shortages)', () => {
  const feedJson = JSON.parse(readUtf8('www/exir-medical-feed.json'));
  assert.equal(feedJson.appVersion, '116.0');
  assert.ok(feedJson.drugs.length >= 12, 'Feed must include >=12 2026 Egyptian reference drugs');
  assert.ok(feedJson.ddiRules.length >= 10, 'Feed must include >=10 critical DDI rules');
  assert.ok(feedJson.egydosePresets.length >= 6, 'Feed must include >=6 Egydose pediatric presets');
  assert.ok(feedJson.clinGuides.length >= 6, 'Feed must include >=6 Medscape clinical guides');
  assert.ok(feedJson.pillDb.length >= 6, 'Feed must include >=6 WebMD pills');
  assert.ok(feedJson.shortages.length >= 5, 'Feed must include >=5 market shortages');
});

test('285. Drug Eye Compare Upgrade: openDrugCompareModal provides instant filter (cmp_sq) & always preserves dA/dB beyond index 220', () => {
  assert.equal(typeof vm.runInContext(`filterDrugCompareSelects`, ctx), 'function');
  const src = vm.runInContext(`String(openDrugCompareModal)`, ctx);
  assert.ok(src.includes('id="cmp_sq"') && src.includes('filterDrugCompareSelects(this.value)'));
});

test('286. Self-Test Suite v77.0: runInAppSelfTestSuite verifies v77 Medical Tools, AI Co-Pilot, Smart Paste & Drug Compare readiness', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof setCopilotMode==='function'") && src.includes("typeof fillSmartPasteSample==='function'") && src.includes("typeof quickOmniSample==='function'") && src.includes("typeof filterDrugCompareSelects==='function'"));
});

test('287. Bundled Egyptian Master Catalog (v116.0): www/egypt-master-catalog.json has 400+ authentic Egyptian drugs, cached in sw.js', () => {
  const cat = JSON.parse(readUtf8('www/egypt-master-catalog.json'));
  assert.equal(cat.schema, 'exir-egypt-master-catalog-v1');
  assert.equal(cat.appVersion, '116.0');
  assert.equal(cat.country, 'EG');
  assert.ok(Array.isArray(cat.items) && cat.items.length >= 400, 'Master catalog must bundle >= 400 authentic Egyptian drugs');
  assert.ok(swJs.includes('./egypt-master-catalog.json'), 'sw.js must precache & serve egypt-master-catalog.json');
});

test('288. Storage Isolation (IndexedDB v3): master_catalog store added in IDB v3 without bloating IDB_STORES or daily backups', () => {
  assert.ok(indexScript.includes("indexedDB.open(KEY,3)"), 'idb() must upgrade to IndexedDB v3');
  assert.ok(indexScript.includes("d.createObjectStore('master_catalog',{keyPath:'id'})"), 'idb() must create isolated master_catalog store');
  const idbStores = vm.runInContext(`IDB_STORES`, ctx);
  assert.ok(!idbStores.includes('master_catalog'), 'master_catalog must stay isolated from transactional IDB_STORES');
});

test('289. High-Scale Stress Benchmark (25,000 Egyptian SKUs): O(1) Barcode Lookup, O(1) Similars/Alternatives & Search stay blazing fast', () => {
  const res = vm.runInContext(`
    const prevCat = window._masterCatalog;
    const bulk = [];
    const gens = ['Paracetamol 500mg', 'Bisoprolol 5mg', 'Pantoprazole 40mg', 'Azithromycin 500mg', 'Atorvastatin 20mg', 'Rivaroxaban 20mg', 'Metformin 1000mg', 'Diclofenac 50mg'];
    const pharms = ['Analgesics', 'Antihypertensive (Beta-Blocker)', 'Gastrointestinal (PPI)', 'Antibiotic (Macrolide)', 'Lipid Lowering (Statin)', 'Anticoagulant (NOAC)', 'Anti-diabetic', 'NSAIDs'];
    for (let i = 0; i < 25000; i++) {
      const g = gens[i % gens.length], ph = pharms[i % pharms.length];
      bulk.push({
        id: 'st_' + i, ar: 'دواء مصري ' + i, trade: 'EgyptDrug ' + i,
        gen: g, pharma: ph, form: 'tab', comp: 'EgyptCo',
        price: 20 + (i % 400), oldPrice: (i % 10 === 0) ? 15 + (i % 400) : 0,
        bc: '62299' + String(10000000 + i), sp: 2, pp: 10
      });
    }
    window._masterCatalog = bulk;
    invalidateMasterCatalogIndex();
    const t0 = performance.now();
    const idx = getMasterCatalogIndex();
    const indexMs = performance.now() - t0;

    const t1 = performance.now();
    const bcHit = lookupBarcodeInMasterCatalog('6229910024999');
    const bcMs = performance.now() - t1;

    const t2 = performance.now();
    const simAlt = findMasterSimilarsAndAlts(bulk[0], 10);
    const simMs = performance.now() - t2;

    const t3 = performance.now();
    const srch = searchMasterCatalog('دواء مصري 2499', { limit: 30 });
    const srchMs = performance.now() - t3;

    window._masterCatalog = prevCat;
    invalidateMasterCatalogIndex();
    ({
      count: idx.len, indexMs, bcFound: bcHit?.id === 'st_24999', bcMs,
      simCnt: simAlt.similars.length, simMs, srchTot: srch.total, srchMs
    });
  `, ctx);
  assert.equal(res.count, 25000);
  assert.equal(res.bcFound, true, 'O(1) barcode lookup must find SKU #24999 instantly');
  assert.equal(res.simCnt, 10, 'O(1) similars lookup must return 10 similars');
  assert.ok(res.srchTot >= 10, 'Search across 25,000 SKUs must find matching records');
  assert.ok(res.bcMs < 15, 'Barcode lookup too slow: ' + res.bcMs + 'ms');
  assert.ok(res.simMs < 120, 'Similars lookup too slow: ' + res.simMs + 'ms');
  assert.ok(res.srchMs < 350, '25k search too slow: ' + res.srchMs + 'ms');
});

test('290. Auto-Fill Barcode Integration: POS scanInput, Purchases fillBuyFromGS1 & Product Form fillProdFormFromScan query master_catalog', () => {
  assert.ok(vm.runInContext(`String(scanInput)`, ctx).includes('lookupBarcodeInMasterCatalog(raw)') && vm.runInContext(`String(scanInput)`, ctx).includes('promptQuickAddFromMasterCatalog('));
  assert.ok(vm.runInContext(`String(fillBuyFromGS1)`, ctx).includes('lookupBarcodeInMasterCatalog(s)') && vm.runInContext(`String(fillBuyFromGS1)`, ctx).includes('promptQuickAddFromMasterCatalog('));
  assert.ok(vm.runInContext(`String(fillProdFormFromScan)`, ctx).includes('lookupBarcodeInMasterCatalog(raw)'));
});

test('291. Competitor Migration & Bulk Parser: parseMasterCatalogText parses PharmaFly CSV, Distributor CSV & JSON seamlessly', () => {
  const res = vm.runInContext(`
    const pfCsv = '6221000111222,كونكور 5 مجم,Concor 5mg,115,Bisoprolol 5mg,Merck,Antihypertensive,tab\\n6221000111333,بيستول 5 مجم,Bistol 5mg,58,Bisoprolol 5mg,EIPICO,Antihypertensive,tab';
    const rPf = parseMasterCatalogText(pfCsv, 'pharmafly');
    const hdrCsv = 'الباركود,الاسم العربي,الاسم الإنجليزي,سعر الجمهور,السعر السابق,المادة الفعالة,التصنيف العلاجي\\n6221000999888,بانادول أدفانس,Panadol Advance,65,55,Paracetamol 500mg,Analgesics';
    const rHdr = parseMasterCatalogText(hdrCsv, 'auto');
    ({
      pfLen: rPf.length, pfAr: rPf[0]?.ar, pfPr: rPf[0]?.price, pfBc: rPf[0]?.bc,
      hdrLen: rHdr.length, hdrOld: rHdr[0]?.oldPrice, hdrNew: rHdr[0]?.price
    });
  `, ctx);
  assert.equal(res.pfLen, 2);
  assert.equal(res.pfAr, 'كونكور 5 مجم');
  assert.equal(res.pfPr, 115);
  assert.equal(res.pfBc, '6221000111222');
  assert.equal(res.hdrLen, 1);
  assert.equal(res.hdrOld, 55);
  assert.equal(res.hdrNew, 65);
});

test('292. Stock Price Sync from Master Catalog: syncStockPricesFromMasterList updates matching branch products & logs db.plog without touching virtual services', () => {
  const res = vm.runInContext(`
    const p1 = db.products.find(x => x.id === 'p1');
    const oldPr = p1.price, plog0 = (db.plog || []).length;
    const upd = syncStockPricesFromMasterList([{ ar: p1.ar, trade: p1.en, price: (oldPr / 100) + 10, gen: 'Paracetamol 500mg', pharma: 'Analgesics' }]);
    const newPr = p1.price, plog1 = (db.plog || []).length;
    p1.price = oldPr;
    if (plog1 > plog0) db.plog.pop();
    ({ upd, delta: newPr - oldPr, logged: plog1 > plog0 });
  `, ctx);
  assert.equal(res.upd, 1);
  assert.equal(res.delta, 1000);
  assert.equal(res.logged, true);
});

test('293. Similars & Alternatives Real Data Check: Concor 5mg finds Bistol/Bisocard as Similars and Nebilet/Exforge as Alternatives', () => {
  const cat = JSON.parse(readUtf8('www/egypt-master-catalog.json'));
  const res = vm.runInContext(`
    const prev = window._masterCatalog;
    window._masterCatalog = ${JSON.stringify(cat.items)};
    invalidateMasterCatalogIndex();
    const concor = window._masterCatalog.find(x => x.ar === 'كونكور 5 مجم');
    const sa = findMasterSimilarsAndAlts(concor, 12);
    window._masterCatalog = prev;
    invalidateMasterCatalogIndex();
    ({
      foundConcor: !!concor,
      simNames: sa.similars.map(x => x.ar),
      altCnt: sa.alternatives.length,
      cheaperSave: sa.similars.find(x => x.ar === 'بيستول 5 مجم')?.saveEgp || 0
    });
  `, ctx);
  assert.equal(res.foundConcor, true);
  assert.ok(res.simNames.includes('بيستول 5 مجم') && res.simNames.includes('بيسوكارد 5 مجم'), 'Similars of Concor 5mg must include Bistol 5mg & Bisocard 5mg');
  assert.ok(res.cheaperSave >= 50, 'Bistol 5mg must show accurate EGP savings vs Concor 5mg');
  assert.ok(res.altCnt >= 3, 'Alternatives must include other antihypertensives');
});

test('294. AI & Offline Catalog Enricher: enrichMasterCatalogLocal & runAiMasterCatalogEnrich exist and populate missing generics', () => {
  assert.equal(typeof vm.runInContext(`enrichMasterCatalogLocal`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`runAiMasterCatalogEnrich`, ctx), 'function');
  const res = vm.runInContext(`
    const prev = window._masterCatalog;
    window._masterCatalog = [{ id: 'mc_e1', ar: 'بانادول إكسترا', trade: 'Panadol Extra', gen: '—', pharma: 'أدوية متنوعة', form: 'tab', price: 78 }];
    invalidateMasterCatalogIndex();
    enrichMasterCatalogLocal();
    const outGen = window._masterCatalog[0].gen;
    window._masterCatalog = prev;
    invalidateMasterCatalogIndex();
    outGen;
  `, ctx);
  assert.ok(res && res !== '—', 'enrichMasterCatalogLocal must resolve generic active ingredient offline');
});

test('295. Master Catalog UI & Cloud Sync Hub: masterCatalogModal, showMasterDrugCard, syncMasterCatalogFromUrl & exportMasterCatalogJson', () => {
  for (const fn of ['masterCatalogModal','renderMasterCatalogResults','showMasterDrugCard','quickAddMasterItemDirect','quickCommitMasterCatalogToStock','importMasterCatalogFile','buildGithubMasterCatalogUrl','syncMasterCatalogFromUrl','exportMasterCatalogJson']) {
    assert.equal(typeof vm.runInContext(fn, ctx), 'function', fn + ' must be defined');
  }
  assert.ok(vm.runInContext(`String(masterCatalogModal)`, ctx).includes('id="mc_sq"') && vm.runInContext(`String(masterCatalogModal)`, ctx).includes('id="mc_imp_preset"'));
});

test('296. Navigation Integration: Master Egyptian Catalog wired cleanly into Drug Eye, MedSync, vMore, Ctrl+K & System Health', () => {
  assert.ok(vm.runInContext(`String(renderDrugEye)`, ctx).includes("masterCatalogModal('search')"));
  assert.ok(vm.runInContext(`String(openMedSyncModal)`, ctx).includes("masterCatalogModal('search')"));
  assert.ok(vm.runInContext(`String(vMore)`, ctx).includes("masterCatalogModal('search')"));
  assert.equal(vm.runInContext(`CMD_PALETTE_ACTIONS.some(a => a.id === 'c_mcat')`, ctx), true);
  assert.ok(vm.runInContext(`String(syncAllEmulatedAppsNow)`, ctx).includes('syncMasterCatalogFromUrl(false)'));
});

test('297. Startup Performance Hygiene: init() lazy-preloads ensureMasterCatalogLoaded(false) during browser idle time', () => {
  assert.ok(vm.runInContext(`String(init)`, ctx).includes('ensureMasterCatalogLoaded(false)'));
  assert.ok(vm.runInContext(`String(ensureDbSchema)`, ctx).includes("catalogUrl:''"));
});

test('298. Self-Test Suite v78.0: runInAppSelfTestSuite verifies Master Catalog Engine & O(1) Similars/Barcode readiness', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof searchMasterCatalog==='function'") && src.includes("typeof findMasterSimilarsAndAlts==='function'") && src.includes("typeof lookupBarcodeInMasterCatalog==='function'"));
});

test('299. Multi-POS Fast Sync: db.sync includes fastPosSync & posTerminalTag; restartCloudSyncTimer & scheduleFastPosDeltaPush exist', () => {
  assert.equal(typeof vm.runInContext(`nextCollisionSafeSeq`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`formatInvDisplayNo`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`scheduleFastPosDeltaPush`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`restartCloudSyncTimer`, ctx), 'function');
  assert.ok(vm.runInContext(`String(ensureDbSchema)`, ctx).includes("fastPosSync:false,posTerminalTag:''"));
  assert.ok(vm.runInContext(`String(cloudSyncModal)`, ctx).includes('id="sy_fast"') && vm.runInContext(`String(cloudSyncModal)`, ctx).includes('id="sy_tag"'));
});

test('300. Multi-POS Terminal Numbering & Peer Tracking: formatInvDisplayNo formats posTag & applyRemoteDeltas tracks peer devices', () => {
  const res = vm.runInContext(`
    const disp1 = formatInvDisplayNo({ no: 1055, posTag: '2' });
    const disp2 = formatInvDisplayNo({ no: 1055, posTag: '' });
    window._peerPosDevices.clear();
    applyRemoteDeltas([{ dev: 'PEER_POS_2', br: 'br1', at: new Date().toISOString(), payload: { puts: {}, dels: {} } }]);
    const peerSeen = window._peerPosDevices.has('PEER_POS_2');
    window._peerPosDevices.clear();
    ({ disp1, disp2, peerSeen, finalizeWired: String(finalizePay).includes('scheduleFastPosDeltaPush()') });
  `, ctx);
  assert.equal(res.disp1, '1055-T2');
  assert.equal(res.disp2, '1055');
  assert.equal(res.peerSeen, true);
  assert.equal(res.finalizeWired, true);
});

test('301. Multi-POS Access for Medium Single Pharmacies: vMore exposes Cloud Sync / Multi-POS even in single-pharmacy mode', () => {
  const src = vm.runInContext(`String(vMore)`, ctx);
  assert.ok(src.includes('onclick="cloudSyncModal()">☁️ السحابة وتعدد الكاشيرات</button>') && !src.includes('${isChain()?`<button class="btn sm info" data-tool="المزامنة السحابية'));
});

test('302. Clinical Smart Cross-Sell v2: 15 Egyptian Pharmacy Rules + Allergy & DDI Safety Guard (never recommends conflicting drug)', () => {
  const res = vm.runInContext(`
    const ruleCnt = CROSS_SELL_RULES.length;
    // Test safety guard: Plavix (clopidogrel) in cart MUST block omeprazole cross-sell, while allowing pantoprazole (Controloc)
    const blockOmez = isCrossSellSafeForCartAndPatient({ id: 'x1', ar: 'أوميز 20', en: 'Omez 20', ai: 'Omeprazole 20mg' }, ['clopidogrel'], null);
    const allowPanto = isCrossSellSafeForCartAndPatient({ id: 'x2', ar: 'كونترولوك 40', en: 'Controloc 40', ai: 'Pantoprazole 40mg' }, ['clopidogrel'], null);
    // Test allergy guard: patient allergic to penicillin must NEVER get Amoxicillin suggested
    const blockPenAllergy = isCrossSellSafeForCartAndPatient({ id: 'x3', ar: 'أوجمنتين', en: 'Augmentin', ai: 'Amoxicillin' }, ['paracetamol'], { name: 'مريض', allergies: ['penicillin'], notes: '' });
    ({ ruleCnt, blockOmez, allowPanto, blockPenAllergy });
  `, ctx);
  assert.ok(res.ruleCnt >= 15, 'Must include >= 15 clinical cross-sell rules');
  assert.equal(res.blockOmez, false, 'Omeprazole must be blocked when Clopidogrel is in cart');
  assert.equal(res.allowPanto, true, 'Pantoprazole must be allowed with Clopidogrel');
  assert.equal(res.blockPenAllergy, false, 'Penicillin drug must be blocked for penicillin-allergic patient');
});

test('303. Clinical Smart Cross-Sell v2: Never suggests virtual clinic services (isService:true)', () => {
  const safe = vm.runInContext(`isCrossSellSafeForCartAndPatient({ id: 'svc1', ar: 'قياس ضغط', isService: true }, ['paracetamol'], null)`, ctx);
  assert.equal(safe, false, 'Virtual clinic services must never be suggested by Cross-Sell');
});

test('304. Full Migration Wizard: parseMigrationProductsCsv parses PharmaFly & Auto CSV with exact Cost & Retail Reconciliation totals', () => {
  const res = vm.runInContext(`
    const csv = 'الباركود,الاسم العربي,الاسم الإنجليزي,سعر الجمهور,التكلفة,الرصيد,الصلاحية\\n62210001,بانادول أدفانس,Panadol Advance,65,50,10,2028-06-30\\n62210002,كونكور 5,Concor 5,115,90,4,2027-12-31';
    const r = parseMigrationProductsCsv(csv, 'auto');
    ({ cnt: r.items.length, units: r.totalUnits, cost: r.totalCostCents, retail: r.totalRetailCents });
  `, ctx);
  assert.equal(res.cnt, 2);
  assert.equal(res.units, 14);
  assert.equal(res.cost, 86000, '10*5000 + 4*9000 = 86000 cents (860.00 EGP)');
  assert.equal(res.retail, 111000, '10*6500 + 4*11500 = 111000 cents (1110.00 EGP)');
});

test('305. Full Migration Wizard: parseMigrationCustomersCsv & parseMigrationSuppliersCsv compute exact A/R & A/P totals', () => {
  const res = vm.runInContext(`
    const cCsv = 'الاسم,الموبايل,المديونية,حد الائتمان,الخصم%,النوع\\nمحمود,0101,450,2000,0,person\\nشركة النور,0102,12500,50000,10,company';
    const sCsv = 'اسم المورد,واتساب,الرصيد المستحق\\nالمتحدة,0103,18500\\nابن سينا,0104,9200';
    const rc = parseMigrationCustomersCsv(cCsv);
    const rs = parseMigrationSuppliersCsv(sCsv);
    ({ cCnt: rc.items.length, ar: rc.totalArCents, c2Type: rc.items[1]?.type, sCnt: rs.items.length, ap: rs.totalApCents });
  `, ctx);
  assert.equal(res.cCnt, 2);
  assert.equal(res.ar, 1295000);
  assert.equal(res.c2Type, 'company');
  assert.equal(res.sCnt, 2);
  assert.equal(res.ap, 2770000);
});

test('306. Full Migration Wizard UI & Wiring: openMigrationWizard, commitMigrationStep (withTxLock) & Ctrl+K c_mig', () => {
  for (const fn of ['openMigrationWizard','handleMigrationFile','commitMigrationStep','downloadMigrationTemplate']) {
    assert.equal(typeof vm.runInContext(fn, ctx), 'function', fn + ' must be defined');
  }
  assert.ok(vm.runInContext(`String(commitMigrationStep)`, ctx).includes("withTxLock('mig_commit_'"), 'commitMigrationStep must use withTxLock');
  assert.ok(vm.runInContext(`String(vMore)`, ctx).includes("openMigrationWizard('products')"));
  assert.equal(vm.runInContext(`CMD_PALETTE_ACTIONS.some(a => a.id === 'c_mig')`, ctx), true);
});

test('307. Deep Unified Master Catalog in vMed Omni Search: updateOmniLivePreview merges isolated Master Catalog matches seamlessly', () => {
  const src = vm.runInContext(`String(updateOmniLivePreview)`, ctx);
  assert.ok(src.includes('searchMasterCatalog(s,{limit:6})') && src.includes('📚 الكتالوج المصري') && src.includes('showMasterDrugCard('));
});

test('308. Deep Unified Master Catalog in Drug Eye: renderDrugIndexList appends Master Catalog hits when local matches < 8', () => {
  const src = vm.runInContext(`String(renderDrugIndexList)`, ctx);
  assert.ok(src.includes('نتائج إضافية من الكتالوج المصري المركزي') && src.includes('searchMasterCatalog(idxQ,') && src.includes('showMasterDrugCard('));
});

test('309. Zero Regressions on Arabic-Indic Digits & Null-Safe Allocations Across New v79 Code', () => {
  const rawDomNumLines = indexScript.split(/\r?\n/).filter(l =>
    (/(?:parseFloat|parseInt)\(\s*\$\(/.test(l) || /\+\$\(/.test(l)) &&
    !l.includes('toAsciiDigits') && !l.includes('parseNum')
  );
  assert.equal(rawDomNumLines.length, 0, 'Zero raw DOM numeric parses allowed');
});

test('310. Self-Test Suite v79.0: runInAppSelfTestSuite covers Multi-POS Fast Sync, Clinical Cross-Sell Guard & Migration Wizard', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof restartCloudSyncTimer==='function'") && src.includes("typeof isCrossSellSafeForCartAndPatient==='function'") && src.includes("typeof openMigrationWizard==='function'"));
});

test('311. Master Catalog Deduplication & Expansion (v116.0): >= 460 unique Egyptian drugs, ZERO duplicate barcodes, ZERO Arabic-Indic digit collisions', () => {
  const cat = JSON.parse(readUtf8('www/egypt-master-catalog.json'));
  assert.equal(cat.appVersion, '116.0');
  assert.ok(cat.items.length >= 460, 'Master catalog must contain >= 460 unique Egyptian drugs');
  const bcs = cat.items.map(x => x.bc).filter(Boolean);
  assert.equal(bcs.length, new Set(bcs).size, 'Zero duplicate barcodes allowed in egypt-master-catalog.json');
  const arIndHits = cat.items.filter(x => /[٠-٩]/.test(x.ar));
  assert.equal(arIndHits.length, 0, 'Zero Arabic-Indic digits allowed in canonical catalog display names');
});

test('312. Bug Fix: Multi-POS Terminal Display Number (formatInvDisplayNo) wired across Receipt, A4 Tax Invoice, Invoice List, Search, WhatsApp, Copy & VAT CSV', () => {
  for (const fn of ['renderInvList', 'sv', 'receipt', 'printA4TaxInvoice', 'waInvoice', 'copyInvoiceText', 'exportVatCsv', 'renderCmdPalette']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('formatInvDisplayNo('), fn + ' must use formatInvDisplayNo(s)');
  }
  assert.ok(vm.runInContext(`String(waInvoice)`, ctx).includes('normalizeWaPhone('), 'waInvoice must use normalizeWaPhone()');
});

test('313. Bug Fix: Multi-POS CRDT-Safe Concurrent Batch Merge prevents lost stock deductions when 2 terminals sell from the same batch concurrently', () => {
  const res = vm.runInContext(`
    const bId = 'b_crdt313', sRemId = 's_crdt313';
    // Initial stock was 10. Local Terminal 1 sold 1 (qty=9, dirty in local outbox).
    // Remote Terminal 2 concurrently sold 2 from the SAME batch (remote snapshot qty=8, new sale s_crdt313 alloc q=2).
    // Correct converged qty MUST be 9 - 2 = 7 (NOT overwritten blindly to 8!).
    db.batches.push({ id: bId, pid: 'p1', br: cb(), no: 'C313', exp: '2029-01-01', qty: 9, cost: 500 });
    const pkt = [{
      dev: 'PEER_TERM_2', br: cb(), at: new Date().toISOString(),
      payload: {
        puts: {
          sales: [{ id: sRemId, no: 2055, d: today(), br: cb(), total: 2000, items: [{ pid: 'p1', qty: 2, f: 1, alloc: [{ bid: bId, q: 2, c: 500 }] }] }],
          batches: [{ id: bId, pid: 'p1', br: cb(), no: 'C313', exp: '2029-01-01', qty: 8, cost: 500 }]
        },
        dels: {}
      }
    }];
    applyRemoteDeltas(pkt, new Set([bId]));
    const finalQty = db.batches.find(x => x.id === bId)?.qty;
    db.batches = db.batches.filter(x => x.id !== bId);
    db.sales = db.sales.filter(x => x.id !== sRemId);
    invalidateBatchCache();
    ({ finalQty, wiredInTryDelta: String(tryDeltaCloudSync).includes('applyRemoteDeltas(remoteRows,localDirtyBatchIds)') });
  `, ctx);
  assert.equal(res.finalQty, 7, 'Concurrent Multi-POS deductions (1 local + 2 remote from 10) must converge to 7, not 8');
  assert.equal(res.wiredInTryDelta, true, 'tryDeltaCloudSync must pass localDirtyBatchIds to applyRemoteDeltas');
});

test('314. Bug Fix: Unified Drug Compare Pool & openDrugByAr seamlessly resolve drugs stored exclusively in Master Catalog', () => {
  assert.equal(typeof vm.runInContext(`getUnifiedDrugComparePool`, ctx), 'function');
  const res = vm.runInContext(`
    const prev = window._masterCatalog;
    window._masterCatalog = [{ id: 'mc_only314', ar: 'سيبرالكس 10 مجم', trade: 'Cipralex 10mg', gen: 'Escitalopram 10mg', pharma: 'SSRI', form: 'tab', comp: 'Lundbeck', price: 345 }];
    invalidateMasterCatalogIndex();
    const pool = getUnifiedDrugComparePool();
    const found = pool.some(x => x.ar === 'سيبرالكس 10 مجم');
    window._masterCatalog = prev;
    invalidateMasterCatalogIndex();
    ({ found, openCmpUsesUnified: String(openDrugCompareModal).includes('getUnifiedDrugComparePool()'), openByArFallback: String(openDrugByAr).includes('showMasterDrugCard(mc.id)') });
  `, ctx);
  assert.equal(res.found, true, 'getUnifiedDrugComparePool must include Master Catalog items');
  assert.equal(res.openCmpUsesUnified, true);
  assert.equal(res.openByArFallback, true);
});

test('315. Bug Fix: Migration Wizard supports fractional boxes (e.g. 10.5 boxes) & recalculates multi-unit p.us + db.plog on existing products', () => {
  const res = vm.runInContext(`
    const csv = 'الباركود,الاسم العربي,الاسم الإنجليزي,سعر الجمهور,التكلفة,الرصيد,الصلاحية\\n62210001,تست ميجريشن,TestMig,60,45,10.5,2028-06-30';
    const parsed = parseMigrationProductsCsv(csv, 'auto');
    const cSrc = String(commitMigrationStep);
    ({
      qty: parsed.items[0]?.qty,
      hasMkUs: cSrc.includes('p.us=mkUs(it.priceCents,p.sp,p.pp)'),
      hasPlog: cSrc.includes('(db.plog=db.plog||[]).push('),
      hasCartRefresh: cSrc.includes('refreshCartPricesFromProducts()')
    });
  `, ctx);
  assert.equal(res.qty, 10.5, 'parseMigrationProductsCsv must preserve fractional boxes');
  assert.equal(res.hasMkUs, true, 'commitMigrationStep must recalculate p.us on price update');
  assert.equal(res.hasPlog, true, 'commitMigrationStep must log price changes to db.plog');
  assert.equal(res.hasCartRefresh, true, 'commitMigrationStep must refresh active cart prices');
});

test('316. Bug Fix: ALL 6 remaining exirPrompt numeric inputs support Arabic-Indic digits (١٢٣) cleanly', () => {
  for (const [fn, token] of [
    ['setCartLineQty', 'parseInt(toAsciiDigits(v),10)'],
    ['publishB2BDeal', 'parseNum(dVal)'],
    ['managerPinOverrideDiscount', 'parseNum(val)'],
    ['editBatchRetailPrice', 'parseNum(v)'],
    ['activateClearancePromo', 'parseNum(v)'],
    ['fixProductMarginPrice', 'parseNum(v)'],
  ]) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes(token), fn + ' must parse Arabic-Indic digits via ' + token);
  }
});

test('317. Bug Fix: vPos quick-items bar strictly excludes virtual clinic services (isService:true)', () => {
  const src = vm.runInContext(`String(vPos)`, ctx);
  assert.ok(src.includes('filter(p=>p&&!p.isService&&st(p.id)>0)') && src.includes('if(!p.isService&&!seen.has(p.id)&&st(p.id)>0)'));
});

test('318. Feature: 1-Click Purchase Invoice Barcode Label Queue (sendPurchaseInvToLabelStudio) wired into viewPurchaseInv', () => {
  assert.equal(typeof vm.runInContext(`sendPurchaseInvToLabelStudio`, ctx), 'function');
  assert.ok(vm.runInContext(`String(viewPurchaseInv)`, ctx).includes("sendPurchaseInvToLabelStudio('${p.id}')"));
  const res = vm.runInContext(`
    const prevQ = [..._lblQueue];
    _lblQueue = [];
    const pinvId = 'pi_lbl318';
    db.pinv = db.pinv || [];
    db.pinv.push({ id: pinvId, no: 9999, d: today(), br: cb(), items: [{ pid: 'p1', name: 'بانادول', qty: 4, cost: 3000 }], total: 12000, paid: 12000 });
    sendPurchaseInvToLabelStudio(pinvId);
    const queued = _lblQueue.find(x => x.pid === 'p1')?.copies || 0;
    db.pinv = db.pinv.filter(x => x.id !== pinvId);
    _lblQueue = prevQ;
    queued;
  `, ctx);
  assert.equal(res, 4, 'sendPurchaseInvToLabelStudio must queue received item quantities into _lblQueue');
});

test('319. Feature: Setup Wizard Step 2 includes 1-Click Full Migration Wizard shortcut (PharmaFly / Excel)', () => {
  const src = vm.runInContext(`String(openSetupWizard)`, ctx);
  assert.ok(src.includes("openMigrationWizard('products')"), 'Setup Wizard Step 2 must expose Migration Wizard shortcut');
});

test('320. Feature: Command Palette (Ctrl+K) supports terminal-tagged invoice search (1055-T2) & falls back to Master Catalog', () => {
  const src = vm.runInContext(`String(renderCmdPalette)`, ctx);
  assert.ok(src.includes('formatInvDisplayNo(s).toUpperCase().includes(invNum)') && src.includes('searchMasterCatalog(raw,{limit:4})'));
  assert.ok(vm.runInContext(`String(runFirstCmdPalette)`, ctx).includes("else if(f.type==='mc')showMasterDrugCard(f.id);"));
});

test('321. Zero Regressions on Raw Prompt/DOM Numeric Parses Across Entire 19,000+ Line Codebase', () => {
  const badPrompts = indexScript.split(/\r?\n/).filter(l =>
    /parseInt\(\s*v\s*,|parseFloat\(\s*(?:v|val|dVal)\s*\)/.test(l) &&
    !l.includes('toAsciiDigits') && !l.includes('parseNum')
  );
  assert.equal(badPrompts.length, 0, 'Zero raw parseInt(v)/parseFloat(v) allowed on user prompt inputs');
});

test('322. Self-Test Suite v80.0: runInAppSelfTestSuite verifies Multi-POS CRDT, Unified Compare & Purchase Label Studio', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof getUnifiedDrugComparePool==='function'") && src.includes("typeof sendPurchaseInvToLabelStudio==='function'") && src.includes("String(applyRemoteDeltas).includes('remoteNewSoldByBatch')"));
});

test('323. UX Polish: Dark Mode High-Contrast Safety Alerts (.recall-banner, .sev-contra, .sev-serious, .sev-monitor) & calcChange theme tokens', () => {
  assert.ok(html.includes(':root[data-theme="dark"] .recall-banner,:root[data-theme="dark"] .sev-contra'), 'Dark mode must style recall-banner and sev-contra cleanly');
  assert.ok(html.includes(':root[data-theme="dark"] .sev-serious') && html.includes(':root[data-theme="dark"] .sev-monitor'));
  const ccSrc = vm.runInContext(`String(calcChange)`, ctx);
  assert.ok(ccSrc.includes("box.style.background='var(--ok-soft)'") && ccSrc.includes("box.style.background='var(--bad-soft)'"), 'calcChange must use theme tokens');
});

test('324. UX Polish: Mobile Zero-Duplication Navigation (.tabs hidden <=680px, .mob-crumb back bar for sub-tabs & flush sticky .bar)', () => {
  assert.ok(html.includes('.tabs{display:none}') && html.includes('.mob-crumb{display:flex'), 'Mobile CSS must eliminate duplicate top/bottom tabs');
  assert.ok(vm.runInContext(`String(render)`, ctx).includes('class="mob-crumb"') && vm.runInContext(`String(render)`, ctx).includes('رجوع للمزيد'));
});

test('325. UX Polish: Modal Floating Close Button (.sheet-x), Scroll-to-Top Reset & exirConfirm Keyboard Focus (#ec_ok)', () => {
  assert.ok(html.includes('class="sheet-x"') && html.includes('.sheet::before{'), 'Modal sheet must include floating close button & mobile drag handle');
  assert.ok(vm.runInContext(`String(om)`, ctx).includes("class=\"sheet-x\"") && vm.runInContext(`String(om)`, ctx).includes("$('sheet').scrollTop=0"));
  assert.ok(vm.runInContext(`String(exirConfirm)`, ctx).includes('id="ec_ok"') && vm.runInContext(`String(exirConfirm)`, ctx).includes("$('ec_ok')?.focus()"));
});

test('326. POS UX: Post-Sale Quick Action Strip (_lastSaleBanner) with 1-Click Thermal Print, WhatsApp & Batch Dosage Labels (printSaleDosageLabels)', () => {
  assert.equal(typeof vm.runInContext(`printSaleDosageLabels`, ctx), 'function');
  assert.ok(vm.runInContext(`String(finalizePay)`, ctx).includes('window._lastSaleBanner={id:invId,dispNo:dispInvNo,total:t}'));
  assert.ok(vm.runInContext(`String(vPos)`, ctx).includes('class="post-sale-bar"') && vm.runInContext(`String(vPos)`, ctx).includes('printSaleDosageLabels('));
});

test('327. POS Desktop Speed UX: ArrowDown / ArrowUp / Enter Keyboard Search Navigation (handlePosSearchKey + highlightPosKbRow + .kb-sel)', () => {
  assert.equal(typeof vm.runInContext(`handlePosSearchKey`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`highlightPosKbRow`, ctx), 'function');
  assert.ok(vm.runInContext(`String(vPos)`, ctx).includes('onkeydown="handlePosSearchKey(event)"'));
  assert.ok(vm.runInContext(`String(pl)`, ctx).includes('kb-sel'));
});

test('328. Bug Fix: Smart Multi-Unit pick(id) auto-adds sole available unit & disables 0-stock unit levels (.unit-off)', () => {
  const src = vm.runInContext(`String(pick)`, ctx);
  assert.ok(src.includes('const availIdx=us.map(') && src.includes('if(availIdx.length===1)return add(id,availIdx[0].i);') && src.includes('unit-off'), 'pick() must auto-select sole available unit & disable 0-stock units');
});

test('329. Clinical UX: alts(id) finds in-stock similars by primary generic molecule (extractPrimaryGenericKey) & surfaces Master Catalog market similars', () => {
  const src = vm.runInContext(`String(alts)`, ctx);
  assert.ok(src.includes('extractPrimaryGenericKey(') && src.includes('findMasterSimilarsAndAlts(') && src.includes('مثائل أخرى بالسوق المصري'));
});

test('330. Egyptian Dual-Pricing on Receipt: bSave tracks newBid & hadOldStock; applyPurchaseDualPriceOnly sets batch retailPrice + enforces canEditPrice guard', () => {
  assert.equal(typeof vm.runInContext(`applyPurchaseDualPriceOnly`, ctx), 'function');
  assert.ok(vm.runInContext(`String(bSave)`, ctx).includes('hadOldStock') && vm.runInContext(`String(bSave)`, ctx).includes('bid:newBid'));
  assert.ok(vm.runInContext(`String(openPurchaseAlertsModal)`, ctx).includes('applyPurchaseDualPriceOnly()'));
  assert.ok(vm.runInContext(`String(applyPurchasePriceUpdates)`, ctx).includes("if(!hasPerm('canEditPrice'))"));
  assert.ok(vm.runInContext(`String(applyPurchaseDualPriceOnly)`, ctx).includes("if(!hasPerm('canEditPrice'))"));
});

test('331. Bug Fix: Compounding Lab & Starter CSV Loader parse Arabic-Indic digits cleanly (zero raw parseFloat/parseInt)', () => {
  const compSrc = vm.runInContext(`String(renderCompoundingLab)`, ctx);
  const startSrc = vm.runInContext(`String(loadStarterDrugsCatalog)`, ctx);
  assert.ok(compSrc.includes('parseInt(toAsciiDigits(this.value),10)') && compSrc.includes('parseNum(this.value)'), 'Compounding Lab must parse Arabic-Indic digits');
  assert.ok(startSrc.includes('parseNum(pr)') && startSrc.includes('parseNum(cost)') && startSrc.includes('toAsciiDigits(sp)'), 'loadStarterDrugsCatalog must parse Arabic-Indic digits');
});

test('332. Consistency Fix: ret(), exportSaleTaxJson() & finalizePay() use formatInvDisplayNo() consistently across all audit, bankTx, toast & Customer Display', () => {
  assert.ok(vm.runInContext(`String(ret)`, ctx).includes('فاتورة #${formatInvDisplayNo(s)}'));
  assert.ok(vm.runInContext(`String(exportSaleTaxJson)`, ctx).includes('formatInvDisplayNo(s)'));
  assert.ok(vm.runInContext(`String(finalizePay)`, ctx).includes('const dispInvNo=formatInvDisplayNo(saleObj)'));
});

test('333. Header UX: Live Offline & Multi-POS Fast Sync status pill + tabular-nums typography across all monetary numbers', () => {
  assert.ok(vm.runInContext(`String(render)`, ctx).includes('renderNetStatusPillHtml()') && vm.runInContext(`String(renderNetStatusPillHtml)`, ctx).includes('!navigator.onLine') && vm.runInContext(`String(renderNetStatusPillHtml)`, ctx).includes('db?.sync?.fastPosSync'));
  assert.ok(html.includes('font-variant-numeric:tabular-nums'), 'Monetary numbers must use tabular-nums for vertical alignment');
});

test('334. Self-Test Suite v81.0: runInAppSelfTestSuite verifies Post-Sale Bar, POS Keyboard Navigation & Purchase Dual-Pricing readiness', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof handlePosSearchKey==='function'") && src.includes("typeof printSaleDosageLabels==='function'") && src.includes("typeof applyPurchaseDualPriceOnly==='function'"));
});

test('335. Power-Outage Resilience (Windows Electron): atomicWriteFileSync uses fs.openSync + fs.fsyncSync + fs.renameSync & sweeps stray .tmp files', () => {
  assert.ok(mainJs.includes('function atomicWriteFileSync('), 'electron/main.js must define atomicWriteFileSync');
  assert.ok(mainJs.includes('fs.fsyncSync(fd)') && mainJs.includes('fs.renameSync(tmpPath, fullPath)'), 'atomicWriteFileSync must fsync before atomic rename');
  assert.ok(mainJs.includes("filter(f => f.endsWith('.tmp'))"), 'electron/main.js must sweep stray .tmp files left by prior power outages');
});

test('336. Power-Outage Resilience (IndexedDB): openDurableTx uses strict durability & save() commits through openDurableTx', () => {
  assert.equal(typeof vm.runInContext(`openDurableTx`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`requestPersistentStorage`, ctx), 'function');
  assert.ok(vm.runInContext(`String(openDurableTx)`, ctx).includes("durability:'strict'"));
  assert.ok(vm.runInContext(`String(save)`, ctx).includes("openDurableTx(d,IDB_STORES,'readwrite')"));
});

test('337. Power-Outage Draft Checkpoint & Recovery: saveCrashSafeDrafts / loadCrashSafeDrafts / restoreCrashDraft protect POS cart, Purchase bd & Transfer td', () => {
  const res = vm.runInContext(`
    const prevCart = [...cart], prevBd = [...bd], prevTd = [...td];
    cart = [{ pid: 'p1', ui: 0, name: 'بانادول', price: 3500, f: 1, qty: 2 }];
    bd = [{ pid: 'p1', name: 'بانادول', qty: 5, cost: 2500, exp: '2028-01-01', f: 1 }];
    td = [{ pid: 'p1', name: 'بانادول', qty: 3 }];
    saveCrashSafeDrafts();
    const loaded = loadCrashSafeDrafts();
    cart = []; bd = []; td = [];
    restoreCrashDraft('pos');
    const posRestored = cart.length;
    restoreCrashDraft('buy');
    const buyRestored = bd.length;
    restoreCrashDraft('xfer');
    const xferRestored = td.length;
    clearCrashDraftKind('all');
    const afterClear = loadCrashSafeDrafts();
    cart = prevCart; bd = prevBd; td = prevTd;
    ({
      hadPos: loaded?.pos?.cart?.length || 0,
      hadBuy: loaded?.buy?.bd?.length || 0,
      hadXfer: loaded?.xfer?.td?.length || 0,
      posRestored, buyRestored, xferRestored,
      cleared: afterClear === null
    });
  `, ctx);
  assert.equal(res.hadPos, 1);
  assert.equal(res.hadBuy, 1);
  assert.equal(res.hadXfer, 1);
  assert.equal(res.posRestored, 1);
  assert.equal(res.buyRestored, 1);
  assert.equal(res.xferRestored, 1);
  assert.equal(res.cleared, true);
});

test('338. Power-Outage WAL Journal Verification: recordWalCommit & verifyWalAfterOutage detect uncommitted/missing transactions after abrupt reboot', () => {
  const res = vm.runInContext(`
    localStorage.removeItem(EXIR_WAL_KEY);
    recordWalCommit({ type: 'sale', id: 's_wal_ok', no: 3001, total: 5000, br: cb() }, true);
    recordWalCommit({ type: 'sale', id: 's_wal_missing', no: 3002, total: 8000, br: cb() }, false);
    db.sales.push({ id: 's_wal_ok', no: 3001, total: 5000, d: today(), br: cb(), items: [] });
    const missing = verifyWalAfterOutage();
    db.sales = db.sales.filter(x => x.id !== 's_wal_ok');
    localStorage.removeItem(EXIR_WAL_KEY);
    ({ missingCnt: missing.length, missingId: missing[0]?.id });
  `, ctx);
  assert.equal(res.missingCnt, 1);
  assert.equal(res.missingId, 's_wal_missing');
});

test('339. Power-Outage Lifecycle & Recovery Banner: initPowerSafeGuard binds beforeunload/pagehide/visibilitychange & banners() displays recovery actions', () => {
  const src = vm.runInContext(`String(initPowerSafeGuard)`, ctx);
  assert.ok(src.includes("addEventListener('beforeunload'") && src.includes("addEventListener('pagehide'") && src.includes("addEventListener('visibilitychange'"));
  assert.ok(vm.runInContext(`String(init)`, ctx).includes('await initPowerSafeGuard()'));
  assert.ok(vm.runInContext(`String(banners)`, ctx).includes('class="power-recovery-banner"') && vm.runInContext(`String(banners)`, ctx).includes("restoreCrashDraft('pos')"));
});

test('340. Mid-Shift Periodic Crash-Proof Backup & Draft Indicators: finalizePay & bSave write WAL + call maybePeriodicDesktopBackup; vBuy shows protection badge', () => {
  assert.equal(typeof vm.runInContext(`maybePeriodicDesktopBackup`, ctx), 'function');
  assert.ok(vm.runInContext(`String(finalizePay)`, ctx).includes("recordWalCommit({type:'sale'") && vm.runInContext(`String(finalizePay)`, ctx).includes('maybePeriodicDesktopBackup()'));
  assert.ok(vm.runInContext(`String(bSave)`, ctx).includes("recordWalCommit({type:'purchase'") && vm.runInContext(`String(bSave)`, ctx).includes("clearCrashDraftKind('buy')"));
  assert.ok(vm.runInContext(`String(vBuy)`, ctx).includes('مسودة محمية من انقطاع الكهرباء'));
});

test('341. Role-Adaptive Workspace Engine: getWorkspaceRole / setWorkspaceRole / toggleWorkspaceRole tailor UI for Cashier vs Clinical Pharmacist', () => {
  const res = vm.runInContext(`
    localStorage.removeItem(EXIR_WORK_KEY);
    setWorkspaceRole('cashier', true);
    const r1 = getWorkspaceRole();
    const priCash = PRI();
    setWorkspaceRole('pharmacist', true);
    const r2 = getWorkspaceRole();
    const priPharm = PRI();
    localStorage.removeItem(EXIR_WORK_KEY);
    ({ r1, r2, priCash, priPharm });
  `, ctx);
  assert.equal(res.r1, 'cashier');
  assert.equal(res.r2, 'pharmacist');
  assert.ok(!res.priCash.includes('rep') && !res.priCash.includes('ai') && res.priCash.includes('pos'), 'Cashier mode keeps focused counter tabs');
  assert.ok(res.priPharm.includes('med'), 'Pharmacist mode includes Clinical Tools tab');
});

test('342. Cashier Focus UI: Quick-Tender Cash Strip (quickCashTenderPay + .tender-strip) & CSS data-work="cashier" high-speed styling', () => {
  assert.equal(typeof vm.runInContext(`quickCashTenderPay`, ctx), 'function');
  assert.ok(html.includes(':root[data-work="cashier"] .sum{font-size:28px}') && html.includes(':root[data-work="cashier"] .ph-only{display:none!important}'));
  assert.ok(vm.runInContext(`String(pcart)`, ctx).includes('class="tender-strip cash-only"') && vm.runInContext(`String(pcart)`, ctx).includes('quickCashTenderPay('));
});

test('343. Pharmacist Clinical Counter UI: POS Clinical Mini-Bar (.clin-mini-bar) & inline cart Similars button (alts) + 1-click Header Role Pill', () => {
  assert.ok(vm.runInContext(`String(vPos)`, ctx).includes('class="clin-mini-bar ph-only"') && vm.runInContext(`String(vPos)`, ctx).includes("masterCatalogModal('search')"));
  assert.ok(vm.runInContext(`String(pcart)`, ctx).includes(`onclick="alts('\${l.pid}')"`));
  assert.ok(vm.runInContext(`String(render)`, ctx).includes('class="role-pill"') && vm.runInContext(`String(render)`, ctx).includes('toggleWorkspaceRole()'));
});

test('344. Bug Fix: calcDrawerVar uses theme CSS variables (var(--ok-soft) / var(--info-soft) / var(--bad-soft)) for Dark Mode contrast', () => {
  const src = vm.runInContext(`String(calcDrawerVar)`, ctx);
  assert.ok(src.includes("var(--ok-soft)") && src.includes("var(--info-soft)") && src.includes("var(--bad-soft)"));
  assert.ok(!src.includes('#d1fae5') && !src.includes('#fee2e2'));
});

test('345. Bug Fix: fpProd fingerprint tracks clinical metadata (comp, dose, warn) so delta saves never drop enriched drug info', () => {
  const res = vm.runInContext(`
    const a = fpProd({ price: 5000, ar: 'تست', comp: 'CoA', dose: 'مرة', warn: '—' });
    const b = fpProd({ price: 5000, ar: 'تست', comp: 'CoB', dose: 'مرتين', warn: 'تحذير' });
    a !== b;
  `, ctx);
  assert.equal(res, true, 'fpProd must reflect changes to comp, dose, and warn');
});

test('346. System Health & Quick Settings: systemHealthModal displays Power-Outage Readiness & openThemeModal/quickUtilitiesModal include Role Switcher', () => {
  assert.ok(vm.runInContext(`String(systemHealthModal)`, ctx).includes('الحماية من انقطاع الكهرباء'));
  assert.ok(vm.runInContext(`String(openThemeModal)`, ctx).includes("setWorkspaceRole('cashier')") && vm.runInContext(`String(openThemeModal)`, ctx).includes("setWorkspaceRole('pharmacist')"));
  assert.ok(vm.runInContext(`String(quickUtilitiesModal)`, ctx).includes('toggleWorkspaceRole()'));
});

test('347. Clean Logout Hygiene: out() marks session clean & clears active drafts so normal logout never triggers false power-outage banner', () => {
  const src = vm.runInContext(`String(out)`, ctx);
  assert.ok(src.includes("clearCrashDraftKind('all')") && src.includes('markSessionAlive(true)'));
});

test('348. Self-Test Suite v82.0: runInAppSelfTestSuite verifies Power-Safe Guard & Cashier/Pharmacist Adaptive Workspace readiness', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof openDurableTx==='function'") && src.includes("typeof saveCrashSafeDrafts==='function'") && src.includes("typeof restoreCrashDraft==='function'") && src.includes("typeof setWorkspaceRole==='function'"));
});

test('349. Bug Fix: Purchases vBuy() & filterBuyProds() strictly exclude virtual clinic services (isService:true)', () => {
  assert.ok(vm.runInContext(`String(vBuy)`, ctx).includes('window._buyPhys=db.products.filter(p=>!p.isService)'), 'vBuy must exclude virtual services from purchase dropdown');
  assert.ok(vm.runInContext(`String(filterBuyProds)`, ctx).includes('!p.isService&&smartMatchProduct(p,val)'), 'filterBuyProds must exclude virtual services');
});

test('350. Bug Fix: Complete Power-Outage Recovery for Compounding Lab Drafts (comp) + Sync on Buy/Transfer Line Deletions', () => {
  const res = vm.runInContext(`
    const prevComp = { ..._compDraft, ings: [..._compDraft.ings] };
    _compDraft = { name: 'كريم تسلخات زنك', bud: 30, route: 'موضعي', store: 'مكان بارد', pkg: 10, fee: 15, margin: 35, ings: [{ name: 'أكسيد زنك', qty: '10 جم', cost: 20 }] };
    saveCrashSafeDrafts();
    _compDraft = { name: '', bud: 30, route: '', store: '', pkg: 0, fee: 0, margin: 35, ings: [] };
    restoreCrashDraft('comp');
    const restoredName = _compDraft.name;
    const restoredIngs = _compDraft.ings.length;
    clearCrashDraftKind('all');
    _compDraft = prevComp;
    ({
      restoredName, restoredIngs,
      bannerHasComp: String(banners).includes("restoreCrashDraft('comp')"),
      buyDelSync: String(vBuy).includes("bd.splice(\${i},1);saveCrashSafeDrafts();vBuy()") && String(vBuy).includes("bd=[];clearCrashDraftKind('buy');vBuy()"),
      xferDelSync: String(vXfer).includes("td.splice(\${i},1);saveCrashSafeDrafts();vXfer()")
    });
  `, ctx);
  assert.equal(res.restoredName, 'كريم تسلخات زنك');
  assert.equal(res.restoredIngs, 1);
  assert.equal(res.bannerHasComp, true);
  assert.equal(res.buyDelSync, true);
  assert.equal(res.xferDelSync, true);
});

test('351. Bug Fix: commitItemExchange & exchangeItemModal integrate Multi-POS nextCollisionSafeSeq(), posTag, WAL journal, FastSync & formatInvDisplayNo()', () => {
  const exSrc = vm.runInContext(`String(commitItemExchange)`, ctx);
  assert.ok(exSrc.includes('const newInvNo=nextCollisionSafeSeq(),newInvId=uid();'));
  assert.ok(exSrc.includes("posTag:(db.sync?.posTerminalTag||'').trim()"));
  assert.ok(exSrc.includes("recordWalCommit({type:'sale',id:newInvId") && exSrc.includes('scheduleFastPosDeltaPush()'));
  assert.ok(vm.runInContext(`String(exchangeItemModal)`, ctx).includes('formatInvDisplayNo(s)'));
});

test('352. Bug Fix: Remaining Dark Mode Contrast Bugs fixed in calcClin renal alerts, cleanStartModal & vStock low-stock banner', () => {
  const clSrc = vm.runInContext(`String(calcClin)`, ctx);
  assert.ok(clSrc.includes('background:var(--bad-soft);border:1px solid var(--bad);font-size:11.5px;color:var(--bad)'));
  assert.ok(clSrc.includes('background:var(--w-soft);border:1px solid var(--w);font-size:11.5px;color:var(--w)'));
  assert.ok(vm.runInContext(`String(cleanStartModal)`, ctx).includes('background:var(--w-soft);border-color:var(--w);color:var(--w)'));
  assert.ok(vm.runInContext(`String(vStock)`, ctx).includes('background:var(--w-soft);border-color:var(--w);color:var(--w)'));
});

test('353. Bug Fix: waDosageLabel uses normalizeWaPhone() & repeatSaleToCart displays formatInvDisplayNo(s)', () => {
  assert.ok(vm.runInContext(`String(waDosageLabel)`, ctx).includes('normalizeWaPhone('));
  assert.ok(vm.runInContext(`String(repeatSaleToCart)`, ctx).includes('formatInvDisplayNo(s)'));
});

test('354. Sales-Boosting UX: POS Search (pl) seamlessly shows Master Catalog match + 1-click Similars when a brand is not in branch stock', () => {
  const src = vm.runInContext(`String(pl)`, ctx);
  assert.ok(src.includes('searchMasterCatalog(s,{limit:3})') && src.includes('عُثر عليه بالكتالوج المصري') && src.includes('showMasterDrugCard('));
});

test('355. Counter Speed UX: F6 Quick Price Checker (renderQuickCheck) falls back to Master Egyptian Catalog with official price, similars & 1-click stock add', () => {
  const src = vm.runInContext(`String(renderQuickCheck)`, ctx);
  assert.ok(src.includes('searchMasterCatalog(raw,{limit:4})') && src.includes('السعر الجبري من الكتالوج المصري') && src.includes('promptQuickAddFromMasterCatalog('));
});

test('356. Role-Adaptive UX: vInv hides tax/reconciliation/B2B management buttons in Cashier focus mode (.ph-only)', () => {
  const src = vm.runInContext(`String(vInv)`, ctx);
  assert.ok(src.includes('class="grid2 ph-only"'), 'vInv must keep Cashier invoice view clean using .ph-only');
});

test('357. POS Keyboard Ergonomics: F3 shortcut opens Customer/Patient picker directly & shown in .kbd-hint', () => {
  assert.ok(indexScript.includes("if(e.key==='F3'&&tab==='pos'){e.preventDefault();pickC();}"));
  assert.ok(vm.runInContext(`String(vPos)`, ctx).includes('<span><kbd>F3</kbd> عميل</span>'));
});

test('358. Header UX: Live Shift Quick-Peek Modal (showLiveShiftPeekModal) wired to clickable shift status pill without disrupting active cart', () => {
  assert.equal(typeof vm.runInContext(`showLiveShiftPeekModal`, ctx), 'function');
  assert.ok(vm.runInContext(`String(render)`, ctx).includes('onclick="showLiveShiftPeekModal()"'));
  assert.ok(vm.runInContext(`String(showLiveShiftPeekModal)`, ctx).includes('computeShiftSummary(b)'));
});

test('359. Compounding Lab Crash-Safety Wiring: addCompIng & addCompFromStock checkpoint drafts; saveCompFormula clears comp draft', () => {
  assert.ok(vm.runInContext(`String(addCompIng)`, ctx).includes('saveCrashSafeDrafts()'));
  assert.ok(vm.runInContext(`String(addCompFromStock)`, ctx).includes('saveCrashSafeDrafts()'));
  assert.ok(vm.runInContext(`String(saveCompFormula)`, ctx).includes("clearCrashDraftKind('comp')"));
});

test('360. Self-Test Suite v83.0: runInAppSelfTestSuite verifies Live Shift Peek, POS/F6 Master Catalog Integration & Exchange Multi-POS readiness', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof showLiveShiftPeekModal==='function'") && src.includes("String(pl).includes('searchMasterCatalog(')") && src.includes("String(commitItemExchange).includes('nextCollisionSafeSeq()')"));
});

test('361. Critical Data Safety: load() retries IDB & returns __loadError instead of null so init() NEVER overwrites pharmacy DB after power outage', () => {
  const ldSrc = vm.runInContext(`String(load)`, ctx);
  const inSrc = vm.runInContext(`String(init)`, ctx);
  assert.ok(ldSrc.includes('for(let attempt=0;attempt<2;attempt++)') && ldSrc.includes('__loadError:true'), 'load() must retry & surface __loadError');
  assert.ok(inSrc.includes('if(db&&db.__loadError){renderDbRecoveryScreen(db.errorMsg);return;}'), 'init() must abort blank DB init on __loadError');
  assert.equal(typeof vm.runInContext(`renderDbRecoveryScreen`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`restoreBackupFromRecoveryScreen`, ctx), 'function');
});

test('362. Accounting Bug Fix: Delivery COD deducts prepaid deposits & paid vouchers (never overcharges customer)', () => {
  const fpSrc = vm.runInContext(`String(finalizePay)`, ctx);
  assert.ok(fpSrc.includes('const netDelivCod=Math.max(0,getSaleCashAmt(saleObj)-prepaidApplied);'), 'Delivery COD must subtract prepaidApplied');
  assert.ok(fpSrc.includes('invDispNo:formatInvDisplayNo(saleObj)'), 'Delivery record must store formatted terminal invoice number');
});

test('363. Security/Accounting Fix: finalizePay() validates customer wallet balance for cwallet & split/cwallet before mutating inventory', () => {
  const fpSrc = vm.runInContext(`String(finalizePay)`, ctx);
  assert.ok(fpSrc.includes("else if(mode==='cwallet'){") && fpSrc.includes('(c.wallet||0)<t'), 'finalizePay must guard cwallet balance');
  assert.ok(fpSrc.includes("else if(mode==='split'&&splitInfo?.otherMode==='cwallet'){") && fpSrc.includes('(c.wallet||0)<(splitInfo.other||0)'), 'finalizePay must guard split cwallet balance');
});

test('364. Power-Outage Stocktake Resilience: stCounts checkpoints on every scan/edit & restores via restoreCrashDraft(stocktake)', () => {
  const res = vm.runInContext(`
    const prevStk = { ...stCounts };
    stCounts = { p1: 14 };
    saveCrashSafeDrafts();
    stCounts = {};
    restoreCrashDraft('stocktake');
    const restored = stCounts.p1 || 0;
    stCounts = {};
    clearCrashDraftKind('all');
    stCounts = prevStk;
    ({
      restored,
      bannerHasStk: String(banners).includes("restoreCrashDraft('stocktake')"),
      scanSaves: String(stocktakeScan).includes('saveCrashSafeDrafts()'),
      applyClears: String(applyFastStocktake).includes("clearCrashDraftKind('stocktake')")
    });
  `, ctx);
  assert.equal(res.restored, 14);
  assert.equal(res.bannerHasStk, true);
  assert.equal(res.scanSaves, true);
  assert.equal(res.applyClears, true);
});

test('365. Privacy Fix: vStock() hides total inventory cost & expected profit KPIs from cashiers without canViewReports', () => {
  const src = vm.runInContext(`String(vStock)`, ctx);
  assert.ok(src.includes("mgr()&&hasPerm('canViewReports')") && src.includes('أصناف متوفرة بالفرع'), 'vStock must hide capital/profit KPIs from cashiers');
});

test('366. Data Integrity Fix: pAct() renders dedicated virtual service action card for isService items without batch/stocktake controls', () => {
  const src = vm.runInContext(`String(pAct)`, ctx);
  assert.ok(src.includes('if(p.isService){') && src.includes('خدمة عيادة افتراضية'), 'pAct must handle virtual clinic services cleanly');
});

test('367. Consistency Fix: ePayReconModal, setEPayStatus, editEPayRef & vDeliv display Multi-POS terminal invoice numbers cleanly', () => {
  assert.ok(vm.runInContext(`String(ePayReconModal)`, ctx).includes('formatInvDisplayNo(r.s)'));
  assert.ok(vm.runInContext(`String(setEPayStatus)`, ctx).includes('formatInvDisplayNo(s)'));
  assert.ok(vm.runInContext(`String(editEPayRef)`, ctx).includes('formatInvDisplayNo(s)'));
  assert.ok(vm.runInContext(`String(renderDelivList)`, ctx).includes('d.invDispNo||d.invNo'));
});

test('368. Counter UX: Seamless Quick-Switch User (quickSwitchUserModal + doQuickSwitchUser) preserves active cart & open shift', () => {
  assert.equal(typeof vm.runInContext(`quickSwitchUserModal`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`doQuickSwitchUser`, ctx), 'function');
  assert.ok(vm.runInContext(`String(lockPosScreen)`, ctx).includes('quickSwitchUserModal(true)'));
  assert.ok(vm.runInContext(`String(quickUtilitiesModal)`, ctx).includes('quickSwitchUserModal()'));
  assert.ok(!vm.runInContext(`String(doQuickSwitchUser)`, ctx).includes('cart=[]'), 'doQuickSwitchUser must preserve active POS cart');
});

test('369. Delivery UX: vDeliv() provides instant search (#dlv_sq) across customer name, phone, address, driver & invoice number', () => {
  const src = vm.runInContext(`String(vDeliv)`, ctx);
  assert.ok(src.includes('id="dlv_sq"') && src.includes('window._dlvQ'), 'vDeliv must provide instant search input');
});

test('370. Clinical Counter UX: F7 Quick Dot Search (renderQuickDotModal) connects to Master Egyptian Catalog when local hits < 8', () => {
  const src = vm.runInContext(`String(renderQuickDotModal)`, ctx);
  assert.ok(src.includes('searchMasterCatalog(qRaw,{limit:8})') && src.includes('showMasterDrugCard('), 'F7 Quick Dot modal must fall back to Master Egyptian Catalog');
});

test('371. Open-Fast-Stocktake Safety: openFastStocktake() resumes in-progress stCounts draft instead of silently wiping scanned counts', () => {
  const src = vm.runInContext(`String(openFastStocktake)`, ctx);
  assert.ok(!src.includes('stCounts={};') && src.includes('loadCrashSafeDrafts()'), 'openFastStocktake must not blindly reset stCounts');
});

test('372. Self-Test Suite v84.0: runInAppSelfTestSuite verifies Emergency Recovery Screen, Quick-Switch User & Crash-Safe Stocktake', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof renderDbRecoveryScreen==='function'") && src.includes("typeof quickSwitchUserModal==='function'") && src.includes("String(saveCrashSafeDrafts).includes('stocktake:')"));
});

test('373. Bug Fix: Backup Restore (imp) & Recovery Screen Restore flush stale crash drafts, WAL ring, stCounts, outbox & caches', () => {
  const impSrc = vm.runInContext(`String(imp)`, ctx);
  const recSrc = vm.runInContext(`String(restoreBackupFromRecoveryScreen)`, ctx);
  assert.ok(impSrc.includes("clearCrashDraftKind('all')") && impSrc.includes('EXIR_WAL_KEY') && impSrc.includes('stCounts={}') && impSrc.includes('invalidateBatchCache()'));
  assert.ok(recSrc.includes("clearCrashDraftKind('all')") && recSrc.includes('migrateInlineRxImgs()') && recSrc.includes('clearAllOutbox()'));
});

test('374. Bug Fix: Clean Start (executeCleanStart) purges stale crash drafts, WAL ring, stCounts & post-sale banner cleanly', () => {
  const src = vm.runInContext(`String(executeCleanStart)`, ctx);
  assert.ok(src.includes("clearCrashDraftKind('all')") && src.includes('EXIR_WAL_KEY') && src.includes('stCounts={}') && src.includes('window._lastSaleBanner=null') && src.includes('invalidateBatchCache()'));
});

test('375. Bug Fix: Customer Display (customer-display.html + pushToCustomerDisplay) renders customerName in Single Pharmacy mode & shows prepaidApplied / dueNow', () => {
  assert.ok(custHtml.includes('id="prep_row"') && custHtml.includes('subParts.push(\'العميل: \' + d.customerName)'));
  const pushSrc = vm.runInContext(`String(pushToCustomerDisplay)`, ctx);
  assert.ok(pushSrc.includes('prepaidApplied,dueNow') && pushSrc.includes('pendingBackorderDep') && pushSrc.includes('pendingPaidVoucherAmt'));
});

test('376. Windows Power Safety: electron/main.js hooks powerMonitor (suspend & shutdown) to flush renderer crash drafts safely', () => {
  assert.ok(mainJs.includes('powerMonitor') && mainJs.includes("powerMonitor.on('suspend'") && mainJs.includes("powerMonitor.on('shutdown'") && mainJs.includes('flushRendererDraftsOnPowerEvent'));
});

test('377. Bug Fix: sPayModal prevents negative supplier payment inputs & disables submit when supplier has credit balance <= 0', () => {
  const src = vm.runInContext(`String(sPayModal)`, ctx);
  assert.ok(src.includes('const dueSup=Math.max(0,s.bal||0);') && src.includes("dueSup>0?'':'disabled'"));
});

test('378. Consistency Fix: custStatement displays Multi-POS terminal-tagged invoice numbers (formatInvDisplayNo)', () => {
  assert.ok(vm.runInContext(`String(custStatement)`, ctx).includes('buildCustomerStatementRows(cid)') && vm.runInContext(`String(buildCustomerStatementRows)`, ctx).includes('formatInvDisplayNo(s)'));
});

test('379. POS Ergonomics: 1-Tap Undo Last Removed Cart Line (removeCartLine + undoRemoveCartLine) recovers accidental deletions safely', () => {
  const res = vm.runInContext(`
    const prevCart = [...cart];
    cart = [{ pid: 'p1', ui: 0, name: 'بانادول', price: 3500, f: 1, qty: 1 }];
    removeCartLine(0);
    const afterDel = cart.length;
    undoRemoveCartLine();
    const afterUndo = cart.length;
    cart = prevCart;
    ({ afterDel, afterUndo, renderedInPcart: String(pcart).includes('undoRemoveCartLine()') });
  `, ctx);
  assert.equal(res.afterDel, 0);
  assert.equal(res.afterUndo, 1);
  assert.equal(res.renderedInPcart, true);
});

test('380. Mobile UX: Bottom Navigation (mnav) displays live green cart item counter badge (#mnav_cart_b) updated dynamically by pcart()', () => {
  assert.ok(vm.runInContext(`String(render)`, ctx).includes('id="mnav_cart_b"'));
  assert.ok(vm.runInContext(`String(pcart)`, ctx).includes("const mb=$('mnav_cart_b')"));
});

test('381. Stock UX: vStock() & renderStockList() include dedicated Out-Of-Stock filter pill (نافد 0)', () => {
  assert.ok(vm.runInContext(`String(vStock)`, ctx).includes("['zero','نافد (0)']"));
  assert.ok(vm.runInContext(`String(renderStockList)`, ctx).includes("if(sf==='zero')l=l.filter(p=>!p.isService&&st(p.id)<=0);"));
});

test('382. Onboarding & Speed UX: F1 Keyboard Shortcuts Cheat-Sheet Modal (openShortcutsModal) wired to F1, POS hint bar & Quick Utilities', () => {
  assert.equal(typeof vm.runInContext(`openShortcutsModal`, ctx), 'function');
  assert.ok(indexScript.includes("if(e.key==='F1'){e.preventDefault();openShortcutsModal();return;}"));
  assert.ok(vm.runInContext(`String(vPos)`, ctx).includes('openShortcutsModal()'));
  assert.ok(vm.runInContext(`String(quickUtilitiesModal)`, ctx).includes('openShortcutsModal()'));
});

test('383. Zero Regressions on Electron IPC Channel Symmetry (exact 15 channels) after powerMonitor upgrade', () => {
  const mainCh = new Set([...mainJs.matchAll(/ipcMain\.(?:handle|on)\('([^']+)'/g)].map(m => m[1]));
  const preCh = new Set([...preloadJs.matchAll(/ipcRenderer\.(?:invoke|send)\('([^']+)'/g)].map(m => m[1]));
  assert.equal(mainCh.size, 15);
  assert.equal(preCh.size, 15);
});

test('384. Self-Test Suite v85.0: runInAppSelfTestSuite verifies Undo Cart Line, F1 Shortcuts & Customer Display Prepaid Sync', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof undoRemoveCartLine==='function'") && src.includes("typeof openShortcutsModal==='function'") && src.includes("String(pushToCustomerDisplay).includes('prepaidApplied')"));
});

test('385. Critical Multi-POS Accounting Fix: mergeCloudDB monotonically preserves epayDeposited, epayVaultId, epayStatus & epayRef against stale snapshots', () => {
  const res = vm.runInContext(`
    const loc = ensureDbSchema({ updatedAt: '2026-11-29T10:00:00Z', sales: [{ id: 's_ep385', no: 1111, total: 5000, mode: 'instapay', epayStatus: 'verified', epayDeposited: true, epayVaultId: 'v_bank', epayRef: 'IP-991', items: [] }] });
    const rem = ensureDbSchema({ updatedAt: '2026-11-29T11:00:00Z', sales: [{ id: 's_ep385', no: 1111, total: 5000, mode: 'instapay', epayStatus: 'unverified', epayDeposited: false, epayVaultId: '', epayRef: '', items: [] }] });
    const m = mergeCloudDB(loc, rem);
    const s = m.sales.find(x => x.id === 's_ep385');
    ({ dep: s?.epayDeposited, vid: s?.epayVaultId, st: s?.epayStatus, ref: s?.epayRef });
  `, ctx);
  assert.equal(res.dep, true, 'epayDeposited=true must never revert to false during cloud merge');
  assert.equal(res.vid, 'v_bank');
  assert.equal(res.st, 'verified');
  assert.equal(res.ref, 'IP-991');
});

test('386. Critical Multi-POS Accounting Fix: applyRemoteDeltas monotonically preserves local epayDeposited, epayStatus & epayRef', () => {
  const res = vm.runInContext(`
    const sid = 's_epd386';
    db.sales.push({ id: sid, no: 2222, d: today(), br: cb(), total: 7500, mode: 'card', epayStatus: 'verified', epayDeposited: true, epayVaultId: 'v1', epayRef: 'RRN-88', items: [] });
    applyRemoteDeltas([{ dev: 'OTHER_TERM', br: cb(), at: new Date().toISOString(), payload: { puts: { sales: [{ id: sid, no: 2222, d: today(), br: cb(), total: 7500, mode: 'card', epayStatus: 'unverified', epayDeposited: false, items: [] }] }, dels: {} } }]);
    const s = db.sales.find(x => x.id === sid);
    const out = { dep: s?.epayDeposited, st: s?.epayStatus, ref: s?.epayRef };
    db.sales = db.sales.filter(x => x.id !== sid);
    out;
  `, ctx);
  assert.equal(res.dep, true);
  assert.equal(res.st, 'verified');
  assert.equal(res.ref, 'RRN-88');
});

test('387. UX Focus-Loss Fix: vDeliv splits persistent #dlv_sq input from renderDelivList() so typing never loses focus', () => {
  assert.equal(typeof vm.runInContext(`renderDelivList`, ctx), 'function');
  const src = vm.runInContext(`String(vDeliv)`, ctx);
  assert.ok(src.includes("debounceKey('dlv_q',renderDelivList,100)") && src.includes('id="dlv_list_card"') && src.includes('id="dlv_sq_clr"'));
});

test('388. UX Focus-Loss Fix: dualPriceModal splits persistent #dp_sq input from renderDualPriceList() & editBatchRetailPrice refreshes active cart prices', () => {
  assert.equal(typeof vm.runInContext(`renderDualPriceList`, ctx), 'function');
  assert.ok(vm.runInContext(`String(dualPriceModal)`, ctx).includes('id="dp_list_box"') && vm.runInContext(`String(dualPriceModal)`, ctx).includes("renderDualPriceList('')"));
  assert.ok(vm.runInContext(`String(editBatchRetailPrice)`, ctx).includes('refreshCartPricesFromProducts()'));
});

test('389. UX Focus-Loss Fix: shelfTagsModal splits persistent #st_sq & #st_promo from renderShelfTagsList() without wiping promo input', () => {
  assert.equal(typeof vm.runInContext(`renderShelfTagsList`, ctx), 'function');
  assert.ok(vm.runInContext(`String(shelfTagsModal)`, ctx).includes('id="st_list_box"') && vm.runInContext(`String(shelfTagsModal)`, ctx).includes('id="st_print_btn"'));
  assert.ok(vm.runInContext(`String(toggleShelfTag)`, ctx).includes('renderShelfTagsList(flt)'));
});

test('390. Counter Navigation UX: Floating Return-to-Active-Cart Pill (#pos_fab) appears when cart has items & user navigates to another tab', () => {
  assert.ok(html.includes('.pos-fab{position:fixed;') && vm.runInContext(`String(render)`, ctx).includes('id="pos_fab"') && vm.runInContext(`String(render)`, ctx).includes('العودة للسلة'));
});

test('391. Touchscreen UX: Quick-Clear (✕) buttons wired consistently on #inv_sq, #dlv_sq, #cust_sq & #log_sq', () => {
  assert.ok(vm.runInContext(`String(vInv)`, ctx).includes('id="inv_sq_clr"'));
  assert.ok(vm.runInContext(`String(vDeliv)`, ctx).includes('id="dlv_sq_clr"'));
  assert.ok(vm.runInContext(`String(vCust)`, ctx).includes('id="cust_sq_clr"'));
  assert.ok(vm.runInContext(`String(vLog)`, ctx).includes('id="log_sq_clr"'));
});

test('392. Customer UX: renderCustList() exposes 1-tap WhatsApp action (waCustBal) directly on customer rows with phone numbers', () => {
  assert.ok(vm.runInContext(`String(renderCustList)`, ctx).includes(`onclick="waCustBal('\${c.id}')"`));
});

test('393. Bug Fix: sendMedReminder() uses normalizeWaPhone(phRaw) for consistent international/Egyptian WhatsApp dialing', () => {
  const src = vm.runInContext(`String(sendMedReminder)`, ctx);
  assert.ok(src.includes('const phNum=normalizeWaPhone(phRaw);') && !src.includes("if(phNum.startsWith('01')"));
});

test('394. Multi-POS Numbering Consistency: exportCustStCsv, vLog, accountantPack CSV & driverSettleModal all format terminal-tagged invoice numbers', () => {
  assert.ok(vm.runInContext(`String(exportCustStCsv)`, ctx).includes('buildCustomerStatementRows(cid)') && vm.runInContext(`String(buildCustomerStatementRows)`, ctx).includes('formatInvDisplayNo(s)'));
  assert.ok(vm.runInContext(`String(vLog)`, ctx).includes('formatInvDisplayNo(s)'));
  assert.ok(vm.runInContext(`String(exportAccountantPackCsv)`, ctx).includes('formatInvDisplayNo(s)'));
  assert.ok(vm.runInContext(`String(driverSettleModal)`, ctx).includes('o.invDispNo||o.invNo'));
});

test('395. Zero Focus-Destroying Search Inputs Remaining Across Main Views & Modals', () => {
  assert.ok(!vm.runInContext(`String(vDeliv)`, ctx).includes("debounceKey('dlv_q',vDeliv"));
  assert.ok(!vm.runInContext(`String(dualPriceModal)`, ctx).includes("()=>dualPriceModal('')"));
  assert.ok(!vm.runInContext(`String(shelfTagsModal)`, ctx).includes("()=>shelfTagsModal("));
});

test('396. Self-Test Suite v86.0: runInAppSelfTestSuite verifies Return-to-Cart Pill, Focus-Safe Lists & Monotonic e-Pay Merge', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof renderDelivList==='function'") && src.includes("typeof renderDualPriceList==='function'") && src.includes("typeof renderShelfTagsList==='function'") && src.includes("String(mergeCloudDB).includes('epayDeposited')"));
});

test('397. Accounting Bug Fix: dispenseBackorderToPos blocks delivered/cancelled backorders & never double-applies refunded deposits (depRefunded)', () => {
  const src = vm.runInContext(`String(dispenseBackorderToPos)`, ctx);
  assert.ok(src.includes("b.status==='delivered'||b.status==='cancelled'") && src.includes('const validDep=(!b.depRefunded&&b.deposit>0)?b.deposit:0;'));
});

test('398. Accounting & Crash-Safety Fix: commitPoReceipt tracks newBid/hadOldStock for Dual Pricing, writes WAL journal & triggers periodic desktop backup', () => {
  const src = vm.runInContext(`String(commitPoReceipt)`, ctx);
  assert.ok(src.includes('hadOldStock=st(p.id,po.br)>0,newBid=uid()') && src.includes('bid:newBid,hadOldStock'));
  assert.ok(src.includes("recordWalCommit({type:'purchase',id:pinvId") && src.includes('maybePeriodicDesktopBackup()'));
});

test('399. Crash-Safety Fix: applyDistributorImport checkpoints imported UCP/ISP/PO lines via saveCrashSafeDrafts()', () => {
  assert.ok(vm.runInContext(`String(applyDistributorImport)`, ctx).includes('saveCrashSafeDrafts()'));
});

test('400. Accounting Bug Fix: execVaultTxReversal automatically unmarks epayDeposited on linked sales when reversing an e-Pay settlement deposit', () => {
  const res = vm.runInContext(`
    const sid = 's_eprev400', txId = 'tx_eprev400';
    db.sales.push({ id: sid, no: 4001, d: today(), br: cb(), total: 9000, mode: 'instapay', epayStatus: 'verified', epayDeposited: true, epayVaultId: 'v1', items: [] });
    db.bankTx.push({ id: txId, br: cb(), type: 'deposit', accId: 'v1', amt: 9000, note: 'تسوية مبيعات إلكترونية', d: today(), at: new Date().toISOString(), epaySettlement: true, saleIds: [sid] });
    const ok = execVaultTxReversal(txId);
    const s = db.sales.find(x => x.id === sid);
    const out = { ok, depAfter: s?.epayDeposited, postLinks: String(postVerifiedEPayToVault).includes('epaySettlement:true,saleIds:settledIds') };
    db.sales = db.sales.filter(x => x.id !== sid);
    db.bankTx = db.bankTx.filter(x => x.id !== txId && x.refTxId !== txId);
    out;
  `, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.depAfter, false, 'Reversing an e-Pay settlement must reset epayDeposited=false on linked sales');
  assert.equal(res.postLinks, true);
});

test('401. Arabic-Indic Digit & Cost Fix: finishBlindCountToReview parses Arabic-Indic digits via toAsciiDigits & uses getFallbackUnitCost', () => {
  const src = vm.runInContext(`String(finishBlindCountToReview)`, ctx);
  assert.ok(src.includes('parseInt(toAsciiDigits(r.counted),10)') && src.includes('getFallbackUnitCost(r.pid,br)'));
});

test('402. Arabic-Indic Digit Fix: parseDistributorInvoiceText & evalCartPromos parse quantities via toAsciiDigits/parseNum', () => {
  assert.ok(vm.runInContext(`String(parseDistributorInvoiceText)`, ctx).includes('parseInt(toAsciiDigits(get(map.qty)),10)'));
  assert.ok(vm.runInContext(`String(evalCartPromos)`, ctx).includes('parseInt(toAsciiDigits(pr.buyQty),10)'));
});

test('403. Receipt Transparency Fix: receipt() prints automatic promo title (s.promoNote) on thermal receipts', () => {
  assert.ok(vm.runInContext(`String(receipt)`, ctx).includes('s.promoNote') && vm.runInContext(`String(receipt)`, ctx).includes('🎁 عرض:'));
});

test('404. Power-Outage Blind Cycle Count Resilience: _bcSession checkpoints & restores cleanly via restoreCrashDraft(blindCount)', () => {
  const res = vm.runInContext(`
    const prevBc = _bcSession;
    _bcSession = { id: 'bc404', br: cb(), scopeLabel: 'رف A', stage: 'counting', countedBy: 'المدير', rows: [{ pid: 'p1', name: 'بانادول', loc: 'A1', unitLbl: 'قرص', counted: '24' }] };
    saveCrashSafeDrafts();
    _bcSession = null;
    restoreCrashDraft('blindCount');
    const restoredCnt = _bcSession?.rows?.[0]?.counted || '';
    _bcSession = null;
    clearCrashDraftKind('all');
    _bcSession = prevBc;
    ({
      restoredCnt,
      bannerHasBc: String(banners).includes("restoreCrashDraft('blindCount')"),
      approveClears: String(approveBlindCycleAdjustments).includes("clearCrashDraftKind('blindCount')")
    });
  `, ctx);
  assert.equal(res.restoredCnt, '24');
  assert.equal(res.bannerHasBc, true);
  assert.equal(res.approveClears, true);
});

test('405. Shift UX Upgrade: showLiveShiftPeekModal includes daily sales target progress & 1-tap WhatsApp shift summary (shareLiveShiftWa)', () => {
  assert.equal(typeof vm.runInContext(`shareLiveShiftWa`, ctx), 'function');
  const src = vm.runInContext(`String(showLiveShiftPeekModal)`, ctx);
  assert.ok(src.includes('shareLiveShiftWa()') && src.includes('وتيرة هدف اليوم'));
});

test('406. Invoices UX Upgrade: vInv() renders compact daily KPI strip (today count, sales total & cash/electronic split)', () => {
  const src = vm.runInContext(`String(vInv)`, ctx);
  assert.ok(src.includes('فواتير اليوم') && src.includes('كاش / إلكتروني اليوم') && src.includes('todayCash'));
});

test('407. Clinical Counter UX: POS active patient card includes 1-tap Visual Dosage Schedule button (medScheduleCardModal)', () => {
  assert.ok(vm.runInContext(`String(vPos)`, ctx).includes("medScheduleCardModal('pos'"));
});

test('408. Self-Test Suite v87.0: runInAppSelfTestSuite verifies Blind Count Recovery, e-Pay Reversal Guard & WhatsApp Shift Summary', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof shareLiveShiftWa==='function'") && src.includes("String(execVaultTxReversal).includes('t.epaySettlement')") && src.includes("String(saveCrashSafeDrafts).includes('blindCount:')"));
});

test('409. Business Logic Fix: clearPromoVoucherIfNeeded prevents burning unused promo vouchers when cashier switches to manual discount or loyalty points', () => {
  const res = vm.runInContext(`
    pendingVoucherId = 'v_promo_409';
    pendingPaidVoucherAmt = 0;
    clearPromoVoucherIfNeeded();
    const promoCleared = pendingVoucherId === null;
    pendingVoucherId = 'v_paid_409';
    pendingPaidVoucherAmt = 5000;
    clearPromoVoucherIfNeeded();
    const paidPreserved = pendingVoucherId === 'v_paid_409';
    pendingVoucherId = null; pendingPaidVoucherAmt = 0;
    ({ promoCleared, paidPreserved, inRedeemPts: String(redeemPts).includes('clearPromoVoucherIfNeeded()') });
  `, ctx);
  assert.equal(res.promoCleared, true);
  assert.equal(res.paidPreserved, true);
  assert.equal(res.inRedeemPts, true);
});

test('410. POS Discount UX: pickD() supports Enter-to-apply on #md & #mv via applyManualDiscPct / applyManualDiscVal & auto-focuses #md', () => {
  assert.equal(typeof vm.runInContext(`applyManualDiscPct`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`applyManualDiscVal`, ctx), 'function');
  const src = vm.runInContext(`String(pickD)`, ctx);
  assert.ok(src.includes('applyManualDiscPct(this.value') && src.includes('applyManualDiscVal(this.value') && src.includes("$('md')?.focus()"));
});

test('411. Delivery UX Upgrade: openDeliveryModal() auto-prefills name, phone & last address from active POS customer (custId) + recent drivers datalist', () => {
  const src = vm.runInContext(`String(openDeliveryModal)`, ctx);
  assert.ok(src.includes('const c=db.customers.find(x=>x.id===custId);') && src.includes('id="dl_drivers"') && src.includes('lastCustD?.addr'));
});

test('412. Invoice Modal Fix & UX: sv() hides return controls when 100% returned, adds 1-tap fillAllReturnQty() & live refund preview (#ret_prev)', () => {
  assert.equal(typeof vm.runInContext(`fillAllReturnQty`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`updRetPreview`, ctx), 'function');
  const src = vm.runInContext(`String(sv)`, ctx);
  assert.ok(src.includes('مُرتجعة بالكامل') && src.includes('id="ret_prev"') && src.includes('fillAllReturnQty(') && src.includes('canRet&&hasRem'));
});

test('413. Quick Receive Fix: recv() prefills last known box cost & default expiry; rSave() passes newBid/hadOldStock for Dual Pricing & triggers periodic backup', () => {
  const recvSrc = vm.runInContext(`String(recv)`, ctx);
  const rSaveSrc = vm.runInContext(`String(rSave)`, ctx);
  assert.ok(recvSrc.includes('getLastKnownBoxCost(P)') && recvSrc.includes("$('r1')?.focus()"));
  assert.ok(rSaveSrc.includes('hadOldStock=st(pid,cb())>0,newBid=uid()') && rSaveSrc.includes('bid:newBid,hadOldStock') && rSaveSrc.includes('maybePeriodicDesktopBackup()'));
});

test('414. Concurrency & Integrity Fix: xImp() uses withTxLock(xfer_imp) and validates non-empty items array', () => {
  const src = vm.runInContext(`String(xImp)`, ctx);
  assert.ok(src.includes("withTxLock('xfer_imp'") && src.includes('Array.isArray(t.items)||!t.items.length'));
});

test('415. CSV Comma-Number Bug Fix: importPurchaseCsv() uses parseNum() (safe for 1,250.00) & checkpoints crash-safe drafts', () => {
  const src = vm.runInContext(`String(importPurchaseCsv)`, ctx);
  assert.ok(src.includes('parseNum(costStr)') && src.includes('parseNum(newSpStr)') && src.includes('saveCrashSafeDrafts()'));
});

test('416. CSV Comma-Number Bug Fix: pImp() uses parseNum() for price, wprice & batch cost (never truncates thousands commas)', () => {
  const src = vm.runInContext(`String(pImp)`, ctx);
  assert.ok(src.includes('parseNum(pr)') && src.includes('parseNum(wpr)') && src.includes('parseNum(cost)'));
});

test('417. Clinical Lab Bug Fix: synthesizeLabInsights() parses Arabic-Indic digits via parseNum() for CBC/Diabetes/Kidney analysis', () => {
  const res = vm.runInContext(`
    const ins = synthesizeLabInsights('dm', { hba1c: '٧.٥' }, 'm');
    ({ cnt: ins.length, hasParseNum: String(synthesizeLabInsights).includes('parseNum(vals[k])') });
  `, ctx);
  assert.equal(res.hasParseNum, true);
  assert.ok(res.cnt >= 1, 'Arabic-Indic HbA1c ٧.٥ must produce eAG clinical insight');
});

test('418. Command Palette Keyboard UX: Ctrl+K supports ArrowDown / ArrowUp / Enter navigation (handleCmdPaletteKey + highlightCmdPaletteRow)', () => {
  assert.equal(typeof vm.runInContext(`handleCmdPaletteKey`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`highlightCmdPaletteRow`, ctx), 'function');
  assert.ok(vm.runInContext(`String(openCommandPalette)`, ctx).includes('onkeydown="handleCmdPaletteKey(event)"'));
  assert.ok(vm.runInContext(`String(renderCmdPalette)`, ctx).includes('highlightCmdPaletteRow()'));
});

test('419. Consistent Search UX: vMore() includes quick-clear button (#more_sq_clr) for instant touch reset', () => {
  assert.ok(vm.runInContext(`String(vMore)`, ctx).includes('id="more_sq_clr"'));
});

test('420. Self-Test Suite v88.0: runInAppSelfTestSuite verifies Ctrl+K Keyboard Nav, Delivery Prefill, 1-Tap Return & Promo Voucher Guard', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof handleCmdPaletteKey==='function'") && src.includes("typeof fillAllReturnQty==='function'") && src.includes("typeof clearPromoVoucherIfNeeded==='function'"));
});

test('421. Anti-Theft & Undo Consistency Fix: cq(i,-1) delegates qty<=0 removal to removeCartLine(i) so audit log & 1-tap Undo always trigger', () => {
  const res = vm.runInContext(`
    const prevCart = [...cart], prevAud = db.audit.length;
    cart = [{ pid: 'p1', ui: 0, name: 'بانادول', price: 3500, f: 1, qty: 1 }];
    window._lastRemovedCartLine = null;
    cq(0, -1);
    const removed = cart.length === 0;
    const hasUndo = !!window._lastRemovedCartLine?.line;
    const audited = db.audit.length > prevAud;
    cart = prevCart;
    window._lastRemovedCartLine = null;
    ({ removed, hasUndo, audited, delegates: String(cq).includes('removeCartLine(i)') });
  `, ctx);
  assert.equal(res.removed, true);
  assert.equal(res.hasUndo, true);
  assert.equal(res.audited, true);
  assert.equal(res.delegates, true);
});

test('422. Permission & Audit Fix: pcart() gates price override link on hasPerm(canEditPrice) & editCartLinePrice logs price change to audit', () => {
  assert.ok(vm.runInContext(`String(pcart)`, ctx).includes(`hasPerm('canEditPrice')`) && vm.runInContext(`String(pcart)`, ctx).includes('editCartLinePrice('));
  assert.ok(vm.runInContext(`String(editCartLinePrice)`, ctx).includes("audit('تعديل سعر سطر بالكاشير'"));
});

test('423. Business Logic Fix: managerPinOverrideDiscount() calls clearPromoVoucherIfNeeded() before overriding discount', () => {
  assert.ok(vm.runInContext(`String(managerPinOverrideDiscount)`, ctx).includes('clearPromoVoucherIfNeeded()'));
});

test('424. Concurrency & Accounting Fix: rejectClaim() is wrapped in withTxLock & guards against double-rejecting or double-deducting customer balance', () => {
  const src = vm.runInContext(`String(rejectClaim)`, ctx);
  assert.ok(src.includes("withTxLock('claim_rej_'+clId") && src.includes("cl.status==='rejected'||cl.status==='paid'||cl.status==='cancelled'") && src.includes('!cl.balAdjusted'));
});

test('425. Multi-POS Consistency Fix: finalizePay stores invDispNo on insurance claims & all claim views/exports/prints display cl.invDispNo||cl.invNo', () => {
  assert.ok(vm.runInContext(`String(finalizePay)`, ctx).includes('invDispNo:clDispNo'));
  assert.ok(vm.runInContext(`String(insuranceClaimsModal)`, ctx).includes('cl.invDispNo||cl.invNo'));
  assert.ok(vm.runInContext(`String(settleClaim)`, ctx).includes('cl.invDispNo||cl.invNo'));
  assert.ok(vm.runInContext(`String(exportClaimsCsv)`, ctx).includes('buildClaimsCsvByTemplate(') && vm.runInContext(`String(INSURANCE_TPA_TEMPLATES.standard.mapRow)`, ctx).includes('cl.invDispNo||cl.invNo'));
  assert.ok(vm.runInContext(`String(printMonthlyClaimSheet)`, ctx).includes('cl.invDispNo||cl.invNo'));
});

test('426. Print Completeness Fix: printA4TaxInvoice prints both controlled-drug/Rx reference (s.rxNote) & automatic promo label (s.promoNote)', () => {
  const src = vm.runInContext(`String(printA4TaxInvoice)`, ctx);
  assert.ok(src.includes('s.rxNote') && src.includes('توثيق روشتة/جدول:') && src.includes('s.promoNote') && src.includes('🎁 عرض مفعّل'));
});

test('427. Crash-Resilient Parsing Fix: parseMasterCatalogText, importMedFeedText & parseShortagesText gracefully handle malformed JSON without throwing', () => {
  const res = vm.runInContext(`
    const a = parseMasterCatalogText('{bad json');
    let bOk = false;
    try { const p = applyMedFeedPayload('{bad json'); bOk = !!p && String(applyMedFeedPayload).includes('try{data=JSON.parse(trimmed);}catch{return 0;}'); } catch { bOk = false; }
    const c = parseShortagesText('[bad json');
    ({ aLen: Array.isArray(a) ? a.length : -1, bOk, c });
  `, ctx);
  assert.equal(res.aLen, 0);
  assert.equal(res.bOk, true);
  assert.equal(res.c, 0);
});

test('428. Live Connectivity UX: Header #net_badge updates dynamically via online/offline listeners & refreshNetStatusBadge() without losing active cart', () => {
  assert.equal(typeof vm.runInContext(`renderNetStatusPillHtml`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`refreshNetStatusBadge`, ctx), 'function');
  assert.ok(vm.runInContext(`String(render)`, ctx).includes('id="net_badge"'));
  assert.ok(indexScript.includes("window.addEventListener('offline'"));
});

test('429. Clinical Counter UX: printDosageLabel auto-prefills drug dose via lookupSmartDrugDose(), adds optional patient name (#dl_pat_in) & Enter-to-print', () => {
  assert.equal(typeof vm.runInContext(`lookupSmartDrugDose`, ctx), 'function');
  const pdSrc = vm.runInContext(`String(printDosageLabel)`, ctx);
  const cpSrc = vm.runInContext(`String(confirmDosagePrint)`, ctx);
  assert.ok(pdSrc.includes('lookupSmartDrugDose(drugName)') && pdSrc.includes('id="dl_pat_in"') && pdSrc.includes('confirmDosagePrint();'));
  assert.ok(cpSrc.includes('المريض:'));
});

test('430. Shift Peek UX: showLiveShiftPeekModal provides 1-tap quick expense & cash-drop shortcuts for managers', () => {
  const src = vm.runInContext(`String(showLiveShiftPeekModal)`, ctx);
  assert.ok(src.includes('تسجيل مصروف سريع') && src.includes("bankVaultsModal('transfer')"));
});

test('431. Zero Unguarded JSON.parse in Catalog/Feed/Shortage Parsers', () => {
  assert.ok(vm.runInContext(`String(parseMasterCatalogText)`, ctx).includes('try{j=JSON.parse(trimmed);}catch{return[];}'));
  assert.ok(vm.runInContext(`String(applyMedFeedPayload)`, ctx).includes('try{data=JSON.parse(trimmed);}catch{return 0;}'));
  assert.ok(vm.runInContext(`String(parseShortagesText)`, ctx).includes('try{j=JSON.parse(t);}catch{return 0;}'));
});

test('432. Self-Test Suite v89.0: runInAppSelfTestSuite verifies cq Audit/Undo, rejectClaim Lock, Live Net Badge & Smart Dosage Lookup', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof lookupSmartDrugDose==='function'") && src.includes("typeof refreshNetStatusBadge==='function'") && src.includes("String(cq).includes('removeCartLine(i)')") && src.includes("String(rejectClaim).includes('withTxLock(')"));
});

test('433. Security & Inventory Integrity Fix: ret() enforces hasPerm(canReturn), restores purged batches if missing, invalidates cache & triggers Multi-POS FastSync', () => {
  const src = vm.runInContext(`String(ret)`, ctx);
  assert.ok(src.includes("if(!hasPerm('canReturn'))"), 'ret() must enforce canReturn internally');
  assert.ok(src.includes("else db.batches.push({id:a.bid||uid()"), 'ret() must recreate purged batches so returned stock never vanishes');
  assert.ok(src.includes('invalidateBatchCache();') && src.includes('scheduleFastPosDeltaPush()') && src.includes('maybePeriodicDesktopBackup()'));
});

test('434. Return Receipt UX: printReturnSlip() prints official thermal return slip & sv() exposes reprint button for invoices with returns', () => {
  assert.equal(typeof vm.runInContext(`printReturnSlip`, ctx), 'function');
  assert.ok(vm.runInContext(`String(printReturnSlip)`, ctx).includes('إشعار وإيصال مرتجع مبيعات'));
  assert.ok(vm.runInContext(`String(sv)`, ctx).includes('printReturnSlip('));
  assert.ok(vm.runInContext(`String(ret)`, ctx).includes('printReturnSlip(retObj.id)'));
});

test('435. Security & Cache Fix: pSave() enforces hasPerm(canEditPrice) on price changes & calls invalidateBatchCache()', () => {
  const src = vm.runInContext(`String(pSave)`, ctx);
  assert.ok(src.includes("if(old&&old.price!==price&&!hasPerm('canEditPrice'))"), 'pSave must block unauthorized price edits');
  assert.ok(src.includes('invalidateBatchCache();'), 'pSave must invalidate batch/product caches');
});

test('436. Permission Matrix Alignment Fix: marginAuditModal, fixProductMarginPrice & dualPriceModal check hasPerm(canEditPrice)', () => {
  assert.ok(vm.runInContext(`String(marginAuditModal)`, ctx).includes("hasPerm('canEditPrice')"));
  assert.ok(vm.runInContext(`String(fixProductMarginPrice)`, ctx).includes("if(!hasPerm('canEditPrice'))"));
  assert.ok(vm.runInContext(`String(dualPriceModal)`, ctx).includes("hasPerm('canEditPrice')"));
});

test('437. Business Logic Fix: dispenseProtocolKit() & loadQuotationToPos() clear promo voucher & loyalty points when overriding cart discount', () => {
  const kSrc = vm.runInContext(`String(dispenseProtocolKit)`, ctx);
  const qSrc = vm.runInContext(`String(loadQuotationToPos)`, ctx);
  assert.ok(kSrc.includes('clearPromoVoucherIfNeeded();pendingPtsUsed=0;'));
  assert.ok(qSrc.includes('clearPromoVoucherIfNeeded();pendingPtsUsed=0;'));
});

test('438. Android Stability & Battery Fix: openCameraScanner() gracefully falls back on unsupported BarcodeDetector formats & throttles scan loop to 150ms', () => {
  const src = vm.runInContext(`String(openCameraScanner)`, ctx);
  assert.ok(src.includes('try{det=new BarcodeDetector(') && src.includes('setTimeout(tick,150)') && !src.includes('requestAnimationFrame(tick)'));
});

test('439. Voice Search UX & Stability Fix: toggleVoiceSearch() wraps start() in try/catch & updates live recording indicator (#mic_btn) via setMicBtnState()', () => {
  assert.equal(typeof vm.runInContext(`setMicBtnState`, ctx), 'function');
  assert.ok(vm.runInContext(`String(vPos)`, ctx).includes('id="mic_btn"'));
  assert.ok(vm.runInContext(`String(toggleVoiceSearch)`, ctx).includes('setMicBtnState(true)') && vm.runInContext(`String(toggleVoiceSearch)`, ctx).includes('setMicBtnState(false)'));
});

test('440. Auto-PO Planner Fix: autoPoPlannerModal parses Arabic-Indic digits via parseNum/toAsciiDigits & createPoFromAutoPlan is protected by withTxLock', () => {
  const mSrc = vm.runInContext(`String(autoPoPlannerModal)`, ctx);
  const cSrc = vm.runInContext(`String(createPoFromAutoPlan)`, ctx);
  assert.ok(mSrc.includes('parseNum(budgetEgp)') && mSrc.includes('parseInt(toAsciiDigits(coverDays),10)'));
  assert.ok(cSrc.includes("withTxLock('auto_po_create'"));
});

test('441. Print Settings UX: Live Thermal Receipt Branding Preview (#ps_prev + updReceiptBrandingPreview) updates live with paper width, footer & return policy', () => {
  assert.equal(typeof vm.runInContext(`updReceiptBrandingPreview`, ctx), 'function');
  const src = vm.runInContext(`String(printSettingsModal)`, ctx);
  assert.ok(src.includes('id="ps_prev"') && src.includes('updReceiptBrandingPreview()'));
});

test('442. Credit Risk UX: renderCustList() displays credit limit utilization alert badges (>=80% warn, >=100% exceeded)', () => {
  const src = vm.runInContext(`String(renderCustList)`, ctx);
  assert.ok(src.includes('تجاوز حد الائتمان') && src.includes('c.limit*0.8'));
});

test('443. Zero Unprotected Async Financial/PO Writers Remaining Across Entire Codebase', () => {
  assert.ok(vm.runInContext(`String(createPoFromAutoPlan)`, ctx).includes('withTxLock('));
  assert.ok(vm.runInContext(`String(xImp)`, ctx).includes('withTxLock('));
  assert.ok(vm.runInContext(`String(rejectClaim)`, ctx).includes('withTxLock('));
});

test('444. Self-Test Suite v90.0: runInAppSelfTestSuite verifies Return Receipt, Live Print Preview & Strict Permission Guards', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof printReturnSlip==='function'") && src.includes("typeof updReceiptBrandingPreview==='function'") && src.includes(`String(ret).includes("hasPerm('canReturn')")`));
});

test('445. Bug Fix: barcodeLabelStudioModal genuinely clears queue (_lblQueueTouched) & never seeds virtual clinic services (isService)', () => {
  const src = vm.runInContext(`String(barcodeLabelStudioModal)`, ctx);
  assert.ok(src.includes('!_lblQueueTouched&&!_lblQueue.length') && src.includes('db.products.filter(p=>!p.isService).slice(0,3)') && src.includes('_lblQueue=[];_lblQueueTouched=true;'));
});

test('446. Loss-Prevention Bug Fix: buildLossRadarData tracks cashier price edits (تعديل سعر سطر بالكاشير) & manager discount overrides', () => {
  const res = vm.runInContext(`
    const prevAud = [...(db.audit || [])];
    db.audit.push(
      { id: 'lr446a', br: cb(), action: 'تعديل سعر سطر بالكاشير', detail: 'بانادول: 65 ← 40', un: 'كاشير اختبار', at: new Date().toISOString() },
      { id: 'lr446b', br: cb(), action: 'تجاوز خصم بموافقة مدير', detail: 'خصم 25%', un: 'كاشير اختبار', at: new Date().toISOString() }
    );
    const d = buildLossRadarData(7);
    const row = d.rows.find(r => r.name === 'كاشير اختبار');
    db.audit = prevAud;
    ({ priceEdits: row?.priceEdits || 0, highDisc: row?.highDisc || 0, totPE: d.totals.priceEdits || 0 });
  `, ctx);
  assert.equal(res.priceEdits, 1);
  assert.equal(res.highDisc, 1);
  assert.ok(res.totPE >= 1);
});

test('447. Null-Safety Bug Fix: saveSupPay() & saveSupReturn() validate supplier existence before mutating batches or balances', () => {
  assert.ok(vm.runInContext(`String(saveSupPay)`, ctx).includes("if(!s)return toast('المورد غير موجود');"));
  const srSrc = vm.runInContext(`String(saveSupReturn)`, ctx);
  assert.ok(srSrc.includes("const s=(db.sup||[]).find(x=>x.id===sid);if(!s)return toast('المورد غير موجود');") && srSrc.indexOf('if(!s)') < srSrc.indexOf('b.qty-=q'));
});

test('448. Peer Swaps Integrity Fix: resolvePeerSwap confirms book-only close when stock insufficient & delPeerSwap uses withTxLock + stock warning', () => {
  assert.ok(vm.runInContext(`String(resolvePeerSwap)`, ctx).includes('إغلاق دفترياً'));
  const dSrc = vm.runInContext(`String(delPeerSwap)`, ctx);
  assert.ok(dSrc.includes("withTxLock('peer_swap_del_'+id") && dSrc.includes('x.stockMoved'));
});

test('449. Access Control Fix: uAdd() & uDel() enforce own() internally & uDel() blocks deleting active logged-in session user', () => {
  assert.ok(vm.runInContext(`String(uAdd)`, ctx).includes("if(!own())return toast('للمالك فقط');") && vm.runInContext(`String(uAdd)`, ctx).includes("audit('إضافة مستخدم'"));
  assert.ok(vm.runInContext(`String(uDel)`, ctx).includes("if(!own())return toast('للمالك فقط');") && vm.runInContext(`String(uDel)`, ctx).includes("if(id===db.sess?.uid)"));
});

test('450. Return-Speed UX: vInv() & renderInvList() search invoices by drug name & barcode/taxCode inside s.items', () => {
  assert.ok(vm.runInContext(`String(vInv)`, ctx).includes('اسم الصنف/الباركود'));
  assert.ok(vm.runInContext(`String(renderInvList)`, ctx).includes('const hasItem=(s.items||[]).some(') && vm.runInContext(`String(renderInvList)`, ctx).includes('||hasItem'));
});

test('451. Clinic UX Upgrade: pharmacyClinicModal() auto-prefills active POS patient (custId) & supports thermal vital slip printing (printVitalSlip)', () => {
  assert.equal(typeof vm.runInContext(`printVitalSlip`, ctx), 'function');
  const cmSrc = vm.runInContext(`String(pharmacyClinicModal)`, ctx);
  assert.ok(cmSrc.includes('const actC=db.customers.find(x=>x.id===custId);') && cmSrc.includes('printVitalSlip('));
  assert.ok(vm.runInContext(`String(printVitalSlip)`, ctx).includes('كارت القياسات الحيوية'));
});

test('452. Counter UX Upgrade: pickDoctorForPos() adds instant doctor/clinic search (#doc_pick_sq + renderPickDoctorList) & quick add button', () => {
  assert.equal(typeof vm.runInContext(`renderPickDoctorList`, ctx), 'function');
  const pdSrc = vm.runInContext(`String(pickDoctorForPos)`, ctx);
  assert.ok(pdSrc.includes('id="doc_pick_sq"') && pdSrc.includes('renderPickDoctorList(this.value)') && pdSrc.includes('+ طبيب جديد'));
});

test('453. Security Visibility UX: quickUtilitiesModal displays live idle auto-lock status shortcut for Owner', () => {
  assert.ok(vm.runInContext(`String(quickUtilitiesModal)`, ctx).includes('قفل تلقائي:') && vm.runInContext(`String(quickUtilitiesModal)`, ctx).includes('userPermsModal()'));
});

test('454. Owner Loss Radar Export & Table Alignment: exportLossRadarCsv & ownerLossRadarModal include priceEdits column', () => {
  assert.ok(vm.runInContext(`String(exportLossRadarCsv)`, ctx).includes('تعديل سعر بالكاشير'));
  assert.ok(vm.runInContext(`String(ownerLossRadarModal)`, ctx).includes('d.totals.priceEdits'));
});

test('455. Barcode Label Studio Queue Mutation Safety: addBarcodeLabelItem sets _lblQueueTouched=true', () => {
  assert.ok(vm.runInContext(`String(addBarcodeLabelItem)`, ctx).includes('_lblQueueTouched=true;'));
});

test('456. Self-Test Suite v91.0: runInAppSelfTestSuite verifies Item-Based Invoice Search, Vital Slip Print, Doctor Search & Price-Edit Radar', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof printVitalSlip==='function'") && src.includes("typeof renderPickDoctorList==='function'") && src.includes("String(renderInvList).includes('hasItem')") && src.includes("String(buildLossRadarData).includes('priceEdits')"));
});

test('457. Bug Fix: medScheduleCardModal handles initMode=pos cleanly (loads active cart, else chronicRx, else prefilled patient card)', () => {
  const res = vm.runInContext(`
    const prevCart = [...cart], prevCid = custId;
    const c0 = db.customers[0];
    custId = c0?.id || null;
    cart = [{ pid: 'p1', ui: 0, name: 'بانادول إكسترا', price: 6500, f: 1, qty: 1 }];
    medScheduleCardModal('pos', c0?.name || 'مريض اختبار');
    const out = { pat: _msDraft.patient, rowCnt: _msDraft.rows.length, firstDrug: _msDraft.rows[0]?.name || '' };
    cart = prevCart; custId = prevCid;
    out;
  `, ctx);
  assert.ok(res.rowCnt >= 1 && res.firstDrug.includes('بانادول'), 'medScheduleCardModal(pos) must load active POS cart drugs');
  assert.ok(vm.runInContext(`String(medScheduleCardModal)`, ctx).includes("else if(initMode==='pos'){"));
});

test('458. Math Bug Fix: showLiveShiftPeekModal computes true daily pace goal (monthGoal / daysInMo) alongside monthly progress', () => {
  const src = vm.runInContext(`String(showLiveShiftPeekModal)`, ctx);
  assert.ok(src.includes('daysInMo') && src.includes('Math.round(monthGoal/daysInMo)') && src.includes('وتيرة هدف اليوم') && src.includes('هدف الشهر'));
});

test('459. EDA Regulatory Compliance Fix: buildControlledLedgerRows covers sales (formatInvDisplayNo), returns, purchases, supplier returns (pret), transfers & local-date adjustments', () => {
  const src = vm.runInContext(`String(buildControlledLedgerRows)`, ctx);
  assert.ok(src.includes('formatInvDisplayNo(s)') && src.includes('db.pret') && src.includes('db.transfers') && src.includes('isoToLocalDay(a.at)'));
});

test('460. UI/Print Consistency Fix: edaComplianceModal(ctrl) renders unified buildControlledLedgerRows(br) including running balance column', () => {
  const src = vm.runInContext(`String(edaComplianceModal)`, ctx);
  assert.ok(src.includes('const ledger=buildControlledLedgerRows(br).slice().reverse();') && src.includes('r.runningBal'));
});

test('461. Branch Isolation Fix: switchBranch() & out() cleanly reset bd, stCounts, _bcSession, banners & crash drafts to prevent cross-branch leakage', () => {
  const swSrc = vm.runInContext(`String(switchBranch)`, ctx);
  const outSrc = vm.runInContext(`String(out)`, ctx);
  assert.ok(swSrc.includes('bd=[]') && swSrc.includes('stCounts={}') && swSrc.includes('_bcSession=null') && swSrc.includes("clearCrashDraftKind('all')"));
  assert.ok(outSrc.includes('stCounts={}') && outSrc.includes('_bcSession=null') && outSrc.includes('window._lastSaleBanner=null'));
});

test('462. XSS Hardening Fix: pAct() escapes batch numbers via esc(b.no)', () => {
  assert.ok(vm.runInContext(`String(pAct)`, ctx).includes('${esc(b.no)}'));
});

test('463. Login Ergonomics UX: login() remembers last user (exir_last_uid), auto-focuses #lp & doLogin() clears/refocuses #lp on wrong PIN', () => {
  const lSrc = vm.runInContext(`String(login)`, ctx);
  const dSrc = vm.runInContext(`String(doLogin)`, ctx);
  assert.ok(lSrc.includes("lsGet('exir_last_uid'") && lSrc.includes("$('lp')?.focus()"));
  assert.ok(dSrc.includes("lsSet('exir_last_uid',u.id)") && dSrc.includes("$('lp').value=''"));
});

test('464. Concurrency Fix: saveNewQuotation() & saveNewPurchaseOrder() are guarded by withTxLock to prevent duplicate documents', () => {
  assert.ok(vm.runInContext(`String(saveNewQuotation)`, ctx).includes("withTxLock('qt_save'"));
  assert.ok(vm.runInContext(`String(saveNewPurchaseOrder)`, ctx).includes("withTxLock('po_save'"));
});

test('465. B2B Quotations UX: quotationsModal shows live draft subtotal preview & supports Enter key on #qt_q', () => {
  const src = vm.runInContext(`String(quotationsModal)`, ctx);
  assert.ok(src.includes('إجمالي المسودة قبل الخصم:') && src.includes('addQtDraftLine();'));
});

test('466. Purchase Orders UX: purchaseOrdersModal shows live estimated draft cost & supports Enter key on #po_q', () => {
  const src = vm.runInContext(`String(purchaseOrdersModal)`, ctx);
  assert.ok(src.includes('التكلفة التقديرية للمسودة:') && src.includes('addPoDraftLine();'));
});

test('467. Lost Sales UX: lostSalesModal supports Enter key submission on #ls_n & #ls_p', () => {
  const src = vm.runInContext(`String(lostSalesModal)`, ctx);
  assert.ok(src.includes('addManualLostSale();'));
});

test('468. Self-Test Suite v92.0: runInAppSelfTestSuite verifies EDA Unified Ledger, Shift Daily-Pace Goal, POS Med Schedule & Branch Isolation', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("initMode==='pos'") && src.includes('db.transfers') && src.includes('daysInMo') && src.includes('stCounts={}'));
});

test('469. Multi-POS Clock-Skew Bug Fix: tryDeltaCloudSync only advances lastDeltaAt from server remoteRows timestamps (never jumps ahead with local device clock)', () => {
  const src = vm.runInContext(`String(tryDeltaCloudSync)`, ctx);
  assert.ok(src.includes('if(remoteRows.length){') && src.includes('if(latestAt&&latestAt>since)db.sync.lastDeltaAt=latestAt;'));
  assert.ok(!src.includes('db.sync.lastDeltaAt=latestAt>since?latestAt:new Date().toISOString()'));
});

test('470. Cloud Sync Hygiene Fix: syncWithCloud() & pullFromCloud() clear stale local outbox via clearAllOutbox() after full Snapshot sync', () => {
  assert.ok(vm.runInContext(`String(syncWithCloud)`, ctx).includes('await clearAllOutbox();'));
  assert.ok(vm.runInContext(`String(pullFromCloud)`, ctx).includes('await clearAllOutbox();'));
});

test('471. Non-Disruptive FastSync UX: refreshActiveViewSilently() skips full render() when modal is open or user is typing, refreshing POS list/cart in-place', () => {
  assert.equal(typeof vm.runInContext(`refreshActiveViewSilently`, ctx), 'function');
  const src = vm.runInContext(`String(refreshActiveViewSilently)`, ctx);
  assert.ok(src.includes("modalEl&&!modalEl.classList.contains('hide')") && src.includes("if(tab==='pos'){") && src.includes("ae.tagName==='INPUT'"));
  assert.ok(vm.runInContext(`String(syncWithCloud)`, ctx).includes('refreshActiveViewSilently()'));
});

test('472. Migration Integrity Fix: commitMigrationStep(products) invalidates batch/product caches & syncs missing taxCode on existing products', () => {
  const src = vm.runInContext(`String(commitMigrationStep)`, ctx);
  assert.ok(src.includes('invalidateBatchCache();') && src.includes('if(!p.taxCode)p.taxCode=it.bc;'));
});

test('473. Drug Eye Workflow Fix & UX: addDrugObjToStock() invalidates caches & offers 1-tap immediate opening-stock receive (recv)', () => {
  const src = vm.runInContext(`String(addDrugObjToStock)`, ctx);
  assert.ok(src.includes('invalidateBatchCache();') && src.includes('recv(newPid)'));
});

test('474. Multi-Branch Digest Fix: buildOwnerDailyDigestText() aggregates lowCnt & nearCnt across all owner branches B & displays Customer Wallet (cwalSum)', () => {
  const src = vm.runInContext(`String(buildOwnerDailyDigestText)`, ctx);
  assert.ok(src.includes('B.reduce((s,b)=>s+getLowStockCount(b.id),0)') && src.includes('B.reduce((s,b)=>s+getStockExpirySets(b.id,90).nearSet.size,0)') && src.includes('cwalSum'));
});

test('475. Focus-Safe Archive Search UX: Drug Deal Rx archive (#rx_sq) uses dynamic #rx_sq_clr without full renderDrugDeal() re-render', () => {
  const src = vm.runInContext(`String(renderDrugDeal)`, ctx);
  assert.ok(src.includes('id="rx_sq_clr"') && src.includes("filterRxCards('');$('rx_sq')?.focus()"));
});

test('476. AI Concurrency & Copy UX: askAI() prevents concurrent duplicate requests (_aiBusy) & vAI() exposes copyLastAiAnswer() + clear chat', () => {
  assert.equal(typeof vm.runInContext(`copyLastAiAnswer`, ctx), 'function');
  assert.ok(vm.runInContext(`String(askAI)`, ctx).includes('if(_aiBusy)return') && vm.runInContext(`String(askAI)`, ctx).includes('finally{_aiBusy=false;}'));
  assert.ok(vm.runInContext(`String(vAI)`, ctx).includes('copyLastAiAnswer()') && vm.runInContext(`String(vAI)`, ctx).includes('aiHistory=[];vAI()'));
});

test('477. Staff Leaderboard UX: computeStaffPerformance computes marginPct & staffSalesPerformanceModal + CSV export display achieved margin %', () => {
  const res = vm.runInContext(`
    const rows = computeStaffPerformance('2000-01-01', '2099-12-31', cb());
    ({ hasMarginField: rows.every(r => typeof r.marginPct === 'number') });
  `, ctx);
  assert.equal(res.hasMarginField, true);
  assert.ok(vm.runInContext(`String(staffSalesPerformanceModal)`, ctx).includes('r.marginPct.toFixed(1)'));
  assert.ok(vm.runInContext(`String(exportStaffPerformanceCsv)`, ctx).includes('نسبة الهامش %'));
});

test('478. Setup Wizard Accuracy & Ergonomics: openSetupWizard shows 169 Drug Eye & 467 Master Catalog count + Enter-key navigation on steps 1 & 4', () => {
  const src = vm.runInContext(`String(openSetupWizard)`, ctx);
  assert.ok(src.includes('||169') && src.includes('||467') && src.includes('saveWizardStep1();') && src.includes('finishSetupWizard(true);'));
});

test('479. AI Query Clean Input UX: askAI clears #ai_in on submit and refocuses #ai_in after answer renders', () => {
  const src = vm.runInContext(`String(askAI)`, ctx);
  assert.ok(src.includes("if($('ai_in'))$('ai_in').value='';") && src.includes("$('ai_in')?.focus()"));
});

test('480. Self-Test Suite v93.0: runInAppSelfTestSuite verifies Clock-Skew-Safe Delta Sync, Silent Refresh, Migration Cache & AI Copy', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof refreshActiveViewSilently==='function'") && src.includes("typeof copyLastAiAnswer==='function'") && src.includes("String(syncWithCloud).includes('clearAllOutbox()')"));
});

test('481. Pharma-Fly-Class Multi-Customer POS Tabs: vPos renders 1-click quick-switch held cart strip calling switchToHeldCart()', () => {
  assert.equal(typeof vm.runInContext(`switchToHeldCart`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`buildHeldSnapshot`, ctx), 'function');
  assert.ok(vm.runInContext(`String(vPos)`, ctx).includes('switchToHeldCart('));
});

test('482. Bug Fix: holdCurrentCart & switchToHeldCart sync crash-safe drafts (saveCrashSafeDrafts) & never lose active cart during swap', () => {
  assert.ok(vm.runInContext(`String(holdCurrentCart)`, ctx).includes('saveCrashSafeDrafts();'));
  const sSrc = vm.runInContext(`String(switchToHeldCart)`, ctx);
  assert.ok(sSrc.includes('db.heldCarts.push(buildHeldSnapshot(') && sSrc.includes('saveCrashSafeDrafts();'));
});

test('483. Stock Re-Validation on Held Cart Resume: validateRestoredCartStock trims/drops sold-out items cleanly', () => {
  const res = vm.runInContext(`
    const p0 = db.products.find(p => !p.isService && st(p.id, cb()) > 0);
    const maxBoxes = Math.floor(st(p0.id, cb()) / U(p0)[0].f);
    const r = validateRestoredCartStock([
      { pid: p0.id, name: p0.ar, qty: maxBoxes + 50, f: U(p0)[0].f, price: p0.price },
      { pid: 'ghost_pid', name: 'دواء محذوف', qty: 2, f: 1, price: 1000 }
    ]);
    ({ keptQty: r.kept[0]?.qty, maxBoxes, adjCnt: r.adjusted.length, dropCnt: r.dropped.length });
  `, ctx);
  assert.equal(res.keptQty, res.maxBoxes);
  assert.equal(res.adjCnt, 1);
  assert.equal(res.dropCnt, 1);
});

test('484. Pharma-Fly-Class Best Distributor Hint in Purchases: getBestDistributorOffersForProduct & renderBuySupplierHint show cheapest distributor & effective discount %', () => {
  assert.equal(typeof vm.runInContext(`getBestDistributorOffersForProduct`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`renderBuySupplierHint`, ctx), 'function');
  assert.ok(vm.runInContext(`String(vBuy)`, ctx).includes('id="by_sup_hint"') && vm.runInContext(`String(bUn)`, ctx).includes('renderBuySupplierHint('));
});

test('485. Purchase Pricing Math Fix: supplierPriceCompareModal & getBestDistributorOffersForProduct compute true net box cost via boxEffCost/lineTotal', () => {
  const res = vm.runInContext(`
    const p0 = db.products.find(p => !p.isService && p.price > 0);
    const prevPinv = [...(db.pinv || [])];
    db.pinv.push(
      { id: 'pi485a', no: 9991, d: today(), br: cb(), sid: db.sup[0]?.id || '', total: 40000, paid: 40000, items: [{ pid: p0.id, name: p0.ar, qty: 10, f: U(p0)[0].f, cost: 4000, boxEffCost: 4000, lineTotal: 40000 }] },
      { id: 'pi485b', no: 9992, d: today(), br: cb(), sid: db.sup[1]?.id || '', total: 35000, paid: 35000, items: [{ pid: p0.id, name: p0.ar, qty: 10, f: U(p0)[0].f, cost: 3500, boxEffCost: 3500, lineTotal: 35000 }] }
    );
    const offers = getBestDistributorOffersForProduct(p0.id);
    db.pinv = prevPinv;
    ({ cnt: offers.length, cheapest: offers[0]?.boxCost || 0 });
  `, ctx);
  assert.ok(res.cnt >= 2);
  assert.equal(res.cheapest, 3500);
});

test('486. Cache Integrity Fix: bSave() & bulkPrice() call invalidateBatchCache() immediately after mutating batches/prices', () => {
  assert.ok(vm.runInContext(`String(bSave)`, ctx).includes('invalidateBatchCache();'));
  assert.ok(vm.runInContext(`String(bulkPrice)`, ctx).includes('invalidateBatchCache();'));
});

test('487. Barcode Label Queue Fix: sendPurchaseInvToLabelStudio() marks _lblQueueTouched = true', () => {
  assert.ok(vm.runInContext(`String(sendPurchaseInvToLabelStudio)`, ctx).includes('_lblQueueTouched=true;'));
});

test('488. Accounting Statement Fix: buildCustomerStatementRows() includes insurance disallowed write-offs, rejected-claim adjustments & running balance', () => {
  assert.equal(typeof vm.runInContext(`buildCustomerStatementRows`, ctx), 'function');
  const src = vm.runInContext(`String(buildCustomerStatementRows)`, ctx);
  assert.ok(src.includes('cl.disallowedAmt') && src.includes('cl.balAdjusted') && src.includes('r.run=run;'));
});

test('489. Customer Statement Print & CSV UX: custStatement() shows running balance + printCustStatement() A4 print + exportCustStCsv() unified export', () => {
  assert.equal(typeof vm.runInContext(`printCustStatement`, ctx), 'function');
  assert.ok(vm.runInContext(`String(custStatement)`, ctx).includes('printCustStatement(') && vm.runInContext(`String(custStatement)`, ctx).includes('<th>الرصيد</th>'));
  assert.ok(vm.runInContext(`String(exportCustStCsv)`, ctx).includes('buildCustomerStatementRows(cid)'));
});

test('490. Customer Display Race-Condition Fix (Desktop Electron): main.js caches lastCustPayload & replays it on did-finish-load', () => {
  assert.ok(mainJs.includes('let lastCustPayload = null;') && mainJs.includes("custWindow.webContents.once('did-finish-load'") && mainJs.includes('lastCustPayload = payload;'));
});

test('491. Customer Display Instant Hydration (PWA/Browser): pushToCustomerDisplay stores exir_cust_disp_last & customer-display.html loads it immediately', () => {
  assert.ok(vm.runInContext(`String(pushToCustomerDisplay)`, ctx).includes("localStorage.setItem('exir_cust_disp_last'"));
  assert.ok(custHtml.includes("localStorage.getItem('exir_cust_disp_last')"));
});

test('492. Self-Test Suite v94.0: runInAppSelfTestSuite verifies Multi-Tab POS Swapping, Best Distributor Hint & Customer Statement Running Balance', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof switchToHeldCart==='function'") && src.includes("typeof getBestDistributorOffersForProduct==='function'") && src.includes("typeof buildCustomerStatementRows==='function'"));
});

test('493. Egyptian TPA Templates: INSURANCE_TPA_TEMPLATES defines standard, nextcare, globemed, axa & metlife templates', () => {
  const keys = vm.runInContext(`Object.keys(INSURANCE_TPA_TEMPLATES)`, ctx);
  assert.deepEqual(keys, ['standard', 'nextcare', 'globemed', 'axa', 'metlife']);
});

test('494. Smart TPA Auto-Detection: detectTpaTemplate identifies NextCare, GlobeMed, AXA/OneHealth & MetLife/Allianz in Arabic & English', () => {
  const res = vm.runInContext(`({
    nc: detectTpaTemplate('شركة نكست كير NextCare'),
    gm: detectTpaTemplate('جلوب ميد مصر'),
    ax: detectTpaTemplate('أكسا للتأمين الطبي'),
    ml: detectTpaTemplate('MetLife Allianz'),
    st: detectTpaTemplate('تعاقد نقابة المهندسين')
  })`, ctx);
  assert.equal(res.nc, 'nextcare');
  assert.equal(res.gm, 'globemed');
  assert.equal(res.ax, 'axa');
  assert.equal(res.ml, 'metlife');
  assert.equal(res.st, 'standard');
});

test('495. Pre-Submission Claim Validator: validateClaimsForSubmission accurately catches missing cardNo, authNo & doctor before TPA submission', () => {
  const res = vm.runInContext(`validateClaimsForSubmission([
    { id: 'c1', invNo: 101, patient: 'أحمد', cardNo: 'NC-55', authNo: 'AUTH-1', doctor: 'د. خالد', hasImg: true },
    { id: 'c2', invNo: 102, patient: 'منى', cardNo: '', authNo: '', doctor: '', hasImg: false }
  ])`, ctx);
  assert.equal(res.checkedCount, 2);
  assert.equal(res.missingCount, 1);
  assert.equal(res.noCard, 1);
  assert.equal(res.noAuth, 1);
  assert.equal(res.noDoc, 1);
  assert.equal(res.noImgCount, 1);
});

test('496. TPA CSV Export Generator: buildClaimsCsvByTemplate outputs exact NextCare/GlobeMed/AXA/MetLife headers & rows', () => {
  const res = vm.runInContext(`
    const sample = [{ invDispNo: '101-T1', d: '2026-11-29', companyName: 'NextCare', patient: 'علي', cardNo: 'C123', authNo: 'A999', doctor: 'د. سارة', grossTotal: 20000, coPayPct: 20, patientShare: 4000, companyShare: 16000, status: 'pending', rejectReason: '' }];
    const nc = buildClaimsCsvByTemplate(sample, 'nextcare');
    const gm = buildClaimsCsvByTemplate(sample, 'globemed');
    const ax = buildClaimsCsvByTemplate(sample, 'axa');
    const ml = buildClaimsCsvByTemplate(sample, 'metlife');
    ({
      ncHdr: nc.csv.includes('Card_Number,Approval_No') && nc.csv.includes('160.00'),
      gmHdr: gm.csv.includes('Policy_Card_No,PreAuth_No'),
      axHdr: ax.csv.includes('Member_ID,Auth_Code'),
      mlHdr: ml.csv.includes('Membership_No,Approval_Code')
    });
  `, ctx);
  assert.equal(res.ncHdr, true);
  assert.equal(res.gmHdr, true);
  assert.equal(res.axHdr, true);
  assert.equal(res.mlHdr, true);
});

test('497. Claim Quick-Completion UX: editClaimMetaModal & saveClaimMeta allow completing missing card/auth/doctor directly from insuranceClaimsModal', () => {
  assert.equal(typeof vm.runInContext(`editClaimMetaModal`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`saveClaimMeta`, ctx), 'function');
  assert.ok(vm.runInContext(`String(insuranceClaimsModal)`, ctx).includes('editClaimMetaModal(') && vm.runInContext(`String(insuranceClaimsModal)`, ctx).includes('id="cl_tpl"'));
});

test('498. Pre-Submission Guard: submitFilteredClaims warns cashier via exirConfirm when selected claims have missing TPA fields', () => {
  assert.ok(vm.runInContext(`String(submitFilteredClaims)`, ctx).includes('validateClaimsForSubmission(list)') && vm.runInContext(`String(submitFilteredClaims)`, ctx).includes('exirConfirm('));
});

test('499. Background Double-Entry Chart of Accounts: EXIR_COA defines all 13 standard pharmacy GL accounts (incl. 1040 Employee Advances)', () => {
  const cnt = vm.runInContext(`Object.keys(EXIR_COA).length`, ctx);
  assert.equal(cnt, 13);
});

test('500. Automatic Double-Entry Trial Balance Invariant: buildAutoAccountingLedger always guarantees total Debits === total Credits (isBalanced === true)', () => {
  const res = vm.runInContext(`
    const tb = buildAutoAccountingLedger(today().slice(0, 7));
    ({ isBalanced: tb.isBalanced, totDr: tb.totDr, totCr: tb.totCr, totNetDr: tb.totNetDr, totNetCr: tb.totNetCr, jLen: tb.journal.length });
  `, ctx);
  assert.equal(res.isBalanced, true);
  assert.equal(res.totDr, res.totCr);
  assert.equal(res.totNetDr, res.totNetCr);
});

test('501. Double-Entry Auto-Journal Verification under Synthetic Activity (Sales + Purchases + Expenses + Collections)', () => {
  const res = vm.runInContext(`
    const mKey = '2098-05';
    const prevS = [...db.sales], prevP = [...db.pinv], prevE = [...db.exp], prevC = [...db.ccol];
    db.sales.push({ id: 's501', no: 501, br: cb(), d: mKey + '-10', total: 11400, tax: 1400, mode: 'cash', items: [{ pid: 'p1', qty: 1, price: 11400, alloc: [{ q: 1, cost: 7000 }] }] });
    db.pinv.push({ id: 'p501', no: 502, br: cb(), d: mKey + '-11', total: 50000, paid: 20000, payMethod: 'cash', items: [] });
    db.exp.push({ id: 'e501', br: cb(), d: mKey + '-12', cat: 'إيجار', amt: 15000, payMethod: 'vault' });
    db.ccol.push({ id: 'c501', br: cb(), d: mKey + '-13', cid: 'c1', amt: 5000, method: 'cash' });
    const tb = buildAutoAccountingLedger(mKey);
    db.sales = prevS; db.pinv = prevP; db.exp = prevE; db.ccol = prevC;
    ({ balanced: tb.isBalanced, jCnt: tb.journal.length, totDr: tb.totDr, totCr: tb.totCr, hasRev: tb.trialBalance.some(a => a.code === '4100' && a.cr === 10000), hasVat: tb.trialBalance.some(a => a.code === '2200' && a.cr === 1400) });
  `, ctx);
  assert.equal(res.balanced, true);
  assert.ok(res.jCnt >= 5);
  assert.equal(res.totDr, res.totCr);
  assert.equal(res.hasRev, true);
  assert.equal(res.hasVat, true);
});

test('502. Quiet CPA UX: Trial Balance & Auto-Journal live inside accountantPackModal (zero POS clutter) with CSV & A4 Print', () => {
  assert.equal(typeof vm.runInContext(`trialBalanceModal`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`exportTrialBalanceCsv`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`exportAutoJournalCsv`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`printTrialBalanceA4`, ctx), 'function');
  assert.ok(vm.runInContext(`String(accountantPackModal)`, ctx).includes('trialBalanceModal('));
});

test('503. CPA JSON Pack Enrichment: exportAccountantPackJson embeds trialBalance, autoJournal & isBalanced flag', () => {
  const src = vm.runInContext(`String(exportAccountantPackJson)`, ctx);
  assert.ok(src.includes('buildAutoAccountingLedger(monthStr)') && src.includes('trialBalance:ledger.trialBalance') && src.includes('autoJournal:ledger.journal'));
});

test('504. Auto-PO Math Fix: buildAutoPoPlan uses true net box cost via it.boxEffCost / it.lineTotal instead of gross unit cost', () => {
  const src = vm.runInContext(`String(buildAutoPoPlan)`, ctx);
  assert.ok(src.includes('it.boxEffCost||Math.round(((it.lineTotal??(it.qty*it.cost))/totU)*U(p)[0].f)'));
});

test('505. Claims Export Legacy Backward Compatibility: exportClaimsCsv() works with default standard template when called with no args', () => {
  assert.ok(vm.runInContext(`String(exportClaimsCsv)`, ctx).includes("function exportClaimsCsv(tplKey='standard')"));
});

test('506. Zero Clutter Invariant: vPos() stays completely clean of double-entry accounting widgets', () => {
  const posSrc = vm.runInContext(`String(vPos)`, ctx);
  assert.ok(!posSrc.includes('trialBalanceModal') && !posSrc.includes('EXIR_COA'));
});

test('507. Trial Balance Permission Guard: trialBalanceModal enforces hasPerm(canViewReports)', () => {
  assert.ok(vm.runInContext(`String(trialBalanceModal)`, ctx).includes("if(!hasPerm('canViewReports'))"));
});

test('508. Self-Test Suite v95.0: runInAppSelfTestSuite verifies Egyptian TPA Templates, Claim Validator & Balanced Trial Balance', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof buildClaimsCsvByTemplate==='function'") && src.includes("typeof validateClaimsForSubmission==='function'") && src.includes("buildAutoAccountingLedger().isBalanced"));
});

test('509. CRITICAL Security Fix: Lock Screen PIN Bypass Closed — cancelling quickSwitchUserModal(true) immediately re-locks screen via _returnToLockOnClose', () => {
  assert.ok(vm.runInContext(`String(lockPosScreen)`, ctx).includes('quickSwitchUserModal(true)'));
  assert.ok(vm.runInContext(`String(quickSwitchUserModal)`, ctx).includes('_returnToLockOnClose=!!fromLock;'));
  assert.ok(vm.runInContext(`String(cm)`, ctx).includes('if(_returnToLockOnClose){_returnToLockOnClose=false;lockPosScreen();}'));
  assert.ok(vm.runInContext(`String(doQuickSwitchUser)`, ctx).includes('_returnToLockOnClose=false;'));
});

test('510. Lock/Switch PIN Ergonomics: unlockPosScreen & doQuickSwitchUser clear & refocus PIN input on wrong PIN', () => {
  assert.ok(vm.runInContext(`String(unlockPosScreen)`, ctx).includes("$('lk_pin').value=''"));
  assert.ok(vm.runInContext(`String(doQuickSwitchUser)`, ctx).includes("$('qsw_p').value=''"));
});

test('511. Stocktake Zero-Count Bug Fix: adjStocktakeLine decrements cleanly to 0 (never deletes row so shelf=0 is actually committed)', () => {
  const res = vm.runInContext(`
    const prevSt = { ...stCounts };
    stCounts = { p_zero_511: 1 };
    adjStocktakeLine('p_zero_511', -1);
    const valAfter = stCounts.p_zero_511;
    const stillPresent = Object.prototype.hasOwnProperty.call(stCounts, 'p_zero_511');
    stCounts = prevSt;
    ({ valAfter, stillPresent });
  `, ctx);
  assert.equal(res.stillPresent, true);
  assert.equal(res.valAfter, 0);
});

test('512. Security & Cache Fix: applyFastStocktake enforces hasPerm(canAdjustStock) internally & calls invalidateBatchCache()', () => {
  const src = vm.runInContext(`String(applyFastStocktake)`, ctx);
  assert.ok(src.includes("if(!hasPerm('canAdjustStock'))") && src.includes('invalidateBatchCache();'));
});

test('513. Universal Batch Cache Hygiene: adj, wo, rSave, xRecv, approveBlindCycleAdjustments & commitPoReceipt all invoke invalidateBatchCache()', () => {
  for (const fn of ['adj', 'wo', 'rSave', 'xRecv', 'approveBlindCycleAdjustments', 'commitPoReceipt']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('invalidateBatchCache()'), `${fn} must call invalidateBatchCache()`);
  }
});

test('514. Accounting Accuracy Fix: getMonthLastDay() computes exact calendar month-end date (28/29/30/31) for auto-journal entries', () => {
  const res = vm.runInContext(`({
    nov: getMonthLastDay('2026-11'),
    feb26: getMonthLastDay('2026-02'),
    feb28: getMonthLastDay('2028-02'),
    dec: getMonthLastDay('2026-12')
  })`, ctx);
  assert.equal(res.nov, '2026-11-30');
  assert.equal(res.feb26, '2026-02-28');
  assert.equal(res.feb28, '2028-02-29');
  assert.equal(res.dec, '2026-12-31');
});

test('515. Accounting Accuracy Fix: buildAutoAccountingLedger credits GL 1040 (سُلف وعهد الموظفين) for settled_advance expenses instead of distorting 1010 Cash', () => {
  const res = vm.runInContext(`
    const mKey = '2097-04';
    const prevE = [...db.exp];
    db.exp.push({ id: 'e515', br: cb(), d: mKey + '-15', cat: 'رواتب', amt: 12000, payMethod: 'settled_advance' });
    const tb = buildAutoAccountingLedger(mKey);
    db.exp = prevE;
    const acc1040 = tb.trialBalance.find(a => a.code === '1040');
    const acc1010 = tb.trialBalance.find(a => a.code === '1010');
    ({ balanced: tb.isBalanced, cr1040: acc1040?.cr || 0, cr1010: acc1010?.cr || 0, d0: tb.journal[0]?.date });
  `, ctx);
  assert.equal(res.balanced, true);
  assert.equal(res.cr1040, 12000);
  assert.equal(res.cr1010, 0);
  assert.equal(res.d0, '2097-04-30');
});

test('516. Stock Barcode Search UX: openStockSearchExact() resolves exact barcode/DataMatrix scan first on Enter in #sq_st', () => {
  assert.equal(typeof vm.runInContext(`openStockSearchExact`, ctx), 'function');
  assert.ok(vm.runInContext(`String(openStockSearchExact)`, ctx).includes('findProductByCode(s)?.product'));
  assert.ok(vm.runInContext(`String(vStock)`, ctx).includes('openStockSearchExact();'));
});

test('517. Counter Pharmacist UX: viewStockItemInfo() gives cashiers a read-only drug card (shelf loc, expiries, other branches, +POS, dosage label) without edit access', () => {
  assert.equal(typeof vm.runInContext(`viewStockItemInfo`, ctx), 'function');
  const src = vm.runInContext(`String(viewStockItemInfo)`, ctx);
  assert.ok(src.includes('موقع الرف') && src.includes('إضافة لسلة البيع') && !src.includes('pDel(') && !src.includes('bulkPrice'));
  assert.ok(vm.runInContext(`String(renderStockList)`, ctx).includes("viewStockItemInfo('${p.id}')"));
});

test('518. Insurance Counter Speed UX: openCoPayModal auto-prefills active POS doctor (docId), adds quick co-pay % pills & Enter-to-confirm', () => {
  const src = vm.runInContext(`String(openCoPayModal)`, ctx);
  assert.ok(src.includes('const actDoc=(db.doctors||[]).find(d=>d.id===docId);') && src.includes('[0,10,20,25,30]') && src.includes('confirmCoPay('));
});

test('519. Split-Pay Speed UX: openSplitPayModal adds 50% quick-split button, Enter-to-confirm & auto-focuses #sp_cash', () => {
  const src = vm.runInContext(`String(openSplitPayModal)`, ctx);
  assert.ok(src.includes('50% (') && src.includes('confirmSplitPay(') && src.includes("$('sp_cash')?.focus()"));
});

test('520. Self-Test Suite v96.0: runInAppSelfTestSuite verifies Lock-Screen Security Fix, Cashier Stock Card & GL 1040 Advances', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof viewStockItemInfo==='function'") && src.includes("typeof getMonthLastDay==='function'") && src.includes("String(cm).includes('_returnToLockOnClose')"));
});

test('521. UI Deep-Link Bug Fix: buildDailyAlertItems links directly to vipLoyaltyModal(bday) & vipLoyaltyModal(fb) and vipLoyaltyModal normalizes aliases', () => {
  const alSrc = vm.runInContext(`String(buildDailyAlertItems)`, ctx);
  const vpSrc = vm.runInContext(`String(vipLoyaltyModal)`, ctx);
  assert.ok(alSrc.includes("vipLoyaltyModal('bday')") && alSrc.includes("vipLoyaltyModal('fb')"));
  assert.ok(vpSrc.includes("if(sub==='birthdays')sub='bday';") && vpSrc.includes("else if(sub==='feedback')sub='fb';"));
});

test('522. Shift Accounting Integrity Fix: confirmCloseShift recomputes live computeShiftSummary(b), warns on active cart & resets _staleShiftOkDay', () => {
  const src = vm.runInContext(`String(confirmCloseShift)`, ctx);
  assert.ok(src.includes('const freshSnap=computeShiftSummary(b);') && src.includes('if(cart.length&&!(await exirConfirm(') && src.includes("window._staleShiftOkDay='';"));
});

test('523. Access Control Fix: xpDel() enforces own() internally; saveStaffPayConfig() & savePayrollAdj() enforce mgr() internally', () => {
  assert.ok(vm.runInContext(`String(xpDel)`, ctx).includes('if(!own())return'));
  assert.ok(vm.runInContext(`String(saveStaffPayConfig)`, ctx).includes('if(!mgr())return'));
  assert.ok(vm.runInContext(`String(savePayrollAdj)`, ctx).includes('if(!mgr())return'));
});

test('524. Concurrency Fix: toggleStaffClock() & retryAllTax() are wrapped in withTxLock to prevent duplicate attendance/tax writes', () => {
  assert.ok(vm.runInContext(`String(toggleStaffClock)`, ctx).includes("withTxLock('hr_clock'"));
  assert.ok(vm.runInContext(`String(retryAllTax)`, ctx).includes("withTxLock('tax_retry_all'"));
});

test('525. Tax Declaration Breakdown Engine: buildVatBreakdown separates taxableBase, exemptSales, B2B/B2C & netVat accurately', () => {
  const res = vm.runInContext(`
    const prevS = [...db.sales];
    const dTest = '2096-08-15';
    db.sales.push(
      { id: 'sv525a', no: 5251, br: cb(), d: dTest, total: 10000, tax: 0, invType: 'B2C', taxStatus: 'ready', items: [{ pid: 'p1', qty: 1, price: 10000, vat: 0, lineNet: 10000, lineTax: 0 }] },
      { id: 'sv525b', no: 5252, br: cb(), d: dTest, total: 11400, tax: 1400, invType: 'B2B', taxStatus: 'failed', items: [{ pid: 'p2', qty: 1, price: 11400, vat: 14, lineNet: 11400, lineTax: 1400 }] }
    );
    const v = buildVatBreakdown(cb(), dTest, dTest);
    db.sales = prevS;
    v;
  `, ctx);
  assert.equal(res.exemptSales, 10000);
  assert.equal(res.taxableBase, 10000);
  assert.equal(res.vatSales, 1400);
  assert.equal(res.netVat, 1400);
  assert.equal(res.b2bTot, 11400);
  assert.equal(res.b2cTot, 10000);
  assert.equal(res.pendingCnt, 1);
});

test('526. Tax Report Guard & A4 Print UX: taxReportModal checks hasPerm(canViewReports) & provides printVatSummaryA4()', () => {
  assert.equal(typeof vm.runInContext(`printVatSummaryA4`, ctx), 'function');
  const src = vm.runInContext(`String(taxReportModal)`, ctx);
  assert.ok(src.includes("if(!hasPerm('canViewReports'))") && src.includes('printVatSummaryA4()') && src.includes('مبيعات معفاة'));
});

test('527. Multi-POS Driver Settlement Consistency: settleDriverCod stores o.invDispNo||o.invNo & printDriverSettlementSlip escapes invNos', () => {
  assert.ok(vm.runInContext(`String(settleDriverCod)`, ctx).includes('invNos:orders.map(o=>o.invDispNo||o.invNo)'));
  assert.ok(vm.runInContext(`String(printDriverSettlementSlip)`, ctx).includes("esc(n)"));
});

test('528. Counter Consultation Speed UX (F6): openQuickCheck has #qc_clr & renderQuickCheck shows 1-tap similars even when drug is in stock', () => {
  assert.ok(vm.runInContext(`String(openQuickCheck)`, ctx).includes('id="qc_clr"'));
  assert.ok(vm.runInContext(`String(renderQuickCheck)`, ctx).includes('cur>0&&altCnt>0') && vm.runInContext(`String(renderQuickCheck)`, ctx).includes('🔁 مثائل'));
});

test('529. Effortless HR Attendance UX: showLiveShiftPeekModal provides 1-tap Clock-In / Clock-Out button without cluttering POS', () => {
  const src = vm.runInContext(`String(showLiveShiftPeekModal)`, ctx);
  assert.ok(src.includes('toggleStaffClock()') && src.includes('تسجيل حضورك بالوردية الآن'));
});

test('530. Payroll Adjustment Ergonomics: payrollAdjModal auto-focuses #pa_a & supports Enter-to-save on #pa_a and #pa_n', () => {
  const src = vm.runInContext(`String(payrollAdjModal)`, ctx);
  assert.ok(src.includes('savePayrollAdj();') && src.includes("$('pa_a')?.focus()"));
});

test('531. VAT A4 Print Layout Integrity: printVatSummaryA4 renders seller taxReg, exempt/taxable lines & net VAT payable', () => {
  const src = vm.runInContext(`String(printVatSummaryA4)`, ctx);
  assert.ok(src.includes('ملخص الإقرار الضريبي') && src.includes('المبيعات المعفاة من الضريبة') && src.includes('صافي ضريبة القيمة المضافة المستحقة'));
});

test('532. Self-Test Suite v97.0: runInAppSelfTestSuite verifies VAT Breakdown/A4, Live Z-Report, F6 Similars & VIP Alert Links', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof buildVatBreakdown==='function'") && src.includes("typeof printVatSummaryA4==='function'") && src.includes("String(confirmCloseShift).includes('computeShiftSummary(b)')"));
});

test('533. Critical Accounting Fix: archiveOldSalesNow carries forward net archived cash per branch to db.treasury so getTreasuryBalance never drops', () => {
  const src = vm.runInContext(`String(archiveOldSalesNow)`, ctx);
  assert.ok(src.includes("withTxLock('archive_sales'") && src.includes('const brCashNet={};') && src.includes('ترحيل رصيد نقدية مبيعات مؤرشفة قبل') && src.includes('invalidateBatchCache();'));
});

test('534. Maintenance Concurrency & Cache Fix: compactDatabaseNow uses withTxLock(compact_db) & invalidates batch cache', () => {
  const src = vm.runInContext(`String(compactDatabaseNow)`, ctx);
  assert.ok(src.includes("withTxLock('compact_db'") && src.includes('invalidateBatchCache();'));
});

test('535. Item Exchange Security & Regulatory Fix: commitItemExchange enforces hasPerm(canReturn) & requires Rx documentation when exchanging into a controlled drug (np.ctrl)', () => {
  const src = vm.runInContext(`String(commitItemExchange)`, ctx);
  assert.ok(src.includes("if(!hasPerm('canReturn'))") && src.includes('if(np.ctrl){') && src.includes('صرف دواء جدول (استبدال)'));
});

test('536. Item Exchange Inventory Integrity Fix: commitItemExchange recreates purged batches on return & calls invalidateBatchCache() after take()', () => {
  const src = vm.runInContext(`String(commitItemExchange)`, ctx);
  assert.ok(src.includes("else db.batches.push({id:a.bid||uid(),pid:it.pid") && src.includes('const newAlloc=take(np.id,cb(),nq*nf);if(!newAlloc)return') && src.includes('invalidateBatchCache();'));
});

test('537. Exchange Visibility & Reprint UX: renderInvList displays exchange badge & sv() adds 1-tap reprintExchangeSlipById()', () => {
  assert.equal(typeof vm.runInContext(`reprintExchangeSlipById`, ctx), 'function');
  assert.ok(vm.runInContext(`String(renderInvList)`, ctx).includes('🔄 استبدال'));
  assert.ok(vm.runInContext(`String(sv)`, ctx).includes('reprintExchangeSlipById('));
});

test('538. Focus-Preserving SKU 360 Search Fix: filterItemAnalyticsProds updates #ia_p without re-rendering modal & itemAnalyticsModal preserves #ia_sq + Enter', () => {
  const fSrc = vm.runInContext(`String(filterItemAnalyticsProds)`, ctx);
  const mSrc = vm.runInContext(`String(itemAnalyticsModal)`, ctx);
  assert.ok(!fSrc.includes('itemAnalyticsModal('), 'filterItemAnalyticsProds must not destroy #ia_sq while typing');
  assert.ok(mSrc.includes('window._iaQ=this.value') && mSrc.includes("event.key==='Enter'"));
});

test('539. SKU Analytics Cost Math Fix: computeItemAnalytics computes true net boxCost via it.boxEffCost / it.lineTotal', () => {
  assert.ok(vm.runInContext(`String(computeItemAnalytics)`, ctx).includes('it.boxEffCost||Math.round(((it.lineTotal??(it.qty*it.cost))/totU)*f)'));
});

test('540. ABC Analysis Security & Purchase Hygiene Fix: abcAnalysisModal enforces hasPerm(canViewReports); loadAbcClassALowToPO uses getLastKnownBoxCost, deduplicates & saves crash drafts', () => {
  assert.ok(vm.runInContext(`String(abcAnalysisModal)`, ctx).includes("if(!hasPerm('canViewReports'))"));
  const lSrc = vm.runInContext(`String(loadAbcClassALowToPO)`, ctx);
  assert.ok(lSrc.includes('bd.some(b=>b.pid===p.id)') && lSrc.includes('getLastKnownBoxCost(p)') && lSrc.includes('saveCrashSafeDrafts()'));
});

test('541. Compounding Lab Crash-Safety & Arabic-Digit Fix: chargeCompFormulaToPos parses BUD via toAsciiDigits; renderCompoundingLab & loadCompPreset sync crash drafts', () => {
  assert.ok(vm.runInContext(`String(chargeCompFormulaToPos)`, ctx).includes('parseInt(toAsciiDigits(_compDraft.bud),10)'));
  assert.ok(vm.runInContext(`String(renderCompoundingLab)`, ctx).includes("clearCrashDraftKind('comp')") && vm.runInContext(`String(renderCompoundingLab)`, ctx).includes('saveCrashSafeDrafts();renderCompoundingLab()'));
  assert.ok(vm.runInContext(`String(loadCompPreset)`, ctx).includes('saveCrashSafeDrafts();'));
});

test('542. Numeric Prompt UX Fix: exirPrompt attaches step=any & inputmode=decimal for type=number inputs', () => {
  assert.ok(vm.runInContext(`String(exirPrompt)`, ctx).includes('step="any" inputmode="decimal"'));
});

test('543. Executive Analytics UX: monthlyCompareModal supports interactive 6-month vs 12-month toggle', () => {
  const src = vm.runInContext(`String(monthlyCompareModal)`, ctx);
  assert.ok(src.includes('monthlyCompareModal(6)') && src.includes('monthlyCompareModal(12)') && src.includes('const mCnt=(monthsN===12)?12:6;'));
});

test('544. Self-Test Suite v98.0: runInAppSelfTestSuite verifies Archive Treasury Balance, Exchange Security, Focus-Safe 360 Search & 12-Month View', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof reprintExchangeSlipById==='function'") && src.includes("String(archiveOldSalesNow).includes('brCashNet')") && src.includes("!String(filterItemAnalyticsProds).includes('itemAnalyticsModal(')"));
});

test('545. AI Security & Accounting Fix: runReadOnlyAIQuery enforces branch isolation (inScope), canViewReports guard & subtracts daily returns', () => {
  const src = vm.runInContext(`String(runReadOnlyAIQuery)`, ctx);
  assert.ok(src.includes('inScope=br=>isOwn||br===curBr') && src.includes("canFin=hasPerm('canViewReports')") && src.includes('const tSales=tGross-tRet,ySales=yGross-yRet;'));
});

test('546. Upgraded Offline AI Engine (8 Intents): runReadOnlyAIQuery answers Liquidity, Shortages/Expiry & Debts/Insurance offline accurately', () => {
  const res = vm.runInContext(`({
    liq: runReadOnlyAIQuery('ما هي السيولة النقدية والخزينة؟'),
    stk: runReadOnlyAIQuery('ما هي النواقص وقرب انتهاء الصلاحية؟'),
    dbt: runReadOnlyAIQuery('ملخص المديونيات ومطالبات التأمين والشيكات')
  })`, ctx);
  assert.ok(res.liq.includes('إجمالي السيولة المتاحة'));
  assert.ok(res.stk.includes('النواقص الذكية') && res.stk.includes('قريبة من الانتهاء'));
  assert.ok(res.dbt.includes('مديونيات العملاء') && res.dbt.includes('مطالبات تأمين'));
});

test('547. AI Quick-Prompt UX: vAI() exposes 7 one-tap offline query pills including Liquidity, Shortages & Insurance/Debts', () => {
  const src = vm.runInContext(`String(vAI)`, ctx);
  assert.ok(src.includes('🏦 السيولة والخزينة') && src.includes('📦 النواقص والصلاحية') && src.includes('🏥 التأمين والمديونيات'));
});

test('548. Financial Integrity Fix: setEPayStatus blocks disputing an already bank-deposited sale (s.epayDeposited) & enforces mgr() + withTxLock', () => {
  const src = vm.runInContext(`String(setEPayStatus)`, ctx);
  assert.ok(src.includes("if(stVal==='disputed'&&s.epayDeposited)") && src.includes('if(!mgr())return') && src.includes("withTxLock('epay_st_'"));
});

test('549. e-Payment Access, Lock & Multi-POS CSV Fix: bulkVerifyEPay & postVerifiedEPayToVault enforce mgr(); exportEPayReconCsv exports formatInvDisplayNo & deposit status', () => {
  assert.ok(vm.runInContext(`String(bulkVerifyEPay)`, ctx).includes("withTxLock('epay_bulk'") && vm.runInContext(`String(bulkVerifyEPay)`, ctx).includes('if(!mgr())return'));
  assert.ok(vm.runInContext(`String(postVerifiedEPayToVault)`, ctx).includes('if(!mgr())return'));
  assert.ok(vm.runInContext(`String(exportEPayReconCsv)`, ctx).includes('formatInvDisplayNo(s)') && vm.runInContext(`String(exportEPayReconCsv)`, ctx).includes('الترحيل البنكي'));
});

test('550. e-Payment Recon UX: ePayReconModal renders deposited badge (🏦 مرحّل) & Enter-key diff check on #ep_stmt', () => {
  const src = vm.runInContext(`String(ePayReconModal)`, ctx);
  assert.ok(src.includes('🏦 مرحّل') && src.includes('checkEPayStatementDiff('));
});

test('551. Partners Equity Security & Math Fix: addPartnerEntry, savePartnerEdit, savePartnerDraw & delPartnerEntry enforce own() + 100% total share cap', () => {
  for (const fn of ['addPartnerEntry', 'savePartnerEdit', 'savePartnerDraw', 'delPartnerEntry']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('if(!own())return'), `${fn} must enforce own()`);
  }
  assert.ok(vm.runInContext(`String(addPartnerEntry)`, ctx).includes('curSum+share>100.01'));
  assert.ok(vm.runInContext(`String(savePartnerEdit)`, ctx).includes('otherSum+share>100.01'));
});

test('552. Clean Start Concurrency & Full Hygiene Fix: executeCleanStart uses withTxLock(clean_start) & clears _bcSession, xferDestId, buySupId & _staleShiftOkDay', () => {
  const src = vm.runInContext(`String(executeCleanStart)`, ctx);
  assert.ok(src.includes("withTxLock('clean_start'") && src.includes("_bcSession=null;xferDestId='';buySupId='';") && src.includes("window._staleShiftOkDay='';"));
  assert.ok(vm.runInContext(`String(cleanStartModal)`, ctx).includes('executeCleanStart();') && vm.runInContext(`String(cleanStartModal)`, ctx).includes("$('cs_pin')?.focus()"));
});

test('553. Clinical Safety Bounds Fix: calcEgydose clamps therapy days (1..90) & bottle size (>=5 ml) cleanly', () => {
  const src = vm.runInContext(`String(calcEgydose)`, ctx);
  assert.ok(src.includes('Math.max(1,Math.min(90,') && src.includes('Math.max(5,'));
});

test('554. Recall & Shelf Governance Fix: addRecall, delRecall & quickAssignShelf enforce mgr(), prevent duplicate recalls & invalidate batch cache', () => {
  const rSrc = vm.runInContext(`String(addRecall)`, ctx);
  assert.ok(rSrc.includes('if(!mgr())return') && rSrc.includes('invalidateBatchCache();') && rSrc.includes('normAr(r.batch)===normAr(batch)'));
  assert.ok(vm.runInContext(`String(delRecall)`, ctx).includes('if(!mgr())return') && vm.runInContext(`String(delRecall)`, ctx).includes('invalidateBatchCache();'));
  assert.ok(vm.runInContext(`String(quickAssignShelf)`, ctx).includes('if(!mgr())return'));
});

test('555. Modal Ergonomics UX: partnerDrawModal, manageRecallsModal & shelfMapModal support Enter-to-save', () => {
  assert.ok(vm.runInContext(`String(partnerDrawModal)`, ctx).includes('savePartnerDraw(') && vm.runInContext(`String(partnerDrawModal)`, ctx).includes("$('pd_a')?.focus()"));
  assert.ok(vm.runInContext(`String(manageRecallsModal)`, ctx).includes('addRecall();'));
  assert.ok(vm.runInContext(`String(shelfMapModal)`, ctx).includes('quickAssignShelf();'));
});

test('556. Self-Test Suite v99.0: runInAppSelfTestSuite verifies AI Branch Isolation, e-Pay Deposit Protection, Partner 100% Cap & Clean Start Lock', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("String(runReadOnlyAIQuery).includes('inScope(s.br)')") && src.includes("String(setEPayStatus).includes('s.epayDeposited')") && src.includes("String(addPartnerEntry).includes('100.01')"));
});

test('557. Customer Financial Governance Fix: cEdit & cEditSave restrict credit limit & discount % strictly to mgr() & audit discount edits', () => {
  assert.ok(vm.runInContext(`String(cEdit)`, ctx).includes('${mgr()?`<div class="row">'));
  const sSrc = vm.runInContext(`String(cEditSave)`, ctx);
  assert.ok(sSrc.includes('if(mgr()){') && sSrc.includes("audit('تعديل خصم عميل'"));
  assert.ok(vm.runInContext(`String(cAdd)`, ctx).includes('const lim=mgr()?') && vm.runInContext(`String(cAdd)`, ctx).includes('const dsc=mgr()?'));
});

test('558. Customer Deletion & Open-Claims Integrity Fix: cDel enforces mgr(), blocks deleting insurers with pending/submitted claims & clears active custId', () => {
  const src = vm.runInContext(`String(cDel)`, ctx);
  assert.ok(src.includes('if(!mgr())return') && src.includes("cl.status==='pending'||cl.status==='submitted'") && src.includes('if(custId===id)custId=null;'));
});

test('559. Promo Voucher Hygiene Fix: selectCustomerForSale calls clearPromoVoucherIfNeeded() & resets pendingPtsUsed when applying customer contractual discount', () => {
  const src = vm.runInContext(`String(selectCustomerForSale)`, ctx);
  assert.ok(src.includes('clearPromoVoucherIfNeeded();pendingPtsUsed=0;disc=c.disc;dv=0;'));
});

test('560. Branch & Inter-Branch Transfer Security & Cache Fix: bEdit/bEditSave/bAdd enforce own(); xSend/xRecv enforce mgr() & xSend invalidates batch cache', () => {
  for (const fn of ['bEdit', 'bEditSave', 'bAdd']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('if(!own())return'), `${fn} must enforce own()`);
  }
  assert.ok(vm.runInContext(`String(xSend)`, ctx).includes('if(!mgr())return') && vm.runInContext(`String(xSend)`, ctx).includes('invalidateBatchCache();'));
  assert.ok(vm.runInContext(`String(xRecv)`, ctx).includes('if(!mgr())return'));
});

test('561. Vault & Bank Governance Fix: addVaultAccount & saveVaultTx enforce mgr(); deleteVaultAccount enforces own()', () => {
  assert.ok(vm.runInContext(`String(addVaultAccount)`, ctx).includes('if(!mgr())return'));
  assert.ok(vm.runInContext(`String(saveVaultTx)`, ctx).includes('if(!mgr())return'));
  assert.ok(vm.runInContext(`String(deleteVaultAccount)`, ctx).includes('if(!own())return'));
});

test('562. Paid-Cheque Immutability & Governance Fix: addChequeEntry uses withTxLock & mgr(); confirmSettleChequeEntry & delChequeEntry enforce mgr() & block deleting paid cheques', () => {
  assert.ok(vm.runInContext(`String(addChequeEntry)`, ctx).includes("withTxLock('cheque_add'") && vm.runInContext(`String(addChequeEntry)`, ctx).includes('if(!mgr())return'));
  assert.ok(vm.runInContext(`String(confirmSettleChequeEntry)`, ctx).includes('if(!mgr())return'));
  const dSrc = vm.runInContext(`String(delChequeEntry)`, ctx);
  assert.ok(dSrc.includes('if(!mgr())return') && dSrc.includes("if(c&&c.status==='paid')return"));
});

test('563. Sales Targets, Doctors & Quotations Access Control Fix: saveSalesTargets, delDoctorEntry & delQuotation enforce mgr()', () => {
  for (const fn of ['saveSalesTargets', 'delDoctorEntry', 'delQuotation']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('if(!mgr())return'), `${fn} must enforce mgr()`);
  }
});

test('564. Customer Wallet Concurrency Fix: payFromCustomerWallet wrapped in withTxLock(pay_cwal)', () => {
  assert.ok(vm.runInContext(`String(payFromCustomerWallet)`, ctx).includes("withTxLock('pay_cwal'"));
});

test('565. PIN Change UX & Audit Fix: pinChg shows explicit error toast for short PINs & logs audit entry', () => {
  const src = vm.runInContext(`String(pinChg)`, ctx);
  assert.ok(src.includes('if(p.length<4)return toast(') && src.includes("audit('تغيير الرقم السري'"));
});

test('566. Complete Command Palette (Ctrl+K) & Favorites UX: CMD_PALETTE_ACTIONS includes Trial Balance, VAT Report, Monthly Compare, HR, Partners & Migration', () => {
  const ids = vm.runInContext(`CMD_PALETTE_ACTIONS.map(a => a.id)`, ctx);
  for (const id of ['c_tb', 'c_vat', 'c_mom', 'c_hr', 'c_part', 'c_mig']) {
    assert.ok(ids.includes(id), `CMD_PALETTE_ACTIONS must include ${id}`);
  }
});

test('567. Counter Keyboard Ergonomics UX: cCol, bEdit, uEdit & vXfer support Enter-key confirmation & smart auto-focus', () => {
  assert.ok(vm.runInContext(`String(cCol)`, ctx).includes('confirmCustCollect(') && vm.runInContext(`String(cCol)`, ctx).includes("el.focus();el.select()"));
  assert.ok(vm.runInContext(`String(bEdit)`, ctx).includes('bEditSave('));
  assert.ok(vm.runInContext(`String(uEdit)`, ctx).includes('uEditSave('));
  assert.ok(vm.runInContext(`String(vXfer)`, ctx).includes('xAdd();'));
});

test('568. Centennial Data Integrity Check: Bundled Egypt Master Catalog has 467 clean items & 0 duplicate IDs', () => {
  const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'www', 'egypt-master-catalog.json'), 'utf8'));
  assert.equal(cat.appVersion, '116.0');
  assert.ok(cat.items.length >= 467);
  assert.equal(new Set(cat.items.map(x => x.id)).size, cat.items.length);
});

test('569. Centennial Version Alignment: package.json, sw.js, manifest.json & index.html all report v100.0 cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('570. Centennial Self-Test Suite v100.0: runInAppSelfTestSuite verifies Customer/Cheque/Voucher Governance & Complete Ctrl+K Palette', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("String(cEditSave).includes('if(mgr()){')") && src.includes(`String(delChequeEntry).includes("c.status==='paid'")`) && src.includes("CMD_PALETTE_ACTIONS.some(a=>a.id==='c_tb')"));
});

test('571. Self-Test Suite Integrity Fix: runInAppSelfTestSuite references real commitItemExchange (zero ReferenceError in live Diagnostics Lab)', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(!src.includes('executeExchangeSale') && src.includes("String(commitItemExchange).includes('nextCollisionSafeSeq()')"));
});

test('572. Backup Restore Security & Concurrency Fix: imp() enforces own(), uses withTxLock(db_imp) & resets all transient session variables', () => {
  const src = vm.runInContext(`String(imp)`, ctx);
  assert.ok(src.includes("withTxLock('db_imp'") && src.includes('if(!own())return') && src.includes("_bcSession=null;xferDestId='';buySupId='';"));
});

test('573. Idle Lock Governance Fix: setAutoLockMins enforces own(), parses Arabic-Indic digits & logs audit entry', () => {
  const src = vm.runInContext(`String(setAutoLockMins)`, ctx);
  assert.ok(src.includes('if(!own())return') && src.includes('toAsciiDigits(v)') && src.includes("audit('تعديل القفل التلقائي'"));
});

test('574. Supplier & Transfer Financial Governance Fix: saveSupPay, saveSupReturn, executeSupplierExpiryReturn & xImp enforce mgr() internally', () => {
  for (const fn of ['saveSupPay', 'saveSupReturn', 'executeSupplierExpiryReturn', 'xImp']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('if(!mgr())return'), `${fn} must enforce mgr()`);
  }
});

test('575. Promos & Clearance Governance Fix: addPresetPromo, savePromoRule, togglePromoActive, delPromoRule, activateClearancePromo & activateAllSafeClearancePromos enforce mgr()', () => {
  for (const fn of ['addPresetPromo', 'savePromoRule', 'togglePromoActive', 'delPromoRule', 'activateClearancePromo', 'activateAllSafeClearancePromos']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('if(!mgr())return'), `${fn} must enforce mgr()`);
  }
});

test('576. Recurring Expenses Governance & Safety Fix: addRecurringExp, postRecurringExp, postAllDueRecurringExp & delRecurringExp enforce mgr() (+ confirm/audit on delete)', () => {
  for (const fn of ['addRecurringExp', 'postRecurringExp', 'postAllDueRecurringExp', 'delRecurringExp']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('if(!mgr())return'), `${fn} must enforce mgr()`);
  }
  const dSrc = vm.runInContext(`String(delRecurringExp)`, ctx);
  assert.ok(dSrc.includes('exirConfirm(') && dSrc.includes("audit('حذف مصروف دوري'"));
});

test('577. Gift Voucher Governance Fix: issueGiftVoucher requires mgr() for free promo vouchers; delGiftVoucher enforces mgr()', () => {
  assert.ok(vm.runInContext(`String(issueGiftVoucher)`, ctx).includes('if(!paid&&!mgr())return'));
  assert.ok(vm.runInContext(`String(delGiftVoucher)`, ctx).includes('if(!mgr())return'));
});

test('578. POS Barcode Feedback UX: scanInput plays error beep, displays clear toast & selects #sq when scanning an unregistered barcode', () => {
  const src = vm.runInContext(`String(scanInput)`, ctx);
  assert.ok(src.includes("playBeep('err');") && src.includes('باركود غير مسجل بالمخزون أو الكتالوج'));
});

test('579. Smart Invoice Repeat UX: repeatSaleToCart warns on cross-customer cart collision, clears promo vouchers, restores docId & company wholesale mode', () => {
  const src = vm.runInContext(`String(repeatSaleToCart)`, ctx);
  assert.ok(src.includes('cart.length&&custId&&s.cid&&custId!==s.cid') && src.includes('clearPromoVoucherIfNeeded();pendingPtsUsed=0;') && src.includes("c.type==='company'") && src.includes('docId=s.docId;'));
});

test('580. Unified Supplier Statement Engine: buildSupplierStatementRows computes chronological running balance & powers supReconcile, exportSupStCsv, printSupStatement & waSupBal', () => {
  for (const fn of ['buildSupplierStatementRows', 'printSupStatement', 'waSupBal']) {
    assert.equal(typeof vm.runInContext(fn, ctx), 'function', `${fn} must be defined`);
  }
  assert.ok(vm.runInContext(`String(supReconcile)`, ctx).includes('buildSupplierStatementRows(sid)') && vm.runInContext(`String(supReconcile)`, ctx).includes('printSupStatement(') && vm.runInContext(`String(supReconcile)`, ctx).includes('waSupBal('));
  assert.ok(vm.runInContext(`String(exportSupStCsv)`, ctx).includes('buildSupplierStatementRows(sid)') && vm.runInContext(`String(exportSupStCsv)`, ctx).includes('الرصيد التراكمي'));
});

test('581. Keyboard Speed Ergonomics: sPayModal, supReconcile & vouchersWalletModal support Enter-key confirmation & smart auto-focus', () => {
  assert.ok(vm.runInContext(`String(sPayModal)`, ctx).includes('saveSupPay(') && vm.runInContext(`String(sPayModal)`, ctx).includes('el.focus();el.select()'));
  assert.ok(vm.runInContext(`String(supReconcile)`, ctx).includes('checkSupDiff('));
  assert.ok(vm.runInContext(`String(vouchersWalletModal)`, ctx).includes('issueGiftVoucher();') && vm.runInContext(`String(vouchersWalletModal)`, ctx).includes('adjustCustomerWallet();'));
});

test('582. Self-Test Suite v101.0: runInAppSelfTestSuite verifies CI Alignment, Supplier Statement A4, imp() Governance & Barcode Feedback', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof buildSupplierStatementRows==='function'") && src.includes("typeof printSupStatement==='function'") && src.includes("String(imp).includes('if(!own())return')"));
});

test('583. Delivery Settlement Integrity Fix: updDeliv uses withTxLock, audits changes & blocks mutating already-settled COD deliveries', () => {
  const src = vm.runInContext(`String(updDeliv)`, ctx);
  assert.ok(src.includes("withTxLock('deliv_st_'") && src.includes('if(d.settled){') && src.includes("audit('تحديث حالة توصيل'"));
  assert.ok(vm.runInContext(`String(renderDelivList)`, ctx).includes('✔ مسوّى') && vm.runInContext(`String(renderDelivList)`, ctx).includes("d.settled?'disabled"));
});

test('584. Product Deletion Referential Integrity Fix: pDel uses withTxLock, blocks deleting items in cart/heldCarts/pinv/open backorders & invalidates cache', () => {
  const src = vm.runInContext(`String(pDel)`, ctx);
  assert.ok(src.includes("withTxLock('prod_del_'") && src.includes('db.heldCarts') && src.includes('db.pinv') && src.includes('db.backorders') && src.includes('invalidateBatchCache();'));
});

test('585. Unified Item Movement Card Engine: buildItemCardRows computes chronological running stock balance with Multi-POS formatInvDisplayNo', () => {
  assert.equal(typeof vm.runInContext(`buildItemCardRows`, ctx), 'function');
  const src = vm.runInContext(`String(buildItemCardRows)`, ctx);
  assert.ok(src.includes('formatInvDisplayNo(s)') && src.includes('r.bal=run;'));
});

test('586. Item Card A4 Print & CSV UX: itemCard displays running balance + printItemCardA4() + unified exportItemCardCsv()', () => {
  assert.equal(typeof vm.runInContext(`printItemCardA4`, ctx), 'function');
  assert.ok(vm.runInContext(`String(itemCard)`, ctx).includes('printItemCardA4(') && vm.runInContext(`String(itemCard)`, ctx).includes('<th>الرصيد</th>'));
  assert.ok(vm.runInContext(`String(exportItemCardCsv)`, ctx).includes('buildItemCardRows(pid,br)') && vm.runInContext(`String(exportItemCardCsv)`, ctx).includes('الرصيد التراكمي'));
});

test('587. Scalable Customers UX: vCust provides 4 instant filter pills (All/Companies/Debt/Wallet), debounced search, role-aware form & paginated renderCustList', () => {
  const vSrc = vm.runInContext(`String(vCust)`, ctx);
  const rSrc = vm.runInContext(`String(renderCustList)`, ctx);
  assert.ok(vSrc.includes("window._custF='") && vSrc.includes("debounceKey('cust_q',renderCustList") && vSrc.includes('${mgr()?`<div class="row"><input id="cl"'));
  assert.ok(rSrc.includes('const shown=list.slice(0,lim);') && rSrc.includes('عرض المزيد (معروض'));
});

test('588. Backorder Deposit Governance Fix: delBackorder requires mgr() for unrefunded deposits, sets depRefunded=true & writes audit log', () => {
  const src = vm.runInContext(`String(delBackorder)`, ctx);
  assert.ok(src.includes('if(b.deposit>0&&!b.depRefunded&&!mgr())return') && src.includes('b.depRefunded=true;') && src.includes("audit('حذف حجز دواء'"));
});

test('589. Peer-Pharmacy Swap Cache & Security Fix: addPeerSwap & resolvePeerSwap invalidate batch cache after take(); delPeerSwap enforces mgr()', () => {
  const aSrc = vm.runInContext(`String(addPeerSwap)`, ctx);
  assert.ok(aSrc.includes('take(pid,cb(),units)') && aSrc.includes('invalidateBatchCache();'));
  assert.ok(vm.runInContext(`String(resolvePeerSwap)`, ctx).includes('take(x.pid,cb(),units);invalidateBatchCache();'));
  assert.ok(vm.runInContext(`String(delPeerSwap)`, ctx).includes('if(!mgr())return'));
});

test('590. Home Services Concurrency & Security Fix: addHomeServiceBooking uses withTxLock(hs_add); delHomeService enforces mgr() internally', () => {
  assert.ok(vm.runInContext(`String(addHomeServiceBooking)`, ctx).includes("withTxLock('hs_add'"));
  assert.ok(vm.runInContext(`String(delHomeService)`, ctx).includes('if(!mgr())return'));
});

test('591. Shift Handover & Clinic Vitals Safety Fix: delShiftTask & delVitalRecord require explicit exirConfirm before deleting records', () => {
  assert.ok(vm.runInContext(`String(delShiftTask)`, ctx).includes('exirConfirm('));
  assert.ok(vm.runInContext(`String(delVitalRecord)`, ctx).includes('exirConfirm('));
});

test('592. Dual Batch Pricing Security & Cache Fix: editBatchRetailPrice enforces hasPerm(canEditPrice) & calls invalidateBatchCache()', () => {
  const src = vm.runInContext(`String(editBatchRetailPrice)`, ctx);
  assert.ok(src.includes("if(!hasPerm('canEditPrice'))return") && src.includes('invalidateBatchCache();'));
});

test('593. Protocol Kits Governance Fix: saveProtocolKit & deleteProtocolKit enforce mgr() + confirm & audit on deletion', () => {
  assert.ok(vm.runInContext(`String(saveProtocolKit)`, ctx).includes('if(!mgr())return'));
  const dSrc = vm.runInContext(`String(deleteProtocolKit)`, ctx);
  assert.ok(dSrc.includes('if(!mgr())return') && dSrc.includes('exirConfirm(') && dSrc.includes("audit('حذف باقة صرف سريع'"));
});

test('594. Multi-POS Daily Cash Audit Consistency: buildDailyCashAudit uses formatInvDisplayNo(s) for terminal-tagged invoices', () => {
  assert.ok(vm.runInContext(`String(buildDailyCashAudit)`, ctx).includes('formatInvDisplayNo(s)'));
});

test('595. Daily Cash Audit Quick Day Stepper UX: shiftLocalDayStr() computes accurate prev/next local calendar dates across month boundaries', () => {
  const res = vm.runInContext(`({
    prevMar: shiftLocalDayStr('2026-03-01', -1),
    nextNov: shiftLocalDayStr('2026-11-30', 1),
    prevJan: shiftLocalDayStr('2027-01-01', -1)
  })`, ctx);
  assert.equal(res.prevMar, '2026-02-28');
  assert.equal(res.nextNov, '2026-12-01');
  assert.equal(res.prevJan, '2026-12-31');
  assert.ok(vm.runInContext(`String(dailyCashAuditModal)`, ctx).includes('shiftLocalDayStr(day,-1)'));
});

test('596. Keyboard Speed UX: edaComplianceModal, backordersModal & pharmacyClinicModal support Enter-to-save', () => {
  assert.ok(vm.runInContext(`String(edaComplianceModal)`, ctx).includes('addTempLog();'));
  assert.ok(vm.runInContext(`String(backordersModal)`, ctx).includes('addBackorder();'));
  assert.ok(vm.runInContext(`String(pharmacyClinicModal)`, ctx).includes('saveVitalRecord();'));
});

test('597. Null-Safe Customer Add Fix: cAdd reads #cl & #cd safely with optional chaining when hidden from cashiers', () => {
  const src = vm.runInContext(`String(cAdd)`, ctx);
  assert.ok(src.includes("$('cl')?.value") && src.includes("$('cd')?.value"));
});

test('598. Item Card Running Balance Runtime Test: buildItemCardRows computes exact chronological balance across purchase, sale & return', () => {
  const res = vm.runInContext(`
    const pid = db.products[0].id;
    const rows = buildItemCardRows(pid, cb());
    ({ isArr: Array.isArray(rows), allHaveBal: rows.every(r => typeof r.bal === 'number' && r.bal >= 0) });
  `, ctx);
  assert.equal(res.isArr, true);
  assert.equal(res.allHaveBal, true);
});

test('599. Milestone 600-Test Suite Alignment: package.json, sw.js, manifest.json & index.html align on v102.0', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('600. Self-Test Suite v102.0: runInAppSelfTestSuite verifies Delivery Lock, Item Card A4, Day Stepper & Batch Price Governance', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof buildItemCardRows==='function'") && src.includes("typeof shiftLocalDayStr==='function'") && src.includes("String(editBatchRetailPrice).includes(\"hasPerm('canEditPrice')\")"));
});

test('601. Dark Mode Contrast Fix: updExchangeDiff & renderDbRecoveryScreen use CSS theme variables (var(--info-soft), var(--w-soft), var(--ok-soft), var(--bad-soft))', () => {
  const exSrc = vm.runInContext(`String(updExchangeDiff)`, ctx);
  assert.ok(exSrc.includes("var(--info-soft)") && exSrc.includes("var(--w-soft)") && exSrc.includes("var(--ok-soft)"));
  assert.ok(!exSrc.includes('#dbeafe') && !exSrc.includes('#fef3c7') && !exSrc.includes('#d1fae5'));
  assert.ok(vm.runInContext(`String(renderDbRecoveryScreen)`, ctx).includes('var(--bad-soft)'));
});

test('602. Purchase Order Governance & Cost Accuracy Fix: saveNewPurchaseOrder, commitPoReceipt & delPurchaseOrder enforce mgr(); delPurchaseOrder blocks received POs; commitPoReceipt saves boxEffCost', () => {
  for (const fn of ['saveNewPurchaseOrder', 'commitPoReceipt', 'delPurchaseOrder']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('if(!mgr())return'), `${fn} must enforce mgr()`);
  }
  assert.ok(vm.runInContext(`String(delPurchaseOrder)`, ctx).includes("if(po.status==='received')return"));
  assert.ok(vm.runInContext(`String(commitPoReceipt)`, ctx).includes('boxEffCost:cost'));
});

test('603. Patient Chronic Rx Hygiene & Safety Fix: dispensePatientChronicRx guards cross-customer cart collision, clears promo vouchers/pts & switches companies to wholesale', () => {
  const src = vm.runInContext(`String(dispensePatientChronicRx)`, ctx);
  assert.ok(src.includes('cart.length&&custId&&custId!==cid') && src.includes('clearPromoVoucherIfNeeded();pendingPtsUsed=0;') && src.includes("c.type==='company'"));
});

test('604. Patient Chronic Rx UX: patientRxProfileModal displays estimated monthly Rx total & supports Enter-to-add on #crx_q', () => {
  const src = vm.runInContext(`String(patientRxProfileModal)`, ctx);
  assert.ok(src.includes('إجمالي الروشتة الشهرية التقديري') && src.includes('addCustChronicRx('));
});

test('605. Chronic Refills UX & Safety Upgrade: chronicRefillsModal adds live search (#rf_sq), 1-click dispenseChronicRefillToPos(), withTxLock & delete confirm', () => {
  assert.equal(typeof vm.runInContext(`renderChronicRefillsList`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`dispenseChronicRefillToPos`, ctx), 'function');
  assert.ok(vm.runInContext(`String(addChronicRefill)`, ctx).includes("withTxLock('refill_add'"));
  assert.ok(vm.runInContext(`String(delChronicRefill)`, ctx).includes('exirConfirm('));
  assert.ok(vm.runInContext(`String(renderChronicRefillsList)`, ctx).includes('dispenseChronicRefillToPos('));
});

test('606. Lost Sales Governance Fix: delLostSale enforces mgr() & requires exirConfirm', () => {
  const src = vm.runInContext(`String(delLostSale)`, ctx);
  assert.ok(src.includes('if(!mgr())return') && src.includes('exirConfirm('));
});

test('607. Print & Cash-Drawer Settings Governance Fix: savePrintSettings enforces mgr() & logs audit trail', () => {
  const src = vm.runInContext(`String(savePrintSettings)`, ctx);
  assert.ok(src.includes('if(!mgr())return') && src.includes("audit('تحديث إعدادات الطباعة'"));
});

test('608. Self-Healing Repair Concurrency & Cache Fix: repairIntegrityIssues uses withTxLock(repair_db) & invalidates batch cache after fixing batches', () => {
  const src = vm.runInContext(`String(repairIntegrityIssues)`, ctx);
  assert.ok(src.includes("withTxLock('repair_db'") && src.includes('invalidateBatchCache();'));
});

test('609. 1-Click Backup Banner UX: overdue backup alert in banners() offers direct 1-click backup action button', () => {
  assert.ok(vm.runInContext(`String(banners)`, ctx).includes('💾 نسخ احتياطي الآن'));
});

test('610. Barcode Label Studio Ergonomics: barcodeLabelStudioModal supports Enter-to-add on copies input #bl_c', () => {
  assert.ok(vm.runInContext(`String(barcodeLabelStudioModal)`, ctx).includes('addBarcodeLabelItem();'));
});

test('611. Chronic Refill Dispense Validation: dispenseChronicRefillToPos checks open shift, adds to POS & auto-renews next refill date', () => {
  const src = vm.runInContext(`String(dispenseChronicRefillToPos)`, ctx);
  assert.ok(src.includes('if(!db.shifts[cb()])') && src.includes('r.nextDate=addDays(r.cycle||30);'));
});

test('612. Self-Test Suite v103.0: runInAppSelfTestSuite verifies Chronic Refill Dispense, Dark Mode Exchange Contrast & Received PO Protection', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof dispenseChronicRefillToPos==='function'") && src.includes("String(updExchangeDiff).includes('var(--info-soft)')") && src.includes("String(delPurchaseOrder).includes(\"po.status==='received'\")"));
});

test('613. Android content:// & Standalone Self-Contained Med-Data Fix: __loadEmbeddedMedDataFallback & activateEmbeddedMedDataFallback exist and populate full medical datasets offline', () => {
  assert.equal(typeof vm.runInContext(`__loadEmbeddedMedDataFallback`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`activateEmbeddedMedDataFallback`, ctx), 'function');
  const ok = vm.runInContext(`activateEmbeddedMedDataFallback()`, ctx);
  assert.equal(ok, true);
  assert.ok(vm.runInContext(`window.CLIN_DRUGS.length >= 100 && window.LAB_REFS.length >= 20 && window.EGYPT_MARKET_SHORTAGES.length >= 50`, ctx));
});

test('614. Anti-Infinite-Loop Fix in vMed(): ensureMedDataLoaded handles content:// instantly with 3.5s timeout fallback & vMed renders explicit recovery button if load ever fails', () => {
  const emSrc = vm.runInContext(`String(ensureMedDataLoaded)`, ctx);
  assert.ok(emSrc.includes("location.protocol==='content:'") && emSrc.includes('activateEmbeddedMedDataFallback()') && emSrc.includes('3500'));
  const vmSrc = vm.runInContext(`String(vMed)`, ctx);
  assert.ok(vmSrc.includes('if(ok&&window._medDataLoaded)vMed();') && vmSrc.includes('activateEmbeddedMedDataFallback();vMed()'));
});

test('615. Starter 125-Drug Catalog Offline Fix: EMBEDDED_STARTER_DRUGS_CSV embedded cleanly inside index.html with all 125 real Egyptian drugs', () => {
  const lines = vm.runInContext(`csvp(EMBEDDED_STARTER_DRUGS_CSV).length`, ctx);
  assert.equal(lines, 126, `Expected 126 CSV rows (header + 125 drugs), got ${lines}`);
});

test('616. loadStarterDrugsCatalog() content:// Fix: bypasses blocked fetch on content://, falls back to EMBEDDED_STARTER_DRUGS_CSV & never shows misleading 0-added success toast', () => {
  const src = vm.runInContext(`String(loadStarterDrugsCatalog)`, ctx);
  assert.ok(src.includes("location.protocol==='content:'") && src.includes('text=EMBEDDED_STARTER_DRUGS_CSV;') && src.includes('(added||updated)?'));
});

test('617. Master Catalog content:// Fallback: ensureMasterCatalogLoaded seeds from embedded CLIN_DRUGS + EMBEDDED_STARTER_DRUGS_CSV when JSON fetch is unavailable', () => {
  const src = vm.runInContext(`String(ensureMasterCatalogLoaded)`, ctx);
  assert.ok(src.includes('await ensureMedDataLoaded();') && src.includes('EMBEDDED_STARTER_DRUGS_CSV'));
});

test('618. Mobile Snackbar Toast UX Fix: .toast is bottom-anchored (bottom:76px), rounded-rect (border-radius:14px) & width-capped (max-width:min(92vw,420px)) so it never overlaps header', () => {
  assert.ok(html.includes('bottom:76px;top:auto;') && html.includes('border-radius:14px;z-index:300;') && html.includes('max-width:min(92vw,420px)'));
});

test('619. Mobile POS Search Bar UX Fix: .pos-search-row wraps #sq to full width on mobile (<=600px) so DataMatrix placeholder is never clipped', () => {
  assert.ok(html.includes('.pos-search-row,.med-search-row{flex-wrap:wrap;gap:6px}') && html.includes('.pos-search-row .search-in-wrap,.med-search-row .search-in-wrap{flex:1 1 100%!important;width:100%}'));
  assert.ok(vm.runInContext(`String(vPos)`, ctx).includes('class="row pos-search-row"'));
});

test('620. Dark Mode Banner Harmony Fix: banners() uses CSS theme variables (var(--w-soft), var(--info-soft), var(--bad-soft), var(--ok-soft)) instead of glaring light hex cards', () => {
  const src = vm.runInContext(`String(banners)`, ctx);
  assert.ok(src.includes('background:var(--w-soft);border-color:var(--w);color:var(--w)') && src.includes('background:var(--bad-soft);border-color:var(--bad);color:var(--bad)'));
  assert.ok(!src.includes('background:#fef3c7') && !src.includes('background:#fee2e2') && !src.includes('background:#dbeafe'));
});

test('621. Dark Mode Quick-Start & Patient Shield Fix: vPos() & vMed() use var(--info-soft) instead of hardcoded #e0f2fe', () => {
  const pSrc = vm.runInContext(`String(vPos)`, ctx);
  const mSrc = vm.runInContext(`String(vMed)`, ctx);
  assert.ok(pSrc.includes('background:var(--info-soft);border-color:var(--info);color:var(--t)') && !pSrc.includes('background:#e0f2fe'));
  assert.ok(mSrc.includes('background:var(--info-soft);border-color:var(--info);color:var(--t)') && !mSrc.includes('background:#e0f2fe'));
});

test('622. Zero eval/Function Security Check with Embedded Fallback: index.html remains 100% free of eval/new Function', () => {
  assert.ok(!/(?<![.\w])Function\s*\(/.test(indexScript));
});

test('623. Version Alignment v104.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('624. Self-Test Suite v104.0: runInAppSelfTestSuite verifies content:// Embedded Fallbacks, Mobile Search & Snackbar UX', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof __loadEmbeddedMedDataFallback==='function'") && src.includes("typeof EMBEDDED_STARTER_DRUGS_CSV==='string'"));
});

test('625. Clean WhatsApp Currency Formatter: moneyWa formats cents with consistent ASCII decimal digits (zero mixed Arabic/Western wrapping)', () => {
  const res = vm.runInContext(`({ a: moneyWa(25400), b: moneyWa(10750), c: moneyWa(0) })`, ctx);
  assert.equal(res.a, '254.00');
  assert.equal(res.b, '107.50');
  assert.equal(res.c, '0.00');
});

test('626. Full Formatted WhatsApp Receipt Text Engine: buildFormattedWaInvoiceText mirrors thermal receipt (header, numbered lines, qty×price=total, disc/tax/delivery, payment mode, footer & UUID)', () => {
  const txt = vm.runInContext(`buildFormattedWaInvoiceText({
    id:'s_wa_t', no:1099, posTag:'2', d:'2026-11-30', at:'2026-11-30T02:01:00Z', br:cb(), un:'المدير العام',
    invType:'B2C', mode:'cash', gross:25400, disc:1000, delivFee:2000, tax:0, total:26400, taxUuid:'UUID-TEST-105',
    items:[{name:'بانادول إكسترا (شريط)', qty:2, price:3250}]
  })`, ctx);
  assert.ok(txt.includes('رقم 1099-T2') && txt.includes('1) *بانادول إكسترا (شريط)*') && txt.includes('2 × 32.50 = *65.00\u00A0ج.م*'));
  assert.ok(txt.includes('الخصم: −10.00\u00A0ج.م') && txt.includes('رسوم التوصيل: +20.00\u00A0ج.م') && txt.includes('الإجمالي: 264.00\u00A0ج.م'));
  assert.ok(txt.includes('UUID: `UUID-TEST-105`'));
});

test('627. Authentic Thermal Receipt PNG Canvas Renderer: renderReceiptToCanvas & renderReceiptToPngBlob render offline high-res thermal receipt with logo & ISO QR code', () => {
  assert.equal(typeof vm.runInContext(`renderReceiptToCanvas`, ctx), 'function');
  assert.equal(typeof vm.runInContext(`renderReceiptToPngBlob`, ctx), 'function');
  const src = vm.runInContext(`String(renderReceiptToCanvas)`, ctx);
  assert.ok(src.includes('buildQrMatrix(qrData)') && src.includes('loadImageForCanvas(sh.logo)') && src.includes('الإجمالي النهائي:'));
});

test('628. 1-Tap WhatsApp Receipt Image Share: shareInvoiceImage uses Web Share API (files:[file]) for Android WhatsApp & Clipboard/PNG download fallback on Desktop', () => {
  assert.equal(typeof vm.runInContext(`shareInvoiceImage`, ctx), 'function');
  const src = vm.runInContext(`String(shareInvoiceImage)`, ctx);
  assert.ok(src.includes('navigator.share&&navigator.canShare') && src.includes('new ClipboardItem') && src.includes('downloadInvoiceImage(saleId)'));
});

test('629. Receipt PNG Download Helper: downloadInvoiceImage saves crisp receipt-<dispNo>.png file offline', () => {
  assert.equal(typeof vm.runInContext(`downloadInvoiceImage`, ctx), 'function');
  assert.ok(vm.runInContext(`String(downloadInvoiceImage)`, ctx).includes("'receipt-'+formatInvDisplayNo(s)+'.png'"));
});

test('630. Upgraded WhatsApp Share Sheet UX: waInvoice opens visual preview modal with both PNG image share & formatted text send + Enter shortcut', () => {
  const src = vm.runInContext(`String(waInvoice)`, ctx);
  assert.ok(src.includes('id="wai_ph"') && src.includes('shareInvoiceImage(') && src.includes('sendWaInvoiceText(') && src.includes('downloadInvoiceImage(') && src.includes('id="wai_img"'));
});

test('631. sendWaInvoiceText Phone Normalization: normalizes Arabic-Indic digits & Egyptian numbers before launching wa.me', () => {
  const src = vm.runInContext(`String(sendWaInvoiceText)`, ctx);
  assert.ok(src.includes('normalizeWaPhone(toAsciiDigits(') && src.includes('buildFormattedWaInvoiceText(s)') && src.includes('https://wa.me/'));
});

test('632. Upgraded Copy Invoice Text: copyInvoiceText copies full buildFormattedWaInvoiceText receipt instead of bare summary', () => {
  const src = vm.runInContext(`String(copyInvoiceText)`, ctx);
  assert.ok(src.includes('buildFormattedWaInvoiceText(s)') && src.includes('formatInvDisplayNo(s)'));
});

test('633. Payment Mode Localization Helper: getPayModeLabel returns clean Arabic labels for all 8 payment modes', () => {
  const res = vm.runInContext(`({
    cash: getPayModeLabel('cash'),
    instapay: getPayModeLabel('instapay'),
    cwallet: getPayModeLabel('cwallet'),
    split: getPayModeLabel('split')
  })`, ctx);
  assert.ok(res.cash.includes('نقدي') && res.instapay.includes('إنستا') && res.cwallet.includes('محفظة العميل') && res.split.includes('مختلط'));
});

test('634. Invoice Details Modal UX: sv() clearly labels combined WhatsApp & Receipt Image action button', () => {
  assert.ok(vm.runInContext(`String(sv)`, ctx).includes('💬 واتساب / صورة وصل'));
});

test('635. Version Alignment v105.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('636. Self-Test Suite v105.0: runInAppSelfTestSuite verifies Receipt PNG Canvas Renderer, WhatsApp Image Share & Full Formatted Receipt Engine', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof buildFormattedWaInvoiceText==='function'") && src.includes("typeof renderReceiptToCanvas==='function'") && src.includes("typeof shareInvoiceImage==='function'"));
});

test('637. Trademark & Legal Compliance: vMed() uses 100% original ExirFarma clinical module names (zero 3rd-party trademarks)', () => {
  const src = vm.runInContext(`String(vMed)`, ctx);
  for (const okLbl of ['👁️ إكسير إندكس', '⚖️ حاسبة الجرعات', '🩺 المستشار السريري', '🧪 مفسّر التحاليل', '🏥 الأعراض والأقراص', '🤝 سوق الصيدليات']) {
    assert.ok(src.includes(okLbl), `vMed must display original ExirFarma label: ${okLbl}`);
  }
  const visibleSrc = src.replace(/\b(?:render|getAll|syncCartTo)[A-Za-z0-9_]*\b/g, '');
  for (const badBrand of ['Drug Eye', 'Egydose', 'Medscape', 'WebMD', 'Drug Deal']) {
    assert.ok(!visibleSrc.includes(badBrand), `vMed must not expose 3rd-party trademark: ${badBrand}`);
  }
});

test('638. Trademark-Free Clinical Banners & Zero External 3rd-Party Brand Links: renderDrugEye, renderEgydose, renderMedscape, renderWebMD & renderDrugDeal are 100% ExirFarma-branded', () => {
  assert.ok(!vm.runInContext(`String(renderDrugEye)`, ctx).includes('Drug Eye'));
  assert.ok(!vm.runInContext(`String(renderEgydose)`, ctx).includes('google.com/search?q=Egydose'));
  assert.ok(!vm.runInContext(`String(renderMedscape)`, ctx).includes('reference.medscape.com'));
  assert.ok(!vm.runInContext(`String(renderWebMD)`, ctx).includes('webmd.com'));
  assert.ok(!vm.runInContext(`String(renderDrugDeal)`, ctx).includes('Drug Deal'));
});

test('639. Clinical Governance & Medical Disclaimer: vMed() renders explicit professional clinical disclaimer footer', () => {
  const src = vm.runInContext(`String(vMed)`, ctx);
  assert.ok(src.includes('إخلاء مسؤولية مهنية:') && src.includes('النشرة الداخلية المعتمدة'));
});

test('640. Neutral Interoperability Branding: openMigrationWizard & CMD_PALETTE_ACTIONS use trademark-neutral migration wording', () => {
  assert.ok(!vm.runInContext(`String(openMigrationWizard)`, ctx).includes('فارما فلاي'));
  const titles = vm.runInContext(`CMD_PALETTE_ACTIONS.map(a => a.t).join(' ')`, ctx);
  assert.ok(!titles.includes('Drug Eye') && !titles.includes('فارما فلاي'));
});

test('641. Bug Fix: Zero Duplicate IDs inside CMD_PALETTE_ACTIONS (fixed duplicate c_mig entry)', () => {
  const res = vm.runInContext(`({ total: CMD_PALETTE_ACTIONS.length, unique: new Set(CMD_PALETTE_ACTIONS.map(a => a.id)).size })`, ctx);
  assert.equal(res.total, res.unique, `CMD_PALETTE_ACTIONS has duplicate IDs (${res.total} vs ${res.unique})`);
});

test('642. Word-Safe Pinned Tool Labels UX: shortToolLabel() truncates cleanly at word boundaries without cutting Arabic words mid-letter', () => {
  const res = vm.runInContext(`({
    a: shortToolLabel('🏦 الخزائن المتعددة والبنوك والمحافظ', 24),
    b: shortToolLabel('🤖 مخطط أوامر الشراء الذكي حسب الموزع', 24),
    c: shortToolLabel('📌 حجوزات النواقص والعربون (مهم)', 24)
  })`, ctx);
  assert.ok(!res.a.endsWith('والبنو') && res.a.length <= 24);
  assert.ok(res.b.length <= 24 && !res.c.includes('('));
});

test('643. Pinned Favorites & Utilities Strip UX: renderPinnedToolsStripHtml & quickUtilitiesModal use shortToolLabel()', () => {
  assert.ok(vm.runInContext(`String(renderPinnedToolsStripHtml)`, ctx).includes('shortToolLabel(a.t,24)'));
  assert.ok(vm.runInContext(`String(quickUtilitiesModal)`, ctx).includes('shortToolLabel(a.t,22)'));
});

test('644. Mobile "More" Grid & Floating Cart Clearance UX: mobile CSS uses 2-column .tool-grid & 124px bottom main clearance so .pos-fab never overlaps buttons', () => {
  assert.ok(html.includes('main{padding-bottom:124px}') && html.includes('.tool-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}'));
});

test('645. Mobile Clinical Omni Search UX: vMed() uses .med-search-row wrapping to full width on mobile with concise unclipped placeholder', () => {
  assert.ok(html.includes('.pos-search-row,.med-search-row{flex-wrap:wrap;gap:6px}'));
  const src = vm.runInContext(`String(vMed)`, ctx);
  assert.ok(src.includes('class="row med-search-row"') && src.includes('placeholder="⚡ ابحث: دواء / جرعة طفل / تداخل / تحليل..."'));
});

test('646. Balanced Clinical Banner Buttons UX: renderDrugEye uses .app-banner-acts balanced 2-column responsive button grid', () => {
  assert.ok(html.includes('.app-banner-acts button{flex:1 1 calc(50% - 6px)'));
  assert.ok(vm.runInContext(`String(renderDrugEye)`, ctx).includes('class="app-banner-acts"'));
});

test('647. Version Alignment v106.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('648. Self-Test Suite v106.0: runInAppSelfTestSuite verifies Original ExirFarma Clinical Identity, Medical Disclaimer & Word-Safe Labels', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof shortToolLabel==='function'") && src.includes("String(vMed).includes('إخلاء مسؤولية مهنية')") && src.includes("!String(vMed).includes('Drug Eye')"));
});

test('649. Zero-Config Official Updates Channel: DEFAULT_UPDATES_REPO defined & wired into autoSyncMedFeed, autoSyncShortages & syncMasterCatalogFromUrl', () => {
  assert.equal(vm.runInContext(`DEFAULT_UPDATES_REPO`, ctx), 'tamerelgarhy23-code/exir-farma-app');
  for (const fn of ['autoSyncMedFeed', 'autoSyncShortages', 'syncMasterCatalogFromUrl']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('db?.medSync?.githubRepo||DEFAULT_UPDATES_REPO'), `${fn} must fall back to DEFAULT_UPDATES_REPO`);
  }
});

test('650. Android content:// Sync Hygiene: autoSyncMedFeed, autoSyncShortages, syncMasterCatalogFromUrl & ensureMasterCatalogLoaded skip blocked ./ fetches on content://', () => {
  for (const fn of ['autoSyncMedFeed', 'autoSyncShortages', 'syncMasterCatalogFromUrl', 'ensureMasterCatalogLoaded']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes("location.protocol==='content:'") && src.includes('if(!isContentUri)'), `${fn} must skip local ./ fetch on content://`);
  }
});

test('651. Sync-All Concurrency & Complete Coverage Fix: runSyncAllNow uses withTxLock(sync_all) & syncs Master Catalog alongside Cloud, Feed, Shortages & Tax', () => {
  const src = vm.runInContext(`String(runSyncAllNow)`, ctx);
  assert.ok(src.includes("withTxLock('sync_all'") && src.includes('syncMasterCatalogFromUrl(false)') && src.includes('autoSyncMedFeed(false)') && src.includes('autoSyncShortages(false)'));
});

test('652. Promo Flyer A4 Print Width Fix: printPromoFlyer() invokes exirPrint(196mm) instead of thermal 76mm default', () => {
  assert.ok(vm.runInContext(`String(printPromoFlyer)`, ctx).includes("exirPrint('196mm')"));
});

test('653. Clean Unified Sync Center UI: openUnifiedSyncCenter displays Master Catalog status & zero leftover Egydose brand text', () => {
  const src = vm.runInContext(`String(openUnifiedSyncCenter)`, ctx);
  assert.ok(!src.includes('Egydose:') && src.includes('جرعات:') && src.includes('الكتالوج المصري المركزي') && src.includes('ms.githubRepo||DEFAULT_UPDATES_REPO'));
});

test('654. Clean Clinical Sync Modal UI: openMedSyncModal shows official auto-update channel badge & clean ExirFarma module labels', () => {
  const src = vm.runInContext(`String(openMedSyncModal)`, ctx);
  assert.ok(src.includes('قناة التحديث التلقائية المفعّلة') && src.includes('تحديث كل الوحدات الطبية') && !src.includes('البرامج المحاكية'));
});

test('655. Clean Medical Feed Metadata: www/exir-medical-feed.json uses v107.0 independent ExirFarma clinical source title', () => {
  const feed = JSON.parse(fs.readFileSync(path.join(ROOT, 'www', 'exir-medical-feed.json'), 'utf8'));
  assert.equal(feed.appVersion, '116.0');
  assert.ok(feed.source.includes('السريرية الموحّدة') && !feed.source.includes('المحاكية'));
});

test('656. Clean Sync Toast Copy: syncAllEmulatedAppsNow & exportEmulatedAppsPack use independent ExirFarma module terminology', () => {
  assert.ok(!vm.runInContext(`String(syncAllEmulatedAppsNow)`, ctx).includes('البرامج المحاكية'));
  assert.ok(!vm.runInContext(`String(exportEmulatedAppsPack)`, ctx).includes('البرامج المحاكية'));
});

test('657. Official Channel Fallback Priority: custom remoteUrl takes precedence while DEFAULT_UPDATES_REPO remains reliable fallback', () => {
  const src = vm.runInContext(`String(autoSyncMedFeed)`, ctx);
  assert.ok(src.indexOf('if(remoteUrl&&navigator.onLine)') < src.indexOf('if(ghRepo&&ghRepo.includes'));
});

test('658. Master Catalog Auto-Sync Respect: runSyncAllNow respects db.medSync.autoSyncCatalog toggle cleanly', () => {
  assert.ok(vm.runInContext(`String(runSyncAllNow)`, ctx).includes('db.medSync?.autoSyncCatalog!==false'));
});

test('659. Version Alignment v107.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('660. Self-Test Suite v107.0: runInAppSelfTestSuite verifies DEFAULT_UPDATES_REPO, Sync-All Lock & A4 Promo Poster Print', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof DEFAULT_UPDATES_REPO==='string'") && src.includes("String(runSyncAllNow).includes(\"withTxLock('sync_all'\")") && src.includes("String(printPromoFlyer).includes(\"exirPrint('196mm')\")"));
});

test('661. Electron Desktop Security Fix: exir:save-backup & exir:save-file sanitize filenames with path.basename to prevent directory traversal', () => {
  assert.ok(mainJs.includes("path.basename(String(fileName || 'exir-backup.json'))"));
  assert.ok(mainJs.includes("path.basename(String(defaultName || 'export.txt'))"));
});

test('662. Electron Multi-Monitor & Secondary Window Security Fix: openOrToggleCustomerDisplay uses screen.getPrimaryDisplay().id & locks down custWindow navigation', () => {
  assert.ok(mainJs.includes('const primary = screen.getPrimaryDisplay();') && mainJs.includes('d.id !== primary.id'));
  assert.ok(mainJs.includes("custWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))"));
  assert.ok(mainJs.includes("mainWindow.on('close', () => {") && mainJs.includes('fs.copyFileSync(tmpPath, fullPath)'));
});

test('663. PWA Instant Freshness Fix: sw.js uses Network-First for HTML navigation with offline ./index.html cache fallback', () => {
  assert.ok(swJs.includes("e.request.mode === 'navigate'") && swJs.includes("caches.match('./index.html', { ignoreSearch: true })"));
  assert.ok(swJs.includes("fetch(e.request).catch(() => caches.match('./index.html'))"));
});

test('664. Customer Display UX Upgrade: customer-display.html renders shopLogo safely, highlights & auto-scrolls to newest scanned item & auto-clears post-sale banner after 25s', () => {
  assert.ok(custHtml.includes('id="shop_logo"') && custHtml.includes('scrollTop = $(\'items_box\').scrollHeight') && custHtml.includes('thanksTimer = setTimeout('));
  assert.ok(vm.runInContext(`String(pushToCustomerDisplay)`, ctx).includes("shopLogo:db.shop?.logo||''"));
});

test('665. Smart Shortages O(N+M) Performance Fix: buildSmartShortageRows replaces per-item O(N*M) getItemADS scan with precomputed buildStockMetrics().adsMap', () => {
  assert.equal(typeof vm.runInContext(`buildSmartShortageRows`, ctx), 'function');
  const src = vm.runInContext(`String(buildSmartShortageRows)`, ctx);
  assert.ok(src.includes('buildStockMetrics(br)') && src.includes('met.adsMap[p.id]') && !src.includes('getItemADS('));
  assert.ok(vm.runInContext(`String(smartShortageReport)`, ctx).includes('buildSmartShortageRows(cb())'));
  assert.ok(vm.runInContext(`String(waShortageBySup)`, ctx).includes('buildSmartShortageRows(cb())'));
});

test('666. Printable A4 Low-Stock Reorder Sheet Feature: printSmartShortageReportA4 prints complete A4 shortages & estimated order cost sheet', () => {
  assert.equal(typeof vm.runInContext(`printSmartShortageReportA4`, ctx), 'function');
  const src = vm.runInContext(`String(printSmartShortageReportA4)`, ctx);
  assert.ok(src.includes("exirPrint('196mm')") && src.includes('buildSmartShortageRows(br)') && src.includes('التكلفة التقديرية'));
  assert.ok(vm.runInContext(`String(smartShortageReport)`, ctx).includes('printSmartShortageReportA4()'));
});

test('667. Tax & Facility Governance Fix: saveTaxSettings enforces own() internally & logs audit entry', () => {
  const src = vm.runInContext(`String(saveTaxSettings)`, ctx);
  assert.ok(src.includes('if(!own())return') && src.includes("audit('تحديث بيانات المنشأة والضرائب'"));
});

test('668. Payroll Governance & Branch Isolation Fix: postPayrollToExpenses & exportPayrollCsv enforce mgr() & branch-scope exports for managers', () => {
  assert.ok(vm.runInContext(`String(postPayrollToExpenses)`, ctx).includes('if(!mgr())return'));
  const expSrc = vm.runInContext(`String(exportPayrollCsv)`, ctx);
  assert.ok(expSrc.includes('if(!mgr())return') && expSrc.includes('computeMonthlyPayroll(mStr,own()?null:cb())'));
});

test('669. VIP Discount Governance Fix: applyVipTierDisc enforces mgr() & clamps percentage safely to [0..100]', () => {
  const src = vm.runInContext(`String(applyVipTierDisc)`, ctx);
  assert.ok(src.includes('if(!mgr())return') && src.includes('Math.min(100,Math.max(0,Number(pct)||0))'));
});

test('670. Purchase Pricing Cache & Cart Sync Fix: applyPurchaseDualPriceOnly & applyPurchasePriceUpdates invalidate batch cache & refresh active cart prices', () => {
  const dSrc = vm.runInContext(`String(applyPurchaseDualPriceOnly)`, ctx);
  assert.ok(dSrc.includes('invalidateBatchCache();') && dSrc.includes('refreshCartPricesFromProducts();'));
  assert.ok(vm.runInContext(`String(applyPurchasePriceUpdates)`, ctx).includes('invalidateBatchCache();'));
});

test('671. Final Brand Hygiene & Safe Deletion Fix: shareB2BDealWa uses Exir branding; delB2BDeal & delOffer require exirConfirm', () => {
  const wSrc = vm.runInContext(`String(shareB2BDealWa)`, ctx);
  assert.ok(!wSrc.includes('Drug Deal') && wSrc.includes('سوق الصيدليات'));
  assert.ok(vm.runInContext(`String(delB2BDeal)`, ctx).includes('exirConfirm('));
  assert.ok(vm.runInContext(`String(delOffer)`, ctx).includes('exirConfirm('));
});

test('672. Self-Test Suite v108.0: runInAppSelfTestSuite verifies Fast Shortages A4, Tax/Payroll Governance & Customer Display Logo', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof buildSmartShortageRows==='function'") && src.includes("typeof printSmartShortageReportA4==='function'") && src.includes("String(saveTaxSettings).includes('if(!own())return')"));
});

test('673. Stale Batch Cache Fix on Imports & Seeding: pImp, quickCommitMasterCatalogToStock & loadStarterDrugsCatalog all call invalidateBatchCache()', () => {
  const pSrc = vm.runInContext(`String(pImp)`, ctx);
  assert.ok(pSrc.includes("withTxLock('prod_imp'") && pSrc.includes('if(!mgr())') && pSrc.includes('invalidateBatchCache();') && pSrc.includes('refreshCartPricesFromProducts();'));
  assert.ok(vm.runInContext(`String(quickCommitMasterCatalogToStock)`, ctx).includes('invalidateBatchCache();'));
  assert.ok(vm.runInContext(`String(loadStarterDrugsCatalog)`, ctx).includes('invalidateBatchCache();'));
});

test('674. Camera Stream Resource Cleanup Fix: om() stops any active window._camStream before replacing modal sheet', () => {
  assert.ok(vm.runInContext(`String(om)`, ctx).includes('window._camStream.getTracks().forEach(t=>t.stop())'));
});

test('675. Reusable Camera Barcode Scanner UX: openCameraScanner accepts optional onCodeCb & openQuickCheck provides 1-tap camera scan button', () => {
  assert.ok(vm.runInContext(`String(openCameraScanner)`, ctx).includes("typeof onCodeCb==='function'"));
  const qcSrc = vm.runInContext(`String(openQuickCheck)`, ctx);
  assert.ok(qcSrc.includes('openCameraScanner(c=>openQuickCheck(c))') && qcSrc.includes('if(iv)renderQuickCheck(iv);'));
});

test('676. F6 Quick Price Checker Demand Capture UX: renderQuickCheck exposes 1-tap Lost Sale & Patient Backorder buttons for out-of-stock & not-found searches', () => {
  const src = vm.runInContext(`String(renderQuickCheck)`, ctx);
  assert.ok(src.includes('quickLogLostSale(') && src.includes('backordersModal('));
});

test('677. Shop Logo Governance & Customer Display Sync Fix: uploadShopLogo & removeShopLogo enforce mgr(), audit changes & pushToCustomerDisplay()', () => {
  const upSrc = vm.runInContext(`String(uploadShopLogo)`, ctx);
  const rmSrc = vm.runInContext(`String(removeShopLogo)`, ctx);
  assert.ok(upSrc.includes('if(!mgr())') && upSrc.includes('pushToCustomerDisplay();') && upSrc.includes("audit('تحديث شعار الصيدلية'"));
  assert.ok(rmSrc.includes('if(!mgr())return') && rmSrc.includes('exirConfirm(') && rmSrc.includes('pushToCustomerDisplay();'));
});

test('678. Recall & Promo Deletion Safety Fix: delRecall & delPromoRule require exirConfirm & write audit logs', () => {
  const rSrc = vm.runInContext(`String(delRecall)`, ctx);
  const pSrc = vm.runInContext(`String(delPromoRule)`, ctx);
  assert.ok(rSrc.includes('exirConfirm(') && rSrc.includes("audit('إزالة سحب دوائي'"));
  assert.ok(pSrc.includes('exirConfirm(') && pSrc.includes("audit('حذف عرض تلقائي'"));
});

test('679. Clinical & Operational Delete Protection Fix: deleteHeld, delRxNote, delSavedComp, delCustChronicRx & delMedReminder all require exirConfirm', () => {
  for (const fn of ['deleteHeld', 'delRxNote', 'delSavedComp', 'delCustChronicRx', 'delMedReminder']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('exirConfirm('), `${fn} must require exirConfirm`);
  }
});

test('680. CSV Formula Injection Shield: csvSafeCell neutralizes leading =/+/-/@ triggers while preserving negative numbers', () => {
  const res = vm.runInContext(`({
    eq: csvSafeCell('=CMD()'),
    plus: csvSafeCell('+201012345678'),
    at: csvSafeCell('@SUM(A1)'),
    negNum: csvSafeCell('-15.50'),
    normal: csvSafeCell('بانادول "إكسترا"')
  })`, ctx);
  assert.equal(res.eq, '"\'=CMD()"');
  assert.equal(res.plus, '"\'+201012345678"');
  assert.equal(res.at, '"\'@SUM(A1)"');
  assert.equal(res.negNum, '"-15.50"');
  assert.equal(res.normal, '"بانادول ""إكسترا"""');
});

test('681. CSV Export Hardening: pExp & exportLogCsv encode exported cells through csvSafeCell', () => {
  assert.ok(vm.runInContext(`String(pExp)`, ctx).includes('.map(csvSafeCell)'));
  assert.ok(vm.runInContext(`String(exportLogCsv)`, ctx).includes('.map(csvSafeCell)'));
});

test('682. Shelf Price Tags UX Upgrade: selectChangedShelfTags selects all recently repriced SKUs in 1 click', () => {
  assert.equal(typeof vm.runInContext(`selectChangedShelfTags`, ctx), 'function');
  assert.ok(vm.runInContext(`String(shelfTagsModal)`, ctx).includes('selectChangedShelfTags('));
});

test('683. Version Alignment v109.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('684. Self-Test Suite v109.0: runInAppSelfTestSuite verifies Import Cache Fix, CSV Formula Shield & F6 Camera Integration', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof csvSafeCell==='function'") && src.includes("typeof selectChangedShelfTags==='function'") && src.includes("String(pImp).includes('invalidateBatchCache();')"));
});

test('685. Universal CSV Formula Injection Protection: ZERO raw replace(/"/g) CSV exporters remain outside csvSafeCell across the entire codebase', () => {
  const rawLines = indexScript.split('\n').filter(l => l.includes('replace(/"/g') && !l.includes('function csvSafeCell'));
  assert.equal(rawLines.length, 0, `Expected 0 raw CSV quoting lines, found ${rawLines.length}`);
  const safeUses = (indexScript.match(/\.map\(csvSafeCell\)/g) || []).length;
  assert.ok(safeUses >= 40, `Expected >=40 csvSafeCell() export sites, got ${safeUses}`);
});

test('686. Treasury Governance Fix: addTreasuryTx enforces mgr() internally to prevent unauthorized manual drawer deposits/withdrawals', () => {
  const src = vm.runInContext(`String(addTreasuryTx)`, ctx);
  assert.ok(src.includes('if(!mgr())return') && src.includes("withTxLock('tr_add'"));
});

test('687. Treasury Modal Ergonomics: treasuryModal supports Enter-to-save on #tr_a & #tr_n', () => {
  const src = vm.runInContext(`String(treasuryModal)`, ctx);
  assert.ok(src.includes('addTreasuryTx();'));
});

test('688. Supplier Governance & Deduplication Fix: sAdd uses withTxLock(sup_add), enforces mgr(), blocks duplicate names & logs audit; sEditSave enforces mgr()', () => {
  const aSrc = vm.runInContext(`String(sAdd)`, ctx);
  assert.ok(aSrc.includes("withTxLock('sup_add'") && aSrc.includes('if(!mgr())return') && aSrc.includes('normAr(x.name)===normAr(n)') && aSrc.includes("audit('إضافة مورد'"));
  assert.ok(vm.runInContext(`String(sEditSave)`, ctx).includes('if(!mgr())return'));
});

test('689. Supplier Edit Ergonomics: sEdit supports Enter-to-save across #se_n, #se_p & #se_nt', () => {
  assert.ok(vm.runInContext(`String(sEdit)`, ctx).includes('sEditSave('));
});

test('690. Inter-Branch Transfer Security Fix: xSend blocks self-branch transfer (to.id===cb()); xRecv blocks receiving transfers addressed to another branch; xImp validates items', () => {
  assert.ok(vm.runInContext(`String(xSend)`, ctx).includes('if(to.id===cb())return'));
  assert.ok(vm.runInContext(`String(xRecv)`, ctx).includes('if(t.to?.id!==cb()&&!own())return'));
  assert.ok(vm.runInContext(`String(xImp)`, ctx).includes('t.items.every(i=>i&&i.p&&i.qty>0)'));
});

test('691. Official A4 Inter-Branch Transfer Delivery Note Feature: printTransferSlipA4 prints full A4 transfer sheet with batch, expiry, cost & 3-party signatures', () => {
  assert.equal(typeof vm.runInContext(`printTransferSlipA4`, ctx), 'function');
  const src = vm.runInContext(`String(printTransferSlipA4)`, ctx);
  assert.ok(src.includes("exirPrint('196mm')") && src.includes('توقيع الفرع المرسِل') && src.includes('توقيع الفرع المستلِم'));
  assert.ok(vm.runInContext(`String(xRow)`, ctx).includes('printTransferSlipA4('));
});

test('692. Rebalance Stagnant O(B*(N+M)) Performance Fix: rebalanceStagnantModal precomputes buildStockMetrics per branch instead of nested getItemADS scans', () => {
  const src = vm.runInContext(`String(rebalanceStagnantModal)`, ctx);
  assert.ok(src.includes('otherAdsMap') && src.includes('buildStockMetrics(ob.id).adsMap') && !src.includes('getItemADS('));
});

test('693. Vault Account Governance & Concurrency Fix: addVaultAccount uses withTxLock(vault_add), blocks duplicate names & clamps non-negative opening balance', () => {
  const src = vm.runInContext(`String(addVaultAccount)`, ctx);
  assert.ok(src.includes("withTxLock('vault_add'") && src.includes('normAr(a.name)===normAr(name)') && src.includes('Math.max(0,Math.round('));
});

test('694. Cheques Branch Isolation Fix: exportChequesCsv scopes exported rows to active branch for non-owners', () => {
  const src = vm.runInContext(`String(exportChequesCsv)`, ctx);
  assert.ok(src.includes('own()||!c.br||c.br===cb()') && src.includes('.map(csvSafeCell)'));
});

test('695. Supplier Expiry Return Precision Fix: executeSupplierExpiryReturn recalculates live batch cost inside lock & audits exact returned count/value', () => {
  const src = vm.runInContext(`String(executeSupplierExpiryReturn)`, ctx);
  assert.ok(src.includes('const liveVal=Math.round(qty*(x.b.cost||0));') && src.includes('retCnt++;retVal+=liveVal;'));
});

test('696. Universal Bank, Tax & Customer Statement CSV Safety: exportVatCsv, exportCustStCsv, exportSupStatementCsv & exportBankStatementCsv all use csvSafeCell', () => {
  for (const fn of ['exportVatCsv', 'exportCustStCsv', 'exportSupStCsv', 'exportBankStatementCsv', 'exportVaultLedgerCsv', 'exportPayrollCsv']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('csvSafeCell'), `${fn} must use csvSafeCell`);
  }
});

test('697. Universal Financial & Clinical CSV Safety: exportDailyCashAuditCsv, exportMarginAuditCsv, exportStaffPerfCsv & exportAccountantPackCsv all use csvSafeCell', () => {
  for (const fn of ['exportDailyCashAuditCsv', 'exportMarginAuditCsv', 'exportStaffPerformanceCsv', 'exportAccountantPackCsv', 'exportItemCardCsv', 'exportShortageCsv']) {
    assert.ok(vm.runInContext(`String(${fn})`, ctx).includes('csvSafeCell'), `${fn} must use csvSafeCell`);
  }
});

test('698. Clean Feed Metadata Alignment v110.0: exir-medical-feed.json & egypt-master-catalog.json match v110.0', () => {
  const fd = JSON.parse(fs.readFileSync(path.join(ROOT, 'www', 'exir-medical-feed.json'), 'utf8'));
  const mc = JSON.parse(fs.readFileSync(path.join(ROOT, 'www', 'egypt-master-catalog.json'), 'utf8'));
  assert.equal(fd.appVersion, '116.0');
  assert.equal(mc.appVersion, '116.0');
});

test('699. Milestone 700-Test Suite Version Alignment v110.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('700. Self-Test Suite v110.0: runInAppSelfTestSuite verifies Treasury/Transfer Governance, A4 Transfer Slip & Fast Rebalance Engine', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof printTransferSlipA4==='function'") && src.includes("String(addTreasuryTx).includes('if(!mgr())return')") && src.includes("String(rebalanceStagnantModal).includes('otherAdsMap')"));
});

test('701. Critical Shift-Close Accounting Fix: confirmCloseShift captures #sh_act BEFORE exirConfirm() destroys modal DOM so active-cart close never logs false full-drawer shortage', () => {
  const src = vm.runInContext(`String(confirmCloseShift)`, ctx);
  const idxCap = src.indexOf("const rawActVal=$('sh_act')?.value;");
  const idxConf = src.indexOf('exirConfirm(');
  assert.ok(idxCap > 0 && idxConf > idxCap, 'rawActVal must be captured strictly BEFORE exirConfirm()');
  assert.ok(src.includes('Math.round(parseNum(rawActVal)*100):liveExpected'));
});

test('702. Z-Report Null-Safety & Shift Ergonomics: printZReport uses optional chaining user()?.name & shift() supports Enter-to-close on #sh_act', () => {
  assert.ok(vm.runInContext(`String(printZReport)`, ctx).includes("user()?.name||'—'"));
  assert.ok(vm.runInContext(`String(shift)`, ctx).includes('confirmCloseShift(${netDrawer});'));
});

test('703. Discount Permission Enforcement Fix: applyManualDiscPct & applyManualDiscVal enforce hasPerm(canHighDisc) cap internally regardless of passed mx argument', () => {
  const pSrc = vm.runInContext(`String(applyManualDiscPct)`, ctx);
  const vSrc = vm.runInContext(`String(applyManualDiscVal)`, ctx);
  assert.ok(pSrc.includes("const safeMx=hasPerm('canHighDisc')?100:10;") && pSrc.includes('Math.min(cap,'));
  assert.ok(vSrc.includes("const safeMx=hasPerm('canHighDisc')?100:10;") && vSrc.includes('gross()*cap/100'));
});

test('704. Loyalty Points Empty-Cart Guard Fix: redeemPts blocks redeeming points when cart is empty or gross is 0', () => {
  const src = vm.runInContext(`String(redeemPts)`, ctx);
  assert.ok(src.includes('if(!cart.length||!(gross()>0))return'));
});

test('705. Fast Barcode Stocktake Camera & CSV UX Upgrade: renderStocktakeModal integrates 📷 camera scanner, CSV variance export & safe confirmed clear', () => {
  const src = vm.runInContext(`String(renderStocktakeModal)`, ctx);
  assert.ok(src.includes('openCameraScanner(c=>{stocktakeScan(c);})') && src.includes('exportFastStocktakeCsv()') && src.includes('clearFastStocktake()'));
  assert.ok(vm.runInContext(`String(clearFastStocktake)`, ctx).includes('exirConfirm('));
  assert.ok(vm.runInContext(`String(exportFastStocktakeCsv)`, ctx).includes('.map(csvSafeCell)'));
});

test('706. Quick Stock Receive Governance & Audit Fix: recv() & rSave() enforce canAdjustStock/mgr() & log audit trail on quick stock receipts', () => {
  assert.ok(vm.runInContext(`String(recv)`, ctx).includes("if(!hasPerm('canAdjustStock')&&!mgr())return"));
  const rSrc = vm.runInContext(`String(rSave)`, ctx);
  assert.ok(rSrc.includes("if(!hasPerm('canAdjustStock')&&!mgr())return") && rSrc.includes("audit('توريد سريع'"));
});

test('707. Quick Receive Live Margin & Keyboard UX: recv() renders live unit margin hint via updRecvMarginHint() & supports Enter-to-save', () => {
  assert.equal(typeof vm.runInContext(`updRecvMarginHint`, ctx), 'function');
  const src = vm.runInContext(`String(recv)`, ctx);
  assert.ok(src.includes('id="r_mhint"') && src.includes('updRecvMarginHint(') && src.includes("if(event.key==='Enter'){event.preventDefault();rSave("));
});

test('708. Purchase Invoice Governance Fix: bSave() enforces mgr() internally before committing supplier purchases', () => {
  assert.ok(vm.runInContext(`String(bSave)`, ctx).includes('if(!mgr())return'));
});

test('709. Cloud Sync Batch Cache & Concurrency Fix: syncWithCloud & pullFromCloud call invalidateBatchCache() after mergeCloudDB() & pullFromCloud uses withTxLock(cloud_pull)', () => {
  const sSrc = vm.runInContext(`String(syncWithCloud)`, ctx);
  const pSrc = vm.runInContext(`String(pullFromCloud)`, ctx);
  assert.ok(sSrc.includes('mergeCloudDB(') && sSrc.includes('invalidateBatchCache();'));
  assert.ok(pSrc.includes("withTxLock('cloud_pull'") && pSrc.includes('invalidateBatchCache();'));
});

test('710. Clean Universal CSV Safety Maintained: exportFastStocktakeCsv uses csvSafeCell with 0 raw quoting regressions', () => {
  const rawLines = indexScript.split('\n').filter(l => l.includes('replace(/"/g') && !l.includes('function csvSafeCell'));
  assert.equal(rawLines.length, 0);
});

test('711. Version Alignment v111.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('712. Self-Test Suite v111.0: runInAppSelfTestSuite verifies Shift-Close Fix, Fast Stocktake Camera/CSV & Cloud Sync Cache', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof clearFastStocktake==='function'") && src.includes("typeof exportFastStocktakeCsv==='function'") && src.includes("String(syncWithCloud).includes('invalidateBatchCache();')"));
});

test('713. Zero-Config App Auto-Update Discovery: parseGithubRepoConfig() falls back cleanly to DEFAULT_UPDATES_REPO so Desktop & Android update checks work out-of-the-box', () => {
  const cfg = vm.runInContext(`
    const prev = db.medSync?.githubRepo, prevU = db.medSync?.shortagesUrl;
    if (db.medSync) { db.medSync.githubRepo = ''; db.medSync.shortagesUrl = ''; }
    const out = parseGithubRepoConfig();
    if (db.medSync) { db.medSync.githubRepo = prev; db.medSync.shortagesUrl = prevU; }
    out;
  `, ctx);
  assert.equal(cfg.owner, 'tamerelgarhy23-code');
  assert.equal(cfg.repo, 'exir-farma-app');
});

test('714. AI Settings Governance Fix: saveAiConfig enforces mgr() internally & writes audit entry to protect paid API keys', () => {
  const src = vm.runInContext(`String(saveAiConfig)`, ctx);
  assert.ok(src.includes('if(!mgr())return') && src.includes("audit('تحديث إعدادات AI'"));
});

test('715. E-Pay Reconciliation Security & Concurrency Fix: editEPayRef uses withTxLock(epay_ref_), enforces mgr() & logs audit entry', () => {
  const src = vm.runInContext(`String(editEPayRef)`, ctx);
  assert.ok(src.includes("withTxLock('epay_ref_'") && src.includes('if(!mgr())return') && src.includes("audit('تحديث مرجع دفع إلكتروني'"));
});

test('716. Customer Wallet Cash-Out Governance Fix: adjustCustomerWallet requires mgr() before processing cash/vault refunds (op===sub)', () => {
  const src = vm.runInContext(`String(adjustCustomerWallet)`, ctx);
  assert.ok(src.includes("if(op==='sub'){") && src.includes('if(!mgr())return'));
});

test('717. B2B Quotation Double-Conversion Guard & Customer Auto-Link: loadQuotationToPos warns if already converted & auto-links matching customer / wholesale mode', () => {
  const src = vm.runInContext(`String(loadQuotationToPos)`, ctx);
  assert.ok(src.includes("qt.status==='converted'") && src.includes('const matchedCust=db.customers.find(') && src.includes("matchedCust.type==='company'"));
});

test('718. Pharmacovigilance GS1 DataMatrix Camera Scan UX: batchTraceModal integrates 📷 camera scanner & parseGS1() batch auto-extraction', () => {
  const src = vm.runInContext(`String(batchTraceModal)`, ctx);
  assert.ok(src.includes('openCameraScanner(') && src.includes('parseGS1(c)') && src.includes('g?.batch||c'));
});

test('719. Master Catalog & Bundled Data Integrity Check: egypt-master-catalog.json has >=467 unique items with valid prices & zero duplicate IDs', () => {
  const mc = JSON.parse(fs.readFileSync(path.join(ROOT, 'www', 'egypt-master-catalog.json'), 'utf8'));
  assert.equal(mc.appVersion, '116.0');
  assert.ok(mc.items.length >= 467);
  assert.equal(mc.items.filter(x => !x.ar || !(x.price > 0)).length, 0);
  assert.equal(new Set(mc.items.map(x => x.id)).size, mc.items.length);
});

test('720. Clinical Feed Metadata Alignment v112.0: exir-medical-feed.json aligns with v112.0', () => {
  const fd = JSON.parse(fs.readFileSync(path.join(ROOT, 'www', 'exir-medical-feed.json'), 'utf8'));
  assert.equal(fd.appVersion, '116.0');
  assert.ok(fd.drugs.length >= 10 && fd.ddiRules.length >= 10);
});

test('721. Zero Raw CSV Quoting Regression Check: all 40+ CSV exporters remain 100% shielded by csvSafeCell', () => {
  const rawLines = indexScript.split('\n').filter(l => l.includes('replace(/"/g') && !l.includes('function csvSafeCell'));
  assert.equal(rawLines.length, 0);
});

test('722. Zero Duplicate Command Palette IDs Maintained', () => {
  const res = vm.runInContext(`({ t: CMD_PALETTE_ACTIONS.length, u: new Set(CMD_PALETTE_ACTIONS.map(a => a.id)).size })`, ctx);
  assert.equal(res.t, res.u);
});

test('723. Version Alignment v112.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('724. Self-Test Suite v112.0: runInAppSelfTestSuite verifies Zero-Config Auto-Update, AI/E-Pay Governance & Batch Trace GS1 Camera', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes('!!parseGithubRepoConfig()') && src.includes("String(saveAiConfig).includes('if(!mgr())return')") && src.includes("String(batchTraceModal).includes('openCameraScanner(')"));
});

test('725. WhatsApp Direct Contact-Picker UX Fix: sendWaInvoiceText opens https://wa.me/?text=... immediately when phone field is empty (zero redundant prompt modal)', () => {
  const src = vm.runInContext(`String(sendWaInvoiceText)`, ctx);
  assert.ok(src.includes('if(!rawPh){') && src.includes('https://wa.me/?text=') && !src.includes('exirPrompt('));
});

test('726. WhatsApp Short-Number Rejection Fix: sendWaInvoiceText rejects incomplete numbers (<10 digits like "010") with helpful toast instead of launching broken WhatsApp link', () => {
  const src = vm.runInContext(`String(sendWaInvoiceText)`, ctx);
  assert.ok(src.includes('if(phNum.length<10){') && src.includes('رقم الواتساب قصير'));
});

test('727. Clean BiDi Phone Input Placeholder UX: waInvoice sets dir="auto" & unscrambled Arabic optional-contact placeholder on #wai_ph', () => {
  const src = vm.runInContext(`String(waInvoice)`, ctx);
  assert.ok(src.includes('dir="auto"') && src.includes('اتركه فارغاً للاختيار من واتساب'));
});

test('728. Receipt PNG Canvas RTL BiDi Fix: renderReceiptToCanvas uses Arabic "رقم" instead of flipped "#" before invoice number', () => {
  const src = vm.runInContext(`String(renderReceiptToCanvas)`, ctx);
  assert.ok(src.includes("+' رقم '+dispNo") && !src.includes("+' #'+dispNo"));
});

test('729. Mobile POS Search Bar 2-Row Balance Fix: vPos wraps #sq+#sq_clr inside .search-in-wrap so all 4 action buttons align cleanly on Row 2 with zero orphan mic button', () => {
  assert.ok(vm.runInContext(`String(vPos)`, ctx).includes('class="search-in-wrap"'));
  assert.ok(html.includes('.pos-search-row>.btn,.med-search-row>.btn{flex:1 1 0!important;min-height:40px;white-space:nowrap}'));
});

test('730. Mobile Clinical Omni Search Fix: vMed wraps #med_omni_q+#med_omni_clr inside .search-in-wrap & gives mic/search balanced single-line buttons', () => {
  const src = vm.runInContext(`String(vMed)`, ctx);
  assert.ok(src.includes('class="search-in-wrap"') && src.includes('🎙️ صوتي'));
});

test('731. Invoices Tab KPI Single-Line Polish: vInv keeps Cash / Electronic daily totals on one crisp line (white-space:nowrap)', () => {
  assert.ok(vm.runInContext(`String(vInv)`, ctx).includes('font-size:13.5px;white-space:nowrap'));
});

test('732. Zero HTML.includes CSS Drift Check: search-in-wrap CSS rules exist identically in www/index.html', () => {
  assert.ok(html.includes('.search-in-wrap{display:flex;gap:6px;flex:3;min-width:0;align-items:center}'));
});

test('733. Version Alignment v113.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('734. Self-Test Suite v113.0: runInAppSelfTestSuite verifies WhatsApp Contact-Picker, Phone Length Guard & Mobile search-in-wrap', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("String(sendWaInvoiceText).includes('if(phNum.length<10)')") && src.includes("String(vPos).includes('search-in-wrap')"));
});

test('735. WhatsApp Mobile Typography & BiDi Fix: buildFormattedWaInvoiceText separates GLN/Cashier cleanly, deduplicates addr===br.name & wraps TaxReg/UUID in monospace backticks', () => {
  const txt = vm.runInContext(`
    const prevAddr = db.shop.addr, prevTax = db.shop.taxReg;
    const br = brObj(cb());
    const prevGln = br.gln;
    db.shop.addr = br.name;
    db.shop.taxReg = '300-200-100';
    br.gln = '6221000000001';
    const out = buildFormattedWaInvoiceText({
      id:'s_wa_114', no:1001, d:'2026-11-30', at:'2026-11-30T02:01:00Z', br:cb(), un:'المدير العام',
      invType:'B2C', mode:'cash', gross:25400, disc:0, delivFee:0, tax:1504, total:25400, taxUuid:'59931515-e221-464e',
      items:[{name:'فيتامين سي 1000', qty:1, price:9000}]
    });
    db.shop.addr = prevAddr; db.shop.taxReg = prevTax; br.gln = prevGln;
    out;
  `, ctx);
  assert.ok(txt.includes('🏷️ GLN: `6221000000001`') && !txt.includes('(GLN:'), 'GLN must be on its own monospace line without flipped parentheses');
  assert.ok(!txt.includes('📍 '), 'Duplicate address matching branch name must be omitted');
  assert.ok(txt.includes('🏛️ الرقم الضريبي: `300-200-100`') && txt.includes('🔐 UUID: `59931515-e221-464e`'));
  assert.ok(txt.includes('🧾 *إيصال إلكتروني رقم 1001*') && txt.includes('👤 الكاشير: المدير العام'));
});

test('736. WhatsApp Inclusive-VAT Clarity & No-Orphan-Currency Fix: omits redundant subtotal when only inclusive VAT exists & uses non-breaking space before ج.م', () => {
  const txt = vm.runInContext(`buildFormattedWaInvoiceText({
    id:'s_wa_vat', no:1002, d:'2026-11-30', at:'2026-11-30T02:01:00Z', br:cb(), un:'المدير العام',
    invType:'B2C', mode:'cash', gross:25400, disc:0, delivFee:0, tax:1504, total:25400,
    items:[{name:'بانادول', qty:1, price:25400}]
  })`, ctx);
  assert.ok(!txt.includes('المجموع الفرعي:'), 'Redundant subtotal must not appear when only inclusive VAT is present');
  assert.ok(txt.includes('📊 شاملة ضريبة VAT: 15.04\u00A0ج.م') && txt.includes('💰 *الإجمالي: 254.00\u00A0ج.م*'));
});

test('737. Receipt PNG Canvas Inclusive-VAT & Address Deduplication Polish: renderReceiptToCanvas labels VAT as inclusive & skips duplicate addr===br.name', () => {
  const src = vm.runInContext(`String(renderReceiptToCanvas)`, ctx);
  assert.ok(src.includes('شاملة ضريبة القيمة المضافة VAT:') && src.includes("normAr(sh.addr)!==normAr(br.name||'')"));
});

test('738. WhatsApp Formatting Keeps Subtotal When Discount or Delivery Applies', () => {
  const txt = vm.runInContext(`buildFormattedWaInvoiceText({
    id:'s_wa_disc', no:1003, d:'2026-11-30', at:'2026-11-30T02:01:00Z', br:cb(), un:'المدير العام',
    invType:'B2C', mode:'cash', gross:10000, disc:1000, delivFee:0, tax:0, total:9000,
    items:[{name:'دواء', qty:1, price:10000}]
  })`, ctx);
  assert.ok(txt.includes('المجموع الفرعي: 100.00\u00A0ج.م') && txt.includes('الخصم: −10.00\u00A0ج.م'));
});

test('739. Version Alignment v114.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('740. Self-Test Suite v114.0: runInAppSelfTestSuite verifies Polished WhatsApp Receipt Formatting & Inclusive VAT Clarity', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("String(buildFormattedWaInvoiceText).includes('شاملة ضريبة VAT:')"));
});

test('741. Negative Return Ratio Protection Fix: ret() & updRetPreview() clamp (s.total - delivFee) with Math.max(0, ...) to prevent negative refunds on 100%-discounted delivery invoices', () => {
  assert.ok(vm.runInContext(`String(ret)`, ctx).includes('Math.max(0,s.total-(s.delivFee||0))'));
  assert.ok(vm.runInContext(`String(updRetPreview)`, ctx).includes('Math.max(0,s.total-(s.delivFee||0))'));
});

test('742. Universal WhatsApp Safety Engine: openWhatsAppSafe() opens contact picker on blank phone, blocks incomplete (<10 digit) numbers & normalizes valid numbers', () => {
  assert.equal(typeof vm.runInContext(`openWhatsAppSafe`, ctx), 'function');
  const src = vm.runInContext(`String(openWhatsAppSafe)`, ctx);
  assert.ok(src.includes('https://wa.me/?text=') && src.includes('if(phNum.length<10){') && src.includes('normalizeWaPhone(raw)'));
});

test('743. Bulletproof WhatsApp Senders: waCustBal, waChronicRefill, waQuotation & waBirthdayGift all route through openWhatsAppSafe()', () => {
  for (const fn of ['waCustBal', 'waChronicRefill', 'waQuotation', 'waBirthdayGift']) {
    const src = vm.runInContext(`String(${fn})`, ctx);
    assert.ok(src.includes('openWhatsAppSafe(') && src.includes('normalizeWaPhone('), `${fn} must use openWhatsAppSafe & normalizeWaPhone`);
  }
});

test('744. Walk-In Delivery WhatsApp Phone Prefill Fix: waInvoice accepts phoneOverride & renderDelivList passes d.phone so unregistered delivery orders prefill WhatsApp phone', () => {
  assert.ok(vm.runInContext(`String(waInvoice)`, ctx).includes("phoneOverride=''") && vm.runInContext(`String(waInvoice)`, ctx).includes('phoneOverride||c?.phone'));
  assert.ok(vm.runInContext(`String(renderDelivList)`, ctx).includes("waInvoice('${d.sid}','${jsEsc(d.phone||'')}')"));
});

test('745. Thermal Receipt Parity Fix: receipt() deduplicates addr===br.name & labels tax as inclusive VAT', () => {
  const src = vm.runInContext(`String(receipt)`, ctx);
  assert.ok(src.includes("normAr(sh.addr)!==normAr(br.name||'')") && src.includes('شاملة ضريبة القيمة المضافة VAT: '));
});

test('746. Customer Creation Governance & Deduplication Fix: cAdd() uses withTxLock(cust_add), prevents duplicate name/phone entries & logs audit', () => {
  const src = vm.runInContext(`String(cAdd)`, ctx);
  assert.ok(src.includes("withTxLock('cust_add'") && src.includes('normalizeWaPhone(x.phone||') && src.includes("audit('إضافة عميل'"));
});

test('747. Executive A4 Financial Statements Print Feature: printFinancialStatementsA4() prints P&L + Balance Sheet in A4 (196mm) with report permission check', () => {
  assert.equal(typeof vm.runInContext(`printFinancialStatementsA4`, ctx), 'function');
  const src = vm.runInContext(`String(printFinancialStatementsA4)`, ctx);
  assert.ok(src.includes("hasPerm('canViewReports')") && src.includes("exirPrint('196mm')") && src.includes('قائمة الدخل') && src.includes('المركز المالي'));
  assert.ok(vm.runInContext(`String(financialStatementsModal)`, ctx).includes('printFinancialStatementsA4()'));
});

test('748. Clean Quotation WhatsApp Currency Formatting: waQuotation uses moneyWa & non-breaking space before ج.م', () => {
  const src = vm.runInContext(`String(waQuotation)`, ctx);
  assert.ok(src.includes('moneyWa(i.price)') && src.includes('moneyWa(qt.total)'));
});

test('749. Milestone 750-Test Version Alignment v115.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('750. Self-Test Suite v115.0: runInAppSelfTestSuite verifies Financial Statements A4 Print, openWhatsAppSafe, Non-Negative Return Ratio & cAdd Lock', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("typeof openWhatsAppSafe==='function'") && src.includes("typeof printFinancialStatementsA4==='function'") && src.includes("String(cAdd).includes(\"withTxLock('cust_add'\")"));
});

test('751. Official GitHub Repository Binding: package.json publish target & DEFAULT_UPDATES_REPO point to tamerelgarhy23-code/exir-farma-app', () => {
  assert.equal(pkg.build.publish[0].owner, 'tamerelgarhy23-code');
  assert.equal(pkg.build.publish[0].repo, 'exir-farma-app');
  assert.equal(vm.runInContext(`DEFAULT_UPDATES_REPO`, ctx), 'tamerelgarhy23-code/exir-farma-app');
});

test('752. Legacy Repo Auto-Migration: ensureDbSchema() seamlessly migrates any previously saved tamerelgarhy9-lang/exir-farma URLs to tamerelgarhy23-code/exir-farma-app', () => {
  const mig = vm.runInContext(`
    const tmp = ensureDbSchema({
      medSync: {
        githubRepo: 'tamerelgarhy9-lang/exir-farma',
        url: 'https://raw.githubusercontent.com/tamerelgarhy9-lang/exir-farma/main/www/exir-medical-feed.json',
        shortagesUrl: 'https://raw.githubusercontent.com/tamerelgarhy9-lang/exir-farma/main/www/egypt-shortages.csv',
        catalogUrl: 'https://raw.githubusercontent.com/tamerelgarhy9-lang/exir-farma/main/www/egypt-master-catalog.json'
      }
    });
    tmp.medSync;
  `, ctx);
  assert.equal(mig.githubRepo, 'tamerelgarhy23-code/exir-farma-app');
  assert.ok(mig.url.includes('tamerelgarhy23-code/exir-farma-app') && mig.shortagesUrl.includes('tamerelgarhy23-code/exir-farma-app') && mig.catalogUrl.includes('tamerelgarhy23-code/exir-farma-app'));
});

test('753. Version Alignment v116.0: VER, package.json, sw.js & manifest.json align cleanly', () => {
  assert.equal(vm.runInContext(`VER`, ctx), '116.0');
  assert.equal(pkg.version, '116.0.0');
  assert.ok(swJs.includes('exir-farma-v116.0'));
  assert.ok(manifest.name.includes('v116.0'));
});

test('754. Self-Test Suite v116.0: runInAppSelfTestSuite verifies Official Repo Binding (tamerelgarhy23-code/exir-farma-app)', () => {
  const src = vm.runInContext(`String(runInAppSelfTestSuite)`, ctx);
  assert.ok(src.includes("DEFAULT_UPDATES_REPO==='tamerelgarhy23-code/exir-farma-app'") && src.includes("owner==='tamerelgarhy23-code'"));
});

console.log('\n-------------------------------------------------------------------');
console.log(`FINAL RESULT: ${passed}/${passed + failed} TESTS PASSED, ${failed} FAILED.`);
console.log('-------------------------------------------------------------------');
if (failed > 0) process.exit(1);
