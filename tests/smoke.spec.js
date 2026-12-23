// اختبار تلقائي: يفتح البرنامج بقاعدة بيانات وهمية ويلف على كل الصفحات.
// لو أي صفحة وقعت بخطأ JavaScript، الاختبار يفشل والتعديل مايتدمجش.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const nav = html.slice(html.indexOf('function navigateTo('));
const body = nav.slice(0, nav.indexOf('\n}\n'));
const VIEWS = [...new Set([...body.matchAll(/case '([a-z0-9-]+)':/g)].map(m => m[1]))];
const MOCK = fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8');

async function openApp(page, role, nag = false) {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.stack || e)));
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.includes('@supabase/supabase-js')) return route.fulfill({ contentType: 'application/javascript', body: MOCK });
    if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) return route.continue();
    if (/\.js(\?|$)/.test(url) || url.includes('cdn')) return route.fulfill({ contentType: 'application/javascript', body: 'window.XLSX=window.XLSX||{utils:{book_new(){return{}},json_to_sheet(){return{}},aoa_to_sheet(){return{}},book_append_sheet(){},sheet_to_json(){return[]}},writeFile(){},read(){return{SheetNames:[],Sheets:{}}}};' });
    if (/\.css(\?|$)/.test(url) || url.includes('fonts.')) return route.fulfill({ contentType: 'text/css', body: '' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.addInitScript(([r, nag]) => {
    localStorage.setItem('gmDailyShown:u-gm', new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }));   // التقرير اليومي بيفتح لوحده بالليل ويغطي الشاشة
    localStorage.setItem('haa_session_v3', JSON.stringify({ id: r === 'worker' ? 'u-w1' : 'u-gm', token: 'test' }));
    localStorage.setItem('__mock_role', r);
    if (!nag) sessionStorage.setItem('haa_backup_later', '1');
  }, [role, nag]);
  await page.goto('/index.html');
  await expect(page.locator('#appShell')).toHaveClass(/active/, { timeout: 15000 });
  return errors;
}

for (const role of ['gm', 'worker']) {
  test(`كل الصفحات بتفتح من غير أخطاء (${role})`, async ({ page }) => {
    const errors = await openApp(page, role);
    const failed = [];
    for (const v of VIEWS) {
      const before = errors.length;
      await page.evaluate(view => { try { navigateTo(view); } catch (e) { setTimeout(() => { throw e; }); } }, v);
      await page.waitForTimeout(250);
      const txt = (await page.locator('#mainContent').innerText()).trim();
      if (errors.length > before || !txt) failed.push(`${v}: ${errors.slice(before).join(' | ') || 'الصفحة فاضية'}`);
    }
    expect(failed, failed.join('\n')).toEqual([]);
  });
}

test('شاشة حالة النظام في الإعدادات (المدير العام)', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('settings'));
  await page.getByRole('button', { name: /افحص دلوقتي/ }).click();
  await expect(page.locator('#sysStatusBox table')).toBeVisible();
  await page.getByRole('button', { name: /سلة المحذوفات/ }).first().click();
  await expect(page.locator('#trashBox')).toContainText(/السلة فاضية/);
  await page.getByRole('button', { name: /سجل التعديلات المالية/ }).click();
  await expect(page.locator('#trashBox')).toContainText(/مفيش تعديلات/);
  await page.getByRole('button', { name: 'عرض الروابط' }).click();
  await expect(page.locator('#shareLinksBox')).toContainText(/مفيش روابط/);
  expect(errors).toEqual([]);
});

