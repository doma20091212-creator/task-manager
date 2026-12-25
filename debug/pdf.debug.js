const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const MOCK = fs.readFileSync(path.join(__dirname, '..', 'tests', 'mock-supabase.js'), 'utf8');
const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'regulation.sql'), 'utf8');
const DOCS = [];
const re = /insert into public\.reg_docs\(code, no, title, version, major, effective, pages, published_by\)\s*select '(\w+)', (\d+), '([^']+)', 1, true, (?:date '([\d-]+)'|null), jsonb_build_array\(([\s\S]*?)\)\s*\n?\s*, 'المدير العام'/g;
let m, id = 1;
while ((m = re.exec(sql))) {
  const pages = [...m[5].matchAll(/jsonb_build_object\('t', '([^']*)', 'md', \$t\$([\s\S]*?)\$t\$\)/g)].map(x => ({ t: x[1], md: x[2] }));
  DOCS.push({ id: id++, code: m[1], no: +m[2], title: m[3], version: 1, effective: m[4] || null, published_at: '2026-12-24T10:00:00Z', pages });
}
test('pdf', async ({ page }) => {
  expect(DOCS.length).toBeGreaterThan(4);
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.includes('@supabase/supabase-js')) return route.fulfill({ contentType: 'application/javascript', body: MOCK });
    if (url.startsWith('http://127.0.0.1') || url.includes('cdnjs.cloudflare.com') || url.includes('fonts.g')) return route.continue();
    if (/\.js(\?|$)/.test(url) || url.includes('cdn')) return route.fulfill({ contentType: 'application/javascript', body: '' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.addInitScript(() => { localStorage.setItem('haa_session_v3', JSON.stringify({ id: 'u-gm', token: 'test' })); localStorage.setItem('__mock_role', 'gm'); sessionStorage.setItem('haa_backup_later', '1'); });
  await page.goto('/index.html');
  await expect(page.locator('#appShell')).toHaveClass(/active/, { timeout: 30000 });
  const out = await page.evaluate(async DOCS => {
    const b64 = async blob => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
    const at = '2026-12-24T09:30:00Z', items = { laptop: { id: 1, kind: 'laptop', info: { model: 'Lenovo ThinkPad E14', serial: 'PF3X9K2A', extras: 'شاحن وحقيبة', state: 'سليمة', date: '2026-12-20' } }, visa: { id: 2, kind: 'visa', info: { bank: 'البنك الأهلي', last4: '4821', purpose: 'سداد ضريبة القيمة المضافة', max: '25000' }, given_at: at, due_at: at, receipts: [] } };
    regAdm = { docs: DOCS, people: [], items: [] };
    regPdfBlank(); const blank = reportStash.html;
    const list = DOCS.map((d, i) => ({ ...d, n: d.pages.length, item: items[d.code] || null, sign: i === 2 ? null : 100 + i, signed_at: at }));
    const orig = db.rpc.bind(db);
    db.rpc = (n, a) => n === 'reg_signed' ? Promise.resolve({ data: { sign: { id: a.p_id, at, user_name: 'سلمى إيهاب محمود', user_role: 'موظف', user_email: 'salma@example.com' }, doc: DOCS[a.p_id - 100], item: items[DOCS[a.p_id - 100].code] || null, pages: Object.fromEntries(DOCS[a.p_id - 100].pages.map((_, k) => [k + 1, at])) }, error: null }) : orig(n, a);
    await regPdfPerson('سلمى إيهاب محمود', list); const person = reportStash.html;
    const r1 = await downloadPdf(blank, 'blank', null, { asBlob: true, wide: false }), r2 = await downloadPdf(person, 'person', null, { asBlob: true, wide: false });
    window.__blank = blank;
    return [await b64(r1.blob), await b64(r2.blob)];
  }, DOCS);
  // مسار الطباعة بتاع المتصفح (زرار «طباعة» أو لو مكتبة الـ PDF ما اتحمّلتش)
  await page.evaluate(() => { document.getElementById('rpPreview')?.remove(); document.getElementById('pdfPrintArea').innerHTML = window.__blank; document.body.classList.add('printing-report'); });
  await page.emulateMedia({ media: 'print' });
  const pr = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'out', 'blank.pdf'), Buffer.from(out[0], 'base64'));
  fs.writeFileSync(path.join(__dirname, 'out', 'person.pdf'), Buffer.from(out[1], 'base64'));
  fs.writeFileSync(path.join(__dirname, 'out', 'print.pdf'), pr);
});