test('تذكير النسخة الاحتياطية بيظهر للمدير العام', async ({ page }) => {
  const errors = await openApp(page, 'gm', true);
  await expect(page.locator('#backupNag')).toBeVisible();
  await page.getByRole('button', { name: 'بعدين' }).click();
  await expect(page.locator('#backupNag')).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const open of [false, true]) {
  test(`التسجيل كل ساعة: ${open ? 'مفتوح في آخر الساعة' : 'مقفول قبلها'}`, async ({ page }) => {
    await page.addInitScript(o => {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
      localStorage.setItem('__mock_hw', JSON.stringify({ mode: 'office', from: '2026-01-01', day, window: 10, a: 600, b: 660, sec: (o ? 652 : 620) * 60, open: o, next: o ? 660 : 650, required: true, logged: false }));
    }, open);
    const errors = await openApp(page, 'worker');
    await expect(page.locator('#hwBar')).toHaveCount(open ? 1 : 0);
    await page.evaluate(() => openStagesModal('t-1'));
    await expect(page.locator('#newStageDate')).toBeDisabled();
    await expect(page.locator('#newStageTime')).toBeDisabled();
    await expect(page.locator('#addStageBtn')).toBeHidden();
    await expect(page.locator('#stagesModal [data-hw-msg]')).toContainText(open ? 'متاح دلوقتي' : 'بيفتح');
    if (open) await expect(page.locator('#saveStagesBtn')).toBeEnabled(); else await expect(page.locator('#saveStagesBtn')).toBeDisabled();
    await page.evaluate(() => closeStagesModal());
    if (open) {
      await page.locator('#hwBar button', { hasText: 'سجّل دلوقتي' }).click();
      await expect(page.locator('#hwBox')).toBeVisible();
    }
    expect(errors).toEqual([]);
  });
}

test('الحضور إلزامي: كل الصفحات مقفولة لحد ما يسجّل حضوره', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('__mock_gate', JSON.stringify({ req: true, ok: false, status: null })));
  const errors = await openApp(page, 'worker');
  await expect(page.locator('#mainContent')).toContainText('سجّل حضورك الأول');
  await expect(page.locator('#sidebarNav .nav-item')).toHaveCount(1);
  for (const v of VIEWS) {
    await page.evaluate(x => navigateTo(x), v);
    expect(await page.evaluate(() => currentView), v).toBe('my-attendance');
  }
  await page.evaluate(() => openStagesModal('t-1'));
  await expect(page.locator('#stagesModal')).toBeHidden();
  await page.getByRole('button', { name: /حضور مكتب/ }).click();
  await expect(page.locator('#sidebarNav .nav-item')).not.toHaveCount(1);
  await page.evaluate(() => navigateTo('my-tasks'));
  expect(await page.evaluate(() => currentView)).toBe('my-tasks');
  expect(errors).toEqual([]);
});

test('الإيقاف الكامل: كل الصفحات مقفولة ورسالة الإيقاف ظاهرة', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('__mock_sus', JSON.stringify({ kind: 'full', items: [], reason: 'سبب تجريبي', from: '2026-01-01', to: null, by: 'المدير العام' })));
  const errors = await openApp(page, 'worker');
  for (const v of VIEWS) {
    await page.evaluate(x => navigateTo(x), v);
    await expect(page.locator('#mainContent'), v).toContainText('أنت موقوف عن العمل');
  }
  await expect(page.locator('#mainContent')).toContainText('سبب تجريبي');
  await expect(page.locator('#sidebarNav .nav-item')).toHaveCount(1);
  await expect(page.locator('#portalBtn')).toBeHidden();
  await page.evaluate(() => openStagesModal('t-1'));
  await expect(page.locator('#stagesModal')).toBeHidden();
  await page.evaluate(() => { localStorage.removeItem('__mock_sus'); return susRefresh(); });
  await expect(page.locator('#mainContent')).not.toContainText('أنت موقوف');
  await expect(page.locator('#sidebarNav .nav-item')).not.toHaveCount(1);
  expect(errors).toEqual([]);
});

test('الإيقاف الجزئي: الموقوف عنه بس هو اللي بيتقفل', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('__mock_sus', JSON.stringify({ kind: 'partial', items: ['new_tasks', 'cash', 'custody'], reason: 'سبب', from: '2026-01-01', to: '2099-01-01', by: 'المدير العام' })));
  const errors = await openApp(page, 'worker');
  await expect(page.locator('.sus-card li')).toHaveText(['استلام مهام جديدة', 'إذن صرف نقدية', 'العهدة']);
  const r = await page.evaluate(() => { const f = () => [routeAllowed('my-tasks'), routeAllowed('cash-vouchers'), routeAllowed('my-custody'), routeAllowed('exam-sessions'), canEditTask(tasks[0])]; const a = f(); susMe.items = ['cur_tasks', 'sessions']; return [a, f()]; });
  expect(r).toEqual([[true, false, false, true, true], [true, true, true, false, false]]);
  await expect(page.getByRole('button', { name: /إضافة مهمة/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('إيقاف موظف من صفحة الموظفون', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('hr-employees'));
  await page.locator('#hrBody .sus-btn').click();
  await page.locator('#susM .sus-item', { hasText: 'المأموريات' }).click();
  await page.locator('#susReason').fill('سبب الاختبار');
  await page.locator('#susSave').click();
  expect(await page.evaluate(() => window.__rpc.some(x => x[0] === 'sus_set'))).toBe(false);   // من غير نهاية ولا «من غير مدة»
  await page.locator('#susNoEnd').check();
  await page.locator('#susSave').click();
  expect(await page.evaluate(() => window.__rpc.some(x => x[0] === 'sus_set'))).toBe(false);   // لازم يجاوب على سؤال الراتب
  await page.locator('#susPay .sus-type', { hasText: 'نعم' }).click();
  await expect(page.locator('#susPrev')).toContainText('الراتب: موقوف');
  await expect(page.locator('#susPrev')).toContainText('أنت موقوف عن: المأموريات');
  await page.evaluate(() => localStorage.setItem('__mock_sus_list', JSON.stringify([{ employee_id: 'u-w1', kind: 'partial', items: ['missions'], reason: 'سبب الاختبار', from: '2026-01-01', to: null }])));
  await page.locator('#susSave').click();
  await expect(page.locator('#hrBody')).toContainText('موقوف عن: المأموريات');
  expect(await page.evaluate(() => window.__rpc.find(x => x[0] === 'sus_set')[1])).toMatchObject({ p_user: 'u-w1', p_kind: 'partial', p_items: ['missions'], p_reason: 'سبب الاختبار', p_to: null, p_pay_stop: true });
  await expect(page.locator('#hrBody button', { hasText: 'رفع الإيقاف' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('الفحوصات المطلوبة: السنوات من بعد آخر فحص لحد آخر سنة خلصت', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('required-exams'));
  await expect(page.locator('#mainContent table')).toBeVisible();
  const r = await page.evaluate(() => Object.fromEntries(rxClientRows(tpClients[0], '2026-12-22').map(x => [x.tax.key, [rxLabel(x.c, x.tax, x.ys), x.stage || 'miss']])));
  expect(r).toEqual({ income: ['2019 – 2025', 'none'], vat: ['', 'miss'], payroll: ['2021 – 2025', 'docs'] });   // الدمغة «لا ينطبق»، والمرتبات دخلت لها سنين بعد ما كانت جاهزة
  expect(await page.evaluate(() => tpDate(new Date(new Date(2017, 3, 1).getTime() - 309000)))).toBe('2017-04-01');   // مكتبة الإكسيل بترجّع التاريخ ناقص دقايق
  await page.evaluate(() => rxOpen('1', 'income', ''));
  await page.locator('#rxForm button', { hasText: 'وصل إخطار بالفحص' }).click();
  await page.locator('#rxForm input[type=date]').first().fill('2026-01-10');
  await page.locator('#rxForm input[type=date]').first().dispatchEvent('change');
  await expect(page.locator('#rxDue')).toHaveValue('2026-01-25');
  expect(errors).toEqual([]);
});

test('دورة الفحص: المهمة ما تتقفلش من غير ورقة عمل وتقرير فحص معتمد من المراجع', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  const r = await page.evaluate(() => {
    hasReview = true;
    const t = { id: 'x-1', title: 'فحص ضريبة الدخل', client: tasks[0].client, assignee: 'أ', reviewer: 'ب', status: ST_FIN, review_log: [], exam: { tax: 'ضريبة الدخل', years_from: '2020', years_to: '2020' } }, out = [];
    out.push(ecBlock(t, 'final')); t.exam.ws = { done: '2026-01-01' };
    out.push(ecBlock(t, 'final')); t.exam.report = { at: '2026-01-01' };
    out.push(ecBlock(t, 'final')); t.review_log = [{ by: 'أ', action: 'submit' }, { by: 'ب', action: 'approve' }];
    out.push(ecBlock(t, 'final')); t.review_log.push({ by: 'أ', action: 'submit' });
    out.push(ecBlock(t, 'final'), ecNeeds(t), ecNeeds({ ...t, title: TAX_POS_PROC }), ecNeeds({ ...t, status: 'مكتمل' }));
    return out;
  });
  expect(r).toEqual(['ورقة عمل الفحص لسه ما كملتش', 'تقرير الفحص لسه ما اتكتبش', 'تقرير الفحص لسه ما اعتمدوش المراجع: ب', '', 'تقرير الفحص لسه ما اعتمدوش المراجع: ب', true, false, false]);
  await page.evaluate(() => { navigateTo('required-exams'); rxTab = 'cycle'; });
  await expect(page.locator('#mainContent')).toContainText('اعرض اللي خلص كمان');
  expect(errors).toEqual([]);
});

test('جدول الالتزامات: المواعيد والحالات ونزول المهام', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  const r = await page.evaluate(() => {
    const o = { kind: 'f41', since: '2026-12-23', last_due: null }, p = (k, x, d) => obPending({ ...o, kind: k, ...x }, d).map(a => a.period + '@' + a.due);
    const t = (d, due, status = 'جديد') => obState({ tax_kind: 'ins', due_date: due, status, tax_data: d }, '2027-01-20');
    return {
      f41: p('f41', {}, '2027-04-02'), ins: p('ins', {}, '2027-02-01'), settle: p('settle', {}, '2027-03-01'), prop: p('prop', {}, '2026-12-23'),
      again: p('ins', { last_due: '2027-01-15' }, '2027-02-01'), feb: obAt('ins', 2027, 2), end: obDate(2027, 2, 31), late: p('ins', { since: '2027-01-20' }, '2027-01-25'),
      st: [t({}, '2027-01-31'), t({}, '2027-01-15'), t({ sent_date: '2027-01-10' }, '2027-01-15'), t({ sent_date: '2027-01-10', tax: 100, tax_paid: 40 }, '2027-01-15'), t({ sent_date: '2027-01-10', tax: 100, tax_paid: 100 }, '2027-01-15'), t({ sent_date: '2027-01-10', tax: 0 }, '2027-01-15'), t({}, '2027-01-15', 'مكتمل')],
      link: (() => { const x = obLink({ id: 'a', title: 'س', oblig: { kind: 'f41', period: '2026-Q4', client_id: '1', label: 'ل' } }); return [x.tax_kind, x.tax_period, tName(x), JSON.stringify(x).includes('tax_kind')]; })()
    };
  });
  expect(r).toEqual({
    f41: ['2026-Q4@2027-01-31', '2027-Q1@2027-04-30'], ins: ['2026-12@2027-01-15', '2027-01@2027-02-15'], settle: ['2026@2027-01-31'], prop: ['2026@2026-12-31'],
    again: ['2027-01@2027-02-15'], feb: { period: '2027-01', due: '2027-02-15' }, end: '2027-02-28', late: [],
    st: ['op', 'la', 'pay', 'pay', 'ok', 'ok', 'pay'], link: ['f41', '2026-Q4', 'ل', false]
  });
  expect(errors).toEqual([]);
});

test('التزامات الممولين: توزيع الإقرارات والالتزامات من شاشة واحدة', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  const r = await page.evaluate(async () => {
    hasTax = true; hasOb = true; obDraft = {}; obList = [{ client_id: 'c1', kind: 'ins', active: true, accountant: 'أ', reviewer: 'ب' }];
    taxClients = [{ id: 'c1', name: 'ممول', active: true }]; taxServices = [{ client_id: 'c1', kind: 'vat', frequency: 'monthly' }, { client_id: 'c1', kind: 'income' }];
    taxAssign = [{ client_id: 'c1', kind: 'vat', accountant: 'أ', reviewer: 'ب' }, { client_id: 'c1', kind: 'income', accountant: '', reviewer: '' }];
    const sent = []; window.obSaveAll = async (a, b) => { sent.push([a.map(x => x.kind), b]); return null; };
    const mixed = obRow('c1').accountant;
    obSet('c1', 'f41', true); await saveObSetup();              // علامة بس: توزيع الإقرارات ما يتغيرش
    obSet('c1', 'accountant', 'ج'); await saveObSetup();         // محاسب جديد: بيمشي على الكل
    return { mixed, sent, route: routeAllowed('client-obligations'), tabs: SECTIONS.flatMap(s => s.pages.map(p => p[0])).includes('tax-obligations') };
  });
  expect(r.mixed).toBe('*');
  expect(r.sent[0]).toEqual([['f41'], []]);
  expect(r.sent[1][0]).toEqual(['f41', 'ins']);
  expect(r.sent[1][1].map(x => [x.kind, x.accountant])).toEqual([['income', 'ج'], ['vat', 'ج']]);
  expect([r.route, r.tabs]).toEqual([true, false]);
  expect(errors).toEqual([]);
});

test('تقرير الساعات: شغل البوابة بيتربط بالموظف حتى لو حسابه بإيميل تاني', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  const day = await page.evaluate(() => cairoToday()), up = (staff_id, name) => ({ staff_id, day, time: '11:20', name, client: 'ممول', what: 'رفع استكمال', sec: 0 });
  const staff = [
    { id: 1, name: 'اسم مختلف', email: 'w1@test.local' },                                // نفس الإيميل
    { id: 2, name: 'اسم تاني', email: 'x@old.local', aliases: ['w1@test.local'] },       // حساب اتدمج فيه
    { id: 3, name: 'محاسب تجريبى', email: 'old@old.local' },                             // نفس الاسم بإيميل تاني
    { id: 4, name: 'حد غريب', email: 'who@old.local' },
    { id: 5, name: 'محاسب تجريبي', email: 'owner@old.local', owner: true },
  ];
  const P = { all: true, staff, uploads: staff.map(s => up(s.id, `ملف${s.id}`)), actions: [], seen: [1, 3].map(id => ({ staff_id: id, day, first_seen: id === 1 ? '10:30' : '10:05', last_seen: '12:00' })) };
  await page.route('**/api/tm/hours**', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(P) }));
  const texts = () => page.evaluate(async d => { hrsF = { from: d, to: d, emp: '' }; await hrsLoad(); return { ev: hrsEvents(users.find(u => u.id === 'u-w1'), d).ev.map(e => e.text).join('|'), note: hrsPortalNote() }; }, day);
  const a = await texts();
  for (const n of [1, 2, 3]) expect(a.ev).toContain(`ملف${n}`);
  for (const n of [4, 5]) expect(a.ev).not.toContain(`ملف${n}`);
  expect(a.ev.match(/أول دخول/g)).toHaveLength(1);
  expect(a.note).toContain('who@old.local');
  expect(a.note).not.toContain('owner@old.local');
  expect(a.note).not.toContain('مالهمش حساب');
  P.staff = [staff[3]];
  const b = await texts();
  expect(b.ev).not.toContain('ملف');
  expect(b.note).toContain('مالهمش حساب');
  expect(errors).toEqual([]);
});

test('تقرير الساعات: الساعة اللي فيها شغل على البوابة بتتحسب متسجلة لوحدها', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  const regs = await page.evaluate(() => {
    const d = '2026-12-20', x = (time, what) => ({ staff_id: 1, day: d, time, what, client: '' });
    hwS = { mode: 'exempt', from: '2026-12-01', window: 10 }; workHours = { ...workHours, start: '10:00', end: '18:00' };
    hrsF = { from: d, to: d, emp: '' };
    hrsData = { att: [{ employee_id: 'u-w1', work_date: d, status: 'present', check_in: '10:00', check_out: '14:00' }], notes: [], portal: {
      all: true, staff: [{ id: 1, name: 'x', email: 'w1@test.local' }],
      uploads: [{ ...x('10:20', 'رفع استكمال'), name: 'ملف', sec: 0 }], actions: [x('11:30', 'إنشاء فولدر')], seen: [{ staff_id: 1, day: d, first_seen: '10:05', last_seen: '12:30' }] } };
    return hrsDay(users.find(u => u.id === 'u-w1'), d).slots.map(s => [s.h / 60, !!s.req, s.reg]);
  });
  // 10 رفع، 11 عملية، 12 دخول بس، 13 مفيش حاجة
  expect(regs).toEqual([[10, true, true], [11, true, true], [12, true, false], [13, true, false]]);
  expect(errors).toEqual([]);
});

test('الرسائل: محادثة خاصة عن مهمة، والرد بيبقى عليه نفس المهمة', async ({ page }) => {
  const errors = await openApp(page, 'worker');
  await expect(page.locator('#msgBadge')).toHaveText('1');
  await page.locator('#msgBtn').click();
  await page.locator('#msRows .ms-r', { hasText: 'المدير العام' }).click();
  await expect(page.locator('#msBody .ms-m')).toContainText('وصلت لفين؟');
  await expect(page.locator('#msAttach')).toContainText('إقرار قيمة مضافة');
  await expect(page.locator('#msgBadge')).toBeHidden();
  await page.locator('#msText').fill('<b>خلصت</b>');
  await page.locator('#msGo').click();
  await expect(page.locator('#msBody .ms-m.me')).toContainText('<b>خلصت</b>');
  expect(await page.evaluate(() => window.__rpc.find(x => x[0] === 'msg_send')[1])).toMatchObject({ p_to: 'u-gm', p_task: 't-1', p_body: '<b>خلصت</b>' });
  await expect(page.locator('#msAttach')).toBeEmpty();
  await page.evaluate(() => { navigateTo('my-tasks'); window.__msgs.push({ id: 50, from: 'u-gm', to: 'u-w1', body: 'رسالة جديدة', task: null, file: null, at: new Date().toISOString(), read: 0 }); return msPoll(); });
  await expect(page.locator('#msPop')).toContainText('رسالة جديدة');
  await page.locator('#msPop input').fill('تمام');
  await page.locator('#msPop form button').click();
  await expect(page.locator('#msPop')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('الرسائل: «كلّم المحاسب» من جدول المهام، ومقفولة أثناء العمل بصفة موظف', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('tasks-all'));
  await page.locator('.ms-talk').first().click();
  await expect(page.locator('.ms-ch')).toContainText('محاسب تجريبي');
  await expect(page.locator('#msAttach')).toContainText('بخصوص:');
  await page.locator('#msFileIn').setInputFiles({ name: 'فاتورة.pdf', mimeType: 'application/pdf', buffer: Buffer.from('hello') });
  await page.locator('#msGo').click();
  await expect(page.locator('#msBody .ms-m.me').last()).toContainText('فاتورة.pdf');
  await page.evaluate(() => switchActingUser('u-w1'));
  await expect(page.locator('#msgBtn')).toBeHidden();
  await page.evaluate(() => navigateTo('messages'));
  await expect(page.locator('#msBox')).toHaveCount(0);
  await expect(page.locator('#mainContent')).toContainText('غير مصرّح');
  expect(errors).toEqual([]);
});

test('الرسائل: لو ملف SQL ما اتشغّلش، الموظف مابيشوفش الصفحة والمدير بيشوف التنبيه', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('__mock_nomsg', '1'));
  const errors = await openApp(page, 'gm');
  await expect(page.locator('#msgBtn')).toBeHidden();
  await page.evaluate(() => navigateTo('messages'));
  await expect(page.locator('#mainContent')).toContainText('messages.sql');
  expect(errors).toEqual([]);
});

// أدلة ومهام في الذاكرة: عشان نتأكد إن الإضافة بتقف وبتكمل فعلاً
async function guideDb(page, rows) {
  await page.evaluate(async rows => {
    window.__g = rows; window.__ins = [];
    const from = db.from.bind(db), done = data => { const b = new Proxy({}, { get: (_, k) => k === 'then' ? (ok, bad) => Promise.resolve({ data, error: null }).then(ok, bad) : () => b }); return b; };
    db.from = t => t === 'procedure_guides' ? { select: () => done(window.__g), upsert: r => { window.__g = window.__g.filter(x => x.title !== r.title).concat(r); return done([r]); } }
      : t === 'tasks' ? new Proxy({}, { get: (_, k) => k === 'insert' || k === 'upsert' ? r => { window.__ins.push(...[].concat(r)); return done([].concat(r)); } : (...a) => from(t)[k](...a) }) : from(t);
    await fetchGuides();
  }, rows);
}
async function fillTask(page, cat, title) {
  await page.evaluate(() => openForm()); await page.waitForTimeout(300);
  await page.locator('#client').selectOption('ممول تجريبي'); await page.locator('#category').selectOption(cat);
  if (cat === 'خدمات أخرى') await page.locator('#title').fill(title); else await page.locator('#title').selectOption(title);
  const w = page.locator('#taskWeight'); if (await w.isVisible()) await w.fill('3');
  await page.locator('#due').fill('2030-01-01');
  const a = page.locator('#assignee'); if (await a.isEnabled()) await a.selectOption('محاسب تجريبي');
  await page.locator('#reviewer').selectOption('المدير العام');
}
const saveForm = page => page.evaluate(() => document.getElementById('taskForm').requestSubmit());
const inserted = page => page.evaluate(() => window.__ins.map(t => t.title));

test('مفيش مهمة جديدة من غير دليل: المدير يكتب الدليل ويكمّل نفس المهمة', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await guideDb(page, []);
  await fillTask(page, 'تجديد المستندات', 'تجديد السجل التجاري');
  await expect(page.locator('#guideNeed')).toBeVisible();
  await saveForm(page);
  await expect(page.locator('#guideEdit')).toBeVisible();
  expect(await inserted(page)).toEqual([]);
  await page.locator('#guideEdit').getByRole('button', { name: 'خطوات فقط' }).click();
  await page.locator('#guideEdit [data-ge="steps"]').first().fill('تقديم الطلب');
  await page.locator('#geSave').click();
  await expect(page.locator('#guideEdit')).toHaveCount(0);
  await expect(page.locator('#taskModal')).toBeVisible();
  await expect(page.locator('#guideNeed')).toBeHidden();
  await expect(page.locator('#client')).toHaveValue('ممول تجريبي');
  await saveForm(page);
  await expect.poll(() => inserted(page)).toEqual(['تجديد السجل التجاري']);
  expect(errors).toEqual([]);
});

test('مفيش مهمة جديدة من غير دليل: «ليس له دليل» بيعدّي، و«ناقص» وخدمة أخرى جديدة لأ', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await guideDb(page, [{ title: 'خدمة معروفة', category: 'خدمات أخرى', kind: 'none', docs: [], steps: [], closing: [] }, { title: 'تجديد السجل التجاري', category: 'تجديد المستندات', kind: 'docs', docs: [], steps: [], closing: [] }]);
  await fillTask(page, 'تجديد المستندات', 'تجديد السجل التجاري');
  await expect(page.locator('#guideNeed')).toBeVisible();
  await fillTask(page, 'خدمات أخرى', 'خدمة جديدة'); await saveForm(page);
  await expect(page.locator('#guideEdit')).toBeVisible();
  expect(await inserted(page)).toEqual([]);
  await page.evaluate(() => document.getElementById('guideEdit').remove());
  await fillTask(page, 'خدمات أخرى', 'خدمة معروفة');
  await expect(page.locator('#guideNeed')).toBeHidden();
  await saveForm(page);
  await expect.poll(() => inserted(page)).toEqual(['خدمة معروفة']);
  expect(errors).toEqual([]);
});

test('مفيش مهمة جديدة من غير دليل: المحاسب بيتقاله يرجع للمدير', async ({ page }) => {
  const errors = await openApp(page, 'worker');
  await guideDb(page, []);
  await page.evaluate(() => { const p = pcan; pcan = (k, e) => k === 'my-tasks' ? true : k === 'tasks-all' ? false : p(k, e); });
  await fillTask(page, 'تجديد المستندات', 'تجديد السجل التجاري');
  await expect(page.locator('#guideNeed')).toContainText('اطلب من المدير');
  await saveForm(page); await page.waitForTimeout(400);
  await expect(page.locator('#guideEdit')).toHaveCount(0);
  expect(await inserted(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('المهمة الدورية بتستنى دليلها، وبتنزل لوحدها أول ما يتكتب من غير ما تضيع', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await guideDb(page, []);
  await page.evaluate(async () => {
    tasks.push({ id: 'R1', client: 'ممول تجريبي', category: 'خدمات أخرى', title: 'متابعة شهرية', assignee: 'محاسب تجريبي', created_date: '2020-01-01', recur: 'monthly', recur_last: '2020-01-01', status: 'جديد', stages: [] });
    await ensureRecurTasks();
  });
  expect(await inserted(page)).toEqual([]);
  expect(await page.evaluate(() => tasks.find(t => t.id === 'R1').recur_last)).toBe('2020-01-01');
  await page.evaluate(async () => { window.__g = [{ title: 'متابعة شهرية', kind: 'none' }]; await fetchGuides(); await ensureRecurTasks(); });
  expect((await inserted(page)).length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
