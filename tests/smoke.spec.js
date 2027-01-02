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

test('بيانات الفحص في صفحة الممول: التسجيل وآخر سنة فحص بيحددوا المطلوب', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('required-exams'));
  await expect(page.locator('#mainContent')).toContainText('بيانات الفحص كاملة عند 0 من 1');
  await page.locator('button', { hasText: 'كمّل الناقص' }).click();
  const row = k => page.locator(`#exBox tr[data-tax="${k}"]`);
  await expect(row('vat')).toContainText('اختار نعم أو لا');
  await row('vat').locator('button', { hasText: 'لا' }).click();
  await expect(row('vat')).toContainText('غير مسجل');
  await row('payroll').locator('button', { hasText: 'نعم' }).click();
  await expect(row('payroll')).toContainText('اكتب تاريخ التسجيل');
  await row('payroll').locator('input[type=date]').fill('2022-05-01');
  await row('income').locator('select').selectOption('2021');
  const y = new Date().getFullYear() - 1;
  await expect(row('income')).toContainText(`2022 – ${y}`);
  await expect(row('payroll')).toContainText(`2022 – ${y}`);
  await page.locator('#exForm button', { hasText: '✓ حفظ' }).click();
  await expect(page.locator('#exForm')).toHaveCount(0);
  expect(await page.evaluate(() => window.__rpc.find(x => x[0] === 'exam_data_save')[1])).toEqual({ p_client_id: '1', p_row: { activity_start: '2019-03-01', vat_reg_date: null, payroll_reg_date: '2022-05-01', tax_period: 'calendar', period_start: '', period_end: '', last: { vat: 'na', income: '2021' } } });
  await page.evaluate(() => openBillingClientForm('1'));       // نفس الجدول جوه صفحة الممول
  await expect(page.locator('#bcForm #exBox tr[data-tax="stamp"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('شيت بيانات الفحص: بيتقارن بالمتسجل، والغلط بيتقال ومابيدخلش، والفاضي مابيمسحش', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('chart-accounts'));
  await expect(page.locator('button', { hasText: 'تنزيل شيت بيانات الفحص' })).toBeVisible();
  const r = await page.evaluate(async () => {
    await rxLoad();
    const heads = [ES_COLS.flatMap(g => g[3].map((x, i) => i ? '' : g[0])), ES_COLS.flatMap(g => g[3].map(x => x[1]))], keys = ES_COLS.flatMap(g => g[3].map(x => x[0]));
    const run = o => { const p = esParse([...heads, keys.map(k => ({ name: 'ممول تجريبي', ...o })[k] ?? '')]); return { put: p.rows[0] && p.rows[0].put, bad: p.bad.map(x => x[1]) }; };
    return [run(esRow(tpClients[0])), run({}), run({ r_vat: 'نعم', vat_reg_date: '2020-02-01', l_vat: 'لم يُفحص', r_payroll: 'لا' }), run({ r_vat: 'لا', vat_reg_date: '2020-02-01' }), run({ activity_start: '2999-01-01', per: 'متداخلة', pe: '30/06' }), run({ name: 'اسم غريب' }), esParse([['اسم الممول']])];
  });
  expect(r[0]).toEqual({ bad: [] });      // الشيت زي ما نزل: مفيش أي تغيير
  expect(r[1]).toEqual({ bad: [] });
  expect(r[2]).toEqual({ put: { vat_reg_date: '2020-02-01', payroll_reg_date: null, last: { vat: 'none', payroll: 'na' } }, bad: [] });
  expect(r[3].put).toBeUndefined(); expect(r[3].bad).toHaveLength(1);
  expect(r[4].put).toEqual({ tax_period: 'fiscal', period_end: '30/06', period_start: '01/07' }); expect(r[4].bad).toHaveLength(1);
  expect(r[5].bad).toEqual(['الممول ده مش موجود في البرنامج']);
  expect(r[6]).toBeNull();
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

test('ترتيب الفحوصات: شركة ثم ضريبة ثم سنوات، والمرحلة تحت الحالة، وخريطة السنوات', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  const r = await page.evaluate(async () => {
    const e = (id, client, tax, a, z, status, ended, x = {}) => ({ id, procedure_no: 'P-' + id, client, title: 'فحص ضريبة الدخل', category: 'الفحوصات', status: ended ? 'مكتمل' : 'قيد التنفيذ', assignee: 'محاسب', reviewer: 'مراجع ' + id[1], completed_date: ended ? '2026-01-0' + id[1] : null, stages: [], notes: '', exam: { tax, years_from: a, years_to: z, status, result: ended ? { ended } : undefined }, ...x });
    const list = [e('t1', 'ب', 'الدمغة', '2019', '2019', 'internal'), e('t2', 'أ', 'القيمة المضافة', '2018', '2020', '', 'المأمورية'), e('t3', 'أ', 'ضريبة الدخل', '2021', '2022', 'appeal_committee'), { ...e('t4', 'ب', '', '', '', ''), title: 'إقرار', exam: null },
      e('t5', 'أ', 'ضريبة الدخل', '2018', '2020', '', 'لجنة الطعن'), e('t6', 'ب', 'ضريبة الدخل', '', '', ''), e('t7', 'أ', 'ضريبة الدخل', '2020', '2020', 'docs')];
    fetchTasks = async () => { tasks = list.slice(); }; tasks = list.slice();
    const ids = a => a.map(x => x.id).join(), rows = by => { ecV.by = by; return ids(ecRows().map(x => x.t)); }, out = { mix: ids(examGroup(tasks)) };
    ['client', 'tax', 'rev', 'st', 'due'].forEach(k => out[k] = rows(k)); out.year = rows('year'); ecV.dir = -1; out.newest = rows('year'); ecV.dir = 1; ecV.by = 'client';
    out.stage = [ecStage(list[1]), ecGroups(ecRows()).map(g => `${g.title}:${g.rows.length}`).join()];
    navigateTo('required-exams'); rxTab = 'cycle'; return out;
  });
  expect(r).toEqual({ mix: 't6,t1,t5,t7,t3,t2,t4', client: 't5,t7,t3,t2,t6,t1', tax: 't5,t7,t3,t6,t2,t1', rev: 't1,t2,t3,t5,t6,t7', st: 't7,t1,t3,t6,t5,t2', due: 't5,t7,t3,t2,t6,t1',
    year: 't5,t2,t1,t7,t3,t6', newest: 't3,t7,t1,t5,t2,t6', stage: ['done', 'أ:4,ب:2'] });
  const box = page.locator('.ec-g').first();
  await expect(box.locator('header')).toContainText('4 فحوصات · شغال 2 · خلص 2');
  await expect(box.locator('.ec-k')).toHaveText(['ضريبة الدخل3 فحوصات', 'القيمة المضافةفحص واحد']);
  await expect(box.locator('tbody tr').nth(2)).toContainText('المرحلة: لجنة الطعن');
  await expect(box.locator('tbody tr').nth(0)).toContainText('خلص: قرار لجنة طعن وموافقة الممول');
  await page.locator('.ec-seg button', { hasText: 'خريطة السنوات' }).click();
  await expect(box.locator('tbody tr')).toHaveCount(5);        // فحصين دخل سنينهم متداخلة: سطرين
  await expect(page.locator('.ec-g').nth(1)).toContainText('من غير سنوات مسجلة');
  for (const map of [true, false]) { await page.evaluate(m => { ecV.map = m; ecPreview(); }, map); await expect(page.locator('#rpPreview')).toContainText(map ? 'خريطة السنوات' : 'حسب الشركة'); await page.evaluate(() => document.getElementById('rpPreview').remove()); }
  await page.locator('.ec-seg button', { hasText: 'المراجع' }).click();
  await expect(page.locator('.ec-g')).toHaveCount(6);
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

test('تقرير تقييم المحاسبين: اختيار الموظفين والمعاينة والواتساب', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('__mock_rating', '1'));
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => { users.forEach(u => { if (u.id === 'u-w1') u.phone = ''; }); window.open = u => { window.__opened = u; return null; }; navigateTo('ratings'); });
  await page.getByRole('button', { name: /تقرير التقييم/ }).click();
  await expect(page.locator('#rrPeople input[type=checkbox]')).toHaveCount(1);
  await page.locator('#rrModal').getByRole('button', { name: 'ولا واحد', exact: true }).click();
  await page.locator('#rrPrint').click();
  await expect(page.locator('#rrModal')).toBeVisible();                       // من غير موظفين مفيش تقرير
  await page.locator('#rrModal').getByRole('button', { name: 'كلهم', exact: true }).click();
  await page.locator('#rrDetail').selectOption('det');
  await page.locator('#rrPrint').click();
  await page.locator('#rpChoose').getByRole('button', { name: /معاينة/ }).click();
  const pv = page.locator('#rpPreview');
  await expect(pv).toContainText('محاسب تجريبي');
  await expect(pv).toContainText('1 من 1');
  await expect(pv).toContainText('التفاصيل يوم بيوم');
  await expect(pv).not.toContainText('محاسب تاني');                           // مش مختار
  await page.evaluate(() => document.getElementById('rpPreview').remove());
  await page.getByRole('button', { name: /تقرير التقييم/ }).click();
  await page.locator('#rrWaBtn').click();
  await expect(page.locator('#rrWaGo0')).toBeEnabled({ timeout: 10000 });
  await page.locator('#rrWaGo0').click();                                     // مفيش رقم: مفيش رسالة
  expect(await page.evaluate(() => window.__opened || null)).toBeNull();
  await page.locator('#rrWaPh0').fill('01012345678');
  await page.locator('#rrWaGo0').click();
  const url = await page.evaluate(() => window.__opened);
  expect(url).toContain('https://wa.me/201012345678?text=');
  expect(decodeURIComponent(url)).toContain('الترتيب 1 من 1');
  expect(await page.evaluate(() => users.find(u => u.id === 'u-w1').phone)).toBe('01012345678');
  expect(errors).toEqual([]);
});

test('الممولين: اسم واحد، دخول البورتال، والحذف بيترفض لو عليه شغل', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('chart-accounts'));
  await page.locator('.chart-item', { hasText: 'ممول تجريبي' }).first().click();
  const card = page.locator('#chartDetail');
  await expect(card).toContainText('اسم الممول في التاسك/البورتال');
  await expect(card).not.toContainText('الاسم في البورتال');
  await page.evaluate(() => openTpfForm('TPF-1'));
  await expect(page.locator('#tpf_approved_name')).toHaveValue('ممول تجريبي');
  await expect(page.locator('#tpf_portal_name, #tpf_task_name')).toHaveCount(0);
  await page.evaluate(() => { document.getElementById('tpfForm').remove(); openBillingClientForm('1'); });
  await expect(page.locator('#bcPlEm')).toHaveValue('c1@test.local');
  await page.locator('#bcPlEm').fill('مش إيميل');
  expect(await page.evaluate(() => plRead('1'))).toBe(false);
  await page.evaluate(() => { window.confirm = () => true; window.__t = []; const f = showToast; showToast = m => { window.__t.push(m); f(m); }; });
  await page.getByRole('button', { name: 'حذف الممول' }).click();
  await expect.poll(() => page.evaluate(() => window.__t.join())).toContain('مهام: 2');
  expect(await page.evaluate(() => window.__t.join())).toContain('غيّر «حالة الملف» من دليل الحسابات');      // الإيقاف من مكان واحد
  expect(errors).toEqual([]);
});

test('قفل المهام بعد الانصراف: القايمة بس، وأي فتح بيتسجّل، والمدير يقدر يفتحها', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('__mock_out')) localStorage.setItem('__mock_out', JSON.stringify({ on: true, lock: true, opened: false, out: '18:05' })); });
  const errors = await openApp(page, 'worker');
  await page.evaluate(() => navigateTo('my-tasks'));
  await expect(page.locator('.out-lock')).toContainText('6:05 م');
  await expect(page.getByRole('button', { name: /إضافة مهمة|إنهاء|المراحل/ })).toHaveCount(0);
  await page.locator('#mainContent td button', { hasText: 'مقفولة' }).first().click();
  await expect(page.locator('#outM')).toContainText('المدير وصله إشعار');
  expect(await page.evaluate(() => window.__rpc.filter(x => x[0] === 'task_try').map(x => x[1]))).toEqual([{ p_task: 't-1' }]);
  const n = await page.evaluate(async () => { for (const f of ['openStagesModal', 'openGuide', 'completeTask', 'openReview', 'ecOpen', 'editTask']) await window[f]('t-1'); await openForm(); return window.__rpc.filter(x => x[0] === 'task_try').length; });
  expect(n).toBe(8);
  await expect(page.locator('#stagesModal')).toBeHidden();
  await page.evaluate(() => { localStorage.setItem('__mock_out', JSON.stringify({ on: true, lock: false, opened: true, out: '18:05' })); return attRefresh(); });
  await expect(page.locator('.out-lock')).toHaveCount(0);
  await page.evaluate(() => openStagesModal('t-1'));
  await expect(page.locator('#stagesModal')).toBeVisible();
  expect(errors).toEqual([]);
});

test('قبل الانصراف بيفكّره بشغل الساعة اللي ما اتسجلش', async ({ page }) => {
  await page.addInitScript(() => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
    localStorage.setItem('__mock_out', JSON.stringify({ on: true, lock: false, opened: false, out: null }));
    localStorage.setItem('__mock_hw', JSON.stringify({ mode: 'office', from: '2026-01-01', day, window: 10, a: 1020, b: 1080, sec: 1050 * 60, open: false, next: 1070, required: true, logged: false }));
  });
  const errors = await openApp(page, 'worker');
  await page.evaluate(() => { punch('out', document.createElement('button')); const h = JSON.parse(localStorage.getItem('__mock_hw')); localStorage.setItem('__mock_hw', JSON.stringify({ ...h, open: true, b: 1050, next: 1060 })); });
  await page.locator('#outAsk button', { hasText: 'سجّل الشغل الأول' }).click();
  await expect(page.locator('#hwBox')).toBeVisible();
  expect(await page.evaluate(() => window.__rpc.map(x => x[0]).filter(x => ['task_leaving', 'hr_punch'].includes(x)))).toEqual(['task_leaving']);
  expect(errors).toEqual([]);
});

test('تنبيه المدير العام بمحاولة فتح مهمة بعد الانصراف', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await expect(page.locator('#outPop')).toHaveCount(0);
  await page.evaluate(() => {
    localStorage.setItem('__mock_tries', JSON.stringify([{ id: 5, employee_id: 'u-w1', name: 'محاسب تجريبي', day: '2026-12-23', today: true, task_id: 't-1', title: 'إقرار قيمة مضافة', client: 'ممول تجريبي', out_at: '18:05', n: 2, last_at: '2026-12-23T18:42:00Z', opened: false }]));
    return outPoll();
  });
  await expect(page.locator('#outPop')).toContainText('8:42');
  await expect(page.locator('#notifBadge')).not.toHaveText('0');
  await expect(page.locator('#notifList')).toContainText('2 محاولات');
  await page.locator('#outPop button', { hasText: 'افتحله المهام النهارده' }).click();
  await expect(page.locator('#outPop')).toHaveCount(0);
  expect(await page.evaluate(() => window.__rpc.find(x => x[0] === 'task_open_set')[1])).toEqual({ p_user: 'u-w1', p_on: true });
  expect(errors).toEqual([]);
});

test('صور الموظفين: المدير بيرفع أو يختار أفاتار، والمكبّرة عليها اسم اللي فاتحها ومن غير حفظ', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => { hrTab = 'hr-employees'; navigateTo('hr'); });
  await page.locator('.ep-l').nth(1).click();
  await expect(page.locator('#phS')).toBeDisabled();
  await page.locator('.ep-g button').nth(6).click();
  await expect(page.locator('#phS')).toBeEnabled();
  const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#c00'; g.fillRect(0, 0, 300, 600); return c.toDataURL().split(',')[1]; });
  await page.locator('#phF').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.locator('#phZ')).toBeVisible();
  await page.locator('#phS').click();
  await expect(page.locator('.ep-l').nth(1)).toHaveText('تغيير الصورة');
  const sent = await page.evaluate(() => window.__rpc.find(x => x[0] === 'emp_photo_set')[1]);
  expect(sent.p_user).toBe('u-w1');
  expect(sent.p_photo.startsWith('/9j/')).toBe(true);
  expect(sent.p_thumb.length).toBeLessThan(60000);
  await page.evaluate(() => { window.__txt = []; const f = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.__txt.push(t); return f.call(this, t, ...a); }; });
  await page.locator('.ep .ms-av').nth(1).click();
  await expect(page.locator('#phView canvas')).toBeVisible();
  expect(await page.evaluate(() => window.__txt.includes('المدير العام'))).toBe(true);
  expect(await page.evaluate(() => document.querySelector('#phView canvas').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))).toBe(false);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.locator('#phView')).toHaveCount(0);
  await page.evaluate(() => { window.confirm = () => true; });
  await page.locator('.ep-l').nth(1).click();
  await page.getByRole('button', { name: 'مسح الصورة' }).click();
  await expect(page.locator('.ep-l').nth(1)).toHaveText('إضافة صورة');
  expect(errors).toEqual([]);
});

test('صور الموظفين قبل تشغيل ملف SQL: البرنامج شغال والزرار بيقول المطلوب', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('__mock_nophoto', '1'));
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => { hrTab = 'hr-employees'; navigateTo('hr'); });
  await page.locator('.ep-l').first().click();
  await expect(page.locator('#phEdit')).toContainText('emp-photos.sql');
  expect(errors).toEqual([]);
});

test('مسوغات التعيين: الموظف بيرفع، والمدير بيرفض بسبب، وبعدها بيقبل', async ({ page }) => {
  const errors = await openApp(page, 'worker');
  await expect(page.locator('.hq-note')).toContainText('ابدأ ملف تعيينك');
  await page.locator('.hq-note button').click();
  await page.getByRole('button', { name: 'أنثى', exact: true }).click();
  await expect(page.locator('#hqBox')).toContainText('0 من 5');
  await expect(page.locator('#hqBox')).not.toContainText('التجنيد');
  await page.evaluate(() => hqGender('u-w1', 'm'));
  await expect(page.locator('#hqBox')).toContainText('0 من 6');
  for (const x of ['عقد العمل', 'تقرير اللياقة الطبية', 'يجهزها المكتب']) await expect(page.locator('#hqBox')).not.toContainText(x);
  await expect(page.locator('.hq-l li', { hasText: 'صحيفة الحالة الجنائية' })).toContainText('في حالة طلبها');
  await expect(page.locator('.hq-l li', { hasText: 'كعب العمل' })).toContainText('عند الطلب');
  const id = page.locator('.hq-l li', { hasText: 'بطاقة الرقم القومي' });
  await id.getByRole('button', { name: 'رفع' }).click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.setInputFiles('#hqIn', [{ name: 'face.png', mimeType: 'image/png', buffer: png }, { name: 'back.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }]);
  await expect(page.locator('#hqSel > div')).toHaveCount(2);
  await page.getByRole('button', { name: 'إرسال للمراجعة' }).click();
  await expect(page.locator('#hqUpM')).toBeVisible();          // تاريخ البطاقة إجباري
  await page.fill('#hqExp', '2099-01-01');
  await page.getByRole('button', { name: 'إرسال للمراجعة' }).click();
  await expect(id).toContainText('بانتظار المراجعة');
  const sent = await page.evaluate(() => window.__rpc.find(x => x[0] === 'hire_put')[1]);
  expect(sent.p_files.map(f => f.name)).toEqual(['face.jpg', 'back.pdf']);
  expect(sent.p_files[0].data.startsWith('/9j/')).toBe(true);

  await page.addInitScript(() => { localStorage.setItem('haa_session_v3', JSON.stringify({ id: 'u-gm', token: 'test' })); localStorage.setItem('__mock_role', 'gm'); });
  await page.reload();
  await expect(page.locator('#appShell')).toHaveClass(/active/);
  await page.evaluate(() => navigateTo('hr-employees'));
  await page.getByRole('button', { name: 'مسوغات التعيين (0 من 6)' }).click();
  await id.getByRole('button', { name: 'مراجعة' }).click();
  await page.getByRole('button', { name: 'رفض', exact: true }).click();
  await expect(page.locator('#hqVw')).toBeVisible();           // الرفض من غير سبب مرفوض
  await page.fill('#hqWhy', 'الصورة مش واضحة');
  await page.getByRole('button', { name: 'رفض', exact: true }).click();
  await expect(id).toContainText('الصورة مش واضحة');
  await id.getByRole('button', { name: 'عرض' }).click();
  await page.getByRole('button', { name: '✓ قبول' }).click();
  await expect(page.locator('#hqBox')).toContainText('1 من 6');
  await page.locator('.hq-l li', { hasText: 'برنت التأمينات' }).getByRole('button', { name: 'مش مطلوب منه' }).click();
  await expect(page.locator('#hqBox')).toContainText('1 من 5');
  await page.getByRole('button', { name: /كل الموظفين/ }).click();
  await page.getByRole('button', { name: /تقرير المسوغات الناقصة/ }).click();
  await expect(page.locator('#rpPreview')).toContainText('شهادة الميلاد');
  expect(errors).toEqual([]);
});

test('مسوغات التعيين قبل تشغيل ملف SQL: الموظف مش شايفها، والمدير بيشوف المطلوب', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('__mock_nohire', '1'));
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('hr-docs'));
  await expect(page.locator('#hrBody')).toContainText('hire-docs.sql');
  expect(await page.evaluate(() => { currentUser = realUser = { ...currentUser, is_gm: false, role: 'worker', id: 'u-w1' }; return routeAllowed('my-docs'); })).toBe(false);
  expect(errors).toEqual([]);
});

test('اللائحة: صفحة بصفحة بالترتيب، وبعدها التوقيع والإقرارات، والبرنامج مقفول لحد ما يخلص', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('__mock_reg')) localStorage.setItem('__mock_reg', '{"on":true}'); });
  const errors = await openApp(page, 'worker'), main = page.locator('#mainContent'), next = main.getByRole('button', { name: 'التالي', exact: true });
  await expect(main).toContainText('صفحة 1 من 2');
  await expect(main.locator('.rg-b')).toContainText('<b>تجريبي</b>');                 // النص بيتعرض نص، مش HTML
  await page.evaluate(() => navigateTo('my-tasks'));
  await expect(main).toContainText('صفحة 1 من 2');
  await expect(next).toBeDisabled();
  await page.locator('#rgPage').check(); await expect(next).toBeEnabled(); await next.click();
  await expect(main).toContainText('صفحة 2 من 2');
  // بيكمّل من مكان ما وقف بعد إعادة الفتح
  await page.reload(); await expect(main).toContainText('صفحة 2 من 2');
  await page.locator('#rgPage').check(); await next.click();
  await expect(main).toContainText('مراجعة الموافقات قبل التوقيع');
  await page.locator('#rgSign').click();
  await expect(main).toContainText('موقّع إلكترونياً'); await expect(main).toContainText('000001');
  expect(await page.evaluate(() => regLocked())).toBe(true);
  await main.getByRole('button', { name: 'المستند التالي' }).click();
  await page.locator('#rgSign').click();
  await expect.poll(() => page.evaluate(() => regLocked())).toBe(false);
  await main.getByRole('button', { name: 'الدخول على البرنامج' }).click();
  await expect(main).not.toContainText('موقّع إلكترونياً');
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('طلب الإذن قبل الحضور: مش حضور، والمدير بيرفض بسبب أو يوافق، والتأخير بإذن مابيتحسبش', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('__mock_reg')) { localStorage.setItem('__mock_reg', '{"on":true}'); localStorage.setItem('__mock_gate', '{"req":true,"ok":false}'); }
    localStorage.setItem('__mock_rating', '1');
  });
  const errors = await openApp(page, 'worker'), main = page.locator('#mainContent');
  await main.getByRole('button', { name: 'دخول لعمل إذن' }).click();
  await expect(main).toContainText('لم يُسجّل حضورك');
  const send = async t => { await page.locator('#pmT').fill(t); await page.locator('#pmR').fill('كشف'); await main.getByRole('button', { name: 'إرسال الطلب' }).click(); };
  await send('09:00'); await expect(page.locator('#toast')).toContainText('بعد 10:00');
  await page.locator('#pmT').fill('10:40'); await main.getByRole('button', { name: 'إرسال الطلب' }).click();
  await expect(page.locator('#pmMine')).toContainText('في انتظار الرد');
  expect(await page.evaluate(() => [attLocked(), window.__rpc.some(r => /^hr_punch/.test(r[0]))])).toEqual([true, false]);
  await page.evaluate(() => navigateTo('my-tasks')); await expect(main).toContainText('دخول لعمل إذن');
  // المدير العام
  await page.addInitScript(() => { localStorage.setItem('__mock_role', 'gm'); localStorage.setItem('haa_session_v3', JSON.stringify({ id: 'u-gm', token: 'test' })); });
  await page.reload(); await expect(page.locator('#gmAlerts')).toContainText('طلبات إذن في انتظار ردك');
  await page.evaluate(() => { hrTab = 'hr-permits'; navigateTo('hr'); });
  await expect(main).toContainText('من غير تسجيل حضور');
  await main.getByRole('button', { name: 'رفض', exact: true }).click();
  await main.getByRole('button', { name: 'تأكيد الرفض' }).click(); await expect(page.locator('#toast')).toContainText('اكتب السبب');
  await main.getByRole('button', { name: 'إلغاء', exact: true }).click();
  await main.getByRole('button', { name: 'موافقة', exact: true }).click();
  await expect(main).toContainText('مفيش طلبات مستنية');
  const late = await page.evaluate(async () => {
    const d = cairoToday(), v = JSON.parse(localStorage.getItem('__mock_reg')); v.perms[0].user_id = 'u-w1'; await pmLoadDays(d, d);
    const c = (emp, t, o) => attCalc({ employee_id: emp, work_date: d, status: 'present', check_in: t, ...o }).late;
    const r = [c('u-w1', '11:00'), c('u-w1', '11:05'), c('u-w2', '10:45'), c('u-w2', '10:10')]; pmMis.add('u-w2|' + d); return [...r, c('u-w2', '10:10')];
  });
  expect(late).toEqual([0, 20, 40, 0, 10]);      // بإذن لحد 10:40، ومدة فتح الجهاز 5 دقايق، وبعدهم التأخير بيتحسب من الإذن. المأمورية من غير فترة سماح
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('المدير: كشف التوقيعات وتسليم فيزا والمعاينة، وأوزان التقييم من 2027 بس', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('__mock_reg')) localStorage.setItem('__mock_reg', JSON.stringify({ signs: { '1-0': { id: 1, at: new Date().toISOString() } }, pages: { 1: { 1: new Date().toISOString(), 2: new Date().toISOString() } } })); });
  const errors = await openApp(page, 'gm'), main = page.locator('#mainContent');
  await page.evaluate(() => { hrTab = 'hr-reg'; navigateTo('hr'); });
  await expect(main).toContainText('كشف التوقيعات');
  await main.getByRole('button', { name: /^موقّع/ }).click(); await expect(page.locator('#rgSh')).toContainText('000001'); await page.locator('#rgSh button').first().click();
  await main.getByRole('button', { name: 'تسليم فيزا' }).click();
  for (const [k, v] of [['bank', 'البنك'], ['last4', '١٢٣٤'], ['max', '5,000'], ['purpose', 'سداد']]) await page.locator('#gv_' + k).fill(v);
  await page.locator('#gv_user').selectOption('u-w1'); await page.getByRole('button', { name: 'تسليم وإرسال الإقرار للتوقيع' }).click();
  await expect(main).toContainText('لسه ما وقّعش');
  const give = await page.evaluate(() => window.__rpc.find(r => r[0] === 'reg_item_give')[1].p_info); expect([give.last4, give.max]).toEqual(['1234', '5000']);
  await main.getByRole('button', { name: 'استلمتها منه' }).click(); await page.getByRole('button', { name: 'تأكيد الاستلام' }).click(); await expect(main).toContainText('اتردت');
  // تحميل اللائحة PDF: النموذج الفاضي بآخر نسخة، ونسخة الموظف الموقّعة
  await main.getByRole('button', { name: /تحميل اللائحة PDF/ }).click(); await page.getByRole('button', { name: 'معاينة وتحميل' }).click();
  for (const x of ['إقرار استلام بطاقة سداد بنكية (فيزا)', 'المرة الأولى', 'ملحق: مسوغات التعيين المطلوبة', 'صحيفة الحالة الجنائية', 'نموذج فاضي']) await expect(page.locator('#rpPreview')).toContainText(x);
  await expect(page.locator('#rpPreview .pv-paper')).not.toContainText('{{item}}'); await page.locator('#rpPreview').evaluate(n => n.remove());
  await main.getByRole('button', { name: /تحميل اللائحة PDF/ }).click(); await page.locator('input[name="lpxM"][value="one"]').check();
  await page.getByRole('button', { name: 'معاينة وتحميل' }).click(); await expect(page.locator('#toast')).toContainText('اختار الموظف');
  await page.locator('#lpxWho').selectOption('u-w1'); await page.getByRole('button', { name: 'معاينة وتحميل' }).click();
  for (const x of ['موقّع إلكترونياً', '000001', 'لسه ما وقّعش', 'مراجعة الموافقات قبل التوقيع']) await expect(page.locator('#rpPreview')).toContainText(x);
  await page.locator('#rpPreview').evaluate(n => n.remove());
  await main.getByRole('button', { name: 'معاينة كموظف' }).click(); await page.locator('#rgPage').check();
  await expect(main.getByRole('button', { name: 'التالي', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.__rpc.some(r => r[0] === 'reg_page_ok'))).toBe(false);      // المعاينة مابتسجّلش
  expect(await page.evaluate(() => { const S = rtSettings(null); return [rtWOf(S, '2026-12-31'), rtWOf(S, '2027-01-01')]; })).toEqual([{ att: 25, ach: 35, qual: 30, load: 10 }, { att: 10, ach: 25, qual: 25, load: 40 }]);
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('الموظف بينزّل نسخته هو بس من اللائحة PDF', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('__mock_reg')) localStorage.setItem('__mock_reg', JSON.stringify({ on: false, signs: { '1-0': { id: 1, at: new Date().toISOString() } }, pages: { 1: { 1: new Date().toISOString(), 2: new Date().toISOString() } } })); });
  const errors = await openApp(page, 'worker'), main = page.locator('#mainContent');
  await page.evaluate(() => navigateTo('my-reg'));
  await main.getByRole('button', { name: /تحميل نسختي PDF/ }).click();
  for (const x of ['محاسب تجريبي', '000001', 'لسه ما وقّعش', 'ملحق: مسوغات التعيين المطلوبة']) await expect(page.locator('#rpPreview')).toContainText(x);
  expect(await page.evaluate(() => window.__rpc.filter(r => r[0] === 'reg_signed').map(r => r[1].p_id))).toEqual([1]);
  expect(errors, errors.join('\n')).toHaveLength(0);
});

/* ── المرتبات ── */
const paySeed = status => {
  const row = (id, employee_id, employee_name, x) => ({ id, employee_id, employee_name, month: '2027-01', base: 3000, allowances: 0, bonus: 850, absence_days: 1, absence_deduction: 100, other_deductions: 0, late_deduction: 0, penalty_deduction: 0, leave_deduction: 0, leave_days: 0, net: 3750, notes: '', status, ...x });
  const info = ev => ({ ev, days: [{ d: '2027-01-11', s: 'present', l: 35, e: 0, i: '10:35', o: '18:00', m: false, p: [] }, { d: '2027-01-12', s: 'absent', l: 0, e: 0, i: null, o: null, m: false, p: [] }], unpaid: [], bon: [{ k: 'proc', a: 850, r: 'إجراء', n: '' }], tot: { late: 0, pen: 0, ln: 0, leave: 0 } });
  return { rows: [row('p1', 'u-w1', 'محاسب تجريبي'), row('p2', 'u-x', 'موظف تاني', { base: 9999, net: 10749 })],
    slips: { p1: info([{ d: '2027-01-11', g: 'late', k: 'late', m: 35, n: 2, x: 0.25, s: 'wait', amt: 0 }]), p2: info([]) },
    people: [{ id: 'u-w1', name: 'محاسب تجريبي', hire: '2026-10-01', due: '2027-04-01', renew: '2027-10-01', quota: 0, manual: null, taken: 0 }] };
};
const openPay = async (page, role, status) => { await page.addInitScript(s => { if (!localStorage.getItem('__mock_pay')) localStorage.setItem('__mock_pay', s); }, JSON.stringify(paySeed(status))); return openApp(page, role); };
const goPay = page => page.evaluate(() => { hrTab = 'hr-payroll'; payMonth = '2027-01'; navigateTo('hr'); });

test('المرتبات: المدير بيفتح التفاصيل ويعفي من الجزاء بسبب، ورصيد الإجازات بينزل بعد 6 شهور', async ({ page }) => {
  const errors = await openPay(page, 'gm', 'draft'); await goPay(page);
  await page.click('.py-tb tr:has-text("محاسب تجريبي") button');
  await expect(page.locator('.py-ask')).toContainText('ربع يوم');
  await page.click('.py-ask >> text=إعفاء بسبب'); await page.click('text=تأكيد الإعفاء');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('__mock_pay')).slips.p1.ev[0].s)).toBe('wait');      // من غير سبب مفيش إعفاء
  await page.fill('#payWhy', 'عطل في المترو'); await page.click('text=تأكيد الإعفاء');
  await expect(page.locator('.py-ask')).toHaveCount(0); await expect(page.locator('#hrBody')).toContainText('عطل في المترو');
  await page.click('.py-h >> text=كل الموظفين'); await page.click('.py-tabs >> text=بدء العمل والإجازات');
  await expect(page.locator('#hrBody')).toContainText('ينزل 1 أبريل 2027');
  expect(errors).toEqual([]);
});

test('مرتبي: الموظف بيشوف مرتبه هو بس من غير صلاحية، وبعد الاعتماد بس', async ({ page }) => {
  const errors = await openPay(page, 'worker', 'approved'); await page.evaluate(() => navigateTo('my-payroll'));
  await expect(page.locator('.py-net')).toContainText('3,750');
  await expect(page.locator('#mainContent')).not.toContainText('10,749');
  await expect(page.locator('#mainContent')).not.toContainText('مستني قرارك');
  await page.evaluate(() => { currentUser.acts = { ...currentUser.acts, 'hr-payroll': 'ved', 'my-tasks': 've' }; hrTab = 'hr-payroll'; payTab = 'reg'; navigateTo('hr'); }); await expect(page.locator('#mainContent')).not.toContainText('10,749');      // حتى لو معاه صلاحية قديمة
  expect(await page.evaluate(() => [pcan('hr-payroll'), pcan('hr-payroll', 'e')])).toEqual([false, false]); await expect(page.locator('.rv')).toHaveCount(0);
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('__mock_pay')); s.rows.forEach(r => r.status = 'draft'); localStorage.setItem('__mock_pay', JSON.stringify(s)); navigateTo('my-payroll'); });
  await expect(page.locator('#mainContent')).toContainText('لسه مفيش مرتب معتمد');
  expect(errors).toEqual([]);
});

test('المرتبات: احتساب لحد النهارده، ومراحل المرتب من الاعتماد للاستلام', async ({ page }) => {
  const errors = await openPay(page, 'gm', 'draft'); await page.evaluate(() => { const M = cairoToday().slice(0, 7), s = JSON.parse(localStorage.getItem('__mock_pay'));
    s.rows.forEach(r => { r.month = M; }); s.slips.p1.days = [{ ...s.slips.p1.days[1], d: M + '-01' }]; s.slips.p1.ev = []; s.slips.p2.days = []; s.rows[1].absence_days = 0; s.at = new Date().toISOString();
    s.exp = { p1: [{ t: 'إقرار <b>قيمة</b>', c: 'ممول', d: M + '-20', a: 600, s: 'w' }, { t: 'فحص', c: 'ممول', d: M + '-28', a: 400, s: 'o' }] }; localStorage.setItem('__mock_pay', JSON.stringify(s));
    window.confirm = q => { window.__q = q; return true; }; hrTab = 'hr-payroll'; payMonth = ''; navigateTo('hr'); });
  const row = page.locator('.py-tb tr:has-text("محاسب تجريبي")');
  await expect(page.locator('.py-sh .ac')).toContainText('احتساب لحد دلوقتي'); await expect(page.locator('.py-eq2 .ex')).toContainText('600'); await expect(page.locator('.py-eq2 .ex')).toContainText('400');
  await expect(page.locator('.py-tb')).not.toContainText('البدلات'); await expect(row.locator('.net')).toHaveText('3,750');      // المتوقع مش داخل في الصافي
  await row.locator('button').click(); await expect(page.locator('.py')).toContainText('إقرار <b>قيمة</b>'); await page.click('text=كل الموظفين');
  await page.click('text=اعتماد الباقي (2)'); await expect(row).toContainText('مستني اطلاع الموظف'); expect(await page.evaluate(() => window.__q)).toContain('لسه ما خلصش');
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('__mock_pay')); s.flow = { p1: { ok: s.at } }; localStorage.setItem('__mock_pay', JSON.stringify(s)); });
  const me = await page.context().newPage(), err2 = await openApp(me, 'worker');
  await expect(me.locator('#payArr')).toContainText('3,750'); await me.click('text=افتح بيان المرتب'); await expect(me.locator('.py-rp')).not.toContainText('متوقعة');
  await me.click('.ak .q'); await me.fill('#payQ', 'ليه؟'); await me.click('#payAskM .btn-primary'); await expect(me.locator('.ak')).toContainText('استفسارك وصل');
  await me.click('.ak .y'); await expect(me.locator('.ak.ok')).toContainText('محاسب تجريبي');
  await page.evaluate(() => { localStorage.setItem('__mock_role', 'gm'); navigateTo('hr'); }); await page.click('text=تحويل الجاهزين (1)'); await expect(row).toContainText('مستني تأكيد الاستلام');
  await me.evaluate(() => { localStorage.setItem('__mock_role', 'worker'); navigateTo('my-payroll'); }); await me.click('.ak .y'); await expect(me.locator('.ak.ok')).toContainText('تم استلام المرتب');
  expect([...errors, ...err2]).toEqual([]);
});

test('الكشف الرسمي للمرتبات: التوقيع بالاطلاع بيبقى بالاستلام، والاعتماد تحت، وكشف الفترة', async ({ page }) => {
  const errors = await openPay(page, 'gm', 'draft'), rv = page.locator('.rv'), sg = rv.locator('tbody tr').first().locator('.sg');
  const set = f => page.evaluate(f => { const s = JSON.parse(localStorage.getItem('__mock_pay')); new Function('s', f)(s); localStorage.setItem('__mock_pay', JSON.stringify(s)); payGo(); }, f);
  await page.evaluate(() => { window.confirm = () => true; payTab = 'reg'; hrTab = 'hr-payroll'; payMonth = '2027-01'; navigateTo('hr'); });
  await expect(rv.locator('.ap')).toContainText('لم يُعتمد بعد'); await expect(sg).toContainText('يبدأ بعد الاعتماد'); await expect(rv).toContainText('مسودة، غير ظاهرة للموظفين');
  await rv.getByRole('button', { name: 'اعتماد الكشف' }).click(); await expect(rv.locator('.ap')).toContainText('معتمد إلكترونيًا'); await expect(sg).toContainText('في انتظار الاطلاع');
  await set("s.flow={p1:{ok:'2027-02-01T09:20:00Z',by:'<b>حمادة</b>',seen:'2027-02-01T12:40:00Z'},p2:{ok:'2027-02-01T09:20:00Z',by:'<b>حمادة</b>'}}");
  await expect(sg).toContainText('توقيع بالاطلاع'); await expect(sg).toContainText('محاسب تجريبي، 1 فبراير'); await expect(rv.locator('.ap')).toContainText('<b>حمادة</b>'); await expect(rv.locator('.ap')).toContainText('1 فبراير 2027');
  await set("s.rows[0].status='paid';s.flow.p1.sent='2027-02-02T08:00:00Z'"); await expect(rv).toContainText('وقّعوا بالاطلاع1 من 2'); await expect(sg).toContainText('توقيع بالاطلاع');      // التحويل لوحده مش استلام
  await set("s.flow.p1.got='2027-02-02T11:20:00Z'"); await expect(sg).toContainText('توقيع بالاستلام'); await expect(sg).toContainText('2 فبراير');
  // الفترة: ديسمبر مسودة لموظف واحد، والتوقيع والاعتماد مايظهروش كاملين قبل ما الكل يتعتمد
  await set("s.rows.push({...s.rows[0],id:'d1',month:'2026-12',status:'draft',net:1000,absence_deduction:50})");
  await page.evaluate(() => { payRows = payRows.filter(r => r.month === '2027-01'); }); await page.getByRole('button', { name: 'فترة', exact: true }).click();
  await expect(rv).toContainText('عن الفترة من نوفمبر 2026 إلى يناير 2027'); const tr = rv.locator('tbody tr').first();
  await expect(tr.locator('.net')).toHaveText('4,750'); await expect(tr.locator('.sg')).toContainText('لم يوقّع بعد'); await expect(tr.locator('.sg')).toContainText('ديسمبر'); await expect(rv.locator('.ap')).toContainText('اعتُمد 2 من 3');
  await set("s.rows[2].status='paid';s.flow.d1={ok:s.flow.p1.ok,got:'2027-01-02T11:20:00Z'}"); await expect(tr.locator('.sg')).toContainText('عن شهرين'); await expect(rv.locator('.ap')).toContainText('كل كشوف الفترة معتمدة');
  await page.evaluate(() => rvSet('who', 'u-w1')); await expect(rv.locator('tbody tr')).toHaveCount(1); await expect(rv).toContainText('كشف رواتب موظف');
  expect(await page.evaluate(() => { rvSet('from', '2025-01'); return [rvFrom, rvTo, rvMonths().length]; })).toEqual(['2025-01', '2025-12', 12]);
  expect(errors).toEqual([]);
});

test('المرتبات في ديسمبر: من غير تسجيل غياب، والتأخير بالدقيقة بعد مدة فتح الجهاز، وبدء العمل في نص الشهر', async ({ page }) => {
  const errors = await openPay(page, 'gm', 'draft'); const late = await page.evaluate(() => { const f = (d, i) => attCalc({ employee_id: 'u-x', work_date: d, status: 'present', check_in: i }).late, s = JSON.parse(localStorage.getItem('__mock_pay')), p = s.slips.p1;
    s.rows.length = 1; Object.assign(s.rows[0], { month: '2026-12', bonus: 0, absence_days: 1, absence_deduction: 100, late_deduction: 6.25, leave_deduction: 900, other_deductions: 906.25, net: 1993.75 }); p.bon = []; p.ev = []; p.bal = { hire: '2026-12-10', quota: 0, taken: 0 };
    p.days = [{ d: '2026-12-14', s: 'present', l: 30, e: 0, i: '10:40', o: '18:00', m: false, p: [] }, { d: '2026-12-16', s: 'absent', b: true, l: 0, e: 0, i: null, o: null, m: false, p: [] }]; p.tot = { late: 6.25, pen: 0, ln: 0, leave: 900, pre: 9, lm: 30, lr: 6.25 / 30 };
    localStorage.setItem('__mock_pay', JSON.stringify(s)); hrTab = 'hr-payroll'; payMonth = '2026-12'; navigateTo('hr'); return [f('2026-12-07', '10:40'), f('2026-12-07', '10:20'), f('2026-11-30', '10:40')]; });
  expect(late).toEqual([35, 0, 40]);
  await expect(page.locator('#hrBody')).toContainText('واتحسبت غياب: محاسب تجريبي (يوم واحد)'); await expect(page.locator('#hrBody')).not.toContainText('بعد آخر احتساب');
  await page.click('.py-tb tbody button'); await expect(page.locator('.rp-2')).toContainText('30 دقيقة، بالدقيقة'); await expect(page.locator('.rp-2')).toContainText('أيام قبل بدء العمل'); await expect(page.locator('.rp-2')).not.toContainText('إجازة بدون أجر');
  await expect(page.locator('.py-evs')).toContainText('من غير تسجيل حضور'); await expect(page.locator('.py-evs')).toContainText('6.25');
  expect(errors).toEqual([]);
});

test('المرتبات قبل تشغيل ملف SQL: الكشف شغال وبيقول للمدير يشغّل الملف', async ({ page }) => {
  const errors = await openApp(page, 'gm'); await goPay(page);
  await expect(page.locator('#hrBody')).toContainText('payroll.sql');
  expect(errors).toEqual([]);
});

test('مرتبي: «انخفض دخلك» بيوضّح السبب، والأرقام بتقفل على الصافي', async ({ page }) => {
  await page.addInitScript(s => localStorage.setItem('__mock_pay', s), JSON.stringify((() => { const s = paySeed('approved');
    s.rows[0].bonus = 1600; s.rows[0].net = 4500; s.slips.p1.bon.push({ k: 'rating', a: 750, r: 'تقييم', n: '' });
    s.slips.p1.miss = { t: [{ t: 'إقرار <b>قيمة</b>', c: 'ممول تجريبي', d: '2027-01-14', a: 600 }, { t: 'فحص', c: 'ممول تجريبي', d: '2027-01-20', a: 800 }], r: { full: 1000, s: 84.2, l: 'جيد جداً' } }; return s; })()));
  const errors = await openApp(page, 'worker'); await page.evaluate(() => navigateTo('my-payroll'));
  await expect(page.locator('.im h2')).toContainText('انخفض دخلك'); await expect(page.locator('.im h2')).toContainText('1,750');      // 1400 إجراءات + 250 تقييم + 100 غياب
  await expect(page.locator('.im > p').first()).toContainText('6,250 جنيه، وحصلت على 4,500'); await expect(page.locator('.im .wl strong')).toHaveText(['− 1,400', '− 100', '− 250']);
  await expect(page.locator('.im .tk')).toContainText('إقرار <b>قيمة</b>');
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('__mock_pay')); s.slips.p1.miss = { t: [], r: null }; s.rows[0].absence_deduction = 0; localStorage.setItem('__mock_pay', JSON.stringify(s)); navigateTo('my-payroll'); });
  await expect(page.locator('.im')).toContainText('كامل الدخل المتاح لك');
  expect(errors).toEqual([]);
});

test('الإدارة المالية والضريبية: القايمة والأرقام', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gmDailyShown:u-gm', new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date())));     // من غير تقرير امبارح فوق الصفحة
  const errors = await openApp(page, 'gm');
  await expect(page.locator('#sidebarNav .nav-top')).toHaveText([/المهام/, /الإدارة الضريبية/, /الممولين/, /الإدارة المالية/, /الموارد البشرية/, /التقارير/]);
  expect(await page.evaluate(() => navSections().office.slice(0, 3).map(s => s.key))).toEqual(['home', 'day', 'messages']);
  await expect(page.locator('#sidebarNav .nav-sub.open')).toHaveCount(0);
  // كل صفحة ليها مكان واحد في القايمة، ومفيش صفحة ضاعت من التقسيم
  const where = await page.evaluate(() => Object.fromEntries(navList().filter(s => s.group).map(s => [s.key, s.pages.map(p => p[0])])));
  expect(where['fin-inv']).toEqual(['invoices', 'claims', 'uncollected']);
  expect(where['fin-cash']).toEqual(['custody', 'cash-vouchers', 'office-expenses', 'financial']);
  expect(where['tax-ob']).toEqual(['obligations', 'client-obligations', 'tax-amounts']);
  await page.locator('#sidebarNav .nav-top', { hasText: 'الإدارة المالية' }).click();
  await expect(page.locator('.g[data-p="fin"] h1')).toHaveText('الإدارة المالية');
  await expect(page.locator('#sidebarNav .nav-sub.open .nav-item')).toHaveCount(5);
  const d = await page.evaluate(() => {
    invoicesList = [{ id: 'a', client_name: 'م', invoice_no: '1', issue_date: '2026-11-05', total: 1000, status: 'issued', items: [] }, { id: 'b', client_name: 'م', invoice_no: '2', issue_date: '2026-12-05', total: 500, status: 'paid', items: [] }, { id: 'c', client_name: 'م', invoice_no: '3', issue_date: '2026-12-06', total: 900, status: 'cancelled', items: [] }];
    cashReceipts = [{ id: 'r', client_name: 'م', receipt_date: '2026-12-07', mode: 'on_account', amount: 1200 }];
    employeeDisbursements = [{ id: 'd1', transaction_date: '2026-12-08', amount: 50, direction: 'office', employee_name: 'x' }, { id: 'd2', transaction_date: '2026-12-08', amount: 30, employee_name: 'x' }];
    officeExpenses = mergeOfficeVouchers([{ expense_date: '2026-12-01', amount: 20 }], employeeDisbursements); finMonth = '2026-12';
    const f = finData(); return { debt: f.S.debt, open: f.openSum, exp: f.exp, inv: f.hist[5].inv, rec: f.hist[5].rec, prev: f.hist[4].inv };
  });
  expect(d).toEqual({ debt: 300, open: 300, exp: 100, inv: 500, rec: 1200, prev: 1000 });     // إذن المكتب بيتعدّ مرة واحدة
  // الفواتير والتوريدات في جدول واحد، وحالة كل فاتورة من التوريدات
  const inv = await page.evaluate(async () => {
    const I = invoicesList, C = cashReceipts; invFilter = { tab: 'all', q: '', month: '2026-12' };
    navigateTo('invoices'); await new Promise(r => setTimeout(r, 400)); invoicesList = I; cashReceipts = C; renderInvoicesTab();
    const list = () => invRows().shown.map(x => [x.i ? 'inv' : 'rec', invStat(x)[1]]), out = [list(), document.getElementById('invKpi').innerText];
    invFilter.tab = 'rec'; out.push(list().length); invFilter.tab = 'all'; invFilter.month = ''; out.push(list().map(x => x[1])); invFilter.tab = 'part'; out.push(list().length); invFilter.tab = 'off'; out.push(list().map(x => x[1]));
    invFilter.tab = 'all'; renderInvoicesTab(); out.push(document.getElementById('invTabs').innerText.replace(/\s+/g, ' '), document.querySelector('.nv-f').innerText);
    invFilter = { tab: 'all', q: '', month: null }; return out;
  });
  expect(inv[0].slice(0, 1)).toEqual([['rec', 'توريد']]); expect(inv[0]).toContainEqual(['inv', 'محصّلة جزئيًا']);
  expect(inv[1]).toContain('1,200'); expect(inv[1]).toContain('300');
  expect(inv[2]).toBe(1); expect(inv[3]).toContain('محصّلة بالكامل'); expect(inv[3]).not.toContain('ملغاة'); expect(inv[4]).toBe(1); expect(inv[5]).toEqual(['ملغاة']);
  expect(inv[6]).toContain('ملغاة1'); expect(inv[7]).toContain('1,500'); expect(inv[7]).toContain('1,200');      // التوريد مايتحسبش مرتين في الإجمالي
  await page.evaluate(() => navigateTo('fin-home'));
  await page.getByRole('button', { name: 'تصدير' }).click();
  await expect(page.locator('#rpPreview')).toContainText('أعمار الفواتير غير المحصّلة');
  await page.evaluate(() => { document.getElementById('rpPreview').remove(); navigateTo('tax-home'); });
  await expect(page.locator('.g[data-p="tax"] h1')).toHaveText('الإدارة الضريبية');
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator('#groupTabs button.active')).toHaveText('نظرة عامة');
  await expect(page.locator('#mobileNav .mob-item.active')).toHaveText(/الإدارة الضريبية/);
  expect(errors).toEqual([]);
});

test('الموظف مايشوفش الإدارة المالية', async ({ page }) => {
  const errors = await openApp(page, 'worker');
  const r = await page.evaluate(() => { navigateTo('fin-home'); return [routeAllowed('fin-home'), document.getElementById('mainContent').innerText, navList().filter(s => s.group === 'fin').length, navList().find(s => s.key === 'my-money').pages.map(p => p[0])]; });
  expect(r[0]).toBe(false); expect(r[1]).toContain('غير مصرّح'); expect(r[2]).toBe(0); expect(r[3]).toEqual(['my-custody', 'cash-vouchers']);
  // مدير معاه صلاحيات المالية من غير بيانات الإيراد: بيشوف العهد والمصروفات بس، من غير أرقام الفواتير
  const m = await page.evaluate(() => { Object.assign(currentUser, { role: 'admin', acts: { custody: 'v', financial: 'v', 'office-expenses': 'v', 'chart-accounts': 'v' } }); buildSidebar(); return navList().filter(s => s.group === 'fin').map(s => s.pages.map(p => p[0])); });
  expect(m).toEqual([['custody', 'cash-vouchers', 'office-expenses', 'financial'].filter(x => m[0].includes(x)), ['chart-accounts']]);
  expect(m.flat()).not.toContain('invoices');
  expect(errors).toEqual([]);
});

test('كل تقرير في مكان واحد: الضريبي والمالي مش مكررين في «التقارير»', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => { hasTax = true; navigateTo('reports'); });
  await expect(page.locator('.g[data-p="rep"] h1')).toHaveText('التقارير');
  await expect(page.locator('#sidebarNav .nav-sub.open .nav-item')).toHaveText([/نظرة عامة/, /أداء الموظفين/, /المهام والمكافآت/]);
  // فلتر الإنجازات والساعات واحد: الموظف والفترة بينتقلوا بين الصفحتين
  const f = await page.evaluate(() => { const u = users.find(x => !x.is_gm); repF = { from: '2026-12-01', to: '2026-12-10' }; repOpen(u.id); const a = [dailyReportFilters.employee === u.name, dailyReportFilters.from]; setDailyFilter('to', '2026-12-05'); return [...a, hrsF.to, hrsF.emp === u.id, navPage()]; });
  expect(f).toEqual([true, '2026-12-01', '2026-12-05', true, 'rep-done']);
  await expect(page.locator('#sectionTabs button')).toHaveText([/تقييم المحاسبين/, /الإنجازات/, /الساعات/, /استكمال الخانات/]);
  for (const v of ['tax-position', 'client-statement', 'tax-amounts']) {
    await page.evaluate(v => navigateTo(v), v);
    await expect(page.locator('#reportBody')).not.toBeEmpty();
    await expect(page.locator('.report-tabs')).toHaveCount(0);
    await expect(page.locator('#mainContent').locator('.section-title, .g-h')).toHaveCount(1);
  }
  // زرار English شغال في الصفحتين دول بس، وبيرجع عربي في باقي الصفحات
  for (const v of ['tax-position', 'client-statement']) {
    await page.evaluate(v => navigateTo(v), v);
    await page.locator('.rep-lang button', { hasText: 'English' }).click();
    await expect(page.locator('body')).toHaveClass(/rep-en/);
    await page.evaluate(() => navigateTo('reports'));
    await expect(page.locator('body')).not.toHaveClass(/rep-en/);
    await page.evaluate(() => setRepLang('ar'));
  }
  expect(errors).toEqual([]);
});

test('نظرة عامة في كل قسم، والتقرير اليومي الشامل للمدير العام بس', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gmDailyShown:u-gm', new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date())));
  const errors = await openApp(page, 'gm');
  for (const g of ['tasks', 'tax', 'cl', 'fin', 'hr', 'rep']) {
    await page.locator(`#sidebarNav .nav-top[data-group="${g}"]`).click();
    await expect(page.locator('#sidebarNav .nav-sub.open .nav-item.active')).toHaveText('نظرة عامة');
    await expect(page.locator('#mainContent .g .g-k')).toBeVisible();
    await page.locator('#mainContent').getByRole('button', { name: /^تصدير/ }).click();
    await page.evaluate(() => document.getElementById('rpPreview').remove());
  }
  await page.locator('#sidebarNav .nav-item[data-sec="day"]').click();
  await expect(page.locator('.g[data-p="day"] h1')).toHaveText('التقرير اليومي الشامل');
  await page.getByRole('button', { name: 'معاينة وطباعة' }).click();
  await expect(page.locator('#rpPreview')).toContainText('ملخص اليوم');
  await page.evaluate(() => document.getElementById('rpPreview').remove());
  // صفحات الموارد البشرية: القسم والتبويب المظللين مطابقين للصفحة
  await page.evaluate(() => navigateTo('hr-permits'));
  await expect(page.locator('#sectionTabs button.active')).toHaveText(/طلبات الإذن/);
  await expect(page.locator('#sidebarNav .nav-sub .nav-item.active')).toHaveText(/الحضور والأذون/);
  await page.evaluate(() => navigateTo('rep-tasks'));
  await expect(page.locator('#mtCount')).not.toHaveText('');
  // الموظف: لا تقرير شامل ولا نظرة عامة، والتقييم ظاهر له
  const w = await page.evaluate(() => { currentUser = { ...users.find(u => !u.is_gm), acts: undefined }; buildSidebar(); return ['gm-daily', 'tasks-home', 'clients-home', 'hr-home', 'rep-home', 'ratings'].map(routeAllowed); });
  expect(w).toEqual([false, false, false, false, false, true]);
  expect(errors).toEqual([]);
});

// ── استكمال البيانات ──
const dqSet = (page, from) => page.addInitScript(f => { if (!localStorage.getItem('__mock_dq')) localStorage.setItem('__mock_dq', JSON.stringify({ from: f, na: [] })); }, from);
const dqSeed = page => page.evaluate(() => {      // مهمة كاملة ومهمة من غير ميعاد
  const b = { client: 'ممول تجريبي', category: 'ضريبة الدخل', assignee: 'محاسب تجريبي', reviewer: 'المدير العام', status: 'قيد التنفيذ', priority: 'متوسطة', stages: [] };
  tasks = [{ ...b, id: 'd-1', procedure_no: 'PR-0001', title: 'إجراء كامل', due_date: '2099-01-01' }, { ...b, id: 'd-2', procedure_no: 'PR-0002', title: 'إجراء ناقص', due_date: null }]; hasReview = true;
  fetchTasks = async () => {}; navigateTo(currentView === 'dashboard' ? 'tasks-all' : currentView);
});

test('استكمال البيانات: الشريط وغير منطبق', async ({ page }) => {
  await dqSet(page, '2099-01-01'); const errors = await openApp(page, 'gm'); await dqSeed(page);
  await expect(page.locator('#dqBar')).toContainText('سجل واحد محتاج استكمال');
  await expect(page.locator('#dqBar')).toContainText('ميعاد التسليم: 1');
  await page.locator('#dqBar button').click();
  await expect(page.locator('#dqM tbody tr')).toHaveCount(1);
  await page.locator('#dqM').getByRole('button', { name: 'غير منطبق' }).click();
  await page.locator('#dqNaGo').click(); await expect(page.locator('#dqNa')).toBeVisible();      // من غير سبب مش بيتحفظ
  await page.locator('#dqNaR').fill('إجراء مستمر'); await page.locator('#dqNaGo').click();
  await expect(page.locator('#dqM')).toContainText('مفيش بيانات ناقصة'); await expect(page.locator('#dqBar')).toBeHidden();
  await page.evaluate(() => navigateTo('data-check'));
  await expect(page.locator('#mainContent')).toContainText('إجراء مستمر');
  await page.getByRole('button', { name: 'رجّعها مطلوبة' }).click();
  await expect(page.locator('#dqList')).toContainText('إجراء ناقص');
  expect(errors).toEqual([]);
});

for (const [from, stop] of [['2099-01-01', false], ['2026-01-01', true]]) {
  test(`استكمال البيانات: التقرير الناقص ${stop ? 'بيقف' : 'بينبّه بس'}`, async ({ page }) => {
    await dqSet(page, from); const errors = await openApp(page, 'gm'); await dqSeed(page);
    await page.evaluate(() => { window.__out = []; downloadPdf = async h => { __out.push(h); return 'ok'; }; });
    const go = no => page.evaluate(n => { openReportPreview('تقرير', `<table><tr><td>${n}</td></tr></table>`); reportChoose('pdf'); }, no), out = () => page.evaluate(() => window.__out);
    await go('PR-0001'); await expect.poll(async () => (await out()).length).toBe(1);        // التقرير الكامل بيطلع زي ما هو
    expect((await out())[0]).toBe('<table><tr><td>PR-0001</td></tr></table>');
    await go('PR-0002');
    if (!stop) { await expect.poll(async () => (await out()).length).toBe(2); expect((await out())[1]).not.toContain('مبدئي'); }
    else {
      await expect(page.locator('#rpPreview .dq-note')).toContainText('بيانات أساسية');
      await expect(page.locator('#dqStop')).toContainText('ميعاد التسليم'); expect((await out()).length).toBe(1);
      await page.getByRole('button', { name: 'طلّعه كتقرير مبدئي' }).click();
      await expect.poll(async () => (await out()).length).toBe(2); expect((await out())[1]).toContain('تقرير مبدئي');
    }
    expect(errors).toEqual([]);
  });
}

test('استكمال البيانات: الإكسيل بيقف، والموظف مالوش استثناء ومابيشوفش الماليات', async ({ page }) => {
  await dqSet(page, '2026-01-01'); const errors = await openApp(page, 'worker');
  await page.evaluate(() => { if (currentView !== 'my-tasks') navigateTo('my-tasks'); }); await dqSeed(page);
  const r = await page.evaluate(() => {
    const wb = v => ({ Sheets: { a: { A1: { v } } } });
    return { ok: dqXlsx(wb('PR-0001'), 'x.xlsx', () => {}), bad: dqXlsx(wb('PR-0002'), 'x.xlsx', () => {}), backup: dqXlsx(wb('PR-0002'), 'office_tasks_1.xlsx', () => {}), fin: dqScan(['inv', 'rec', 'svc', 'claim']).length };
  });
  expect(r).toEqual({ ok: true, bad: false, backup: true, fin: 0 });
  await expect(page.locator('#dqStop')).toBeVisible();
  await expect(page.getByRole('button', { name: 'طلّعه كتقرير مبدئي' })).toHaveCount(0);
  await page.evaluate(() => { dqStopEnd(true); navigateTo('data-check'); });
  await expect(page.locator('#dqList')).toContainText('إجراء ناقص');
  await expect(page.locator('#mainContent')).not.toContainText('وقف التقارير الناقصة');
  expect(errors).toEqual([]);
});

// ── الترمومتر والتكليفات ──
const jobsSet = (page, jobs = []) => page.addInitScript(j => { if (!localStorage.getItem('__mock_jobs')) localStorage.setItem('__mock_jobs', JSON.stringify(j)); }, jobs);

test('الترمومتر: العدد والنسبة بينزلوا لما سجل يكمل، والمهمة بتتعد مرة واحدة', async ({ page }) => {
  await dqSet(page, null); await jobsSet(page); const errors = await openApp(page, 'gm'); await dqSeed(page);
  const r = await page.evaluate(() => {
    tasks.push({ ...tasks[1], id: 'd-3', title: 'فحص ضريبة الدخل', exam: null }); const f = () => { const t = dqTotals(dqScan(['task', 'exam'])); return [t.bad, t.all, Math.round(t.pct)]; };
    const a = f(); tasks[1].due_date = '2099-01-01'; return [a, f()];
  });
  expect(r).toEqual([[2, 3, 67], [1, 3, 33]]);
  await page.evaluate(() => navigateTo('data-check')); await expect(page.locator('.dq-th')).toBeVisible();
  await page.evaluate(() => navigateTo('dashboard')); await expect(page.locator('#dqBar.home')).toContainText('غير مكتمل');
  expect(errors).toEqual([]);
});

test('التكليفات: المدير بيحوّل السجل لموظف بديدلاين، والماليات مابتتحوّلش', async ({ page }) => {
  await dqSet(page, null); await jobsSet(page); const errors = await openApp(page, 'gm'); await dqSeed(page);
  await page.evaluate(() => { dqFl.kind = 'task'; navigateTo('data-check'); });
  await page.locator('#dqList .dq-ck').first().check(); await page.locator('#dqGo').click();
  await expect(page.locator('#dqGU')).toHaveValue('u-w1');
  await page.locator('#dqGD').fill('2099-01-05'); await page.locator('#dqGS').click();
  await expect(page.locator('#dqList')).toContainText('متحوّل لـ محاسب تجريبي');
  await expect(page.locator('#mainContent')).toContainText('متابعة التكليفات');
  const j = await page.evaluate(() => JSON.parse(localStorage.getItem('__mock_jobs')));
  expect(j).toHaveLength(1); expect(j[0]).toMatchObject({ kind: 'task', rec_id: 'd-2', must: ['due_date'], due: '2099-01-05' });
  expect(await page.evaluate(() => ['inv', 'rec', 'claim', 'svc', 'pay', 'att'].map(k => dqCanGive({ k, r: {}, miss: DQ[k].f }).length))).toEqual([0, 0, 0, 0, 0, 0]);
  await page.evaluate(() => { tasks[1].due_date = '2099-01-01'; navigateTo('data-check'); });      // كمل من مكان تاني: بيتقفل لوحده
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('__mock_jobs'))[0].status)).toBe('done');
  expect(errors).toEqual([]);
});

test('التكليفات: الموظف بيشوف المطلوب منه بس ويكمّله', async ({ page }) => {
  const job = { id: 1, kind: 'client', rec_id: '1', title: 'ممول تجريبي', must: ['legal_entity'], opt: ['phone'], user_id: 'u-w1', user_name: 'محاسب تجريبي', due: '2020-01-01', note: 'من البطاقة', status: 'open', reply: '' };
  await jobsSet(page, [job, { ...job, id: 2, user_id: 'u-x', title: 'سجل حد تاني' }]); const errors = await openApp(page, 'worker');
  await expect(page.locator('#dqBar.late')).toContainText('مطلوب منك تكمّل سجل واحد');
  await page.locator('#dqBar button').click(); await expect(page.locator('.dq-mine tbody tr')).toHaveCount(1);
  await expect(page.locator('#mainContent')).not.toContainText('سجل حد تاني');
  await page.locator('.dq-mine button').click(); await expect(page.locator('#dqJobM [data-f]')).toHaveCount(2);
  await page.locator('#dqJobGo').click(); await expect(page.locator('#dqJobErr')).toContainText('الكيان القانوني');
  await page.locator('#dqJobM [data-f=legal_entity]').selectOption('الشركات'); await page.locator('#dqJobGo').click();
  await expect(page.locator('.dq-mine')).toHaveCount(0);
  expect((await page.evaluate(() => JSON.parse(localStorage.getItem('__mock_jobs'))))[0].filled).toEqual({ legal_entity: 'الشركات', phone: '' });
  expect(errors).toEqual([]);
});

// ── مراجعة التكرار ──
test('التكرار: المؤكد والمحتمل، والشهور والسنين المختلفة مش تكرار', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  const r = await page.evaluate(() => {
    const b = { client: 'أ', status: 'جديد', category: 'x', title: 'تجديد السجل التجاري', due_date: '2027-01-10', created_date: '2026-12-01' }, p = (x, y) => (dupPair({ ...b, id: '1', ...x }, { ...b, id: '2', ...y }) || ['-'])[0];
    const ex = (a, c, t = 'ضريبة الدخل') => ({ title: 'فحص ضريبة الدخل', exam: { tax: t, years_from: a, years_to: c } }), v = { title: 'تقديم إقرار القيمة المضافة' };
    return { same: p({}, {}), closed: p({}, { status: 'مكتمل' }), client: p({}, { client: 'ب' }),
      exam: p(ex('2020', '2022'), { ...ex('2022', '2023'), status: 'مكتمل' }), years: p(ex('2020', '2021'), ex('2022', '2023')), tax: p(ex('2020', '2022'), ex('2020', '2022', 'الدمغة')), noYears: p(ex('2020', '2022'), { title: 'فحص ضريبة الدخل', exam: null }),
      ret: p({ tax_kind: 'vat', tax_period: '2026-12' }, { tax_kind: 'vat', tax_period: '2026-12' }), retP: p({ tax_kind: 'vat', tax_period: '2026-12' }, { tax_kind: 'vat', tax_period: '2026-11' }),
      manual: p({ tax_kind: 'vat', tax_period: '2026-12', title: 'تلقائي' }, v), manualMon: p({ tax_kind: 'vat', tax_period: '2026-12' }, { ...v, due_date: '2027-02-10' }),
      recur: p({ recur: 'monthly' }, { recur_parent: '1', due_date: '2027-02-10' }) };
  });
  expect(r).toEqual({ same: 'maybe', closed: '-', client: '-', exam: 'sure', years: '-', tax: '-', noYears: 'maybe', ret: 'sure', retP: '-', manual: 'sure', manualMon: '-', recur: '-' });
  expect(errors).toEqual([]);
});

test('التكرار: المرتبطة بفلوس مابتتحذفش، و«مش مكررين» بتختفي', async ({ page }) => {
  await dqSet(page, null); const errors = await openApp(page, 'gm');
  await page.evaluate(() => {
    const b = { client: 'أ', status: 'جديد', category: 'x', title: 'فحص ضريبة الدخل', assignee: 'م', due_date: '2027-01-10', exam: { tax: 'ضريبة الدخل', years_from: '2020', years_to: '2021' }, stages: [] };
    window.__list = [{ ...b, id: 'a', procedure_no: 'PR-1' }, { ...b, id: 'b', procedure_no: 'PR-2' }]; fetchTasks = async () => { tasks = window.__list.slice(); }; window.__del = 0;
    const f = fetchVoucherData; fetchVoucherData = async () => { await f(); claimsList = [{ id: 'c', task_id: 'a', status: 'open' }]; }; navigateTo('dup-review');
  });
  await expect(page.locator('.dup-c')).toHaveCount(2); await expect(page.locator('.dup')).toContainText('مؤكد غالبًا');
  await expect(page.locator('.dup-c').first()).toContainText('عليها مطالبة'); await expect(page.locator('.dup .btn-danger')).toHaveCount(1);
  expect(await page.evaluate(() => { const h = x => dupHold({ ...tasks[1], ...x }).length; return [h({}), h({ tax_kind: 'vat' }), h({ recur: 'monthly' }), h({ exam: { ws: {} } })]; })).toEqual([0, 1, 1, 1]);
  expect(await page.evaluate(() => { dupLinks.sap.add('b'); const x = dupHold(tasks[1]); dupLinks.sap.delete('b'); const l = dupLinks; dupLinks = null; const y = dupHold(tasks[1]).length; dupLinks = l; return [x, y]; })).toEqual([['مربوطة بمتابعة الساب'], 1]);      // ولو التحميل فشل الحذف بيقف
  await page.getByRole('button', { name: /مش مكررين/ }).click(); await expect(page.locator('#mainContent')).toContainText('مفيش مهام مكررة');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('__mock_dq')).na)).toMatchObject([{ k: 'dup', i: 'a|b' }]);
  expect(errors).toEqual([]);
});

test('مهمة الفحص سطر واحد بكل نواقصها، وتكليفها عند الموظف فورم واحد', async ({ page }) => {
  await dqSet(page, null); await jobsSet(page); const errors = await openApp(page, 'gm'); await dqSeed(page);
  await page.evaluate(() => { tasks = [{ ...tasks[1], title: 'فحص ضريبة الدخل', exam: { tax: 'ضريبة الدخل', status: 'optional' } }]; });
  const r = await page.evaluate(() => dqItems(DQ_T).map(x => [x.k, x.must.map(f => f[0])])); expect(r).toEqual([['exam', ['due_date', 'years']]]);
  await page.evaluate(() => dqGive(dqItems(DQ_T))); await page.locator('#dqGU').selectOption('u-w1'); await page.locator('#dqGS').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('__mock_jobs')).map(j => [j.kind, j.must.join()]))).toEqual([['task', 'due_date'], ['exam', 'years']]);
  const m = await page.evaluate(() => { const u = currentUser; currentUser = { ...u, id: 'u-w1' }; const j = dqMyJobs(); currentUser = u; return j.map(x => [x.parts.length, x.must]); });
  expect(m).toEqual([[2, ['due_date', 'years']]]); expect(errors).toEqual([]);
});

// ── الفحص اكتمل في أنهي مرحلة ──
test('تفاصيل المهمة جنبها: السنين للفحص بس، والمرحلة والمراجع في كل الصفحات والتقارير', async ({ page }) => {
  await dqSet(page, null); const errors = await openApp(page, 'gm'); await dqSeed(page);
  await page.evaluate(() => {
    const b = { ...tasks[1], assignee: 'منى', reviewer: 'سامي', due_date: todayStr(), completed_date: null, status: 'قيد التنفيذ' }, ex = (status, ended) => ({ tax: 'ضريبة الدخل', years_from: '2018', years_to: '2019', method: 'regular', status, ...(ended ? { result: { ended } } : {}) });
    window.__t = tasks = [{ ...b, id: 'd1', title: 'فحص ضريبة الدخل', exam: ex('appeal_committee') }, { ...b, id: 'd2', title: 'فحص ضريبة الدخل', status: 'مكتمل', completed_date: todayStr(), exam: ex('', 'المأمورية') },
      { ...b, id: 'd3', title: 'إقرار', exam: { years_from: '2018', years_to: '2019' } }, { ...b, id: 'd4', title: 'فحص ضريبة الدخل', exam: null, reviewer: '' }];
    fetchTasks = async () => { tasks = window.__t.slice(); };
  });
  expect(await page.evaluate(() => tasks.map(t => taskInfo(t, 1)))).toEqual(['سنوات الفحص: 2018 – 2019 · المرحلة: لجنة الطعن · المحاسب: منى · المراجع: سامي', 'سنوات الفحص: 2018 – 2019 · خلص: اتفاق مباشر مع المأمورية · المحاسب: منى · المراجع: سامي', 'المحاسب: منى · المراجع: سامي', 'سنوات الفحص: غير مسجلة · المرحلة: غير مسجلة · المحاسب: منى · المراجع: غير محدد']);
  expect(await page.evaluate(() => taskTxt(tasks[2]).includes('2018'))).toBe(false);      // السنين للفحص بس
  // المرحلة تحت الحالة، ومش متكررة تحت الاسم
  const row = await page.evaluate(() => tasks.map(t => { const d = document.createElement('table'); d.innerHTML = taskRow(t); const c = [...d.querySelectorAll('td')], i = c.findIndex(x => x.querySelector('.pill') && x.textContent.startsWith(t.status)); return [c[2].textContent.includes('المرحلة') || c[2].textContent.includes('خلص'), c[i].textContent.replace(t.status, '')]; }));
  expect(row).toEqual([[false, 'المرحلة: لجنة الطعن'], [false, 'خلص: اتفاق مباشر مع المأمورية'], [false, ''], [false, 'المرحلة: غير مسجلة']]);
  const main = page.locator('#mainContent');
  for (const v of ['tasks-home', 'tasks-all', 'tasks-today', 'task-review', 'gm-daily']) {
    await page.evaluate(v => navigateTo(v), v); if (v === 'task-review') await page.evaluate(() => { window.__t.forEach(t => { if (t.id === 'd1') t.status = ST_FIN; }); tasks = window.__t.slice(); navigateTo('task-review'); });
    if (v === 'gm-daily') { await page.evaluate(() => { const h = gmDailyHtml(gmDailyData(cairoToday())); if (!h.includes('سنوات الفحص: 2018 – 2019</span> <br>المراجع: سامي') || !h.includes('المرحلة: <b>لجنة الطعن</b>')) throw new Error('daily'); }); continue; }
    await expect(main, v).toContainText('2018 – 2019'); await expect(main, v).toContainText('المرحلة: لجنة الطعن'); await expect(main, v).toContainText('سامي');
  }
  await page.evaluate(() => openStagesModal('d2')); await expect(page.locator('#stagesMeta')).toContainText('خلص: اتفاق مباشر مع المأمورية');
  // استكمال البيانات: الحالة والمرحلة والمراجع تحت اسم المهمة، من غير تكرار «غير مسجلة» جنب خانات الناقص
  await page.evaluate(() => { window.__t.forEach(t => { t.due_date = ''; }); tasks = window.__t.slice(); });
  const q = await page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = dqTable(dqItems(['exam'])); return [...d.querySelectorAll('tbody tr')].map(x => x.cells[0].textContent).join(' | '); });
  expect(q).toContain('المرحلة: لجنة الطعن المحاسب: منى المراجع: سامي'); expect(q).toContain('سنوات الفحص: 2018 – 2019 الحالة: مكتمل خلص: اتفاق مباشر مع المأمورية المحاسب: منى المراجع: سامي'); expect(q).not.toContain('غير مسجلة');
  // قوايم الاختيار في الإدخال، والتقارير اللي فيها رقم المهمة بس
  const o = await page.evaluate(() => [taskOpt(tasks[1]), taskRef('', getProcedureNo(tasks[0])), taskRef('x', 'y', 'قديم'), taskCell({ ...tasks[2], title: '<b>x</b>', tax_label: '' }, 3), obCell({ ...tasks[2], tax_data: {} })]);
  expect(o[0]).toContain('سنوات الفحص: 2018 – 2019 · الحالة: مكتمل · خلص: اتفاق مباشر مع المأمورية · المحاسب: منى · المراجع: سامي'); expect(o[1]).toContain('المحاسب: منى · المراجع: سامي'); expect(o[2]).toBe('قديم'); expect(o[3]).toContain('&lt;b&gt;x'); expect(o[4]).toContain('المحاسب: منى · المراجع: سامي');
  const m = await page.evaluate(() => eisMatrixHtml(tasks)); expect(m).toContain('المرحلة: لجنة الطعن'); expect(m).toContain('2018 – 2019');
  expect(errors).toEqual([]);
});
test('استعراض المهمة: من اسمها أو الزرار، والموظف لمهامه بس، والمحاسب جنب المراجع', async ({ page }) => {
  const seed = () => page.evaluate(() => {
    const b = { client: 'ممول تجريبي', category: 'الفحوصات', title: 'فحص ضريبة الدخل', assignee: 'محاسب تجريبي', reviewer: 'المدير العام', status: 'قيد التنفيذ', priority: 'متوسطة', due_date: todayStr(), created_date: '2026-12-01', completed_date: null,
      stages: [{ date: '2026-12-02', action: 'تقديم مذكرة', documents: 'مذكرة الدفاع', by: 'محاسب تجريبي' }], review_log: [], exam: { tax: 'ضريبة الدخل', years_from: '2018', years_to: '2019', method: 'regular', status: 'appeal_committee' } };
    window.__t = tasks = [{ ...b, id: 'v1', procedure_no: 'PR-1' }, { ...b, id: 'v2', procedure_no: 'PR-2', title: 'مهمة زميل', assignee: 'زميل', reviewer: 'المدير العام', exam: null }]; hasReview = true;
    fetchTasks = async () => { tasks = window.__t.slice(); };
  });
  const errors = await openApp(page, 'gm'); await seed();
  expect(await page.evaluate(() => [taskInfo(tasks[0], 1), taskInfo(tasks[0], 17), taskRef('v1')])).toEqual(['سنوات الفحص: 2018 – 2019 · المرحلة: لجنة الطعن · المحاسب: محاسب تجريبي · المراجع: المدير العام',
    'سنوات الفحص: 2018 – 2019 · المرحلة: لجنة الطعن · المراجع: المدير العام', 'فحص ضريبة الدخل (حسابات منتظمة) · سنوات الفحص: 2018 – 2019 · الحالة: قيد التنفيذ · المرحلة: لجنة الطعن · المحاسب: محاسب تجريبي · المراجع: المدير العام']);
  await page.evaluate(() => navigateTo('tasks-all')); await page.locator('#allTaskRows [data-tv="v1"]').click();
  const box = page.locator('#tvM'); for (const x of ['PR-1', '2018 – 2019', 'لجنة الطعن', 'محاسب تجريبي', 'المدير العام', 'تقديم مذكرة', 'مذكرة الدفاع']) await expect(box).toContainText(x);
  await box.getByRole('button', { name: /المراحل/ }).first().click(); await expect(box).toHaveCount(0); await expect(page.locator('#stagesModal')).toHaveClass(/show/);
  await openApp(page, 'worker'); await seed();
  await page.evaluate(() => navigateTo('my-tasks')); await page.locator('#mainContent').getByRole('button', { name: 'استعراض' }).first().click(); await expect(box).toContainText('PR-1');
  await expect(box.getByRole('button', { name: /تعديل/ })).toHaveCount(0);
  expect(await page.evaluate(() => { document.getElementById('tvM').remove(); const was = pcan; pcan = (p, a) => p !== 'tasks-all' && was(p, a); taskView('v2'); const r = [tvCan(tasks[0]), tvCan(tasks[1]), !!document.getElementById('tvM'), taskCell(tasks[1]).includes('data-tv')]; pcan = was; return r; })).toEqual([true, false, false, false]);
  expect(errors).toEqual([]);
});

test('خلص فين تحت «مكتمل» حتى لو لسه مش مسجلة، وسنوات الفحص من 2010', async ({ page }) => {
  await dqSet(page, null); const errors = await openApp(page, 'gm'); await dqSeed(page);
  const r = await page.evaluate(() => {
    const ex = (ended, y = '2018') => ({ tax: 'ضريبة الدخل', years_from: y, years_to: y, method: 'regular', status: '', ...(ended ? { result: { ended } } : {}) }), b = { ...tasks[1], title: 'فحص ضريبة الدخل', assignee: 'منى', reviewer: 'سامي', due_date: '', status: 'مكتمل', completed_date: todayStr() };
    tasks = [{ ...b, id: 'e1', exam: ex('') }, { ...b, id: 'e2', exam: ex('لجنة الطعن', '2017') }, { ...b, id: 'e3', status: 'قيد التنفيذ', exam: ex('', '2019') }];
    const d = document.createElement('div'); d.innerHTML = dqTable(dqItems(['exam']));
    const cells = Object.fromEntries([...d.querySelectorAll('tbody tr')].map((x, i) => [dqShown[i].r.id, x.cells[0].textContent]));
    const c = { id: 'zz', name: b.client, activity_start: '2015-01-01', tax_period: 'calendar' }, pos = tpPeriod(c, TP_BASE.find(x => x.exam === 'ضريبة الدخل'), 2018, todayStr());
    return { cells, info: tasks.map(t => ecInfo(t).find(x => x[0] === 'الحالة')[1]), pos: [pos.kind, pos.stage] };
  });
  expect(r.cells.e1).toContain('الحالة: مكتمل خلص: غير مسجلة'); expect(r.cells.e2).toContain('الحالة: مكتمل خلص: قرار لجنة طعن وموافقة الممول'); expect(r.cells.e3).not.toContain('غير مسجلة');
  expect(r.info).toEqual(['مكتمل\nخلص: غير مسجلة', 'مكتمل\nخلص: قرار لجنة طعن وموافقة الممول', 'قيد التنفيذ\nالمرحلة: غير مسجلة']);
  expect(r.pos).toEqual(['nores', 'خلص: غير مسجلة']);
  await page.evaluate(() => { openForm(tasks[2]); examToggle(tasks[2]); });
  const ys = await page.evaluate(() => ['exYf', 'exYt'].map(i => [...document.getElementById(i).options].map(o => o.value).filter(Boolean)));
  for (const y of ys) { expect(y[0]).toBe('2010'); expect(y).toContain('2013'); expect(new Set(y).size).toBe(y.length); }
  expect(errors).toEqual([]);
});
test('الفحص المكتمل: مرحلة الاكتمال بدل مرحلة الفحص، والسنة جنب الاسم', async ({ page }) => {
  await dqSet(page, null); const errors = await openApp(page, 'gm'); await dqSeed(page);
  const r = await page.evaluate(() => {
    const b = { ...tasks[1], title: 'فحص ضريبة الدخل', status: 'مكتمل', due_date: '2026-01-01', completed_date: '2026-01-01' }, ex = (status, ended) => ({ tax: 'ضريبة الدخل', years_from: '2018', years_to: '2019', method: 'regular', status, ...(ended ? { result: { ended, years: { 2019: { principal: 5 } } } } : {}) });
    tasks = [{ ...b, id: 'e1', exam: ex('', 'لجنة الطعن') }, { ...b, id: 'e2', exam: ex('') }, { ...b, id: 'e3', status: 'جديد', completed_date: null, exam: ex('') }];
    window.__t = tasks; fetchTasks = async () => { tasks = window.__t.slice(); };
    return dqScan(['exam'])[0].items.map(x => [x.r.id, taskLines(x.r, 3)[0] === 'سنوات الفحص: 2018 – 2019', x.must.map(f => f[0]).join(), dqCanGive(x).length]);
  });
  expect(r).toEqual([['e2', true, 'ended', 0], ['e3', true, 'status', 1]]);
  await page.evaluate(() => navigateTo('completed'));
  await expect(page.locator('#mainContent')).toContainText('خلص: قرار لجنة طعن وموافقة الممول');
  await page.evaluate(() => { tpReady = true; openExamResult('e1'); });
  await expect(page.locator('#exrEnded option')).toHaveText(['اختر المرحلة', 'اتفاق مباشر مع المأمورية', 'اتفاق مع اللجنة الداخلية', 'قرار لجنة طعن وموافقة الممول', 'قرار لجنة إعادة النظر وموافقة الممول', 'قرار لجنة إنهاء المنازعات وموافقة الممول', 'قرار محكمة وموافقة الممول']);
  await expect(page.locator('#exrEnded')).toHaveValue('لجنة الطعن');      // القيمة المتخزّنة ما اتغيّرتش
  await page.evaluate(() => document.getElementById('exResForm').remove());
  // تعديل فحص مكتمل من غير «حالة الفحص» بيتحفظ، ونتيجته بتفضل
  const s = await page.evaluate(async () => {
    openForm(tasks[0]); examToggle(tasks[0]); document.getElementById('exYf').value = '2017'; const o = { title: 'فحص ضريبة الدخل' }; const ok = await attachExam(o); closeForm(); return [ok, o.exam.years_from, o.exam.result.ended, o.exam.result.years[2019].principal, examEndOpts('لجنة فض المنازعات').includes('لجنة فض المنازعات')];
  });
  expect(s).toEqual([true, '2017', 'لجنة الطعن', 5, true]);
  expect(errors).toEqual([]);
});

test('خلص فين جوه تعديل المهمة: بتظهر مع «مكتمل» وبتتحفظ في مكانها', async ({ page }) => {
  await dqSet(page, null); const errors = await openApp(page, 'gm'); await dqSeed(page);
  await page.evaluate(() => {
    const ex = { tax: 'ضريبة الدخل', years_from: '2018', years_to: '2019', method: 'regular', status: '' }, b = { ...tasks[1], title: 'فحص ضريبة الدخل', assignee: 'منى', reviewer: 'سامي', due_date: todayStr(), completed_date: null };
    window.__t = tasks = [{ ...b, id: 'o1', status: 'جديد', exam: ex }, { ...b, id: 'c1', status: 'مكتمل', completed_date: todayStr(), exam: { ...ex, result: { ended: '', years: { 2019: { principal: 5 } } } } }, { ...b, id: 'o2', status: 'قيد التنفيذ', exam: { ...ex, status: 'court', session_date: '' } }];
    fetchTasks = async () => { tasks = window.__t.slice(); };
  });
  const end = page.locator('#exEnded'), st = page.locator('#exStatus');
  // مهمة مفتوحة: الاختيار بيظهر مع «مكتمل» بس، وإجباري، وبيروح لورقة العمل مش للموقف الضريبي
  await page.evaluate(() => openForm(tasks[0])); await expect(end).toBeHidden(); await expect(st).toBeVisible();
  await page.locator('#status').selectOption('مكتمل'); await expect(end).toBeVisible(); await expect(st).toBeHidden(); expect(await end.locator('option').count()).toBe(7);
  await expect(page.locator('#exOld')).toBeChecked(); await expect(page.locator('#exEndNote')).toContainText('هتتقفل أول ما تحفظ'); await page.locator('#exOld').uncheck();      // من غير «فحص قديم»: الدورة العادية
  await expect(page.locator('#exEndNote')).toContainText('ورقة عمل الفحص');
  const go = (i, status) => page.evaluate(async ([i, status]) => { const o = { title: tasks[i].title, client: tasks[i].client, status }; return [await attachExam(o), o.exam]; }, [i, status]);
  expect((await go(0, 'جديد'))[0]).toBe(false);
  await end.selectOption('لجنة الطعن'); await page.locator('#exYf').selectOption('2013');
  let [ok, e] = await go(0, 'جديد'); expect([ok, e.years_from, e.ws.ended, e.result]).toEqual([true, '2013', 'لجنة الطعن', undefined]);
  expect(await page.evaluate(e => { const t = { ...tasks[0], exam: e }; return [ecStage(t), ecCheck(t).length, ecWsInit(t).ended]; }, e)).toEqual(['ws', 6, 'لجنة الطعن']);
  await page.locator('#status').selectOption('قيد التنفيذ'); await expect(end).toBeHidden();
  [ok, e] = await go(0, 'قيد التنفيذ'); expect([ok, e.years_from, e.ws]).toEqual([true, '2013', undefined]);      // تعديل السنين بيتحفظ حتى من غير حالة فحص
  // مهمة مقفولة: بتتحفظ في النتيجة والفروق المتسجلة بتفضل
  await page.evaluate(() => openForm(tasks[1])); await expect(end).toBeVisible(); await end.selectOption('المأمورية');
  [ok, e] = await go(1, 'مكتمل'); expect([ok, e.result, e.ws]).toEqual([true, { ended: 'المأمورية', years: { 2019: { principal: 5 } } }, undefined]);
  // ليها حالة متسجلة: بتفضل ظاهرة، ومش بتوقف الحفظ
  await page.evaluate(() => openForm(tasks[2])); await page.locator('#status').selectOption('مكتمل'); await expect(st).toBeVisible(); await end.selectOption('المحكمة');
  expect((await go(2, 'قيد التنفيذ'))[0]).toBe(true);
  expect(errors).toEqual([]);
});

test('الفحص القديم: بيتقفل على طول، وورقه بيتكمّل بعد القفل', async ({ page }) => {
  await dqSet(page, null); const errors = await openApp(page, 'gm'); await dqSeed(page);
  await page.evaluate(() => {
    const b = { ...tasks[1], title: 'فحص ضريبة الدخل', client: 'ممول تجريبي', category: 'الفحوصات', assignee: 'محاسب تجريبي', reviewer: 'المدير العام', due_date: todayStr(), completed_date: null }, ex = { tax: 'ضريبة الدخل', years_from: '2018', years_to: '2018', method: 'regular', status: '' };
    window.__t = tasks = [{ ...b, id: 'o1', status: 'جديد', exam: ex }, { ...b, id: 'c0', status: 'مكتمل', completed_date: todayStr(), exam: { ...ex, years_from: '2016', years_to: '2016' } }];
    fetchTasks = async () => { tasks = window.__t.slice(); }; window.__up = [];
    const from = db.from.bind(db); db.from = n => n !== 'tasks' ? from(n) : Object.assign(Object.create(from(n)), { update: o => ({ eq: (k, id) => { window.__up.push(o); const r = window.__fail ? { data: null, error: { message: window.__fail } } : { data: [], error: null }; if (!window.__fail) window.__t = window.__t.map(t => t.id === id ? { ...t, ...o } : t); return { select: async () => r, then: (f, g) => Promise.resolve(r).then(f, g) }; } }) });
  });
  const save = async () => { await page.evaluate(() => { openForm(tasks[0]); const s = document.getElementById('status'); s.value = 'مكتمل'; s.onchange(); }); await page.locator('#exEnded').selectOption('لجنة الطعن'); await page.evaluate(() => saveTask({ preventDefault() {} })); };
  // قبل تشغيل الملف: رسالة فيها زرار النسخ، والمهمة زي ما هي
  await page.evaluate(() => { window.__fail = 'مهمة الفحص ما تتقفلش غير لما ورقة عمل الفحص تكمل'; }); await save();
  await expect(page.locator('#exOldSql')).toContainText('exam-old.sql'); await page.evaluate(() => { window.__fail = ''; document.getElementById('exOldSql').remove(); });
  await save();
  const t = await page.evaluate(() => { const t = tasks.find(x => x.id === 'o1'); return { st: t.status, ended: t.exam.result.ended, late: !!t.exam.late.at, ws: t.exam.ws, day: !!t.completed_date, txt: stageTxt(t), work: ecCanWork(t), btns: ecBtns(t), next: ecLateNext(t)[0], wsForm: !!document.getElementById('ecWsForm') }; });
  expect(t).toMatchObject({ st: 'مكتمل', ended: 'لجنة الطعن', late: true, ws: undefined, day: true, txt: 'خلص: قرار لجنة طعن وموافقة الممول', work: true, next: 'ws', wsForm: false }); expect(t.btns).toContain('ورقة العمل'); expect(t.btns).toContain('المستندات');
  // ورقة العمل مسودة ثم كاملة ثم التقرير، والمهمة بتفضل مكتملة ومش بتطلب مطالبة
  await page.evaluate(() => { document.querySelectorAll('.modal.show').forEach(m => m.classList.remove('show')); ecWs('o1'); }); await expect(page.locator('#ecWsForm select[data-w="ended"]')).toHaveValue('لجنة الطعن');
  await page.evaluate(() => ecWsSave(false));
  expect(await page.evaluate(() => { const t = tasks.find(x => x.id === 'o1'); return [t.status, !!t.exam.ws, !!t.exam.late, ecBill(t), ecCanWork(t)]; })).toEqual(['مكتمل', true, true, false, true]);
  await page.evaluate(() => { const t = window.__t.find(x => x.id === 'o1'); t.exam = { ...t.exam, ws: { ...t.exam.ws, office: 'الدقي', date: '2020-01-01', y: { 2018: { rows: [], dec: '5', ex: '9', why: 'فرق' } }, done: '2026-12-25' } }; tasks = window.__t.slice(); ecRep('o1'); });
  await expect(page.locator('#ecRepForm')).toContainText('التقرير كمل'); await page.locator('#ecr_advice').fill('تمام'); await page.evaluate(() => ecRepSave('o1', 'send'));
  expect(await page.evaluate(() => { const t = tasks.find(x => x.id === 'o1'); return [t.status, !!t.exam.report.at, ecRepHtml(t).includes('قفل الفحص: المدير العام'), window.__rpc.some(x => x[0] === 'task_review')]; })).toEqual(['مكتمل', true, true, false]);
  // فحص مقفول من قبل كده: المدير يكمّله، والمحاسب لأ غير لما المدير يفتحه
  const c0 = await page.evaluate(async () => { const t = tasks.find(x => x.id === 'c0'), a = ecLate(t); await ecSaveTask(t, { guide: { docs: [] } }, 'مستندات الفحص', ''); return [a, !!tasks.find(x => x.id === 'c0').exam.late, ecLate({ ...t, exam: { ...t.exam, ws: {} } })]; });
  expect(c0).toEqual([true, true, false]);
  expect(errors).toEqual([]);
});

// ── صلاحيات الممولين: لكل موظف على كل ممول ──
const tpmSet = (page, d) => page.addInitScript(v => { if (!localStorage.getItem('__mock_tpm')) localStorage.setItem('__mock_tpm', v); }, JSON.stringify({ base: {}, rows: [
  { id: '1', name: 'ممول تجريبي', acc: true, task: true, rev: false, p: {} }, { id: '2', name: 'ممول المراجعة', acc: false, task: false, rev: true, p: {} }], sec: [], ...d }));
const tpmRow = (page, label) => page.locator('.yp-r').filter({ hasText: label });
const tpmGo = async page => { await page.evaluate(() => navigateTo('hr-perms')); await page.getByRole('button', { name: 'الممولين', exact: true }).last().click(); };

test('صلاحيات الممولين: الأساسي والمختلف على ممول، والحفظ بيبعت المتحدد بس', async ({ page }) => {
  await tpmSet(page); const errors = await openApp(page, 'gm'); await tpmGo(page);
  await expect(page.locator('.yp-r')).toHaveCount(13);
  await expect(page.locator('#hrBody')).not.toContainText(/أتعاب|مطالبات|تحصيل|كشف حساب/);       // الحسابات للمدير العام بس
  await expect(tpmRow(page, 'الموقف الضريبي').locator('[aria-pressed=true]')).toHaveText('مقفول');   // من غير صلاحية التقارير
  await expect(page.locator('.yp-b.p')).toBeDisabled();
  await tpmRow(page, 'التسوية الضريبية').getByText('تعديل').click();                       // بيفتح رؤية الموقف معاه
  await expect(tpmRow(page, 'الموقف الضريبي').locator('[aria-pressed=true]')).toHaveText('رؤية');
  await page.locator('.yp-li', { hasText: 'ممول المراجعة' }).click();
  await expect(tpmRow(page, 'ملف الممول').locator('[aria-pressed=true]')).toHaveText('مقفول');       // مراجع، مش المحاسب المسؤول
  await tpmRow(page, 'ملف الممول').getByText('رؤية').click(); await tpmRow(page, 'الفحوصات المطلوبة').getByText('مقفول').click();
  await expect(page.locator('.yp-li.on i')).toHaveText('2');
  await page.locator('.yp-b.p').click(); await expect(page.locator('.yp-b.p')).toBeDisabled();
  const sent = (await page.evaluate(() => JSON.parse(localStorage.getItem('__mock_tpm')))).sent;
  expect(sent.find(x => x.id === '2').p).toEqual({ file: 1, req: 0 });
  expect(sent.find(x => x.id === '*').p).toEqual({ pos: 1, settle: 2, req: 2, cycle: 2, sess: 0, ob: 1, amt: 2, sap: 2, file: 2, tasks: 1, sapw: 2, einv: 1, tok: 2 });
  await page.getByRole('button', { name: 'جدول واحد' }).click(); await expect(page.locator('.yp-m tbody tr')).toHaveCount(3);
  await page.locator('.yp-m tbody tr').nth(1).locator('button').first().click();
  await expect(page.locator('.yp-m tbody tr').nth(1).locator('button').first()).toHaveClass(/i2 d/);
  await page.getByRole('button', { name: 'ممول ممول' }).click(); await page.getByRole('button', { name: 'رجوع للأساسي' }).click();
  await expect(page.locator('.yp-li.on i')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('صلاحيات الممولين: من غير ملف SQL بيظهر زرار نسخ الكود', async ({ page }) => {
  const errors = await openApp(page, 'gm'); await tpmGo(page);
  await expect(page.locator('#hrBody').getByRole('button', { name: /نسخ الكود/ })).toBeVisible(); expect(errors).toEqual([]);
});

test('صلاحيات الممولين: الموظف بيشوف المفتوح له بس', async ({ page }) => {
  await tpmSet(page, { base: { pos: 1, settle: 0, req: 1, cycle: 0, ob: 0, amt: 0, file: 0, sapw: 1, einv: 0, tok: 2 }, sec: [{ file_id: 'TPF-1', sap_user: 'su', sap_pass: 'sp', token_pass: 'tp' }] });
  const errors = await openApp(page, 'worker');
  expect(await page.evaluate(() => ['tax-position', 'chart-accounts', 'required-exams'].map(v => routeAllowed(v)))).toEqual([true, true, true]);
  await page.evaluate(() => { navigateTo('tax-position'); }); await page.waitForTimeout(400);
  await page.evaluate(() => { tpF.client = 'ممول تجريبي'; return renderTaxPosition(document.getElementById('reportBody')); });
  await expect(page.locator('#mainContent')).toContainText('الموقف الضريبي — ممول تجريبي');
  await expect(page.locator('#mainContent')).not.toContainText('التسوية الضريبية ومذكرة'); await expect(page.locator('#mainContent')).not.toContainText('فروق ضريبية جديدة');
  expect(await page.evaluate(() => [exCan(tpClients[0]), obTasks().length, ecCycleTasks().length, taxBtn({ tax_kind: 'vat', client: 'ممول تجريبي' })])).toEqual([false, 0, 0, '']);
  await page.evaluate(() => { chartSel = null; navigateTo('chart-accounts'); });
  await expect(page.locator('#chartDetail')).toContainText('باسورد منظومة الساب'); await expect(page.locator('#chartDetail')).toContainText('باسورد التوكن');
  await expect(page.locator('#chartDetail')).not.toContainText('الفاتورة الإلكترونية'); await expect(page.locator('#chartDetail')).not.toContainText('📇');
  await page.getByRole('button', { name: /تعديل بيانات الدخول/ }).click();
  await expect(page.locator('#tps_sap_pass')).toBeDisabled(); await page.locator('#tps_token_pass').fill('جديد'); await page.locator('#tpfSecForm').getByRole('button', { name: 'حفظ' }).click();
  await expect(page.locator('#tpfSecForm')).toHaveCount(0);
  expect((await page.evaluate(() => JSON.parse(localStorage.getItem('__mock_tpm')))).saved).toEqual({ p_file: 'TPF-1', p_row: { token_pass: 'جديد' } });
  expect(errors).toEqual([]);
});

/* ── وثيقة بيانات الممول ── */
const cardSet = (page, card) => page.addInitScript(c => localStorage.setItem('__mock_card', JSON.stringify(c)), card);
test('وثيقة بيانات الممول: «استكمال» بيفتح الخانة في دليل الحسابات، والحفظ بيبعت المتغيّر بس', async ({ page }) => {
  await cardSet(page, { activity: 'تجارة', law: '91', adv: 'yes', tax_card_exp: '2020-01-01' });
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => { navigateTo('taxpayer-card'); });
  const doc = page.locator('.tcdoc');
  await expect(doc).toContainText('قانون 91 لسنة 2005'); await expect(doc).toContainText('منتهي'); await expect(doc.locator('.miss[data-f="adv_date"]')).toHaveText('استكمال');
  await doc.locator('.miss[data-f="cr_no"]').click();
  await expect(page.locator('#tcd_cr_no')).toBeFocused(); expect(await page.evaluate(() => currentView)).toBe('chart-accounts');
  await page.locator('#tcd_cr_no').fill('98765'); await page.locator('#tcd_yn_law button', { hasText: 'التيسيرات' }).click();
  await expect(page.locator('#tcd_adv')).toHaveValue('no'); await expect(page.locator('#tcdForm [data-w="end_date"]')).toBeHidden();
  await page.locator('#tcd_file_status').selectOption(''); await page.locator('#tcd_law_date').fill('2025-04-10');
  await page.locator('#tcdForm').getByRole('button', { name: 'حفظ', exact: true }).click(); await expect(page.locator('#tcdForm')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('__mock_card_saved')))).toEqual({ p_client_id: '1', p_row: { cr_no: '98765', law: '6', law_date: '2025-04-10', adv: 'no' } });
  expect(errors).toEqual([]);
});
test('وثيقة بيانات الممول: تاريخ ترك المكتب أو التوقف جنب حالة الملف', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  expect(await page.evaluate(() => ['مستمر', 'ممول جديد', '', 'ترك المكتب', 'شطب / إيقاف نشاط', 'موقوف مؤقتاً'].map(tcdEndName))).toEqual(['', '', '', 'تاريخ ترك المكتب', 'تاريخ التوقف النهائي', 'تاريخ الإيقاف المؤقت']);
  expect(errors).toEqual([]);
});
test('وثيقة بيانات الممول: المحاسب بيعدّل من غير خانات المدير، والمقفول عليه الملف مش بيشوفها', async ({ page }) => {
  await cardSet(page, {}); const errors = await openApp(page, 'worker');
  await page.evaluate(() => { navigateTo('taxpayer-card'); }); await expect(page.locator('.tcdoc')).toContainText('ممول تجريبي');
  await page.locator('.miss[data-f="reviewer"]').click(); await expect(page.locator('#tcdForm')).toHaveCount(0);
  await page.locator('.miss[data-f="activity"]').click(); await expect(page.locator('#tcd_activity')).toBeFocused();
  await expect(page.locator('#tcd_reviewer')).toBeDisabled(); await expect(page.locator('#tcd_file_status')).toBeDisabled();
  await page.evaluate(() => { tpmReady = true; tpmD = { base: { file: 1 }, rows: [{ id: '1', name: 'ممول تجريبي', acc: true, p: {} }] }; tpmIx = { 1: tpmD.rows[0] }; });
  expect(await page.evaluate(() => [routeAllowed('taxpayer-card'), tcdEdits(tcdRow('1'))])).toEqual([true, false]);
  expect(await page.evaluate(() => { tpmD.base.file = 0; return [routeAllowed('taxpayer-card'), tcdAll().length]; })).toEqual([false, 0]);
  expect(errors).toEqual([]);
});
test('وثيقة بيانات الممول: نوع النشاط بيحدد المطلوب', async ({ page }) => {
  await cardSet(page, { activity: 'طبيب أسنان' }); const errors = await openApp(page, 'gm');
  expect(await page.evaluate(() => [['طبيب أسنان', 'فردي'], ['عيادة باطنة', ''], ['محاسب قانوني', 'فردي'], ['محاماة', 'فردي'], ['سيارة أجرة', 'فردي'], ['سيارات', 'فردي'], ['تجارة سيارات', 'فردي'], ['صيانة سيارات', 'فردي'], ['استشارات هندسية - مهندس', 'شركة مساهمة'], ['تجارة مستلزمات عيادات أسنان', 'فردي'], ['', '']].map(a => tcdKindOf(...a))))
    .toEqual(['doctor', 'doctor', 'pro', 'pro', 'car', 'car', 'trade', 'trade', 'trade', 'trade', 'trade']);
  expect(await page.evaluate(() => ['استيراد وتصدير', 'استيراد أجهزة', 'التصدير', 'تجارة'].map(tcdTradeOf))).toEqual(['both', 'imp', 'exp', 'no']);
  await page.evaluate(() => { navigateTo('taxpayer-card'); }); const doc = page.locator('.tcdoc');
  await expect(doc).toContainText('ليس له سجل تجاري'); await expect(doc.locator('tbody tr').nth(1)).toContainText('غير خاضع'); await expect(doc.locator('tbody tr').nth(2)).not.toContainText('غير خاضع');
  await doc.locator('.miss[data-f="address"]').click(); await expect(page.locator('#exBox tr[data-tax="vat"]')).toContainText('غير مسجل');
  await expect(page.locator('#tcdForm [data-w="cr_no"]')).toBeHidden(); await expect(page.locator('#tcdForm [data-w="imp_no"]')).toBeHidden();
  await page.locator('#tcd_activity').fill('استيراد وتجارة أجهزة'); await expect(page.locator('#tcdForm [data-w="imp_exp"]')).toBeVisible(); await expect(page.locator('#tcdForm [data-w="exp_no"]')).toBeHidden(); await expect(page.locator('#tcdForm [data-w="cr_no"]')).toBeVisible();
  await expect(page.locator('#exBox tr[data-tax="vat"]')).not.toContainText('غير مسجل');
  await page.locator('#tcd_imp_no').fill('77'); await page.locator('#tcdForm').getByRole('button', { name: 'حفظ', exact: true }).click(); await expect(page.locator('#tcdForm')).toHaveCount(0);
  expect((await page.evaluate(() => JSON.parse(localStorage.getItem('__mock_card_saved')))).p_row).toEqual({ activity: 'استيراد وتجارة أجهزة', imp_no: '77' });
  expect(errors).toEqual([]);
});
test('وثيقة بيانات الممول: فحص ضريبة مش على النشاط بيتعرض على المدير العام قبل الحذف', async ({ page }) => {
  await cardSet(page, { activity: 'سيارة أجرة' });
  await page.addInitScript(() => { const ex = (id, status, y) => ({ id, title: 'فحص ضريبة القيمة المضافة', client: 'ممول تجريبي', assignee: 'محاسب تجريبي', status, category: 'الفحوصات', created_date: '2026-01-01', stages: [], exam: { type: 'القيمة المضافة', tax: 'القيمة المضافة', years_from: y, years_to: y } });
    localStorage.setItem('__mock_exam', JSON.stringify([ex('x-1', 'قيد التنفيذ', 2022), ex('x-2', 'مكتمل', 2020)])); });
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => { navigateTo('taxpayer-card'); }); const doc = page.locator('.tcdoc');
  for (const n of [1, 2, 3]) await expect(doc.locator('tbody tr').nth(n)).toContainText('غير خاضع');
  expect(await page.evaluate(() => rxClientRows(tpClients[0]).filter(r => r.kind !== 'exam').map(r => r.tax.key))).not.toContain('vat');
  expect(await page.evaluate(() => rxClientRows(tpClients[0]).filter(r => r.kind !== 'exam').map(r => r.tax.key))).not.toContain('payroll');
  await page.getByRole('button', { name: 'راجعها واحذفها' }).click(); const m = page.locator('#tcdClean');
  await expect(m.locator('[data-v$="|x-1"]')).toBeVisible(); await expect(m.locator('[data-v$="|x-2"]')).not.toBeChecked(); await expect(m).toContainText('آخر سنة فحص: 2020');
  expect(await page.evaluate(() => window.__exSaved)).toBeUndefined();       // العرض لوحده مابيمسحش حاجة
  await page.evaluate(() => { window.confirm = () => true; }); await m.locator('input[data-v]').first().uncheck(); await m.locator('[data-v$="|x-2"]').check(); await m.locator('[data-v$="|x-1"]').uncheck();
  await m.locator('#tcdCleanGo').click(); await expect(m).toHaveCount(0);
  expect((await page.evaluate(() => window.__exSaved.p_row))).toEqual({ payroll_reg_date: null, last: { payroll: 'na' } });      // القيمة المضافة لسه عليها فحص، فبياناتها مابتتلمسش
  expect(errors).toEqual([]);
});
test('تجديد المستندات: القوايم بتعرض الـ15 شهر الجايين بس، والتقرير بأي فترة', async ({ page }) => {
  await page.addInitScript(() => {
    const day = n => { const d = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const r = (id, client, due, extra = {}) => ({ id, title: 'تجديد السجل التجاري', client, assignee: 'محاسب تجريبي', status: 'جديد', category: 'تجديد المستندات', created_date: '2026-01-01', due_date: due, stages: [], ...extra });
    localStorage.setItem('__mock_exam', JSON.stringify([r('rn-near', 'ممول قريب', day(30)), r('rn-far', 'ممول بعيد', day(800)), r('rn-old', 'ممول بعيد قديم', day(900), { category: 'تجديدات المستندات' }),
      r('rn-late', 'ممول متأخر', day(-20)), r('rn-done', 'ممول منتهي', day(900), { status: 'مكتمل', completed_date: day(-1) })]));
  });
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('tasks-all')); const rows = page.locator('#allTaskRows');
  for (const c of ['ممول قريب', 'ممول متأخر']) await expect(rows).toContainText(c);
  await expect(rows).not.toContainText('ممول بعيد');
  await expect(page.locator('#renewHidden')).toContainText('مخفي 2 مهمة تجديد');
  await page.locator('#q').fill('ممول بعيد'); await expect(rows).toContainText('ممول بعيد قديم');         // البحث بيلاقيها
  await page.locator('#q').fill(''); await expect(rows).not.toContainText('ممول بعيد');
  await page.locator('#renewHidden').getByRole('button', { name: 'اعرضها' }).click(); await expect(page.locator('#allTaskRows')).toContainText('ممول بعيد');
  await page.locator('#renewHidden').getByRole('button', { name: 'اخفيها' }).click(); await expect(page.locator('#allTaskRows')).not.toContainText('ممول بعيد');
  expect(await page.evaluate(() => tasks.filter(t => t.id.startsWith('rn-')).length)).toBe(5);               // مفيش حاجة اتمسحت
  await page.evaluate(() => openMyTasksReport()); await page.locator('#mtCat').selectOption('تجديد المستندات');
  await expect(page.locator('#mtCount')).toHaveText('4');                                                     // التقرير من غير فترة = الكل (القسم الجديد بس)
  await page.locator('#mtNext15').click(); expect(await page.locator('#mtTo').inputValue()).toBe(await page.evaluate(() => renewLimit()));
  await expect(page.locator('#mtCount')).toHaveText('1');
  await page.locator('#mtFrom').fill(''); await page.locator('#mtFrom').dispatchEvent('change'); await page.locator('#mtTo').fill(''); await page.locator('#mtTo').dispatchEvent('change');
  await expect(page.locator('#mtCount')).toHaveText('4');
  expect(errors).toEqual([]);
});
test('تجديد المستندات: مهامي بتخفي اللي بعد 15 شهر', async ({ page }) => {
  await page.addInitScript(() => {
    const day = n => { const d = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const r = (id, client, due) => ({ id, title: 'تجديد البطاقة الضريبية', client, assignee: 'محاسب تجريبي', status: 'جديد', category: 'تجديد المستندات', created_date: '2026-01-01', due_date: due, stages: [] });
    localStorage.setItem('__mock_exam', JSON.stringify([r('rn-near', 'ممول قريب', day(30)), r('rn-far', 'ممول بعيد', day(800))]));
  });
  const errors = await openApp(page, 'worker');
  await page.evaluate(() => navigateTo('my-tasks'));
  await expect(page.locator('#mainContent, main, body').first()).toContainText('ممول قريب');
  await expect(page.locator('#renewHidden')).toContainText('مخفي 1 مهمة تجديد');
  expect(await page.locator('table').first().innerText()).not.toContain('ممول بعيد');
  await page.locator('#renewHidden').getByRole('button', { name: 'اعرضها' }).click();
  expect(await page.locator('table').first().innerText()).toContain('ممول بعيد');
  expect(errors).toEqual([]);
});
test('توزيع المسؤولية: الشاشة والمهمة الجديدة ومراحل الفحص', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('__mock_resp', JSON.stringify({ roles: [{ id: '*', role: 'edata', user: 'u-w1' }, { id: '*', role: 'ob', user: 'u-gm' }, { id: '*', role: 'rev', user: 'u-gm' }], pw: 0, people: [{ id: '1', acc: 'محاسب تجريبي', rev: 'المدير العام' }] }));
    localStorage.setItem('__mock_exam', JSON.stringify([{ id: 'ex-1', title: 'فحص ضريبة الدخل', client: 'ممول تجريبي', assignee: 'محاسب تجريبي', reviewer: 'المدير العام', status: 'قيد التنفيذ', category: 'الفحوصات', due_date: '2027-01-01', stages: [], exam: { tax: 'ضريبة الدخل', status: 'docs', years_from: '2022', years_to: '2023' } }]));
  });
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('resp'));
  await expect(page.locator('.rs-t tbody tr')).toHaveCount(1);
  await page.getByLabel('الالتزامات الضريبية — ممول تجريبي').selectOption('u-w1');
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('__mock_resp_sent'))).toBe(JSON.stringify({ office: {}, rows: [{ id: '1', ob: 'u-w1' }] }));
  await page.evaluate(() => openForm()); await page.waitForTimeout(200);
  await page.locator('#client').evaluate(s => { s.value = 'ممول تجريبي'; s.dispatchEvent(new Event('change')); });
  await expect(page.locator('#assignee')).toHaveValue('محاسب تجريبي'); await expect(page.locator('#reviewer')).toHaveValue('المدير العام');
  // التنبيه لما المحاسب يتغيّر: يرجّع المسؤول، أو يكمّل باختياره من غير ما يظهر تاني. وفي الالتزامات المقارنة بمسؤولها
  const warn = page.locator('#respWarn'); await expect(warn).toBeHidden();
  await page.locator('#assignee').selectOption('المدير العام'); await expect(warn).toContainText('المحاسب المسؤول عن ممول تجريبي هو «محاسب تجريبي»');
  await warn.getByRole('button', { name: 'رجّع' }).click(); await expect(page.locator('#assignee')).toHaveValue('محاسب تجريبي'); await expect(warn).toBeHidden();
  await page.locator('#assignee').selectOption('المدير العام'); await page.evaluate(() => saveTask({ preventDefault() {} })); await expect(warn).toBeVisible();
  await warn.getByRole('button', { name: 'كمّل' }).click(); await expect(warn).toBeHidden(); await expect(page.locator('#assignee')).toHaveValue('المدير العام');
  await page.evaluate(() => { const a = document.getElementById('assignee'); a.value = 'محاسب تجريبي'; respHand(a); const c = document.getElementById('category'); c.value = 'الالتزامات الضريبية'; categoryChange(); });
  await expect(warn).toContainText('مسؤول الالتزامات الضريبية عن ممول تجريبي هو «المدير العام»');
  // ملف الممول: الخانة بتتعدّل فيه، وتعديل الملف بيعرض الاسم بس
  await page.evaluate(() => { closeForm(); chartSel = 'c:1'; navigateTo('chart-accounts'); });
  await expect(page.locator('#chartDetail .rf [data-k="acc"]')).toHaveValue('محاسب تجريبي');
  const box = page.locator('#chartDetail .rf'); await expect(box.getByRole('button', { name: 'حفظ' })).toBeDisabled();
  await box.locator('[data-k="rev"]').selectOption('محاسب تجريبي'); await box.getByRole('button', { name: 'حفظ' }).click();
  await expect(page.locator('#toast, .toast').first()).toContainText('المراجع لازم يكون شخص تاني'); await box.getByRole('button', { name: 'تراجع' }).click();
  await box.locator('[data-k="edata"]').selectOption('u-gm'); await box.getByRole('button', { name: 'حفظ' }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('__mock_resp_sent'))).toBe(JSON.stringify({ office: {}, rows: [{ id: '1', edata: 'u-gm' }] }));
  await page.evaluate(() => openTpfForm('TPF-1')); await expect(page.locator('#tpf_accountant')).toHaveCount(0); await expect(page.locator('#tpfForm [data-resp="acc"]')).toBeDisabled();
  await page.locator('#tpfForm').getByRole('button', { name: 'تعديل من خانة المسؤولين' }).click(); await expect(page.locator('#respModal')).toContainText('المسؤولين عن ممول تجريبي');
  await page.evaluate(() => { ['respModal', 'tpfForm'].forEach(i => document.getElementById(i).remove()); epOpen('ex-1'); });
  await expect(page.locator('#epForm')).toContainText('المرحلة الحالية');
  await page.locator('#ep_a_comm').selectOption('المدير العام'); await page.locator('#epForm').getByRole('button', { name: 'حفظ' }).click();
  await expect(page.locator('#toast, .toast').first()).toContainText('المراجع لازم يكون شخص تاني');      // نفس الشخص محاسب ومراجع
  expect(await page.evaluate(() => ecKeep({ exam: { people: { main: ['a', 'b'] } } }, {}).people.main[0])).toBe('a');      // التوزيع مايضيعش لما المهمة تتعدّل
  expect(errors).toEqual([]);
});
test('تقرير المسؤولين عن الممولين: العدد لكل موظف والفلتر والمعاينة، وللمدير العام بس', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('__mock_resp', JSON.stringify({ roles: [{ id: '*', role: 'edata', user: 'u-w1' }, { id: '*', role: 'rev', user: 'u-gm' }], pw: 0, people: [{ id: '1', acc: 'محاسب تجريبي', rev: 'المدير العام' }] })));
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('resp-report'));
  expect(await page.evaluate(() => [rqSum(rqAll()).map(e => [e.n, ...e.c]), rqMiss(rqAll())])).toEqual([[['محاسب تجريبي', 1, 1, 0, 0], ['المدير العام', 0, 0, 0, 1]], [0, 0, 1, 0]]);
  const list = page.locator('#rqList'); await expect(list).toContainText('ممول تجريبي'); await expect(list).toContainText('لم يتحدد');
  await page.getByLabel('الموظف').selectOption('المدير العام'); await expect(list.locator('tbody tr')).toHaveCount(1);
  await page.getByLabel('الدور').selectOption('acc'); await expect(list).toContainText('مفيش ممولين');
  await page.getByLabel('الدور').selectOption(''); await page.getByRole('button', { name: 'معاينة' }).click(); await expect(page.locator('#rpPreview')).toContainText('المسؤولين عن الممولين — المدير العام');
  expect(await page.evaluate(() => { currentUser = { ...currentUser, is_gm: false, role: 'worker' }; return routeAllowed('resp-report'); })).toBe(false);
  expect(errors).toEqual([]);
});

/* ── متابعة استكمال خانات الوثيقة ── */
test('متابعة الاستكمال: المتبقي هو نفس عدد الوثيقة، والسجل بالتاريخ والاسم، والتقرير بالفترة', async ({ page }) => {
  await cardSet(page, { activity: 'تجارة', law: '91', tax_no: '123', address: 'القاهرة' });
  const day = n => new Date(Date.now() - n * 864e5).toISOString();
  await page.addInitScript(f => localStorage.setItem('__mock_fill', JSON.stringify(f)), { from: day(5), log: [
    { c: '1', k: 'activity', on: true, by: 'محاسب تجريبي', at: day(3) }, { c: '1', k: 'law', on: true, by: 'محاسب تجريبي', at: day(3) },
    { c: '1', k: 'tax_no', on: true, by: 'موظف الأرشيف', at: day(1) }, { c: '1', k: 'cr_no', on: true, by: 'محاسب تجريبي', at: day(2) }, { c: '1', k: 'cr_no', on: false, by: 'محاسب تجريبي', at: day(1) },
    { c: '1', k: 'act_kind', on: true, by: 'محاسب تجريبي', at: day(1) }, { c: '1', k: 'imp_no', on: true, by: 'محاسب تجريبي', at: day(1) }] });
  const errors = await openApp(page, 'gm');
  await page.locator('#cfHome button').evaluate(b => b.click());      // نوافذ أول اليوم بتغطي الزرار في الاختبار
  const box = page.locator('#cfBox'); await expect(box).toContainText('محاسب تجريبي');
  // الخانة اللي اتمسحت رجعت ناقصة، واللي مش على الوثيقة مش بتتحسب
  const n = await page.evaluate(() => { const r = cfRows()[0]; return { same: r.left === tcdData(r.x).miss.length, left: r.left, done: r.done, was: r.was, steps: r.g.map(q => [q.by, q.f.length, q.left]) }; });
  expect(n).toEqual({ same: true, left: n.left, done: 3, was: n.left + 3, steps: [['محاسب تجريبي', 2, n.left + 1], ['موظف الأرشيف', 1, n.left]] });
  await box.locator('button.lk').click(); await box.locator('.in button.lk').click();
  await expect(box).toContainText('لسه محتاج استكمال'); await expect(box).toContainText('موظف الأرشيف'); await expect(box).toContainText('بداية المتابعة');
  await box.getByRole('button', { name: 'رجوع لكل الشركات' }).click(); await box.getByRole('button', { name: 'باليوم' }).click(); await expect(box.locator('.cf-day')).toHaveCount(2);
  await box.getByRole('button', { name: 'التقرير والطباعة' }).click();
  await expect(page.locator('.cfr')).toContainText('تقرير استكمال خانات الممولين للمحاسبين'); await expect(page.locator('.cfr')).toContainText('ملخص المحاسبين');
  // لحد يوم فات: اللي اتملى بعده بيرجع ناقص في التقرير
  expect(await page.evaluate(d => { const r = cfRows('', d)[0]; return [r.done, r.left]; }, await page.evaluate(() => cfDay(Date.now() - 2 * 864e5)))).toEqual([2, n.left + 1]);
  await page.locator('#cfRep select').selectOption('محاسب تجريبي'); await expect(page.locator('.cfr .sign')).toContainText('محاسب تجريبي'); await expect(page.locator('.cfr')).not.toContainText('ملخص المحاسبين');
  expect(errors).toEqual([]);
});
test('متابعة الاستكمال: من غير ملف SQL العدد بيظهر ومعاه زرار نسخ الكود، والموظف مابيشوفهاش', async ({ page, browser }) => {
  await cardSet(page, { activity: 'تجارة' });
  let errors = await openApp(page, 'gm'); await page.evaluate(() => { tcdMode = 'fill'; navigateTo('taxpayer-card'); });
  await expect(page.locator('#cfBox')).toContainText('تسجيل التواريخ لسه مش متفعّل'); await expect(page.locator('#cfBox').getByRole('button', { name: /نسخ الكود/ })).toHaveCount(2); expect(errors).toEqual([]);
  const p2 = await browser.newPage(); await cardSet(p2, { activity: 'تجارة' }); errors = await openApp(p2, 'worker');
  expect(await p2.evaluate(() => [routeAllowed('rep-fill'), routeAllowed('taxpayer-card')])).toEqual([false, true]);
  await p2.evaluate(() => { tcdMode = 'fill'; navigateTo('taxpayer-card'); }); await expect(p2.locator('.tcdoc')).toBeVisible();
  await expect(p2.getByRole('button', { name: 'متابعة الاستكمال' })).toHaveCount(0); await expect(p2.locator('#cfHome')).toHaveCount(0); expect(errors).toEqual([]); await p2.close();
});

test('الجمعة عطلة: ملخص كل ساعة والتقرير اليومي مش بيظهروا لوحدهم، والسبت بيفتح تقرير الخميس', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-25T11:15:00Z'));      // جمعة 1:15 الضهر بتوقيت القاهرة
  const errors = await openApp(page, 'gm');
  expect(await page.evaluate(() => [cairoToday(), isFriday(cairoToday()), isFriday('2026-12-24'), isFriday('2026-12-26')])).toEqual(['2026-12-25', true, false, false]);
  await page.evaluate(() => hdTick());
  await expect(page.locator('#hdPanel')).toHaveCount(0);
  await expect(page.locator('#rpPreview')).toHaveCount(0);
  expect(await page.evaluate(() => [localStorage.getItem('gmDailyShown:u-gm'), localStorage.getItem('hd_seen_u-gm')])).toEqual([null, null]);
  // السبت: التقرير اليومي بتاع الخميس، وملخص الساعات راجع زي ما كان
  await page.clock.setFixedTime(new Date('2026-12-26T11:15:00Z'));
  await page.evaluate(() => gmDailyAuto());
  await expect(page.locator('#rpPreview')).toContainText('2026-12-24');
  expect(await page.evaluate(() => gmDay)).toBe('2026-12-24');
  await page.evaluate(() => document.getElementById('rpPreview').remove());
  await page.evaluate(() => hdTick());
  await expect(page.locator('#hdPanel')).toBeVisible();
  expect(errors).toEqual([]);
});

/* ── الموظف بيشوف ممولينه بس في كل تقرير ── */
test('ممولين الموظف: التقارير والقوايم بتعرض ممولينه بس، والمدير العام ومسؤول الأرشيف بيشوفوا الكل', async ({ page, browser }) => {
  const seed = () => {
    currentUser.acts = { ...defaultActs(currentUser), 'tasks-all': 'v', dashboard: 'v', 'tasks-today': 'v', completed: 'v', reports: 'v', 'clients-data': 'v' };
    const t0 = tasks[0], mk = (id, client, who) => ({ ...t0, id, client, assignee: who, reviewer: '', status: 'قيد التنفيذ' });
    tasks.push(mk('t-mine', 'ممول تجريبي', 'محاسب تاني'), mk('t-other', 'ممول غريب', 'محاسب تاني'));
    tpfFiles = tpfFiles.map(f => ({ ...f, accountant: 'محاسب تجريبي' })).concat([{ id: 'TPF-2', client_id: '2', serial: 2, approved_name: 'ممول غريب', accountant: 'محاسب تاني', extra: {} }]);
    billingClients = [{ id: '1', name: 'ممول تجريبي', active: true }, { id: '2', name: 'ممول غريب', active: true }];
  };
  let errors = await openApp(page, 'worker'); await page.evaluate(seed);
  const peek = () => page.evaluate(() => ({ every: tasks.filter(t => tpmTask(t)).map(t => t.id).sort(), all: tpTasks().map(t => t.id).sort(),
    clients: myBC().map(c => c.name), mine: myTp('ممول تجريبي'), other: myTp('ممول غريب'), people: rcPeople().filter(p => p.kind === 'c').map(p => p.name) }));
  let r = await peek();
  expect(r.every).not.toContain('t-other'); expect(r.every).toContain('t-mine'); expect(r.every).toContain('t-1');      // مهامه وممولينه بس
  expect(r.all).not.toContain('t-other'); expect([r.mine, r.other]).toEqual([true, false]); expect(r.clients).toEqual(['ممول تجريبي']); expect(r.people).toEqual(['ممول تجريبي']);
  await page.evaluate(() => navigateTo('tasks-all')); await expect(page.locator('#mainContent')).not.toContainText('ممول غريب');
  await page.evaluate(() => navigateTo('dashboard')); await expect(page.locator('#mainContent')).not.toContainText('ممول غريب');
  // المراجع في ملف الممول بيشوفه برضه
  await page.evaluate(() => { tpfFiles = tpfFiles.map(f => f.id === 'TPF-2' ? { ...f, reviewer: 'محاسب تجريبي' } : f); });
  expect(await page.evaluate(() => myTp('ممول غريب'))).toBe(true);
  // مسؤول الأرشيف وبيانات الممول الإلكترونية (صلاحية «يشوف كل الممولين» القديمة اتلغت)
  await page.evaluate(() => { tpfFiles = tpfFiles.map(f => f.id === 'TPF-2' ? { ...f, reviewer: '' } : f); resp = { ready: true, roles: [{ id: '*', role: 'edata', user: String(currentUser.id) }], people: [], pw: 0 }; });
  r = await peek(); expect(r.all).toContain('t-other'); expect(r.other).toBe(true); expect(r.clients.length).toBe(2);
  expect(errors).toEqual([]);
  // المدير العام بيشوف الكل
  const p2 = await browser.newPage(); errors = await openApp(p2, 'gm'); await p2.evaluate(seed);
  expect(await p2.evaluate(() => [tpTasks().some(t => t.id === 't-other'), myTp('ممول غريب'), myBC().length])).toEqual([true, true, 2]);
  expect(errors).toEqual([]); await p2.close();
});

test('معاينة التقرير بالإنجليزي مابتهنّجش، والواتساب مابيحفظش ملف على الجهاز', async ({ page }) => {
  test.setTimeout(40000);                                                      // لو الترجمة لفّت للأبد الصفحة بتقف والاختبار يفشل
  await page.addInitScript(() => localStorage.setItem('rep_lang', 'en'));
  const errors = await openApp(page, 'gm'), downloads = [];
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.evaluate(() => navigateTo('client-statement'));
  await page.evaluate(() => {
    billingClients = billingClients.map(c => ({ ...c, name_en: c.name + ' LLC' }));             // أصعب حالة: الاسم الإنجليزي جواه الاسم العربي
    openReportPreview('كشف حساب ممول تجريبي', '<table><thead><tr><th title="كلمة مش في القاموس">الرصيد</th></tr></thead><tbody><tr><td>ممول تجريبي</td></tr></tbody></table>', {});
  });
  const pv = page.locator('#rpPreview');
  await expect(pv.locator('th')).toHaveText('Balance');
  await expect(pv.locator('td')).toHaveText('ممول تجريبي LLC');
  await page.evaluate(() => {
    window.__opened = []; window.open = u => { window.__opened.push(u); return null; };
    downloadPdf = async () => ({ blob: new Blob(['%PDF-1.4']), name: 'r.pdf' });
    window.__link = null; rsUpload = async () => { rsErr = 'تجربة'; return window.__link; };
    return openReportExport();
  });
  await page.locator('#rpxPhone').fill('01012345678');
  await page.locator('#rpxWa').click();                                        // الرفع فشل: الواتساب بيتفتح ومفيش تحميل
  await expect(page.locator('#rpxNoLink')).toBeVisible();
  await page.evaluate(() => { window.__link = 'https://x.test/?r=abc'; });
  await page.locator('#rpxNoLink').getByRole('button', { name: /حاول/ }).click();
  await expect(page.locator('#rpxNoLink')).toBeHidden();
  await page.locator('#rpxPhone').fill('');
  await page.locator('#rpxWa').click();                                        // من غير رقم: الواتساب يختار المحادثة
  const urls = await page.evaluate(() => window.__opened);
  expect(urls[0]).toContain('https://wa.me/201012345678?text=');
  expect(urls[1]).toContain('https://wa.me/?text=');
  expect(decodeURIComponent(urls[1])).toContain('https://x.test/?r=abc');
  await page.waitForTimeout(300);
  expect(downloads).toEqual([]);
  expect(errors).toEqual([]);
});

test('تقرير الموقف الضريبي: كل ضريبة في صفحة، سرد لكل فحص، ومفيش صفحة كلامها زايد عنها', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('tax-position'));
  await expect(page.locator('#reportBody select').first()).toBeVisible();
  const run = (big) => page.evaluate(async (big) => {
    const n = 'شركة اختبار الموقف', ex = (id, tax, a, b, status, exam) => ({ id, title: 'فحص ' + tax, client: n, assignee: 'x', status, stages: [], created_date: '2026-01-0' + (id.length), exam: { tax, years_from: String(a), years_to: String(b), ...exam } });
    const res = years => ({ result: { ended: 'المأمورية', date: '2022-01-01', ref: '', years } }), many = {}; for (let y = 1985; y <= 2013; y++) many[y] = { principal: 1000 };
    tasks = [ex('a', 'ضريبة الدخل', 2014, 2016, 'مكتمل', res({ 2014: { principal: 1000 }, 2015: { principal: 0 }, 2016: { principal: 500, art87: 50 } })),
      ex('b', 'ضريبة الدخل', 2017, 2017, 'مكتمل', {}), ex('c', 'ضريبة الدخل', 2018, 2019, 'قيد التنفيذ', { status: 'docs' }),
      ex('d', 'الدمغة', 2014, 2015, 'مكتمل', res({ 2015: { principal: 300 } })), ex('e', 'مادة ٥٦', 2016, 2016, 'مكتمل', res({ 2016: { principal: 0 } })),
      ...(big ? [ex('f', 'ضريبة الدخل', 1985, 2013, 'مكتمل', res(many))] : [])];
    const e = (tax, kind, period, amount) => ({ id: tax + kind + period, client_id: 'z', client_name: n, tax, kind, period, amount, item: 'principal', entry_date: '2022-02-01', note: '' });
    tpEntries = [e('income', 'payment', 2014, 99999), e('income', 'payment', 2020, 700), e('payroll', 'other', 2016, 400), e('payroll', 'payment', 2016, 100), e('stamp', 'prescribed', 2016, 0)];
    tpClients = [{ id: 'z', name: n, legal_entity: 'الشركات', activity_start: big ? '1985-01-01' : '2014-01-01', vat_reg_date: '', payroll_reg_date: '', tax_period: 'calendar', active: true }];
    tpF = { client: n, asof: '2026-06-30', tax: '', central: '' }; await tpPreview();
    const doc = document.querySelector('#rpPreview #tpfDoc'), T = tpfSums(tpClients[0], '2026-06-30');
    return { text: doc.innerText, bal: stmM(Math.abs(T.reduce((s, t) => s + t.bal, 0))), cover: doc.querySelector('.bal .n').textContent, heads: [...doc.querySelectorAll('h2.tx')].map(h => h.firstChild.textContent),
      pages: doc.querySelectorAll('.tpf-p').length, over: [...doc.querySelectorAll('.tpf-p')].filter(p => p.querySelector('.in').offsetHeight > p.querySelector('.bd').clientHeight).length, fixed: document.querySelectorAll('#tpfDoc').length };
  }, big);
  const r = await run(false);
  expect(r.over).toBe(0); expect(r.fixed).toBe(1); expect(r.cover).toBe(r.bal);
  expect(r.heads).toEqual(['أولًا: ضريبة الدخل', 'ثانيًا: ضريبة القيمة المضافة', 'ثالثًا: ضريبة المرتبات', 'رابعًا: ضريبة الدمغة', 'خامسًا: مادة ٥٦']);
  expect(r.pages).toBe(6);
  for (const s of ['وانتهى الفحص باتفاق مباشر مع المأمورية', 'رصيدًا دائنًا للممول', 'ولم تُسجل نتيجته بعد', 'ولم تصدر نتيجته بعد', 'تحت الحساب', 'أُضيفت فروق ضريبية', 'بالتقادم', 'مدرجة ضمن', 'لم يُسجل تاريخ التسجيل في القيمة المضافة', 'ولم تنتج عن الفحص فروق']) expect(r.text).toContain(s);
  expect(r.text).not.toMatch(/undefined|NaN/);
  const big = await run(true);      // جدول أطول من صفحة: بيكمّل في اللي بعدها
  expect(big.over).toBe(0); expect(big.heads).toContain('تابع أولًا: ضريبة الدخل'); expect(big.text).toContain('يتبع في الصفحة التالية');
  // إنجليزي: مفيش كلام عربي ثابت، وعلى الموبايل الصفحة بتصغر على العرض
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => setRepLang('en')); const en = await run(false);
  expect(en.over).toBe(0); expect(en.text).toContain('Examination of'); expect(en.text.replace(/شركة اختبار الموقف/g, '')).not.toMatch(/[\u0600-\u06FF]/);
  expect(await page.evaluate(() => document.querySelector('#rpPreview .tpf-p').getBoundingClientRect().width <= innerWidth)).toBe(true);
  await page.evaluate(() => setRepLang('ar'));
  expect(errors).toEqual([]);
});

test('متابعة الساب: مواعيد التسليم والقفل، والتحويل، ورد الموظف، وخصم عدم المتابعة في المرتب', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-02T12:30:00Z'));      // السبت ٢:٣٠ العصر بتوقيت القاهرة: بعد الميعاد (١ الضهر) وقبل القفل (٦)
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('sap-check'));
  await expect(page.locator('#mainContent')).toContainText('مفيش ممولين مستمرين');      // التحميل الأولاني خلص، وبعده نحط بيانات الاختبار
  const r = await page.evaluate(() => {
    const day = cairoToday();
    sapReady = true; sapChecks = [day]; sapDay = day; sapAllMe = true; sapMoves = []; sapTab = 'task';
    sapItems = [{ check_date: day, file_id: 'F2', result: 'none', docs: [], done_by: 'x', done_at: new Date().toISOString() }];
    sapFiles = [{ id: 'F1', name: 'ممول 1', accountant: 'محاسب تجريبي' }, { id: 'F2', name: 'ممول 2', accountant: 'محاسب تجريبي' }];
    drawSap();
    return [day, sapDl(day), sapDl('2027-01-05'), sapDl('2026-12-26'), sapLate(day), sapClosed(day), sapOpenNow(sapFiles[0], day)];
  });
  expect(r).toEqual(['2027-01-02', '13:00', '16:00', '19:00', true, false, true]);      // المدير العام يقدر يصحّح في أي وقت
  await page.getByRole('button', { name: /حوّل$/ }).click();
  await expect(page.locator('#sapMv .sap-mv-f')).toHaveCount(1);      // اللي اتعلّم عليه مابيتحوّلش
  await page.locator('#sapMvTo').selectOption('u-w1');
  await page.locator('#sapMv').getByRole('button', { name: 'تحويل' }).click();
  expect(await page.evaluate(() => (window.__rpc || []).filter(x => x[0] === 'sap_move').map(x => x[1]))).toEqual([{ p_day: '2027-01-02', p_files: ['F1'], p_to: 'u-w1' }]);
  // كشف المرتبات: الخصم بيظهر كسطر لوحده، والقيمة يوم ونص
  const pay = await page.evaluate(() => {
    const r = { base: 3000, allowances: 0, bonus: 0, penalty_deduction: 150, other_deductions: 150, absence_deduction: 0, net: 2850, late_deduction: 0, leave_deduction: 0, sus_deduction: 0, leave_days: 0, absence_days: 0 };
    const x = { ev: [{ d: '2027-01-02', g: 'sap', k: 'sap', s: 'ok', x: 1.5, n: 2, m: 3, amt: 150 }], tot: {}, days: [], bon: [] };
    const box = document.createElement('div'); box.innerHTML = payLines(r, x, true);
    return [payPen(1.5), payEvT(x.ev[0]), box.innerText.includes('خصم عدم متابعة الساب'), box.innerText.includes('جزاء الغياب')];
  });
  expect(pay).toEqual(['يوم ونص', 'عدم متابعة منظومة الساب (3 ممول بعد الميعاد)', true, false]);
  expect(errors).toEqual([]);
});

test('متابعة الساب: بعد الميعاد المحاسب مايعلّمش إلا لو اتحوّلتله، ويكتب رده على الخصم', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-02T12:30:00Z'));
  const errors = await openApp(page, 'worker');
  const r = await page.evaluate(() => {
    const day = cairoToday(), box = document.createElement('div'); document.getElementById('mainContent').innerHTML = ''; document.getElementById('mainContent').appendChild(box);
    sapEl = box; sapReady = true; sapChecks = [day]; sapDay = day; sapAllMe = false; sapTab = 'task'; sapItems = [];
    sapFiles = [{ id: 'F1', name: 'ممول 1', accountant: 'محاسب تجريبي' }, { id: 'F9', name: 'ممول محوّل', accountant: 'محاسب تاني', mvOnly: true, mvDays: [day] }];
    sapMoves = [{ check_date: day, file_id: 'F9', to_user: 'u-w1', to_name: 'محاسب تجريبي', from_name: 'محاسب تاني' }];
    sapPens = [{ d: day, n: 1, x: 1, s: 'wait', m: 1, reply: null }];
    drawSap();
    return [sapOpenNow(sapFiles[0], day), sapOpenNow(sapFiles[1], day), sapOpenNow(sapFiles[1], '2027-01-05'), box.innerText.includes('🔒 لسه'), box.innerText.includes('اتحوّلت لك بعد الميعاد'), sapBanner().includes('اكتب ردك')];
  });
  expect(r).toEqual([false, true, false, true, true, true]);
  await page.locator('#sapRp0').fill('كنت في مأمورية');
  await page.getByRole('button', { name: 'إرسال الرد' }).click();
  expect(await page.evaluate(() => (window.__rpc || []).filter(x => x[0] === 'sap_reply').map(x => x[1]))).toEqual([{ p_day: '2027-01-02', p_text: 'كنت في مأمورية' }]);
  expect(errors).toEqual([]);
});

test('متابعة الساب: المدير العام يفتح المتابعة بعد الميعاد، والموظف يعلّم لحد ميعاد القفل الجديد', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-02T17:30:00Z'));      // السبت ٧:٣٠ مساءً: بعد القفل
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('sap-check'));
  await expect(page.locator('#mainContent')).toContainText('مفيش ممولين مستمرين');
  await page.evaluate(() => {
    const day = cairoToday(); sapReady = true; sapChecks = [day]; sapDay = day; sapAllMe = true; sapTab = 'task'; sapItems = []; sapLoad = async () => {};
    sapFiles = [{ id: 'F1', name: 'ممول 1', accountant: 'محاسب تجريبي' }]; drawSap();
  });
  await page.getByRole('button', { name: 'افتح المتابعة' }).click();
  await expect(page.locator('#sapRoTo')).toContainText('محاسب تجريبي (فاضل 1)');
  await page.locator('#sapRoTo').selectOption('u-w1'); await page.locator('#sapRoD').fill('2027-01-03'); await page.locator('#sapRoT').fill('14:00');
  await page.locator('#sapRo').getByRole('button', { name: 'افتح' }).click();
  const rpc = n => page.evaluate(n => (window.__rpc || []).filter(x => x[0] === n).map(x => x[1]), n);
  expect(await rpc('sap_reopen')).toEqual([{ p_day: '2027-01-02', p_user: 'u-w1', p_until: '2027-01-03T12:00:00.000Z' }]);
  await page.evaluate(() => { sapReops = [{ check_date: '2027-01-02', user_id: 'u-w1', until: '2027-01-03T12:00:00Z' }]; drawSap(); });
  await expect(page.locator('#sapBody')).toContainText('المتابعة مفتوحة بعد الميعاد');
  await page.getByRole('button', { name: 'اقفلها دلوقتي' }).click();
  expect(await rpc('sap_reopen_end')).toEqual([{ p_day: '2027-01-02', p_user: 'u-w1' }]);
  expect(errors).toEqual([]);
});

test('متابعة الساب: الموظف بعد إعادة الفتح', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-06T08:30:00Z'));      // الأربع: يوم السبت والتلات اتقفلوا
  const errors = await openApp(page, 'worker');
  const r = await page.evaluate(() => {
    const day = '2027-01-02', F = { id: 'F1', name: 'ممول 1', accountant: 'محاسب تجريبي' }, other = { id: 'F2', name: 'ممول 2', accountant: 'محاسب تجريبي' };
    sapReady = true; sapChecks = ['2027-01-05', day]; sapItems = []; sapFiles = [F, other]; sapPens = [];
    sapMoves = [{ check_date: day, file_id: 'F2', to_user: 'x', to_name: 'زميل' }];
    const st = list => { sapReops = list; return [sapOpenNow(F, day), sapOpenNow(other, day), sapOpenNow(F, '2027-01-05'), sapOldBanner().includes('فتحها تاني')]; }, o = (user_id, until) => [{ check_date: day, user_id, until }];
    return [st([]), st(o('*', '2027-01-06T10:00:00Z')), st(o('u-w1', '2027-01-06T10:00:00Z')), st(o('x', '2027-01-06T10:00:00Z')), st(o('*', '2027-01-06T08:00:00Z'))];
  });
  const shut = [false, false, false, false], open = [true, false, false, true];      // المتحوّل لزميل بيفضل عند الزميل، والأيام التانية مقفولة
  expect(r).toEqual([shut, open, open, shut, shut]);
  expect(errors).toEqual([]);
});

test('مواعيد الاستكمال: الموظف في الميعاد بس، والمدير يغيّر الميعاد ويفتحله ساعة', async ({ page }) => {
  const seed = (from, to, always = '') => page.addInitScript(([w]) => { localStorage.setItem('__mock_card', '{"activity":"تجارة"}'); if (!localStorage.getItem('__mock_win')) localStorage.setItem('__mock_win', w); }, [JSON.stringify({ from, to, always, open: {} })]);
  await page.clock.setFixedTime(new Date('2027-01-03T11:20:00Z'));      // الأحد 1:20 الضهر بتوقيت القاهرة
  await seed('15:00', '16:00');
  const errors = await openApp(page, 'worker'), go = async t => { await page.clock.setFixedTime(new Date(t)); await page.evaluate(() => navigateTo('taxpayer-card')); };
  await go('2027-01-03T11:20:00Z');
  await expect(page.locator('.cw-b')).toContainText('بيفتح النهارده من 3:00 م لحد 4:00 م');
  await expect(page.locator('.tcd-sheet .miss[data-f]').first()).toHaveText('ناقص');
  expect(await page.evaluate(() => { tcdForm('1'); exForm('1'); return document.querySelectorAll('#tcdForm, #exForm').length; })).toBe(0);
  await go('2027-01-03T13:25:00Z');
  await expect(page.locator('.cw-b.on')).toContainText('باقي 35 دقيقة');
  await expect(page.locator('.tcd-sheet .miss[data-f]').first()).toHaveText('استكمال');
  expect(await page.evaluate(() => { tcdForm('1'); const n = document.querySelectorAll('#tcdForm').length; document.getElementById('tcdForm').remove(); return n; })).toBe(1);
  await go('2027-01-03T14:00:00Z'); await expect(page.locator('.cw-b')).toContainText('ميعاد النهارده خلص');
  await go('2027-01-08T13:25:00Z'); await expect(page.locator('.cw-b')).toContainText('الجمعة');
  // مسؤول الأرشيف: دايمًا، ومن غير شريط
  await page.evaluate(() => { cw.always = 'u-w1'; navigateTo('taxpayer-card'); }); await expect(page.locator('.tcd-sheet')).toBeVisible(); await expect(page.locator('.cw-b')).toHaveCount(0);
  // المدير العام
  await page.evaluate(() => { localStorage.setItem('haa_session_v3', JSON.stringify({ id: 'u-gm', token: 'test' })); });
  await page.addInitScript(() => { localStorage.setItem('haa_session_v3', JSON.stringify({ id: 'u-gm', token: 'test' })); localStorage.setItem('__mock_role', 'gm'); });
  await page.clock.setFixedTime(new Date('2027-01-03T11:20:00Z')); await page.reload(); await expect(page.locator('#appShell')).toHaveClass(/active/);
  await page.evaluate(() => { tcdMode = 'fill'; navigateTo('taxpayer-card'); });
  await page.getByRole('button', { name: 'افتحله ساعة' }).click();
  await expect(page.locator('.cw-p')).toContainText('فتحتله لحد 2:20 م');
  await page.locator('#cwFrom').fill('11:00'); await page.locator('#cwTo').fill('12:00'); await page.getByRole('button', { name: 'حفظ الميعاد' }).click();
  await expect(page.locator('.cw-p')).toContainText('11:00 ص لحد 12:00 م');
  expect(errors).toEqual([]);
});

test('كل موظف بممولينه: مهمة عند ممول زميله مابتفتحش بيانات الممول، ومسؤول الأرشيف بيشوف الكل', async ({ page }) => {
  const errors = await openApp(page, 'worker');
  const r = await page.evaluate(() => {
    const mk = (id, n) => ({ id, name: n }); tpClients = [mk('1', 'بتاعي'), mk('2', 'بتاع زميلي')]; billingClients = tpClients; currentUser.acts = { 'all-clients': 'v', reports: 'v' };
    tpfFiles = [{ id: 'A', client_id: '1', accountant: currentUser.name }, { id: 'B', client_id: '2', accountant: 'زميل' }];
    tasks = ['بتاعي', 'بتاع زميلي'].map((c, i) => ({ id: 'x' + i, client: c, assignee: currentUser.name, status: 'جديد' }));
    const see = () => [rxRel().map(c => c.id).join(), tpMine().map(c => c.id).join(), myBC().map(c => c.id).join(), tpTasks().length];
    const a = see(); resp = { ready: true, roles: [{ id: '*', role: 'edata', user: String(currentUser.id) }], people: [], pw: 0 }; return [a, see()];
  });
  expect(r).toEqual([['1', '1', '1', 2], ['1,2', '1,2', '1,2', 2]]);
  expect(errors).toEqual([]);
});

test('الرسائل: التنبيه بيفضل، والصوت مرة واحدة لكل رسالة، وإشعار الجهاز والبرنامج مش قدامه', async ({ page }) => {
  await page.addInitScript(() => {
    window.__n = []; window.Notification = function (t, o) { window.__n.push([t, o.body]); this.close = () => {}; }; window.Notification.permission = 'granted';
    document.hasFocus = () => !window.__away;
  });
  const errors = await openApp(page, 'worker');
  await expect(page.locator('#msPop')).toContainText('وصلت لفين؟');          // وصلته وهو مش موجود
  await expect(page.locator('#msPop')).toHaveClass(/min/, { timeout: 15000 });     // بيصغر ومايغطيش الصفحة، بس بيفضل موجود
  await expect(page.locator('#msPop')).toContainText('رسالة جديدة من المدير العام');
  await page.locator('#msPop [data-x]').click();
  await expect(page.locator('#msPop')).toHaveCount(0);
  await page.waitForFunction(() => msCtx && msCtx.state === 'running');
  await page.evaluate(() => {
    window.__tones = 0; const was = msTone; msTone = c => { window.__tones++; was(c); }; window.__away = true;
    window.__msgs.push({ id: 60, from: 'u-gm', to: 'u-w1', body: 'رسالة وهو بعيد', task: null, file: null, at: new Date().toISOString(), read: 0 });
    return msPoll().then(msPoll);
  });
  await expect(page.locator('#msPop')).toContainText('2 رسايل جديدة');
  expect(await page.evaluate(() => [window.__tones, window.__n])).toEqual([1, [['رسالة من المدير العام', 'رسالة وهو بعيد']]]);
  await page.evaluate(() => { localStorage.setItem('ms_mute', '1'); window.__away = false; window.__msgs.push({ id: 61, from: 'u-gm', to: 'u-w1', body: 'من غير صوت', task: null, file: null, at: new Date().toISOString(), read: 0 }); return msPoll(); });
  await expect(page.locator('#msPop')).toContainText('من غير صوت');
  expect(await page.evaluate(() => [window.__tones, window.__n.length])).toEqual([1, 1]);
  await page.locator('#msPop [data-open]').click();
  await expect(page.locator('#msBody')).toContainText('من غير صوت');
  await expect(page.locator('#msPop')).toHaveCount(0);
  await expect(page.locator('#msTools')).toContainText('الصوت مقفول');
  expect(errors).toEqual([]);
});

/* ── تقرير الساعات: أثر الشغل والوقت المهدر ── */
const WD = '2026-12-22', wAt = t => `${WD}T${t}:00+02:00`;      // يوم تلات، دوام من 10 لـ 6
const hoursSet = (page, trail) => page.addInitScript(([d, tr, n]) => {
  localStorage.setItem('__mock_tables', JSON.stringify({ notifications: n,
    hr_attendance_log: [{ id: 'A1', employee_id: 'u-w1', work_date: d, status: 'present', check_in: '10:00', check_out: '18:00' }],
    daily_work_logs: [{ id: 'D1', employee_id: 'u-w1', employee_name: 'محاسب تجريبي', work_date: d, work_type: 'اتصالات', time_from: '13:00', time_to: '14:00', minutes: 60 }] }));
  localStorage.setItem('__mock_hw', JSON.stringify({ mode: 'office', from: '2026-01-01', day: '2026-12-27', window: 10, a: 600, b: 660, sec: 620 * 60, open: false, next: 650, required: true, logged: false }));
  if (tr) localStorage.setItem('__mock_trail', JSON.stringify(tr));
}, [WD, trail, [
  { id: 'N1', action_type: 'user', title: 'تعديل بيانات ممول', details: 'ممول تجريبي — الخانات: النشاط', actor_id: 'u-w1', actor_name: 'محاسب تجريبي', created_at: wAt('11:10') },
  { id: 'N2', action_type: 'add', title: 'مهام دورية جديدة', details: 'نزلت 3 مهمة', actor_id: 'u-w1', actor_name: 'محاسب تجريبي', created_at: wAt('15:30') },
  { id: 'N3', action_type: 'edit', title: 'تعديل إجراء', details: 'x', actor_id: 'u-w1', actor_name: 'محاسب تجريبي (بواسطة المدير العام)', created_at: wAt('16:30') }]]);
const TRAIL = (from = WD) => ({ from, rows: [
  { u: 'u-w1', at: wAt('10:10'), s: 600, k: 'open', t: 'فتح مهمة', d: '1 — ممول تجريبي | إقرار', id: 't-1' },
  { u: 'u-w1', at: wAt('10:20'), s: 600, k: 'open', t: 'فتح مهمة', d: '1 — ممول تجريبي | إقرار', id: 't-1' },
  { u: 'u-w1', at: wAt('11:20'), s: 0, k: 'save', t: 'متابعة الساب', d: 'أ', id: null }, { u: 'u-w1', at: wAt('11:25'), s: 0, k: 'save', t: 'متابعة الساب', d: 'ب', id: null }] });
const hoursOf = page => page.evaluate(async d => { hrsF = { from: d, to: d, emp: '' }; navigateTo('rep-hours'); await hrsLoad(); const x = hrsDay(users.find(u => u.id === 'u-w1'), d); return { w: x.waste, reg: x.slots.filter(s => s.reg).map(s => s.h / 60), waste: x.slots.map(s => s.waste.reduce((t, y) => t + y[1] - y[0], 0)), texts: x.ev.map(e => e.text) }; }, WD);

test('تقرير الساعات: الوقت المهدر في الساعة واليوم، وأي حفظ بيحسب الساعة', async ({ page }) => {
  await hoursSet(page, TRAIL()); const errors = await openApp(page, 'gm'), x = await hoursOf(page);
  expect(x.w.list).toEqual([[620, 670], [685, 720], [730, 780], [840, 900], [910, 1020], [1030, 1080]]);      // 10:20–11:10، 11:25–1، 2–6 ناقص 10 دقايق الساعة 12 و3 و5
  expect(x.w).toMatchObject({ min: 355, span: 450, hand: 60 });
  expect(x.waste).toEqual([40, 45, 50, 0, 60, 50, 60, 50]);
  expect(x.reg).toEqual([10, 11, 13]);                                  // 10 = 20 دقيقة شغل على مهمة مفتوحة. مش تسجيل: والمهام اللي نزلت لوحدها، وشغل المدير بحساب الموظف
  expect(x.texts).toContain('فتح مهمة: 1 — ممول تجريبي | إقرار (20 د)');
  expect(x.texts).toContain('متابعة الساب: 2 ممولين — أ، ب');
  await expect(page.locator('#mainContent')).toContainText('الوقت المهدر');
  await expect(page.locator('#mainContent')).toContainText('79%');
  expect(await page.evaluate(() => [hrsNoPray(715, 735), hrsNoPray(722, 728), hrsNoPray(600, 660)])).toEqual([[[715, 720], [730, 735]], [], [[600, 660]]]);
  await page.evaluate(t => localStorage.setItem('__mock_trail', t), JSON.stringify({ from: WD, rows: [{ ...TRAIL().rows[0], s: 120 }] }));
  expect((await hoursOf(page)).reg).toEqual([11, 13]);                  // فتح دقيقتين بس مش تسجيل
  expect(errors).toEqual([]);
});
test('تقرير الساعات: من غير ملف SQL أو قبل يوم البداية مفيش وقت مهدر بالغلط', async ({ page }) => {
  await hoursSet(page, null); const errors = await openApp(page, 'gm');
  expect((await hoursOf(page)).w).toBeNull(); await expect(page.locator('#mainContent')).toContainText('work-trail.sql');
  await page.evaluate(t => localStorage.setItem('__mock_trail', t), JSON.stringify(TRAIL('2026-12-23')));
  expect((await hoursOf(page)).w).toBeNull(); await expect(page.locator('#mainContent')).toContainText('بيتحسب من يوم');
  expect(errors).toEqual([]);
});
test('أثر الشغل: فتح المهمة بيتسجل بمدته، والتوقف عن الشغل مش محسوب', async ({ page }) => {
  await page.clock.install(); const errors = await openApp(page, 'worker'), log = () => page.evaluate(() => JSON.parse(localStorage.getItem('__mock_work') || '[]').filter(x => x.p_kind === 'open'));
  await page.evaluate(() => openStagesModal('t-1')); await expect(page.locator('#stagesModal')).toBeVisible();
  await page.clock.runFor(60000); await page.locator('#newStageNotes').fill('x');      // دقيقة شغل، وبعدها ساب الجهاز 20 دقيقة
  await page.clock.runFor(1200000);
  let l = await log(); expect(l.length).toBe(1); expect(l[0]).toMatchObject({ p_title: 'فتح مهمة', p_task: 't-1' });
  expect(l[0].p_secs).toBeGreaterThanOrEqual(59); expect(l[0].p_secs).toBeLessThan(90); expect(l[0].p_ago).toBeGreaterThan(290);
  await page.locator('#newStageNotes').fill('y'); await page.clock.runFor(30000); await page.evaluate(() => closeStagesModal()); await page.clock.runFor(10000);
  l = await log(); expect(l.length).toBe(2); expect(l[1].p_secs).toBeLessThan(45);
  expect(errors).toEqual([]);
});
test('أثر الشغل: المدير العام مش بيتسجل عليه حاجة', async ({ page }) => {
  await openApp(page, 'gm'); await page.evaluate(async () => { openStagesModal('t-1'); await logWork('x', 'y'); wtNow && (wtNow.start -= 60000); closeStagesModal(); wtTick(); });
  expect(await page.evaluate(() => localStorage.getItem('__mock_work'))).toBeNull();
});
test('أثر الشغل: استكمال البيانات بيتسجل بأسماء الخانات، وبيحسب الساعة في الشريط', async ({ page }) => {
  await jobsSet(page, [{ id: 1, kind: 'client', rec_id: '1', title: 'ممول تجريبي', must: ['activity_start'], opt: ['email'], user_id: 'u-w1', user_name: 'محاسب تجريبي', due: '2027-01-10', note: '', status: 'open' }]);
  await page.addInitScript(() => { const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()); localStorage.setItem('__mock_hw', JSON.stringify({ mode: 'office', from: '2026-01-01', day, window: 10, a: 600, b: 660, sec: 652 * 60, open: true, next: 660, required: true, logged: false })); });
  const errors = await openApp(page, 'worker'); await expect(page.locator('#hwBar')).toContainText('سجّل شغل الساعة');
  await page.evaluate(() => { const j = dqMyJobs()[0]; return dqJobOpen(+j.id); });
  await page.locator('#dqJobM [data-f="activity_start"]').fill('2020-01-01'); await page.locator('#dqJobGo').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('__mock_work') || '[]').find(x => x.p_kind === 'save'))).toMatchObject({ p_title: 'استكمال بيانات' });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('__mock_work')).find(x => x.p_kind === 'save').p_details)).toMatch(/^ممول تجريبي — الخانات: [^،]+$/);
  await expect(page.locator('#hwBar')).toContainText('اتسجّل شغل الساعة'); expect(errors).toEqual([]);
});

test('أرصدة مستحقة على الممولين: من سطر الممول لكشفه وفواتيره وتوريداته ورسومه', async ({ page }) => {
  const day = '2026-11-05', st = (o) => ({ sid: 's' + Math.random(), date: day, action: 'إجراء', ...o });
  await page.addInitScript(t => localStorage.setItem('__mock_tables', JSON.stringify(t)), {
    billing_clients: [{ id: '1', name: 'ممول أول', central_account: 'مركزي', fees: [], active: true }, { id: '2', name: 'ممول ثاني', central_account: 'مركزي', fees: [], active: true }],
    invoices: [{ id: 'I1', invoice_no: 'INV-1', issue_date: '2026-10-01', client_name: 'ممول أول', total: 1000, status: 'issued', items: [] }, { id: 'I2', invoice_no: 'INV-2', issue_date: '2026-11-01', client_name: 'ممول أول', total: 500, status: 'issued', items: [] }, { id: 'I3', invoice_no: 'INV-3', issue_date: '2026-11-01', client_name: 'ممول أول', total: 900, status: 'cancelled', items: [] }],
    cash_receipts: [{ id: 'R1', receipt_no: 'RC-1', receipt_date: '2026-10-20', client_name: 'ممول أول', amount: 1200, mode: 'on_account', method: 'cash' }, { id: 'R2', receipt_no: 'RC-2', receipt_date: '2026-10-21', client_name: 'ممول ثاني', amount: 300, mode: 'on_account', method: 'cash' }],
    tasks: [{ id: 't-1', title: 'تجديد سجل', client: 'ممول أول', assignee: 'محاسب تجريبي', status: 'قيد التنفيذ', category: 'أخرى', stages: [st({ fee_amount: 200, fee_type: 'رسوم سجل' }), st({ expense_amount: 80, expense_type: 'انتقالات' })] }] });
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('accounts-summary'));
  await expect(page.locator('#mainContent h1')).toHaveText('أرصدة مستحقة على الممولين');
  await expect(page.locator('#sectionTabs')).toBeHidden();
  await expect(page.locator('#balList tbody tr')).toHaveCount(2);                 // ممول عليه رصيد + الإجمالي
  await expect(page.locator('#balList tbody tr').first()).toContainText('500');   // 1500 + 200 − 1200
  await page.evaluate(() => { balF.st = 'adv'; drawBalances(); });
  await expect(page.locator('#balList tbody tr').first()).toContainText('ممول ثاني');
  await page.evaluate(() => openStatementFor('c:ممول أول', 'inv'));
  await expect(page.locator('#mainContent h1')).toHaveText('ممول أول');
  await expect(page.locator('#accBody tbody tr')).toHaveCount(4);
  await expect(page.locator('#accBody tbody tr.t')).toContainText('1,500');       // الملغاة مش محسوبة
  await expect(page.locator('#accBody tbody tr.t')).toContainText('300');         // المتبقي بعد التوزيع
  await page.evaluate(() => { accTab = 'rec'; drawStatement(); });
  await expect(page.locator('#accBody')).toContainText('RC-1');
  await expect(page.locator('#accBody')).not.toContainText('RC-2');
  await page.evaluate(() => { accTab = 'fee'; drawStatement(); });
  await expect(page.locator('#accBody')).toContainText('رسوم سجل');
  await expect(page.locator('#accBody')).toContainText('يضاف لحساب الممول');
  await page.evaluate(() => { accTab = 'stmt'; drawStatement(); });
  await page.evaluate(() => document.querySelector('.stm-screen [data-open="i:I1"]').click());
  await expect(page.locator('#invView')).toContainText('1 / 3');                  // التنقل جوه فواتير الممول بس
  await page.evaluate(() => { document.getElementById('invView').remove(); document.querySelector('.stm-screen [data-open="r:R1"]').click(); });
  await expect(page.locator('#rcView')).toContainText('RC-1');
  await page.evaluate(() => { document.getElementById('rcView').remove(); openStatementFor('z:مركزي', 'rec'); });
  await expect(page.locator('#accBody')).toContainText('RC-2');
  expect(errors).toEqual([]);
});

test('الأرصدة: العمر والتجميع بالحساب المركزي ومتابعة التحصيل والواتساب', async ({ page }) => {
  const inv = (id, c, d, n) => ({ id, invoice_no: id, issue_date: d, client_name: c, total: n, status: 'issued', items: [] });
  await page.addInitScript(t => { localStorage.setItem('__mock_tables', JSON.stringify(t)); localStorage.setItem('gmDailyShown:u-gm', new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date())); }, {
    billing_clients: [{ id: '1', name: 'ممول أول', central_account: 'مركزي', active: true, report_whatsapp: '01011111111' }, { id: '2', name: 'ممول ثاني', central_account: 'مركزي', active: true }, { id: '3', name: 'ممول ثالث', central_account: '', active: true }],
    invoices: [inv('A1', 'ممول أول', '2025-01-01', 1000), inv('A2', 'ممول أول', '2025-06-01', 500), inv('C1', 'ممول ثالث', '2025-03-01', 5000)],
    cash_receipts: [{ id: 'R1', receipt_no: 'RC-1', receipt_date: '2025-02-01', client_name: 'ممول أول', client_id: '1', amount: 1000, mode: 'on_account' }, { id: 'R2', receipt_no: 'RC-2', receipt_date: '2025-02-01', client_name: 'ممول ثاني', client_id: '2', amount: 300, mode: 'on_account' }],
    collection_notes: [{ id: 'N1', client_id: '3', client_name: 'ممول ثالث', note_date: '2025-04-01', note: 'كلمناه', promise_date: '2025-04-10', promise_amount: 2000 }, { id: 'N2', client_id: '1', client_name: 'ممول أول', note_date: '2025-01-15', note: '', promise_date: '2025-02-10', promise_amount: 1000 }] });
  const errors = await openApp(page, 'gm');
  await expect(page.locator('#gmAlerts')).toContainText('وعود سداد فات ميعادها: 1');       // ممول أول ورّد المبلغ الموعود
  await page.evaluate(() => navigateTo('accounts-summary'));
  const rows = page.locator('#balList tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('ممول ثالث');                                      // الأقدم أولًا: 03/2025 قبل 06/2025
  await expect(rows.nth(1)).toContainText('من 01/06/2025');                                  // فاتورة يناير اتسددت بالكامل
  await expect(rows.nth(0)).toContainText('فات ميعاد السداد');
  await expect(rows.nth(1)).toContainText('وعد واتسدد');
  await page.locator('#balGrp').click();
  const grp = rows.filter({ hasText: 'حساب مركزي' });
  await expect(grp).toContainText('200');                                                    // 500 − 300 دائن
  await grp.locator('button[aria-expanded]').click();
  await expect(page.locator('#balList tr.kid')).toHaveCount(2);
  await page.evaluate(() => ctGo());
  await expect(rows).toHaveCount(2);
  await page.evaluate(() => openCollect('3'));
  await expect(page.locator('#ctBox')).toContainText('كلمناه');
  await page.locator('#ctSave').click();                                                     // من غير كلام ولا ميعاد: مابيتحفظش
  await expect(page.locator('#ctSave')).toBeEnabled();
  await page.evaluate(() => { document.getElementById('ctBox').remove(); downloadPdf = async () => ({ blob: new Blob(['%PDF-1.4']), name: 'r.pdf' }); rsUpload = async () => 'https://x.test/?r=abc'; return balWa('c:ممول أول'); });
  await expect(page.locator('#rpxClient')).toHaveValue('ممول أول');
  await expect(page.locator('#rpxPhone')).toHaveValue('01011111111');
  await expect(page.locator('#rpxWa')).toBeEnabled();
  await page.evaluate(() => { document.getElementById('rpExport').remove(); ctReady = false; drawAccountsSummary(); });
  await expect(page.locator('#mainContent')).toContainText('collection.sql');
  expect(errors).toEqual([]);
});

const FIN = role => ({ rows: [{ id: '1', role, own: 'محاسب تجريبي', rev: 'مراجع مالي', plan: ['vat_return'] }], clients: [{ id: '1', name: 'ممول أول', central_account: '', active: true, report_whatsapp: '01011111111' }],
  invoices: [{ id: 'I1', invoice_no: 'INV-1', issue_date: '2026-10-01', client_name: 'ممول أول', total: 1000, status: 'issued', items: [{ code: 'x', description: 'أتعاب', amount: 1000 }] }],
  receipts: [{ id: 'R1', receipt_no: 'RC-1', receipt_date: '2026-10-20', client_name: 'ممول أول', client_id: '1', amount: 300, mode: 'on_account', method: 'cash' }],
  claims: [{ id: 'c1', claim_no: 'CLM-1', task_id: 't-5', client_id: '1', client_name: 'ممول أول', task_title: 'تعديل سجل', status: 'open', needs_confirm: true, confirmed_at: null, fin_step: 'rev', total: 100, claim_date: '2026-12-01', items: [{ code: 'fee', description: 'أتعاب', amount: 100 }], created_by: 'محاسب تجريبي', created_at: '2026-12-01' },
    { id: 'c2', claim_no: 'CLM-2', task_id: 't-6', client_id: '1', client_name: 'ممول أول', task_title: 'تجديد', status: 'open', needs_confirm: true, confirmed_at: '2026-12-02', fin_step: 'gm', total: 200, claim_date: '2026-12-01', items: [{ code: 'fee', description: 'أتعاب', amount: 200 }], created_by: 'محاسب تجريبي', created_at: '2026-12-01' }],
  notes: [{ id: 'n1', client_id: '1', note_date: '2026-10-25', note: 'كلمناه', promise_date: '2026-11-01', promise_amount: 500, created_by: 'المدير العام' }],
  tasks: [{ id: 't-7', title: 'استخراج شهادة', client: 'ممول أول', status: 'مكتمل', category: 'أخرى', completed_date: '2026-12-01', stages: [{ date: '2026-11-01', fee_amount: 50, fee_type: 'رسم' }] }, { id: 't-8', title: 'تقديم إقرار القيمة المضافة', client: 'ممول أول', status: 'مكتمل', category: 'ضرائب', stages: [] }] });
const finOpen = (page, S, role = 'worker') => page.addInitScript(x => { if (!localStorage.getItem('__mock_fin')) localStorage.setItem('__mock_fin', JSON.stringify(x)); }, S).then(() => openApp(page, role));
const finSent = page => page.evaluate(() => JSON.parse(localStorage.getItem('__mock_fin')).sent);

test('المسؤول المالي: حسابات ممولينه والمطالبة والمتابعة، من غير ما بيانات المدير العام تتفتح', async ({ page }) => {
  const errors = await finOpen(page, { data: FIN('own') });
  await expect(page.locator('#sidebarNav')).toContainText('الإدارة المالية');
  await page.evaluate(() => navigateTo('fo-bal'));
  await expect(page.locator('#foBal tbody tr')).toContainText('750');                         // 1000 + 50 − 300
  await expect(page.locator('#foBal tbody tr')).toContainText('فات ميعاد السداد');
  await page.evaluate(() => foOpenStmt('1', 'stmt')); await expect(page.locator('.stm-screen')).toContainText('INV-1');
  await page.evaluate(() => document.querySelector('.stm-screen [data-open="i:I1"]').click()); await expect(page.locator('#invView')).toContainText('أتعاب');
  await page.evaluate(() => { document.getElementById('invView').remove(); navigateTo('fo-docs'); foDoc.tab = 'rec'; foDraw(); }); await expect(page.locator('#mainContent')).toContainText('RC-1');
  await expect(page.locator('#mainContent').getByRole('button', { name: 'تعديل' })).toHaveCount(0);
  // المشترك بيرجع زي ما كان، وصفحات المدير العام بتفضل مقفولة
  expect(await page.evaluate(() => [invoicesList.length, cashReceipts.length, claimsList.length, can('revenue'), ...['invoices', 'claims', 'accounts-summary', 'client-statement', 'resp-fin', 'revenue-plan'].map(routeAllowed)])).toEqual([0, 0, 0, ...Array(7).fill(false)]);
  await page.evaluate(() => navigateTo('fo-claims'));
  await expect(page.locator('#mainContent')).toContainText('مستنية مطالبة (1)');              // إقرار القيمة المضافة في خطة الإيراد
  await page.getByRole('button', { name: 'إنشاء مطالبة' }).click();
  await page.locator('#foSave').click(); await expect(page.locator('#toast')).toContainText('كل بند لازم له بيان ومبلغ');
  await page.locator('#invItems input[type=number]').fill('400'); await page.locator('#foSave').click();
  await expect(page.locator('#mainContent')).toContainText('CLM-9'); await expect(page.locator('#mainContent')).toContainText('عند المراجع المالي');
  page.removeAllListeners('dialog'); page.on('dialog', d => d.accept());
  await page.getByRole('button', { name: 'إصدار الفاتورة' }).click(); await expect(page.locator('#mainContent')).toContainText('مسودة الفاتورة بانتظار تأكيد المدير العام');
  await page.evaluate(() => { navigateTo('fo-bal'); foCollect('1'); });
  await expect(page.locator('#ctBox').getByRole('button', { name: 'حذف' })).toHaveCount(0);     // متابعة كتبها غيره
  await page.locator('#ctNote').fill('هيدفع قريب'); await page.locator('#ctSave').click();
  await expect(page.locator('#ctBox')).toContainText('هيدفع قريب');
  expect((await finSent(page)).map(x => x[0])).toEqual(['fin_claim_save', 'fin_claim_act', 'fin_note_save']);
  expect(errors).toEqual([]);
});

test('المراجع المالي: يوافق أو يرجّع بملاحظة، ومابيعملش مطالبة', async ({ page }) => {
  const errors = await finOpen(page, { data: FIN('rev') });
  await page.evaluate(() => navigateTo('fo-claims'));
  await expect(page.getByRole('button', { name: 'إنشاء مطالبة' })).toHaveCount(0); await expect(page.getByRole('button', { name: 'إصدار الفاتورة' })).toHaveCount(0);
  await page.getByRole('button', { name: 'مراجعة', exact: true }).click(); await expect(page.locator('#claimView')).toContainText('750');
  await page.locator('#claimView').getByRole('button', { name: /رجّعها/ }).click(); await page.locator('#cbGo').click(); await expect(page.locator('#toast')).toContainText('اكتب الملاحظة');
  await page.locator('#cbNote').fill('راجع المبلغ'); await page.locator('#cbGo').click();
  await expect(page.locator('#mainContent')).toContainText('راجع المبلغ');
  await page.evaluate(() => foCollect('1')); await expect(page.locator('#ctSave')).toHaveCount(0);
  expect((await finSent(page))[0][1]).toEqual({ p_id: 'c1', p_act: 'back', p_note: 'راجع المبلغ' }); expect(errors).toEqual([]);
});

test('المدير العام: تحديد المسؤول والمراجع المالي، وتأكيد مطالباتهم', async ({ page }) => {
  const S = FIN('own'); S.claims[0].fin_step = 'gm'; S.claims.push({ ...S.claims[0], id: 'c3', claim_no: 'CLM-3', task_id: 't-9', fin_step: 'rev' });
  await page.addInitScript(t => localStorage.setItem('__mock_tables', JSON.stringify(t)), { claims: S.claims, app_users: [{ id: 'u-gm', name: 'المدير العام', role: 'admin', is_gm: true, status: 'approved' }, { id: 'u-w1', name: 'محاسب تجريبي', role: 'worker', status: 'approved' }, { id: 'u-w2', name: 'مراجع مالي', role: 'worker', status: 'approved' }] });
  const errors = await finOpen(page, { data: S, resp: [] }, 'gm');
  await expect(page.locator('#gmAlerts')).toContainText('مطالبات بانتظار تأكيدك: 1');          // اللي عند المراجع مش محسوبة
  await page.evaluate(() => navigateTo('resp-fin'));
  await expect(page.getByLabel('مراجع الإدارة المالية — ممول تجريبي')).toBeDisabled();
  await page.getByLabel('مسؤول الإدارة المالية — ممول تجريبي').selectOption('u-w1');
  await page.getByLabel('مراجع الإدارة المالية — ممول تجريبي').selectOption('u-w1'); await page.locator('#frSave').click();
  await expect(page.locator('#toast')).toContainText('لازم يكون شخص تاني'); expect(await finSent(page)).toBeUndefined();
  await page.getByLabel('تحديد ممول تجريبي').check(); await page.locator('#frBO').selectOption('u-w1'); await page.locator('#frBR').selectOption('u-w2'); await page.getByRole('button', { name: 'طبّق على المتحدد' }).click();
  await page.locator('#frSave').click(); await expect.poll(() => finSent(page)).toEqual([['fin_resp_save', { p: [{ id: '1', own: 'u-w1', rev: 'u-w2' }] }]]);
  await page.evaluate(() => navigateTo('claims'));
  await expect(page.locator('#mainContent')).toContainText('عند المراجع المالي'); await expect(page.getByRole('button', { name: '✓ تأكيد' })).toHaveCount(1);
  await page.evaluate(() => openClaimView('c1')); await expect(page.locator('#claimView .fo-s')).toContainText('مستنية التأكيد');
  await page.locator('#claimView').getByRole('button', { name: /رجّعها/ }).click(); await page.locator('#cbNote').fill('زوّد بند'); await page.locator('#cbGo').click();
  await expect.poll(async () => (await finSent(page)).at(-1)).toEqual(['fin_claim_act', { p_id: 'c1', p_act: 'back', p_note: 'زوّد بند' }]); expect(errors).toEqual([]);
});

test('دليل الإجراءات: المستندات إلزامي وتكميلي', async ({ page }) => {
  await page.addInitScript(t => { localStorage.setItem('__mock_tables', JSON.stringify(t)); }, {
    procedure_guides: [{ title: 'إقرار', category: 'ضرائب', kind: 'both', docs: ['كشف المبيعات', 'كشف البنك (تكميلي)', 'صورة البطاقة'], steps: ['مراجعة'], closing: [] }],
    tasks: [{ id: 'g1', title: 'إقرار', name: 'إقرار', client: 'ممول تجريبي', assignee: 'محاسب تجريبي', reviewer: 'المدير العام', status: 'قيد التنفيذ', category: 'ضرائب', stages: [],
      guide: { docs: [{ t: 'كشف المبيعات', d: true }, { t: 'كشف البنك', d: true }, { t: 'صورة البطاقة', d: false }, { t: 'مستند خاص', d: false, x: true, o: true }], steps: [{ t: 'مراجعة', d: false }], closing: [], note: '' } }] });
  const errors = await openApp(page, 'gm');
  await page.evaluate(async () => { await fetchGuides(); const from = db.from.bind(db); window.__up = []; db.from = n => { const b = from(n); return n !== 'procedure_guides' ? b : new Proxy(b, { get: (o, k) => k === 'upsert' ? row => { window.__up.push(row); return Promise.resolve({ error: null }); } : o[k] }); }; });
  // المهمة: التصنيف جاي من الدليل حتى لو نسختها قديمة، والمضاف ليها بيفضل بتصنيفه، والعلامة بتتحفظ على البند الصح
  await page.evaluate(() => { document.getElementById('rpPreview')?.remove(); openGuide('g1'); });
  await expect(page.locator('#guideForm h3')).toContainText(['المستندات الإلزامية (1/2)', 'المستندات التكميلية (1/2)', 'خطوات التنفيذ']);
  await page.getByLabel('مستند خاص').check();
  expect(await page.evaluate(() => readGuideChecks(tasks.find(t => t.id === 'g1')).docs)).toEqual([{ t: 'كشف المبيعات', d: true }, { t: 'كشف البنك', d: true, o: true }, { t: 'صورة البطاقة', d: false }, { t: 'مستند خاص', d: true, x: true, o: true }]);
  // المحرر: الاسم من غير العلامة، والترتيب بيشيل النوع معاه، والحفظ بيكتب التكميلي
  await page.evaluate(() => { document.getElementById('guideForm').remove(); openGuideEditor('إقرار', 'ضرائب'); });
  await expect(page.locator('#guideEdit [data-ge="docs"]').nth(1)).toHaveValue('كشف البنك');
  await page.getByLabel('نوع المستند 3').selectOption('1'); await page.evaluate(() => geMove('docs', 1, -1));
  await expect(page.getByLabel('نوع المستند 1')).toHaveValue('1'); await expect(page.getByLabel('نوع المستند 2')).toHaveValue('');
  await page.locator('#geSave').click();
  await expect.poll(() => page.evaluate(() => (window.__up[0] || {}).docs)).toEqual(['كشف البنك (تكميلي)', 'كشف المبيعات', 'صورة البطاقة (تكميلي)']);
  // تغيير نوع الدليل من الجدول ما بيضيعش التصنيف
  await page.evaluate(() => { guideNames = ['إقرار']; return setGuideKind(0, 'both', 'ضرائب'); });
  expect(await page.evaluate(() => window.__up[1].docs)).toEqual(['كشف المبيعات', 'كشف البنك (تكميلي)', 'صورة البطاقة']);
  // قايمة تجهيز الفحص وملف الطباعة بيقروا نفس التصنيف
  expect(await page.evaluate(() => ecPrepDocs('إقرار', '', [{ t: 'كشف البنك', d: true }]).map(x => [x.t, !!x.d, !!x.o]))).toEqual([['كشف المبيعات', false, false], ['كشف البنك', true, true], ['صورة البطاقة', false, false]]);
  expect(await page.evaluate(() => guideBlock('إقرار', guides['إقرار'], false))).toMatch(/المستندات الإلزامية.*كشف المبيعات.*المستندات التكميلية.*كشف البنك/s);
  expect(errors).toEqual([]);
});

/* ── قفل البرنامج بالبصمة ── */
const lkGo = async (page, role = 'gm', fp = true) => {
  if (fp) {
    const c = await page.context().newCDPSession(page); await c.send('WebAuthn.enable');
    await c.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasUserVerification: true, isUserVerified: true, hasResidentKey: true, automaticPresenceSimulation: true } });
  }
  await page.clock.install({ time: new Date('2026-12-28T10:00:00Z') });
  const errors = await openApp(page, role);
  await page.goto('http://localhost:4173/index.html'); await expect(page.locator('#appShell')).toHaveClass(/active/);   // البصمة محتاجة اسم موقع مش رقم
  await page.waitForFunction(() => document.querySelector('#mainContent').children.length > 0);
  return errors;
};
const locked = page => expect(page.locator('#lockPage'));

test('القفل بالبصمة: دقيقتين من غير استخدام، تنبيه، والفتح بالبصمة بيرجّع نفس الشغل', async ({ page }) => {
  const errors = await lkGo(page);
  await page.evaluate(() => navigateTo('settings'));
  await page.getByRole('button', { name: 'سجّل البصمة' }).click(); await expect(page.locator('#lkPanel')).toContainText('متسجّلة من');
  await page.locator('#newPass').fill('نص لسه ماتحفظش');
  await page.clock.runFor(95000); await expect(page.locator('#lkWarn')).toContainText('هيقفل بعد');
  await page.mouse.move(300, 300); await page.mouse.move(320, 320); await expect(page.locator('#lkWarn')).toHaveCount(0);
  await page.clock.runFor(110000); await locked(page).toBeHidden();
  await page.clock.runFor(15000); await locked(page).toBeVisible();
  await expect(page.locator('#newPass')).toBeHidden(); await expect(page.locator('#lkWhy')).toContainText('دقيقتين');
  await page.reload(); await locked(page).toBeVisible(); await expect(page.locator('#sidebarNav')).toBeHidden();      // التحديث مابيفتحش
  await page.getByRole('button', { name: 'افتح بالبصمة' }).click(); await locked(page).toBeHidden();
  await page.evaluate(() => navigateTo('settings')); await page.locator('#newPass').fill('باقي');
  await page.evaluate(() => lkLock('me')); await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'افتح بالبصمة' }).click(); await locked(page).toBeHidden(); await expect(page.locator('#newPass')).toHaveValue('باقي');
  expect(errors).toEqual([]);
});

test('القفل بالبصمة: كلمة المرور بديل، والغلط مابيفتحش', async ({ page }) => {
  const errors = await lkGo(page, 'gm', false);
  await page.clock.runFor(125000); await locked(page).toBeVisible();
  await page.locator('#lkPass').fill('wrong'); await page.locator('#lkPassBtn').click();
  await expect(page.locator('#lkMsg')).toContainText('غير صحيحة'); await locked(page).toBeVisible();
  await page.locator('#lkPass').fill('right-pass'); await page.locator('#lkPassBtn').click(); await locked(page).toBeHidden();
  expect(errors).toEqual([]);
});

test('القفل بالبصمة: في برنامج تاني بيستنى ٣٠ دقيقة، والسكون بيقفل على طول', async ({ page }) => {
  await lkGo(page, 'gm', false);
  const away = () => page.evaluate(() => { document.hasFocus = () => false; lkMove(); });
  await away(); await page.clock.runFor(20 * 60000); await locked(page).toBeHidden();
  await page.clock.runFor(11 * 60000); await locked(page).toBeVisible();
  await page.evaluate(() => { lkOpen(); }); await away();
  await page.clock.fastForward(5 * 60000); await locked(page).toBeVisible(); await expect(page.locator('#lkWhy')).toContainText('السكون');
});

test('القفل بالبصمة: الموظف مابيقفلش عنده ومش ظاهرله', async ({ page }) => {
  await lkGo(page, 'worker', false);
  await page.clock.runFor(10 * 60000); await locked(page).toBeHidden(); await expect(page.locator('#umLock')).toBeHidden();
  await page.evaluate(() => navigateTo('settings')); await expect(page.locator('#lkPanel')).toHaveCount(0);
});

// حضور وانصراف المكتب من الكمبيوتر بس (sql/punch-pc.sql)
const PHONE = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
async function openPunch(page, row, on = '1', role = 'worker') {
  await page.addInitScript(([row, on]) => {
    const d = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    localStorage.setItem('__mock_pc', on);
    localStorage.setItem('__mock_tables', JSON.stringify({ hr_attendance_log: row ? [{ id: 'a', employee_id: 'u-w1', work_date: d, status: 'present', check_in: '10:00', ...row }] : [] }));
  }, [row, on]);
  const errors = await openApp(page, role);
  await page.evaluate(() => navigateTo('my-attendance'));
  await expect(page.locator('#mainContent')).toContainText('سجل الشهر');
  const n = async t => page.locator('#mainContent').getByRole('button', { name: t }).count();
  const seen = { in: await n('حضور مكتب'), mission: await n('حضور مأمورية'), office: await n('تسجيل حضور المكتب'), out: await n('تسجيل انصراف') };
  expect(errors).toEqual([]);
  return seen;
}
test.describe('حضور المكتب من الموبايل', () => {
  test.use({ userAgent: PHONE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const home = { is_mission: true, mission_entity: 'مأمورية ضرائب' };
  test('قبل الحضور: المأمورية بس', async ({ page }) => {
    expect(await openPunch(page, null)).toEqual({ in: 0, mission: 1, office: 0, out: 0 });
    await expect(page.locator('.pc-note')).toContainText('حضور المكتب من كمبيوتر المكتب بس');
  });
  test('في المأمورية: الانصراف مفتوح ووصول المكتب مقفول', async ({ page }) => { expect(await openPunch(page, home)).toEqual({ in: 0, mission: 0, office: 0, out: 1 }); });
  test('رجع المكتب من المأمورية: الانصراف مقفول', async ({ page }) => { expect(await openPunch(page, { ...home, office_in: '13:00' })).toEqual({ in: 0, mission: 0, office: 0, out: 0 }); });
  test('حضور مكتب: الانصراف مقفول', async ({ page }) => {
    expect(await openPunch(page, {})).toEqual({ in: 0, mission: 0, office: 0, out: 0 });
    await expect(page.locator('.pc-note')).toContainText('انصراف المكتب من كمبيوتر المكتب بس');
  });
  test('القفل مطفي: زي الأول', async ({ page }) => { expect(await openPunch(page, null, '0')).toEqual({ in: 1, mission: 1, office: 0, out: 0 }); });
  test('المدير العام مش متأثر', async ({ page }) => { expect(await openPunch(page, null, '1', 'gm')).toEqual({ in: 1, mission: 1, office: 0, out: 0 }); });
});
test('حضور المكتب من الكمبيوتر: مفيش تغيير', async ({ page }) => {
  expect(await openPunch(page, null)).toEqual({ in: 1, mission: 1, office: 0, out: 0 });
});
test('انصراف المكتب من الكمبيوتر: مفيش تغيير', async ({ page }) => {
  expect(await openPunch(page, {})).toEqual({ in: 0, mission: 0, office: 0, out: 1 });
});
test('«عرض نسخة الكمبيوتر» على الموبايل بيتحسب موبايل، واللابتوب اللي بيشتغل باللمس لأ', async ({ page }) => {
  await openApp(page, 'worker');
  const at = (ua, t, coarse) => page.evaluate(([ua, t, c]) => {
    Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true }); Object.defineProperty(navigator, 'maxTouchPoints', { value: t, configurable: true });
    window.matchMedia = () => ({ matches: c }); return onPhone();
  }, [ua, t, coarse]);
  expect(await at('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.0 Safari/605.1.15', 5, true)).toBe(true);
  expect(await at('Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0.0.0 Safari/537.36', 5, true)).toBe(true);
  expect(await at('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.0 Safari/605.1.15', 0, false)).toBe(false);
  expect(await at('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36', 10, true)).toBe(false);
});

test('تغيير باسورد الموظف: للمدير العام بس، ومش لحسابه هو', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => { hrTab = 'hr-employees'; navigateTo('hr'); });
  const btn = page.getByRole('button', { name: /تغيير الباسورد/ });
  await expect(btn).toHaveCount(1);
  await btn.click();
  await page.evaluate(() => { window.__upd = []; const f = db.from.bind(db); db.from = t => { const b = f(t); return t !== 'app_users' ? b : new Proxy(b, { get: (o, k) => k === 'update' ? v => { window.__upd.push(v); return o; } : o[k] }); }; });
  await page.locator('#empPassIn').fill('12345');
  await page.getByRole('button', { name: /حفظ الباسورد/ }).click();
  expect(await page.evaluate(() => window.__upd)).toEqual([]);
  await page.locator('#empPassIn').fill('new-pass-1');
  await page.getByRole('button', { name: /حفظ الباسورد/ }).click();
  await expect(page.locator('#empPassM')).toHaveCount(0);
  expect(await page.evaluate(() => window.__upd)).toEqual([{ password: 'new-pass-1' }]);
  expect(errors).toEqual([]);
});

test('الموظف يغيّر باسورده هو بس', async ({ page }) => {
  await openApp(page, 'worker');
  await page.evaluate(() => empPassOpen('u-gm'));
  await expect(page.locator('#empPassM')).toHaveCount(0);
  // باسورده هو بس، من الإعدادات وبالباسورد الحالي
  await page.evaluate(() => { window.__rpc = []; const f = db.rpc.bind(db); db.rpc = (n, a) => { if (n !== 'app_change_password') return f(n, a); window.__rpc.push(a); return Promise.resolve({ data: true, error: null }); }; navigateTo('settings'); });
  await page.locator('#oldPass').fill('old-pass');
  await page.locator('#newPass').fill('new-pass-1');
  await page.getByRole('button', { name: 'تحديث كلمة المرور' }).click();
  await expect.poll(() => page.evaluate(() => window.__rpc)).toEqual([{ p_old: 'old-pass', p_new: 'new-pass-1' }]);
});

const SAPD_FILES = [{ id: 'F1', name: 'ممول 1', sap_user: 'u1', sap_pass: 'p1' }, { id: 'F2', name: 'ممول 2' }];
const seedSapd = (page, S) => page.addInitScript(v => { if (!localStorage.getItem('__mock_sapd')) localStorage.setItem('__mock_sapd', v); }, JSON.stringify(S));
const sapdRpc = (page, n) => page.evaluate(n => (window.__rpc || []).filter(x => x[0] === n).map(x => x[1]), n);

test('المتابعة اليومية للساب: المدير العام بس بيبدأها، وبتتقفل الساعة ٦', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-05T08:10:00Z'));      // الثلاثاء 10:10 الصبح بتوقيت القاهرة
  await seedSapd(page, { state: { on: true, gm: true, today: '2027-01-05', close: '18:00', open: false, can_start: true, count: 2, user: { id: 'u-w1', name: 'حمادة احمد علي' }, days: [{ day: '2027-01-04', by: 'حمادة احمد علي', at: '2027-01-04T08:00:00Z', n: 2, done: 1, docs: 1, last: '2027-01-04T09:00:00Z' }], files: SAPD_FILES } });
  const errors = await openApp(page, 'gm');
  await page.locator('.sap-banner').getByRole('button', { name: 'افتح وابدأ' }).dispatchEvent('click');
  await page.evaluate(() => document.getElementById('rpPreview')?.remove());      // تقرير اليوم بيفتح لوحده الصبح
  await expect(page.locator('#sapBody')).toContainText('فاضل 1');
  await page.getByRole('button', { name: 'ابدأ متابعة النهارده' }).click();
  await expect(page.locator('#sapBody')).toContainText('اتعمل 0 من 2 ممول');
  await expect(page.locator('#sapBody').getByRole('button', { name: 'لا يوجد جديد' })).toHaveCount(0);      // المدير العام بيتابع بس
  expect((await sapdRpc(page, 'sapd_start')).length).toBe(1);
  await page.clock.setFixedTime(new Date('2027-01-05T15:59:00Z'));      // 5:59 مساءً: لسه مفتوحة
  expect(await page.evaluate(() => { drawSap(); return [sapdOpen(), sapdCloseTxt()]; })).toEqual([true, 'الساعة 6:00 مساءً']);
  await page.clock.setFixedTime(new Date('2027-01-05T16:00:00Z'));
  expect(await page.evaluate(() => { drawSap(); return [sapdOpen(), sapdBanner()]; })).toEqual([false, '']);
  await expect(page.locator('#sapBody')).toContainText('اتقفلت الساعة 6:00 مساءً');
  expect(errors).toEqual([]);
});

test('المتابعة اليومية للساب: الموظف المسؤول بيعلّم من غير ما تتفتح مهمة فحص، وغيره مابيشوفهاش', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-05T08:10:00Z'));
  await seedSapd(page, { state: { on: true, gm: false, today: '2027-01-05', open: true, can_start: false, count: 2, user: { id: 'u-w1', name: 'x' }, days: [{ day: '2027-01-05', by: 'x', at: '2027-01-05T08:00:00Z', n: 2, done: 0, docs: 0, last: null }], files: SAPD_FILES } });
  const errors = await openApp(page, 'worker');
  await page.evaluate(() => { sapTab = 'daily'; navigateTo('sap-check'); });
  const row = n => page.locator('#sapBody tr', { hasText: n });
  await row('ممول 2').getByRole('button', { name: 'لا يوجد جديد' }).click();
  await expect(page.locator('#sapBody')).toContainText('اتعمل 1 من 2 ممول');
  await expect(page.getByRole('button', { name: 'مقارنة المتابعتين' })).toHaveCount(0);
  await row('ممول 1').getByRole('button', { name: 'يوجد مستندات' }).click();
  await page.locator('#sapBody').getByRole('button', { name: 'مستند آخر' }).click();
  await page.locator('#sapBody .formgrid input').fill('خطاب');
  await page.locator('#sapBody').getByRole('button', { name: /حفظ/ }).click();
  await expect(page.locator('#sapBody')).toContainText('اتعمل 2 من 2 ممول');
  expect(await sapdRpc(page, 'sapd_save')).toEqual([{ p_file: 'F2', p_result: 'none', p_docs: [] }, { p_file: 'F1', p_result: 'docs', p_docs: [{ kind: 'other', note: 'خطاب' }] }]);
  expect(await page.evaluate(() => { sapD = { on: false, days: [], files: [] }; drawSap(); return [sapdTabs(), sapdBanner(), document.querySelector('.report-tabs').children.length]; })).toEqual(['', '', 2]);
  expect(errors).toEqual([]);
});

const SC = { files: [1, 2, 3, 4, 5, 6].map(i => ({ id: 'F' + i, name: 'م' + i, code: 'c' + i, accountant: 'محاسب تجريبي' })), T: '2027-01-05',
  ses: (d, x) => ({ kind: 'session', body: 'appeal_committee', session_date: d, committee_no: '2', committee_address: '', tax: 'الدمغة', years_from: '2017', years_to: '2020', note: '', ...x }),
  as: (y, d) => ({ kind: 'assessment', tax: 'ضريبة الدخل', years_from: y, years_to: y, form_date: d, deadline: '', note: '' }), other: note => ({ kind: 'other', note }) };
async function openConf(page, { a = [], h = [], dayDone = false }) {
  const st = { on: true, gm: true, today: SC.T, close: '18:00', open: true, can_start: false, count: 6, user: { id: 'u-w2', name: 'حمادة احمد علي' }, days: [], files: [] };
  await seedSapd(page, { state: st, all: { days: [{ day: SC.T, files: dayDone ? h.map(x => x[0]) : SC.files.map(f => f.id) }], items: h.map(([file_id, docs]) => ({ day: SC.T, file_id, result: 'docs', docs, done_at: SC.T + 'T09:00:00Z' })), tells: {} } });
  await page.addInitScript(() => { if (!localStorage.getItem('__mock_sapc')) localStorage.setItem('__mock_sapc', JSON.stringify({ since: '2027-01-05T00:00:00Z', list: [] })); });
  const errors = await openApp(page, 'gm');
  await page.evaluate(([files, T, a]) => {      // القاعدة الوهمية مابتحفظش: الممولين والمتابعة والمهام الجديدة بتتحط هنا
    window.confirm = () => true; const from = db.from.bind(db); window.__made = []; window.__fail = false;
    db.from = t => { const b = from(t); return t !== 'tasks' ? b : new Proxy({}, { get: (_, k) => k === 'insert' ? o => ({ select: async () => window.__fail ? { data: null, error: { message: 'وقع' } } : (window.__made.push(o), { data: [o], error: null }) }) : b[k] }); };
    fetchTasks = async () => { tasks = [...tasks.filter(t => !window.__made.includes(t)), ...window.__made]; };
    sapFiles = files; sapReady = true; sapAllMe = true; sapChecks = [T]; sapDay = T; sapLoad = async () => { await sapcLoad(); };
    sapItems = a.map(([file_id, docs, at]) => ({ check_date: T, file_id, result: 'docs', docs, done_by: 'محاسب تجريبي', done_at: at || T + 'T08:30:00Z' }));
    document.getElementById('rpPreview')?.remove(); sapTab = 'conf'; navigateTo('sap-check');
  }, [SC.files, SC.T, a]);
  await expect(page.locator('#sapBody .g-k')).toBeVisible();
  return errors;
}
const confRow = (page, n) => page.locator('#sapBody tr[data-m]', { hasText: n });

test('تأكيد حركات الساب: مفيش مهمة قبل التأكيد، والمكرر حركة واحدة، والرفض مابيتسجلش', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-05T16:30:00Z'));      // 6:30 مساءً: المتابعتين ميعادهم عدّى
  const errors = await openConf(page, {
    a: [['F1', [SC.as('2021', '2026-12-20')]], ['F2', [SC.ses('2027-01-20')]], ['F3', [SC.other('خطاب أ')]], ['F6', [{ ...SC.as('2020', '2026-12-01'), exam_task_id: 'old' }]]],
    h: [['F1', [SC.as('2021', '2026-12-20')]], ['F2', [SC.ses('2027-01-21')]], ['F3', [SC.other('خطاب ب')]], ['F4', [SC.ses('2027-02-01')]], ['F6', [SC.as('2020', '2026-12-01')]]] });
  // F6 متسجل على مهمة من زمان. F3 كلام حر مختلف = صفين بتنبيه
  expect(await page.evaluate(() => sapcPend().map(m => [m.x.id, m.src.length, m.diff.map(x => x[0]).join(), !!m.warn]))).toEqual([['F1', 2, '', false], ['F2', 2, 'session_date', false], ['F3', 1, '', true], ['F3', 1, '', true], ['F4', 1, '', false]]);
  expect(await page.evaluate(() => [navBadges()['sap-check'], window.__made.length, examRowsData().length])).toEqual([5, 0, 0]);
  await confRow(page, 'م1').getByRole('button', { name: 'تأكيد' }).click();
  await expect(confRow(page, 'م1')).toHaveCount(0);
  await confRow(page, 'م4').getByRole('button', { name: 'تأكيد' }).click();
  await expect(confRow(page, 'م4')).toHaveCount(0);
  expect(await page.evaluate(() => [window.__made.map(t => [t.client, t.assignee, t.exam.status]), examRowsData().map(r => r.date)])).toEqual([[['م1', 'محاسب تجريبي', 'assessed_open'], ['م4', 'محاسب تجريبي', 'appeal_committee']], ['2027-01-19', '2027-02-01']]);
  // بيانات مختلفة: لازم يختار الأول
  await expect(confRow(page, 'م2').getByRole('button', { name: 'تأكيد' })).toHaveCount(0);
  await confRow(page, 'م2').getByRole('button', { name: 'اختار الصح' }).click();
  await page.locator('#sapcEd').getByRole('button', { name: 'استخدمه' }).last().click();
  await page.locator('#sapcEd').getByRole('button', { name: 'احفظ وأكّد' }).click();
  await expect(confRow(page, 'م2')).toHaveCount(0); await expect(page.locator('#sapcEd')).toHaveCount(0);
  expect(await page.evaluate(() => window.__made[2].exam.session_date)).toBe('2027-01-21');
  // رفض بسبب، ورجوع
  const letA = page.locator('#sapBody tr[data-m="F3|other|خطاب أ"]');
  await letA.getByRole('button', { name: 'رفض' }).click();
  await page.locator('#sapcWhy').fill('مكرر'); await page.getByRole('button', { name: 'ارفض الحركة' }).click();
  await expect(letA).toHaveCount(0); await expect(page.locator('#sapBody')).toContainText('السبب: مكرر');
  await page.getByRole('button', { name: 'رجّعها للتأكيد' }).click();
  await expect(letA).toHaveCount(1);
  expect(await page.evaluate(() => window.__made.length)).toBe(3);
  // اللي قبل 29 ديسمبر 2026 فضل زي ما هو، ومن أول يومها كله بيستنى
  expect(await page.evaluate(() => { const o = sapItems, it = d => ({ ...o[0], check_date: d, file_id: 'F5', docs: [{ kind: 'other', note: d }] }); sapItems = [it('2026-12-26'), it('2026-12-29')]; const r = sapcPend().filter(m => m.x.id === 'F5').map(m => m.doc.note); sapItems = o; return r; })).toEqual(['2026-12-29']);
  // نفس المستند اتسجل تاني في يوم بعده: مابيرجعش
  expect(await page.evaluate(() => { sapItems = [...sapItems, { ...sapItems[0], check_date: '2027-01-02' }]; return sapcPend().filter(m => m.x.id === 'F1').length; })).toBe(0);
  expect(errors).toEqual([]);
});

test('تأكيد حركات الساب: الترحيل بعد ما المتابعة تخلص، والجلسة القريبة فورًا، والفصل، وفشل فتح المهمة', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-05T09:30:00Z'));      // 11:30 الصبح: المتابعتين لسه شغالين
  const errors = await openConf(page, { a: [['F1', [SC.ses('2027-01-08')]], ['F2', [SC.ses('2027-01-09')]]], h: [['F2', [SC.ses('2027-01-12')]]] });
  await expect(page.locator('#sapBody')).toContainText('لما تخلص أو ميعادها يعدّي: 1');
  await expect(page.locator('#sapBody tr[data-m]')).toHaveCount(1); await expect(confRow(page, 'م1')).toHaveCount(1);
  // المتابعة اليومية خلصت
  await page.evaluate(() => { const S = JSON.parse(localStorage.getItem('__mock_sapd')); S.all.days[0].files = ['F2']; localStorage.setItem('__mock_sapd', JSON.stringify(S)); return sapcRefresh(); });
  await confRow(page, 'م2').getByRole('button', { name: 'اختار الصح' }).click();
  await page.getByRole('button', { name: /افصلهم/ }).click();
  expect(await page.evaluate(() => sapcPend().filter(m => m.x.id === 'F2').map(m => [m.src.join(), m.doc.session_date, m.diff.length]))).toEqual([['acc', '2027-01-09', 0], ['day', '2027-01-12', 0]]);
  // المهمة ما اتفتحتش: الحركة بترجع تستنى
  await page.evaluate(() => { window.__fail = true; });
  await confRow(page, 'م1').getByRole('button', { name: 'تأكيد' }).click();
  await expect.poll(() => page.evaluate(() => [sapcBusy, sapcS.list.filter(c => c.status === 'ok').length, sapcPend().some(m => m.x.id === 'F1')])).toEqual([false, 0, true]);
  // تعديل من غير تأكيد
  await page.evaluate(() => { window.__fail = false; });
  await confRow(page, 'م1').getByRole('button', { name: 'تعديل' }).click();
  await page.locator('#sapcEd input[type=date]').fill('2027-01-10'); await page.locator('#sapcEd input[type=date]').dispatchEvent('change');
  await page.getByRole('button', { name: 'احفظ من غير تأكيد' }).click();
  await expect(confRow(page, 'م1')).toContainText('2027-01-10');
  await confRow(page, 'م1').getByRole('button', { name: 'تأكيد' }).click();
  await expect(confRow(page, 'م1')).toHaveCount(0);
  expect(await page.evaluate(() => [window.__made.map(t => t.exam.session_date), sapcTxt('F1', sapItems[0].docs[0], sapItems[0].check_date).startsWith('اتأكد بعد تعديل')])).toEqual([['2027-01-10'], true]);
  expect(errors).toEqual([]);
});

test('تأكيد حركات الساب: حفظ المحاسب مابيفتحش مهمة، وبيشوف حالة مستنده', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-05T09:30:00Z'));
  await page.addInitScript(() => localStorage.setItem('__mock_sapc', JSON.stringify({ since: '2027-01-05T00:00:00Z', list: [] })));
  const errors = await openApp(page, 'worker');
  await page.evaluate(([files, T, d]) => {
    window.__ins = 0; const from = db.from.bind(db); db.from = t => { const b = from(t); return t !== 'tasks' ? b : new Proxy({}, { get: (_, k) => { if (k === 'insert' || k === 'update') window.__ins++; return b[k]; } }); };
    sapFiles = files; sapReady = true; sapChecks = [T]; sapDay = T; sapItems = []; sapEl = document.getElementById('mainContent'); sapTab = 'task'; sapDraft = { F1: [d] }; sapOpen = 'F1'; drawSap();
  }, [SC.files, SC.T, SC.ses('2027-01-20')]);
  await expect(page.locator('#sapBody')).toContainText('مايتسجلش في أي مكان غير بعد تأكيده');
  await page.locator('#sapBody').getByRole('button', { name: /حفظ/ }).click();
  await expect(page.locator('#sapBody')).toContainText('مستني تأكيد المدير العام');
  expect(await page.evaluate(() => [window.__ins, sapcPend().length, sapdTabs()])).toEqual([0, 0, '']);
  await page.evaluate(() => { const S = JSON.parse(localStorage.getItem('__mock_sapc')); S.list = [{ id: 1, file_id: 'F1', keys: [sapDocKey(sapItems[0].docs[0])], doc: sapItems[0].docs[0], src: ['acc'], status: 'no', reason: 'اتأجلت', task_id: null, at: new Date().toISOString() }]; localStorage.setItem('__mock_sapc', JSON.stringify(S)); return sapcLoad().then(drawSap); });
  await expect(page.locator('#sapBody')).toContainText('اترفض، السبب: اتأجلت');
  // ملف SQL لسه ما اتشغلش: برضه مفيش مهمة، والمستند مستني، وبيظهر للمدير العام أول ما الملف يتشغّل
  await page.evaluate(([T, d]) => { localStorage.removeItem('__mock_sapc'); sapItems = []; sapDraft = { F2: [d] }; sapOpen = 'F2'; return sapcLoad().then(drawSap); }, [SC.T, SC.as('2021', '2027-01-02')]);
  await page.locator('#sapBody').getByRole('button', { name: /حفظ/ }).click();
  await expect(page.locator('#sapBody')).toContainText('مستني تأكيد المدير العام');
  expect(await page.evaluate(() => { const u = currentUser, S = sapcS; currentUser = realUser = { ...u, is_gm: true, role: 'admin' }; const b = sapcBanner().includes('sap-daily.sql'); sapcS = { since: '2027-01-09', list: [] }; const n = sapcPend().map(m => m.x.id); sapcS = S; currentUser = realUser = u; return [window.__ins, sapcOn(), b, n]; })).toEqual([0, false, true, ['F2']]);
  expect(errors).toEqual([]);
});

test('مقارنة متابعتي الساب: متفقين، وفات كل طرف، وبيانات مختلفة، ومستني', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-06T08:00:00Z'));      // الأربعاء الصبح
  const as = (y, d) => ({ kind: 'assessment', tax: 'ضريبة الدخل', years_from: y, years_to: y, form_date: d || '2027-01-01', deadline: '2027-01-31', note: '' });
  const h = (day, file_id, docs, t = '10:00') => ({ day, file_id, result: docs ? 'docs' : 'none', docs: docs || [], done_at: `${day}T${t}:00Z` });
  const days = ['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05'], ids = ['same', 'missA', 'late', 'missH', 'diff', 'wait', 'after', 'skip', 'own'];
  const found = { same: ['2027-01-03', as('2020')], missA: ['2027-01-03', as('2020')], late: ['2027-01-02', as('2020')], diff: ['2027-01-04', as('2021', '2027-01-02')], wait: ['2027-01-05', as('2020')], after: ['2027-01-05', as('2020')], skip: ['2027-01-04', as('2020')], own: ['2027-01-03', as('2020')] };
  await seedSapd(page, { state: { on: true, gm: true, today: '2027-01-06', open: false, can_start: true, count: 9, user: { id: 'u-w2', name: 'حمادة احمد علي' }, days: [], files: [] },
    all: { days: days.map(day => ({ day, files: ids })), items: days.flatMap(d => ids.map(i => h(d, i, found[i] && found[i][0] === d ? [found[i][1]] : null))), tells: {} } });
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('sap-check'));
  await expect(page.locator('#mainContent')).toContainText('مفيش ممولين مستمرين');
  await page.evaluate(([ids, as]) => {
    const a = (check_date, file_id, docs, t = '08:30', done_by = 'محاسب تجريبي') => ({ check_date, file_id, result: docs ? 'docs' : 'none', docs: docs || [], done_by, done_at: `${check_date}T${t}:00Z` }), S = '2027-01-02', T = '2027-01-05', d = (y, f) => ({ ...as, years_from: y, years_to: y, form_date: f || as.form_date });
    sapFiles = ids.map(id => ({ id, name: 'م-' + id, accountant: id === 'own' ? 'حمادة احمد علي' : 'محاسب تجريبي' })); sapChecks = [T, S]; sapDay = T;
    sapItems = [a(S, 'same'), a(T, 'same', [d('2020')]), a(S, 'missA'), a(T, 'missA', null, '11:00'), a(S, 'late', null, '10:30'), a(T, 'late', [d('2020')]), a(S, 'missH', [d('2020')]), a(T, 'missH'),
      a(S, 'diff'), a(T, 'diff', [d('2021', '2027-01-03')]), a(S, 'wait'), a(T, 'wait', null, '08:30'), a(S, 'after'), a(T, 'after', null, '12:00'), a(S, 'skip'), a(T, 'skip', [d('2020')], '15:00', 'حمادة احمد علي')];
    sapdAll = null; return sapdGo('cmp');
  }, [ids, as('2020')]);
  const r = await page.evaluate(() => { const r = sapCmp(); return [Object.fromEntries(r.list.map(o => [o.x.id, o.type])), r.total, r.own]; });
  // wait: المحاسب تابع الثلاثاء قبل ما حمادة يلاقي المستند، فمستني السبت. after: تابع بعده وكتب «لا يوجد جديد». skip: حمادة هو اللي علّم بالتحويل
  expect(r[0]).toEqual({ same: 'same', missA: 'missA', late: 'missA', missH: 'missH', diff: 'diff', wait: 'wait', after: 'missA', skip: 'missA' });
  expect(r[1]).toEqual({ n: 8, aDue: 16, aDone: 15, hDue: 32, hDone: 32, same: 1, missA: 4, missH: 1, diff: 1, wait: 1 });
  expect(r[2]).toBe(1);
  await expect(page.locator('#sapBody')).toContainText('1 من 7');
  await page.locator('#sapBody tr', { hasText: 'م-missA' }).getByRole('button', { name: 'بلّغ المحاسب' }).click();
  await page.locator('#sapTell').getByRole('button', { name: 'إرسال' }).click();
  await expect(page.locator('#sapBody tr', { hasText: 'م-missA' })).toContainText('اتبلّغ');
  expect((await sapdRpc(page, 'sapd_tell'))[0].p_to).toBe('u-w1');
  expect(await page.evaluate(() => { sapCmpIssue('preview'); sapCmpXls(); return reportStash.html.includes('فات المحاسب') && !reportStash.html.includes('onclick'); })).toBe(true);
  expect(errors).toEqual([]);
});

/* ── بديل الموظف الموقوف وتأكيد مكافأته ── */
const moveSetup = (page, over = {}) => page.addInitScript(([d, o]) => {
  if (localStorage.getItem('__mock_mv')) return;
  localStorage.setItem('__mock_tables', JSON.stringify(d.tables));
  localStorage.setItem('__mock_mv', JSON.stringify({ inv: d.inv, state: { mine: o.mine ? d.mine : [], moves: o.moves ? [{ ...d.move, over: !!o.over }] : [] }, holds: o.holds ? d.holds : [], ghosts: o.ghosts || [], after: { mine: [], moves: [d.move] } }));
}, [require('./move-data.js')(), over]);
const rpcArgs = (page, name) => page.evaluate(n => (window.__rpc.filter(x => x[0] === n).pop() || [])[1], name);

test('إيقاف موظف: البدايل المقترحة، والتأكيد مقفول لحد ما كل بند ياخد قرار', async ({ page }) => {
  await moveSetup(page);
  const errors = await openApp(page, 'gm'), done = page.locator('#mwDone');
  await page.evaluate(() => navigateTo('hr-employees'));
  await page.locator('#hrBody tr', { hasText: 'محاسب تجريبي' }).locator('.sus-btn').click();
  await expect(page.locator('#mwTerm')).toBeVisible();
  await expect(page.locator('#mainContent')).toContainText('1,500');                      // العهدة اللي عنده
  await page.locator('#mwNext').click(); await expect(page.locator('#mwTerm')).toBeVisible();   // ناقص السبب والمدة والراتب
  await page.locator('#mwReason').fill('سبب تجريبي'); await page.locator('#mwNoEnd').check(); await page.locator('#mwPay label').last().click();
  await page.locator('#mwNext').click();
  const rows = page.locator('.mv-tw tbody tr');
  await expect(rows.first()).toContainText('محاسب تاني'); await expect(rows.first()).toContainText('أنسب واحد');
  await expect(rows.last()).toContainText('في إجازة'); await expect(rows.last()).toContainText('مش متاح');
  await page.locator('#mwNext').click();
  await expect(done).toBeDisabled();
  const bad = page.locator('.mv-tb tr', { hasText: 'شركة الدلتا' });
  await expect(bad.locator('select')).not.toHaveValue('u-w2');                            // مراجع الممول مابيتقترحش محاسب عليه
  await bad.locator('select').selectOption('u-w2'); await expect(bad).toContainText('مراجع هنا');
  await bad.locator('select').selectOption('u-w3'); await expect(bad).not.toContainText('مراجع هنا');
  await page.locator('tr', { hasText: 'الالتزامات الضريبية' }).locator('select').selectOption('u-w2');
  await page.locator('tr', { hasText: 'مسؤول مالي' }).locator('select').selectOption('u-w3');
  await page.locator('tr', { hasText: 'طلب إذن' }).locator('select').selectOption('no'); await expect(done).toBeDisabled();
  await page.locator('.mv-in').fill('بسبب الإيقاف'); await page.locator('.mv-in').blur();
  await expect(done).toBeEnabled(); await done.click();
  await expect(page.locator('#mainContent')).toContainText('متابعة تسليم شغل محاسب تجريبي');
  const { p } = await rpcArgs(page, 'mv_apply');
  expect(p).toMatchObject({ user: 'u-w1', sus: { term: 'temp', kind: 'full', reason: 'سبب تجريبي', to: null, pay: false }, perms: [{ id: 7, ok: false, note: 'بسبب الإيقاف' }] });
  expect(p.keep.sort()).toEqual(['item:3', 'sent:a5']);
  expect(p.items.find(i => i.k === 'review').to).toBe('u-gm');
  expect(p.items.length).toBe(4 + 1 + 3 + 1 + 1);
  expect(p.items.filter(i => ['a1', 'a2', '11'].includes(i.ref) && i.k !== 'fin').map(i => i.to)).toEqual(['u-w2', 'u-w2', 'u-w2']);
  expect(errors).toEqual([]);
});

test('إيقاف جزئي عن العهدة بس مابيطلبش بديل', async ({ page }) => {
  await moveSetup(page);
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => susOpen('u-w1'));
  await page.locator('#mwKind label').last().click(); await page.locator('.mv-pk label', { hasText: 'العهدة' }).click();
  await page.locator('#mwReason').fill('سبب'); await page.locator('#mwNoEnd').check(); await page.locator('#mwPay label').first().click();
  await expect(page.locator('#mwNext')).toHaveCount(0);
  await page.locator('#mwDone').click();
  await expect.poll(() => rpcArgs(page, 'mv_apply')).toMatchObject({ p: { sus: { kind: 'partial', items: ['custody'], pay: true }, items: [], keep: [] } });
  expect(errors).toEqual([]);
});

test('البديل بيشوف وصل لفين، ويستلم، ويسأل', async ({ page }) => {
  await moveSetup(page, { mine: true });
  const errors = await openApp(page, 'worker');
  await expect(page.locator('#notifList')).toContainText('حوّل ليك شغل محاسب تاني');
  await page.evaluate(() => openNotifItem(mvNotifs()[0].id));
  const m = page.locator('#mainContent');
  await expect(m).toContainText('شغل محوّل ليك من محاسب تاني'); await expect(m).toContainText('راجعت فواتير المبيعات'); await expect(m).toContainText('المشتريات ناقصها 3 فواتير'); await expect(m).toContainText('مفيش ملاحظات مسجلة');
  await page.getByRole('button', { name: 'عندي سؤال' }).first().click(); await page.locator('#mvTx').fill('الفواتير وصلت؟'); await page.locator('#mvTxB').click();
  await expect(m).toContainText('الفواتير وصلت؟');
  await page.getByRole('button', { name: 'طباعة محضر التسليم' }).click(); await expect(page.locator('#rpPreview')).toContainText('محضر تسليم شغل'); await page.evaluate(() => document.getElementById('rpPreview').remove());
  await page.getByRole('button', { name: 'استلمت الكل' }).click();
  await expect(m).toContainText('3 من 3'); expect(await page.evaluate(() => mvNotifs().length)).toBe(0);
  for (const v of ['moves', 'suspend']) expect(await page.evaluate(x => routeAllowed(x), v)).toBe(false);
  expect(errors).toEqual([]);
});

test('المدير العام: متابعة التسليم، والرد، والشغل يروح لمين بعد الإيقاف', async ({ page }) => {
  await moveSetup(page, { moves: true, over: true });
  const errors = await openApp(page, 'gm'), m = page.locator('#mainContent');
  await expect(page.locator('#gmAlerts')).toContainText('أسئلة على شغل محوّل: 1');
  await page.evaluate(() => navigateTo('moves'));
  await expect(m).toContainText('3 من 5'); await page.getByRole('button', { name: 'رد عليه' }).click();
  await page.locator('#mvTx').fill('لسه'); await page.locator('#mvTxB').click(); await expect(page.getByRole('button', { name: 'رد عليه' })).toHaveCount(0);
  await page.locator('.mv-o label').first().click(); await page.getByRole('button', { name: 'أكد', exact: true }).click();
  await expect.poll(() => rpcArgs(page, 'mv_return')).toMatchObject({ p_move: 1, p_mode: 'all' });
  await expect(m).toContainText('مفيش شغل محوّل دلوقتي');
  expect(errors).toEqual([]);
});

test('مكافأة الموقوف مابتتصرفش من غير تأكيد', async ({ page }) => {
  await moveSetup(page, { holds: true });
  const errors = await openApp(page, 'gm');
  await expect(page.locator('#gmAlerts')).toContainText('مكافآت مستنية تأكيدك: 2');
  await page.evaluate(() => { bonusTab = 'hold'; navigateTo('hr-bonuses'); });
  await page.getByRole('button', { name: 'قرر' }).first().click();
  await expect(page.locator('#bnOk')).toBeDisabled();
  await page.locator('#bnAskM label', { hasText: 'مش هتتصرف' }).click(); await page.locator('#bnOk').click();
  expect(await rpcArgs(page, 'bonus_decide')).toBeUndefined();                             // لازم سبب
  await page.locator('#bnAskM label', { hasText: 'أقسمها' }).click(); await expect(page.locator('#bnTo')).toHaveValue('u-w2'); await page.locator('#bnPc').fill('60'); await expect(page.locator('#bnPv')).toContainText('162');
  await page.locator('#bnOk').click();
  await expect.poll(() => rpcArgs(page, 'bonus_decide')).toEqual({ p_id: 'BON-1', p_action: 'split', p_note: null, p_to: 'u-w2', p_pct: 60 });
  await expect(page.getByRole('button', { name: 'قرر' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('شغل باسم حد مش تبع المكتب بيتوزع من غير إيقاف', async ({ page }) => {
  await moveSetup(page, { ghosts: [{ id: 'u-old', name: 'موظف قديم', n: 3, t: 1 }] });
  const errors = await openApp(page, 'gm'), done = page.locator('#mwDone');
  page.removeAllListeners('dialog'); page.on('dialog', d => d.accept());
  await expect(page.locator('#gmAlerts')).toContainText('ناس مش تبع المكتب');
  await page.evaluate(() => navigateTo('hr-employees'));
  await page.locator('#mvGhost button', { hasText: 'وزّع شغله' }).click();
  await expect(page.locator('#mainContent')).toContainText('توزيع شغل موظف قديم'); await expect(page.locator('#mwTerm')).toHaveCount(0);
  await page.locator('#mwNext').click(); await page.locator('#mwNext').click();
  for (const t of ['الالتزامات الضريبية', 'مسؤول مالي']) await page.locator('tr', { hasText: t }).locator('select').selectOption('u-w2');
  await page.locator('tr', { hasText: 'طلب إذن' }).locator('select').selectOption('ok');
  await done.click();
  await expect.poll(() => rpcArgs(page, 'mv_apply')).toMatchObject({ p: { user: 'u-old', sus: null } });
  expect(errors).toEqual([]);
});

test('إجمالي الممولين وتصنيفهم حسب حالة الملف، والتعديل من المدير العام بس', async ({ page }) => {
  const names = ['أول', 'ثاني', 'ثالث', 'رابع'], st = ['مستمر', 'مستمر', 'ترك المكتب'];
  await page.addInitScript(t => localStorage.setItem('__mock_tables', JSON.stringify(t)), {
    billing_clients: names.map((n, i) => ({ id: String(i + 1), name: `ممول ${n}`, central_account: 'مركزي', fees: [], active: i !== 2 })),
    taxpayer_lists: ['مستمر', 'ترك المكتب', 'موقوف مؤقتاً'].map((value, i) => ({ id: 'S' + i, kind: 'status', value, code: 'AXH'[i], sort: i + 1 })),
    taxpayer_files: st.map((file_status, i) => ({ id: 'TPF-' + i, client_id: String(i + 1), serial: i + 1, approved_name: `ممول ${names[i]}`, file_status, legal_entity: 'فردي', extra: {} }))
  });
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('clients-home'));
  const kpi = page.locator('.g[data-p="cl"] .g-k>div').first();
  await expect(kpi).toContainText('إجمالي الممولين'); await expect(kpi.locator('b')).toHaveText('4');
  await expect(kpi.locator('small .cl-v')).toHaveText(['مستمر: 2', 'ترك المكتب: 1', 'من غير تصنيف: 1']);
  const ys = await kpi.locator('.cl-v').evaluateAll(a => a.map(x => x.getBoundingClientRect().top)); expect(ys[0] < ys[1] && ys[1] < ys[2]).toBe(true);      // تحت بعض مش جنب بعض
  await page.locator('.g-a').getByRole('button', { name: 'ترك المكتب' }).click();
  const rows = page.locator('#mainContent tbody tr');
  await expect(rows).toHaveCount(1); await expect(rows).toContainText('ممول ثالث');
  await page.locator('#tpClsBar').getByRole('button', { name: 'إجمالي الممولين (4)' }).click();
  await expect(rows).toHaveCount(4);
  // هنا للمشاهدة بس: التغيير من دليل الحسابات
  await expect(page.locator('#mainContent tbody select')).toHaveCount(0);
  await page.getByLabel('تغيير حالة ممول أول من الدليل').click();
  expect(await page.evaluate(() => [currentView, chartSel])).toEqual(['chart-accounts', 'c:1']);
  expect(errors).toEqual([]);
});

/* ── توزيع المرتب: المتفق عليه = الأساسي + حافز الالتزام (sql/pay-split.sql) ── */
test('توزيع المرتب: الحافز بيتحسب لوحده، ومفيش حفظ لو الأساسي أكبر من المتفق عليه', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('__mock_tables', JSON.stringify({ hr_pay_rates: [{ employee_id: 'u-w1', base: 3000, allowances: 0 }] })); });
  const errors = await openPay(page, 'gm', 'draft'); await goPay(page);
  await page.click('.py-tabs >> text=توزيع المرتب');
  const row = page.locator('.py-b [data-emp="u-w1"]');
  await row.locator('.sl-t').fill('8000'); await expect(row.locator('.sl-i')).toHaveText('5,000'); await expect(row.locator('.sl-m')).toContainText('الإجمالي = المتفق عليه');
  await row.locator('.sl-b').fill('9000'); await expect(row.locator('.sl-m')).toContainText('الأساسي أكبر');
  await row.locator('button', { hasText: 'حفظ' }).click(); await expect(page.locator('#toast')).toContainText('الأساسي أكبر');
  await row.locator('.sl-b').fill('3000'); await row.locator('button', { hasText: 'حفظ' }).click(); await expect(page.locator('#toast')).toContainText('تم حفظ توزيع المرتب');
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('بيان المرتب المتوزّع فيه «حافز الالتزام»، وقيمة اليوم على الإجمالي', async ({ page }) => {
  const seed = paySeed('draft'); Object.assign(seed.rows[0], { pay_split: true, allowances: 5000 });
  await page.addInitScript(s => { if (!localStorage.getItem('__mock_pay')) localStorage.setItem('__mock_pay', s); }, JSON.stringify(seed));
  const errors = await openApp(page, 'gm'); await goPay(page);
  await page.click('.py-tb tr:has-text("محاسب تجريبي") button');
  await expect(page.locator('#hrBody')).toContainText('حافز الالتزام'); await expect(page.locator('#hrBody')).toContainText('قيمة اليوم 307.69 (الإجمالي ÷ 26)');      // من يناير 2027 المرتب ÷ 26
  expect(errors, errors.join('\n')).toHaveLength(0);
});

/* ── حضور الموظف الجديد بأثر رجعي (sql/new-staff-att.sql) ── */
const nbSeed = () => ({
  state: { on: true, open: true, hire: '2026-12-19', reg: '2026-12-22', first: new Date().toISOString(), until: new Date(Date.now() + 6 * 864e5).toISOString(),
    days: [{ d: '2026-12-19', busy: null, req: null }, { d: '2026-12-20', busy: null, req: { id: 1, i: '10:25', o: '18:00', s: 'wait' } }, { d: '2026-12-21', busy: 'hol', req: null }, { d: '2026-12-22', busy: 'leave', req: null }] },
  list: { cfg: { since: '2026-12-01', days: 7 }, rows: [{ id: 1, u: 'u-w1', name: 'محاسب تجريبي', d: '2026-12-19', i: '10:00', o: '18:00', s: 'wait', hire: '2026-12-19', reg: '2026-12-22' },
    { id: 2, u: 'u-w1', name: 'محاسب تجريبي', d: '2026-12-20', i: '10:25', o: '18:00', s: 'wait', hire: '2026-12-19', reg: '2026-12-22' }] }
});
test('الموظف الجديد بيسجّل أيامه من أول شغله لحد تسجيله، وبتستنى تأكيد المدير', async ({ page }) => {
  await page.addInitScript(s => { if (!localStorage.getItem('__mock_nb')) localStorage.setItem('__mock_nb', s); }, JSON.stringify(nbSeed()));
  const errors = await openApp(page, 'worker'); await page.evaluate(() => navigateTo('my-attendance'));
  const p = page.locator('.nb-p'); await expect(p).toContainText('أيام من أول شغلك'); await expect(p).toContainText('عطلة رسمية'); await expect(p).toContainText('مستني تأكيد المدير');
  await p.locator('button', { hasText: 'حفظ الأيام' }).click(); await expect(page.locator('#toast')).toContainText('للمدير العام');
  expect(await page.evaluate(() => window.__rpc.filter(r => r[0] === 'nb_save').map(r => r[1].p_days.map(x => x.d)))).toEqual([['2026-12-19', '2026-12-20']]);
  expect(errors, errors.join('\n')).toHaveLength(0);
});
test('المدير العام بيأكد حضور الموظف الجديد من صفحة الحضور', async ({ page }) => {
  await page.addInitScript(s => { if (!localStorage.getItem('__mock_nb')) localStorage.setItem('__mock_nb', s); }, JSON.stringify(nbSeed()));
  const errors = await openApp(page, 'gm'); await page.evaluate(() => { hrTab = 'hr-attendance'; navigateTo('hr'); });
  const g = page.locator('.nb-g'); await expect(g).toContainText('تأكيد حضور الموظفين الجدد'); await expect(g).toContainText('تأخير');
  await g.locator('button', { hasText: 'تأكيد الكل (2)' }).click(); await expect(page.locator('.nb-g')).toHaveCount(0);
  expect(await page.evaluate(() => window.__rpc.filter(r => r[0] === 'nb_decide').map(r => r[1]))).toEqual([{ p_ids: [1, 2], p_do: 'ok' }]);
  expect(errors, errors.join('\n')).toHaveLength(0);
});

/* ── الموظفون السابقون (sql/staff-left.sql) ── */
test('الموظفون السابقون: النقل بتاريخ وسبب، والقايمة، والرجوع للعمل', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('__mock_staff')) localStorage.setItem('__mock_staff', JSON.stringify([{ id: 'u-old', name: 'موظف سابق', role: 'worker', hire: '2025-03-03', left: '2026-12-15', set: true, reason: 'استقالة', docs: [] }, { id: 'u-old2', name: 'اتشال قديم', role: 'worker', hire: null, left: '2026-08-10', set: false, reason: null, docs: [] }])); });
  const errors = await openApp(page, 'gm'); await page.evaluate(() => { hrTab = 'hr-employees'; empTab = 'cur'; navigateTo('hr'); });
  await expect(page.locator('#hrBody')).toContainText('السابقون (2)'); await expect(page.locator('#hrBody')).toContainText('نقل للسابقين');
  await page.evaluate(() => leaveOpen('u-w1')); await page.fill('#lvWhy', 'استقالة'); await page.click('#lvForm >> text=نقل للسابقين');
  expect(await page.evaluate(() => window.__rpc.filter(r => r[0] === 'staff_leave').map(r => [r[1].p_user, r[1].p_reason]))).toEqual([['u-w1', 'استقالة']]);
  await page.click('.report-tabs >> text=السابقون');
  await expect(page.locator('#hrBody')).toContainText('موظف سابق'); await expect(page.locator('#hrBody')).toContainText('آخر يوم حضور');
  page.removeAllListeners('dialog'); page.on('dialog', d => d.accept());
  await page.locator('tr:has-text("موظف سابق") button', { hasText: 'رجوع للعمل' }).click();
  await expect.poll(() => page.evaluate(() => window.__rpc.filter(r => r[0] === 'staff_back').map(r => r[1].p_user))).toEqual(['u-old']);
  expect(errors, errors.join('\n')).toHaveLength(0);
});

/* ── سماح التأخير 3 مرات في الشهر وبعدها بالدقايق (sql/late-grace.sql) ── */
test('سماح التأخير: الموظف بيشوف مرات السماح، والمرتب فيه أيام السماح والخصم بالدقايق', async ({ page }) => {
  const seed = paySeed('draft'), P = seed.slips.p1;
  P.grace = [{ d: '2027-01-03', m: 7, k: 'g', n: 1 }, { d: '2027-01-05', m: 13, k: 'g', n: 2 }, { d: '2027-01-06', m: 9, k: 'g', n: 3 }, { d: '2027-01-10', m: 9, k: 'w', n: 4 }, { d: '2027-01-14', m: 6, k: 'm', n: 5 }];
  P.days.push({ d: '2027-01-03', s: 'present', l: 0, e: 0, i: '10:12', o: '18:00', m: false, p: [] }, { d: '2027-01-14', s: 'present', l: 0, e: 0, i: '10:11', o: '18:00', m: false, p: [] });
  P.ev.push({ d: '2027-01-14', g: 'late', k: 'lmin', m: 6, n: 1, x: 0.0125, s: 'ok', amt: 1.92 });
  await page.addInitScript(([s, g]) => { if (!localStorage.getItem('__mock_pay')) localStorage.setItem('__mock_pay', s); if (!localStorage.getItem('__mock_grace')) localStorage.setItem('__mock_grace', g); },
    [JSON.stringify(seed), JSON.stringify({ mine: { on: true, max: 3, days: [{ d: '2027-01-03', m: 7, k: 'g', n: 1 }, { d: '2027-01-05', m: 13, k: 'g', n: 2 }] } })]);
  const errors = await openApp(page, 'gm'); await goPay(page);
  await page.click('.py-tb tr:has-text("محاسب تجريبي") button');
  await expect(page.locator('#hrBody')).toContainText('سماح التأخير (لحد 15 دقيقة)'); await expect(page.locator('#hrBody')).toContainText('خصم 6 دقيقة');
  await expect(page.locator('#hrBody')).toContainText('سماح تأخير 7 دقيقة');
  await page.evaluate(() => { localStorage.setItem('__mock_role', 'worker'); }); const w = await page.context().newPage();
  const errors2 = await openApp(w, 'worker'); await w.evaluate(() => { attMonth = '2027-01'; navigateTo('my-attendance'); });
  await expect(w.locator('#mainContent')).toContainText('استخدمت 2 من 3');
  expect(errors, errors.join('\n')).toHaveLength(0); expect(errors2, errors2.join('\n')).toHaveLength(0);
});

/* ── «الرقم ده جاي منين» + شرح الصفحات (طلب حمادة 1 يناير 2027) ── */
test('جاي منين: كارت التأخير في بيان المرتب، ولوحة التفاصيل، وخانات الكشف', async ({ page }) => {
  const seed = paySeed('draft'), P = seed.slips.p1;
  Object.assign(seed.rows[0], { late_deduction: 1.92, other_deductions: 1.92, net: 3748.08 });
  P.grace = [{ d: '2027-01-03', m: 7, k: 'g', n: 1 }, { d: '2027-01-05', m: 13, k: 'g', n: 2 }, { d: '2027-01-06', m: 9, k: 'g', n: 3 }, { d: '2027-01-10', m: 9, k: 'w', n: 4 }, { d: '2027-01-14', m: 6, k: 'm', n: 5 }];
  P.days.push({ d: '2027-01-14', s: 'present', l: 0, e: 0, i: '10:11', o: '18:00', m: false, p: [] });
  P.ev.push({ d: '2027-01-14', g: 'late', k: 'lmin', m: 6, n: 1, x: 0.0125, s: 'ok', amt: 1.92 });
  await page.addInitScript(s => { if (!localStorage.getItem('__mock_pay')) localStorage.setItem('__mock_pay', s); }, JSON.stringify(seed));
  const errors = await openApp(page, 'gm'); await goPay(page);
  expect(await page.locator('.py-tb tbody .sx').count()).toBeGreaterThan(3);      // خانات الكشف عليها خط منقط
  await page.click('.py-tb tr:has-text("محاسب تجريبي") button');
  await page.locator('#hrBody .rp-2 .py-l .sx', { hasText: /^1\.92$/ }).first().click();
  await expect(page.locator('#sxTip')).toContainText('قيمة الدقيقة');
  await expect(page.locator('#sxTip')).toContainText('مرات سماح');
  await page.locator('#sxTip [data-det]').click();
  await expect(page.locator('#sxDr')).toContainText('اتحسب إزاي');
  await expect(page.locator('#sxDr')).toContainText('إنذار بعد السماح');
  await expect(page.locator('#sxDr')).toContainText('الرقم ده بيدخل في');
  await page.keyboard.press('Escape'); await expect(page.locator('#sxDr')).toHaveCount(0);
  await page.locator('#hrBody .py-net .sx').click();
  await expect(page.locator('#sxTip')).toContainText('ناقص إجمالي الاستقطاعات');
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('شرح الصفحة: الزرار فوق، ودليل الاستخدام بالبحث، والجولة التعريفية', async ({ page }) => {
  const errors = await openApp(page, 'worker');
  await page.evaluate(() => navigateTo('my-tasks'));
  await expect(page.locator('#helpBtn')).toBeVisible();
  await page.click('#helpBtn');
  await expect(page.locator('#sxDr')).toContainText('إزاي أستخدم «مهامي»');
  await expect(page.locator('#sxDr')).toContainText('إنهاء');
  await page.keyboard.press('Escape');
  await page.evaluate(() => navigateTo('help'));
  await expect(page.locator('#mainContent')).toContainText('دليل الاستخدام');
  await page.fill('#hpQ', 'إذن');
  await expect(page.locator('#hpList')).toContainText('طلب إذن');
  await expect(page.locator('#hpList')).not.toContainText('المرتبات');      // شرح المدير العام مش ظاهر للمحاسب
  await page.getByRole('button', { name: /الجولة التعريفية/ }).click();
  await expect(page.locator('.hp-tour')).toContainText('خطوة 1 من');
  await page.locator('.hp-tour [data-nx]').click();
  await expect(page.locator('.hp-tour')).toContainText('خطوة 2 من');
  await page.locator('.hp-tour [data-sk]').click();
  await expect(page.locator('.hp-tour')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('haa_tour_u-w1'))).toBe('skip');
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('شرح الصفحة: المدير العام بيشوف شرح المرتبات، وطلب تشغيل help.sql لمتابعة الجولة', async ({ page }) => {
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('help'));
  await expect(page.locator('#hpList')).toContainText('المرتبات');
  await expect(page.locator('#hpTour')).toContainText('help.sql');
  await page.evaluate(() => { hrTab = 'hr-payroll'; navigateTo('hr'); });
  await expect(page.locator('#helpBtn')).toBeVisible();
  expect(errors, errors.join('\n')).toHaveLength(0);
});

/* ── إقرار القيمة المضافة بالتفاصيل ── */
const vatTask = (id, m, d = {}, x = {}) => ({ id, title: 'إقرار القيمة المضافة', client: 'ممول تجريبي', tax_client_id: '1', tax_kind: 'vat', tax_period: m, tax_label: 'إقرار القيمة المضافة ' + m, assignee: 'محاسب تجريبي', reviewer: 'المدير العام', status: 'جديد', due_date: '2027-01-31', created_at: '2027-01-01T08:00:00Z', tax_data: d, stages: [], ...x });
async function openVat(page, list) {
  await page.addInitScript(t => localStorage.setItem('__mock_exam', JSON.stringify(t)), list);
  await page.addLocatorHandler(page.locator('#rpPreview'), () => page.evaluate(() => document.getElementById('rpPreview')?.remove()));      // تقرير أول اليوم اللي بيتفتح لوحده
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => { const f = db.from.bind(db); window.__saved = []; db.from = n => { const b = f(n); return n !== 'tasks' ? b : new Proxy(b, { get: (o, k) => k === 'update' ? v => { window.__saved.push(v.tax_data); return f(n); } : o[k] }); }; });
  return errors;
}
const vatFill = async (page, o) => { for (const [k, v] of Object.entries(o)) await page.fill('#tx_' + k, v); };
const vatSaved = page => page.evaluate(() => window.__saved.at(-1));

test('إقرار القيمة المضافة: الحسابات، والرصيد السابق من الشهر اللي قبله، وضريبة الجدول لوحدها', async ({ page }) => {
  const errors = await openVat(page, [vatTask('v11', '2026-11', { vat: 1, sent_date: '2026-12-20', tax: 0, cr: 12400 }), vatTask('v12', '2026-12')]);
  await page.evaluate(() => openTaxData('v12'));
  await vatFill(page, { sent_date: '2027-01-02', s14: '700,000', s5: '١٠٠٠٠٠', sx: '50000', se: '200000', pl: '370000', plt: '51800', pm: '150000', pmt: '21000', jb: '40000', jt: '3200' });
  await expect(page.locator('#tx_s14t')).toHaveValue('98,000.00');
  await expect(page.locator('#tx_s5t')).toHaveValue('5,000.00');
  for (const [k, v] of [['s', '1,050,000.00'], ['t1', '103,000.00'], ['t2', '72,800.00'], ['n3', '30,200.00'], ['n5', '17,800.00'], ['j', '3,200.00'], ['all', '21,000.00']]) await expect(page.locator('#vt_' + k)).toHaveText(v);
  await expect(page.locator('#vt_res_l')).toHaveText('الضريبة واجبة السداد');
  await vatFill(page, { tax_paid: '17800' });
  await page.click('#taxForm .btn-success');                                  // سداد من غير تاريخ مابيتحفظش
  expect(await vatSaved(page)).toBeUndefined();
  await vatFill(page, { tax_date: '2027-01-02' });
  await page.click('#taxForm .btn-success'); await expect(page.locator('#taxForm')).toHaveCount(0);
  const d = await vatSaved(page);
  expect(d).toMatchObject({ vat: 1, prev: 12400, tax: 17800, cr: 0, jt: 3200, tax_paid: 17800, tax_date: '2027-01-02', jt_paid: '', s5: 100000 });
  // المسدد من القيمة المضافة مابيغطّيش ضريبة الجدول
  expect(await page.evaluate(d => [taxSums({ tax_kind: 'vat', tax_data: d }), taxSums({ tax_kind: 'vat', tax_data: { ...d, tax_paid: 21000 } }).pay, taxSums({ tax_kind: 'vat', tax_data: { ...d, jt_paid: 3200 } }).pay], d)).toEqual([{ due: 21000, paid: 17800, rest: 3200, pay: 'جزئي' }, 'جزئي', 'مسدد']);
  expect(errors).toEqual([]);
});

test('إقرار القيمة المضافة: الرصيد الدائن بيقفل السداد ويترحّل، والجدول يفضل مطلوب', async ({ page }) => {
  await openVat(page, [vatTask('v12', '2026-12'), vatTask('v01', '2027-01', { vat: 1, prev: 5, tax: 0, cr: 5 })]);
  await page.evaluate(() => openTaxData('v12'));
  await vatFill(page, { s14: '300000', s5: '60000', pl: '210000', plt: '29400', pm: '300000', pmt: '42000', prev: '12400', jb: '30000', jt: '2400' });
  await expect(page.locator('#vt_n3')).toHaveText('(26,400.00)');
  await expect(page.locator('#vt_res_l')).toHaveText('رصيد دائن');
  await expect(page.locator('#vt_n5')).toHaveText('38,800.00');
  await expect(page.locator('#vt_note')).toContainText('شهر 01 - 2027');
  await expect(page.locator('#vt_tax_box')).toBeHidden();
  await expect(page.locator('#vt_jt_box')).toBeVisible();
  await vatFill(page, { jt: '0' }); await expect(page.locator('#vt_jt_box')).toBeHidden();
  await vatFill(page, { jt: '12x' }); await page.click('#taxForm .btn-success'); expect(await vatSaved(page)).toBeUndefined();      // حاجة مش رقم
  await vatFill(page, { jt: '2400' }); await page.click('#taxForm .btn-success'); await expect(page.locator('#taxForm')).toHaveCount(0);
  const d = await vatSaved(page); expect(d).toMatchObject({ tax: 0, cr: 38800, jt: 2400, prev: 12400 });
  await expect(page.locator('body')).toContainText('افتح إقرار شهر 01 - 2027');      // الشهر اللي بعده متسجل برصيد قديم
});

test('إقرار القيمة المضافة: القديم اللي فيه مبلغ بس مابيضيعش، والفترات بترجع صح', async ({ page }) => {
  await openVat(page, [vatTask('v12', '2026-12', { sent_date: '2027-01-02', tax: 9000, tax_paid: 9000, tax_date: '2027-01-02' })]);
  await page.evaluate(() => openTaxData('v12'));
  await expect(page.locator('#vt_n5')).toHaveText('9,000.00');
  await page.click('#taxForm .btn-success'); await expect(page.locator('#taxForm')).toHaveCount(0);
  const d = await vatSaved(page); expect(d).toMatchObject({ tax: 9000, tax_paid: 9000, tax_date: '2027-01-02' }); expect(d.vat).toBeUndefined();
  expect(await page.evaluate(() => [vatShift('2027-01', -1), vatShift('2026-12', 1), vatShift('2027-Q1', -1), vatShift('2026', 1)])).toEqual(['2026-12', '2027-01', '2026-Q4', '']);
});

test('إقرار القيمة المضافة في «مبالغ الإقرارات والسداد»: الإجماليات والتفاصيل وExcel', async ({ page }) => {
  const a = { vat: 1, sent_date: '2027-01-02', s14: 700000, s14t: 98000, pl: 370000, plt: 51800, prev: 12400, tax: 33800, cr: 0, tax_paid: 33800, tax_date: '2027-01-02', jb: 40000, jt: 3200 };
  const errors = await openVat(page, [vatTask('v12', '2026-12', a), vatTask('old', '2026-12', { tax: 9000 }, { client: 'ممول قديم', tax_client_id: '2' })]);
  const o = await page.evaluate(() => {
    hasTax = true; taxFilter = { ...TAX_F0 }; const el = document.createElement('div'); document.getElementById('mainContent').append(el); renderTaxReports(el);
    const r = el.querySelector('.vat-open'), det = () => r.closest('tr').nextElementSibling.hidden, h0 = det(); r.click();
    return { h0, h1: det(), det: el.querySelector('.vat-det').textContent, foot: [...el.querySelector('.vat-rep').rows].pop().textContent, xls: [vatXlsHead().length, vatXlsRow(tasks.find(t => t.id === 'v12').tax_data).length], print: taxRepHtml(taxRows(), false).includes('vat-det') };
  });
  expect([o.h0, o.h1, o.print]).toEqual([true, false, false]);
  expect(o.det).toContain('مشتريات مستوردة'); expect(o.foot).toContain('42,800.00'); expect(o.xls[0]).toBe(o.xls[1]);
  expect(errors).toEqual([]);
});

test('عداد الالتزامات: عدد الممولين وتم التقديم والمتبقي', async ({ page }) => {
  const sent = { sent_date: '2027-01-02' }, pay = { tax_kind: 'payroll' }, two = { client: 'ممول تاني', tax_client_id: '2' };
  const errors = await openVat(page, [vatTask('a', '2026-12', sent), vatTask('b', '2026-12', {}, pay), vatTask('c', '2026-12', { ...sent, tax: 500 }, two)]);
  const o = await page.evaluate(() => { navigateTo('obligations'); obGo({ month: '2027-01' }); const d = obMonthData(); return { t: obTallies(d).map(([n, x]) => [n, x.all, x.sent, x.left]), late: obTally(d.inMonth, '2027-02-01').late, cards: document.querySelectorAll('.ob-tc').length, pdf: obReport().html.includes('عدد الممولين') }; });
  // ممول قدّم القيمة المضافة ولسه المرتبات = متبقي في الإجمالي، والتقديم من غير سداد محسوب تقديم
  expect(o).toEqual({ t: [['كل الالتزامات', 2, 1, 1], ['القيمة المضافة', 2, 2, 0], ['المرتبات', 1, 0, 1]], late: 1, cards: 3, pdf: true });
  expect(errors).toEqual([]);
});

test('بيانات الممول من دليل الحسابات: المتسجل بيفضل، والمختلف عليه «راجع بيانات الممول»', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('__mock_card', JSON.stringify({ tax_office: 'مأمورية المعادي', phone: '01000000001', email: 'dir@test.local', vat_freq: 'quarterly' }));
    const t = { client: 'ممول تجريبي', assignee: 'محاسب تجريبي', reviewer: 'المدير العام', category: 'تأسيس وتعديلات الشركات', stages: [], legal_entity: null, procedure_no: 'P' };
    localStorage.setItem('__mock_exam', JSON.stringify([
      { ...t, id: 't-same', title: 'تأسيس جديد', status: 'مكتمل', legal_entity: 'منشأة فردية' },
      { ...t, id: 't-diff', title: 'تأسيس جديد', status: 'مكتمل', legal_entity: 'شركة مساهمة' },
      { ...t, id: 't-who', title: 'مهمة', status: 'قيد التنفيذ', assignee: 'حد تاني' },
      { ...t, id: 't-old', title: 'مهمة', status: 'مكتمل', assignee: 'حد تاني' },
      { ...t, id: 't-name', title: 'مهمة', status: 'مكتمل', client: 'ممول  تجريبى' },
      { ...t, id: 't-off', title: 'فحص ضريبة الدخل', status: 'مكتمل', exam: { ws: { office: 'مأمورية ضرائب حلوان' } } }]));
    localStorage.setItem('__mock_tables', JSON.stringify({ billing_clients: [{ id: '1', name: 'ممول تجريبي', legal_entity: 'الشركات', active: true, report_whatsapp: '+201000000001', report_email: '', portal_email: 'c1@test.local', portal_phone: '01011111111' }] }));
  });
  const errors = await openApp(page, 'gm');
  const r = await page.evaluate(() => { const f = id => dirTaskRows(tasks.find(t => t.id === id)).map(x => [x.l, x.dir, x.cur]); return ['t-same', 't-diff', 't-who', 't-old', 't-name', 't-off'].map(f); });
  expect(r).toEqual([[], [['الكيان القانوني', 'فردي', 'شركة مساهمة']], [['المحاسب المسؤول', 'محاسب تجريبي', 'حد تاني']], [], [['اسم الممول', 'ممول تجريبي', 'ممول  تجريبى']], [['المأمورية المختصة', 'مأمورية المعادي', 'مأمورية ضرائب حلوان']]]);
  await page.evaluate(() => navigateTo('clients-data'));
  await expect(page.locator('#mainContent .resp-warn')).toContainText('ممول واحد بياناته مختلفة');
  // الواتساب نفس الرقم بكود الدولة، فمش اختلاف. المتسجل «الشركات» لسه زي ما هو
  expect(await page.evaluate(() => [billingClients[0].legal_entity, dirRows('1').filter(x => !x.go || x.go[0] === 'client').map(x => x.l + '|' + x.at)])).toEqual(['الشركات', ['الكيان القانوني|بيانات الممولين', 'الموبايل|موبايل دخول البورتال', 'الإيميل|إيميل دخول البورتال']]);
  await page.locator('#mainContent table .dir-w').first().click();
  await expect(page.locator('#dirM')).toContainText('دليل الحسابات');
  await page.locator('#dirM tr', { hasText: 'الكيان القانوني' }).first().getByRole('button', { name: 'افتحه' }).click();
  await expect(page.locator('#bcEntity')).toHaveValue('الشركات');
  await expect(page.locator('#bcRcEm')).toHaveValue('dir@test.local');      // الفاضي بياخد من الدليل
  await page.evaluate(() => { document.getElementById('bcForm').remove(); navigateTo('tasks-all'); });
  await expect(page.locator('#mainContent table .dir-w')).toHaveCount(4);
  await page.evaluate(() => editTask('t-diff'));
  await expect(page.locator('#dirTask')).toContainText('المسجل «شركة مساهمة»، وفي دليل الحسابات «فردي»');
  await expect(page.locator('#legalEntity')).toHaveValue('شركة مساهمة');
  expect(await page.evaluate(async () => { closeForm(); openForm(); await new Promise(r => setTimeout(r, 300)); document.getElementById('client').value = 'ممول تجريبي'; document.getElementById('category').value = [...document.getElementById('category').options].map(o => o.value).find(c => (PROCEDURES[c] || []).includes('تأسيس جديد')); renderTitleField(document.getElementById('category').value, 'تأسيس جديد'); document.getElementById('title').value = 'تأسيس جديد'; entityToggle(); return [document.getElementById('legalEntity').value, document.getElementById('dirTask').hidden]; })).toEqual(['منشأة فردية', true]);
  expect(errors).toEqual([]);
});

/* ── تاريخ التوقف النهائي على المهمة ── */
const STOP_P = 'التصفية والتوقف النهائي ومحو السجل التجاري';
const stopTask = (d = {}, x = {}) => ({ id: 's1', title: STOP_P, legal_entity: 'منشأة فردية', category: 'تأسيس وتعديلات الشركات', client: 'ممول تجريبي', assignee: 'محاسب تجريبي', reviewer: 'المدير العام', status: 'قيد التنفيذ', due_date: '2027-01-31', created_date: '2027-01-01', created_at: '2027-01-01T08:00:00Z', tax_data: d, stages: [], ...x });
const rxYears = page => page.evaluate(() => Object.fromEntries(rxClientRows(tpClients[0], '2026-12-22').map(x => [x.tax.key, rxLabel(x.c, x.tax, x.ys)])));

test('تاريخ التوقف النهائي: بيتكتب على المهمة، والفحوصات المطلوبة بتقف عنده', async ({ page }) => {
  const errors = await openVat(page, [stopTask()]);
  await page.evaluate(() => navigateTo('required-exams')); await expect(page.locator('#mainContent table')).toBeVisible();
  expect(await rxYears(page)).toMatchObject({ income: '2019 – 2025', payroll: '2021 – 2025' });
  await page.evaluate(() => openStop('s1'));
  for (const bad of ['2099-01-01', '2018-01-01', '']) { await page.fill('#st_date', bad); await page.click('#stopForm .btn-success'); expect(await vatSaved(page)).toBeUndefined(); }      // المستقبل، وقبل بداية النشاط، والفاضي
  await page.fill('#st_date', '2023-06-30'); await page.click('#stopForm .btn-success'); await expect(page.locator('#stopForm')).toHaveCount(0);
  expect(await vatSaved(page)).toEqual({ stop_date: '2023-06-30' });
  await page.evaluate(() => { tasks.find(t => t.id === 's1').tax_data = { stop_date: '2023-06-30' }; navigateTo('required-exams'); });
  await page.evaluate(() => { tasks.find(t => t.id === 's1').tax_data = { stop_date: '2023-06-30' }; rxDraw(); });
  expect(await rxYears(page)).toMatchObject({ income: '2019 – 2023', payroll: '2021 – 2023' });      // سنة التوقف داخلة لحد تاريخه
  await expect(page.locator('#mainContent')).toContainText('آخرها تاريخ التوقف النهائي 2023-06-30');
  expect(await page.evaluate(() => tpPeriods(tpClients[0], tpTax('income'), '2026-12-22').map(p => p.y))).toEqual([2019, 2020, 2021, 2022, 2023]);
  // الموقف لتاريخ قبل التوقف زي ما هو
  expect(await page.evaluate(() => tpPeriods(tpClients[0], tpTax('income'), '2022-03-01').map(p => p.y))).toEqual([2019, 2020, 2021]);
  // حالة الملف: إيقاف النشاط بيفضل ظاهر بتاريخه من الدليل، وترك المكتب بيختفي
  expect(await page.evaluate(() => { const f = tpfFiles[0], out = []; f.card = { end_date: '2022-03-01' };
    for (const s of ['شطب / إيقاف نشاط', 'ترك المكتب', 'مستمر']) { f.file_status = s; out.push([rxRel().length, stopOf(tpClients[0]), dirTaskRows(tasks.find(t => t.id === 's1')).some(r => r.l === 'تاريخ التوقف النهائي')]); } return out; }))
    .toEqual([[1, '2022-03-01', true], [0, '2023-06-30', false], [1, '2023-06-30', false]]);
  expect(errors).toEqual([]);
});
test('تاريخ التوقف النهائي: خانته في نموذج المهمة للإجراء ده بس، والمحاسب مايقفلش المهمة من غيره', async ({ page }) => {
  const errors = await openVat(page, [stopTask({ stop_date: '2023-06-30' })]);
  await page.evaluate(() => editTask('s1')); await expect(page.locator('#stopDate')).toBeVisible(); await expect(page.locator('#stopDate')).toHaveValue('2023-06-30');
  await page.evaluate(() => { closeForm(); tasks.find(t => t.id === 't-2').title = 'استخراج شهادة'; editTask('t-2'); }); await expect(page.locator('#stopBox')).toBeHidden(); await expect(page.locator('#stopDate')).toHaveValue('');
  const w = await page.context().newPage(); await w.addInitScript(t => localStorage.setItem('__mock_exam', JSON.stringify(t)), [stopTask()]);
  errors.push(...await openApp(w, 'worker'));
  await w.evaluate(() => completeTask('s1')); await expect(w.locator('#stopForm')).toContainText('قبل إنهاء المهمة اكتب تاريخ التوقف النهائي');
  expect(errors).toEqual([]);
});
test('حالة الممول مكان واحد: حالة الملف بتوقف الفواتير التلقائية بس', async ({ page }) => {
  const errors = await openApp(page, 'gm'); page.removeAllListeners('dialog'); page.on('dialog', d => d.accept());
  await page.evaluate(async () => { const f = db.from.bind(db); window.__act = []; db.from = n => { const b = f(n); return n !== 'billing_clients' ? b : new Proxy(b, { get: (o, k) => k === 'update' ? v => { window.__act.push(v.active); return f(n); } : o[k] }); }; await fetchBilling(); await fetchTaxpayerFiles(); });
  await page.evaluate(() => { navigateTo('chart-accounts'); });
  const st = async v => { await page.evaluate(() => openTpfForm('TPF-1')); await page.evaluate(v => { const s = document.getElementById('tpf_file_status'); s.add(new Option(v, v)); s.value = v; }, v); await page.locator('#tpfForm .btn-primary, #tpfForm .btn-success').first().click(); await expect(page.locator('#tpfForm')).toHaveCount(0); await page.waitForTimeout(200); return page.evaluate(v => { tpfFiles[0].file_status = v; const c = billingClients.find(x => x.id === '1'), last = window.__act.at(-1); c.active = last; return [window.__act.length, last]; }, v); };
  expect(await st('شطب / إيقاف نشاط')).toEqual([1, false]);
  expect(await st('ترك المكتب')).toEqual([1, false]);                     // واقف أصلاً: مفيش كتابة
  expect(await st('مستمر')).toEqual([2, true]);
  // متوقف: لسه بيظهر في الفاتورة اليدوية وإذن التوريد
  await page.evaluate(() => { billingClients[0].active = false; tpfFiles[0].file_status = 'شطب / إيقاف نشاط'; openInvoiceBuilder(); });
  await expect(page.locator('#invClient option')).toHaveText(['ممول تجريبي (شطب / إيقاف نشاط)']);
  await page.evaluate(() => { document.getElementById('invBuilder').remove(); openReceiptVoucher(); }); await expect(page.locator('#rcClient option')).toHaveCount(1);
  await page.evaluate(() => { document.getElementById('rcForm').remove(); openBillingClientForm('1'); });
  await expect(page.locator('#bcActive')).toHaveCount(0); await expect(page.locator('#bcStatus')).toHaveValue('شطب / إيقاف نشاط');
  // مسجل قبل كده بحالتين مختلفتين: بيتطبق بضغطة
  await page.evaluate(() => { document.getElementById('bcForm').remove(); billingClients[0].active = true; tpClients = []; taxClients = []; dirShow('1'); });
  await page.locator('#dirM button', { hasText: 'طبّق حالة الدليل' }).click(); await expect(page.locator('#dirM')).toHaveCount(0);
  expect(await page.evaluate(() => window.__act.at(-1))).toBe(false);
  expect(errors).toEqual([]);
});
/* ── أثر التوقف النهائي في كل مكان ── */
const openStopCard = async (page, card) => {
  await page.evaluate(() => { chartSel = 'c:' + tpfFiles[0].client_id; navigateTo('chart-accounts'); }); await expect(page.locator('.tcd')).toBeVisible(); await page.waitForTimeout(400);
  await page.evaluate(card => { const f = tpfFiles[0]; f.file_status = 'شطب / إيقاف نشاط'; f.card = card; rxReady = true; rxPrep = TP_BASE.map(t => ({ id: rxId(tpClients[0], t), stage: 'none', last_exam: 'none', note: '' })); stopSplit(); renderChartDetail(); }, card);
};
const retTask = (kind, period, x = {}) => ({ id: `r-${kind}-${period}`, title: 'إقرار ' + kind, category: 'الالتزامات الضريبية', client: 'ممول تجريبي', assignee: 'محاسب تجريبي', reviewer: 'المدير العام', status: 'جديد', tax_kind: kind, tax_period: period, tax_data: {}, due_date: '2026-06-30', created_date: '2026-01-01', stages: [], ...x });
test('التوقف من غير تاريخ: موقف كل ضريبة بيطلب التاريخ بدل ما يحسب لحد النهارده، وبالتاريخ بيقف عنده', async ({ page }) => {
  await cardSet(page, {}); const errors = await openVat(page, []);
  await openStopCard(page, {});
  const need = page.locator('.tcd table .miss[data-f="end_date"]'); await expect(need.first()).toHaveText('اكتب تاريخ التوقف النهائي');
  expect(await page.evaluate(() => [rxClientRows(tpClients[0]).filter(r => r.kind === 'req').length, rxMine().length, dirRows(tpClients[0].id).some(r => r.cur === 'مش مكتوب')])).toEqual([0, 1, true]);
  await need.first().click(); await expect(page.locator('#tcd_end_date')).toBeFocused(); await expect(page.locator('#exBox')).toContainText('اكتب تاريخ التوقف النهائي');
  await page.fill('#tcd_end_date', '2023-06-30'); await page.locator('#tcd_end_date').dispatchEvent('change');
  await expect(page.locator('#exBox')).toContainText('2019 – 2023'); await expect(page.locator('#exBox')).toContainText('30/06/2023');      // قبل الحفظ
  await page.evaluate(() => { document.getElementById('tcdForm').remove(); tpfFiles[0].card = { end_date: '2023-06-30' }; renderChartDetail(); });
  await expect(page.locator('.tcd')).toContainText('حتى تاريخ التوقف النهائي'); await expect(page.locator('.tcd')).toContainText('2019 – 2023'); await expect(need).toHaveCount(0);
  expect(errors).toEqual([]);
});
test('بعد تاريخ التوقف: الإقرارات الفاضية بتختفي من كل القوايم وبترجع لو التاريخ اتغيّر، والفحص الزيادة بيتنبّه عليه', async ({ page }) => {
  await cardSet(page, {}); const errors = await openVat(page, [retTask('vat', '2026-06'), retTask('vat', '2026-07'), retTask('f41', '2026-Q2'), retTask('f41', '2026-Q3'), retTask('income', '2026'), retTask('income', '2027'), retTask('prop', '2027'), retTask('payroll', '2026-08', { tax_data: { tax: '100' } }),
    { ...stopTask(), id: 'ex1', title: 'فحص ضريبة الدخل', exam: { tax: 'ضريبة الدخل', years_from: '2025', years_to: '2027', status: 'docs' } }]);
  const go = d => page.evaluate(d => { const f = tpfFiles[0]; f.file_status = 'شطب / إيقاف نشاط'; f.card = { end_date: d }; stopSplit(); return [tasks.filter(t => /^r-/.test(t.id)).map(t => t.id).sort(), stopHid.length]; }, d);
  expect(await go('2026-06-15')).toEqual([['r-f41-2026-Q2', 'r-income-2026', 'r-payroll-2026-08', 'r-prop-2027', 'r-vat-2026-06'], 3]);
  expect(await page.evaluate(() => dirTaskRows(tasks.find(t => t.id === 'ex1')).filter(r => /سنوات/.test(r.l)).map(r => [r.dir, r.cur]))).toEqual([['آخرها 2026', '2025 – 2027']]);
  await openStopCard(page, { end_date: '2026-06-15' }); await expect(page.locator('.tcd details')).toContainText('(3)');
  expect((await go('2026-07-01'))[1]).toBe(1); expect((await go(''))[1]).toBe(0);
  expect(errors).toEqual([]);
});

test('الممول المستقل: سطر باسمه في خطة الإيراد، والحساب المركزي الفاضي مش بيان ناقص', async ({ page }) => {
  await page.addInitScript(t => { localStorage.setItem('__mock_tables', JSON.stringify(t)); localStorage.setItem('gmDailyShown:u-gm', new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date())); }, {
    billing_clients: [['1', 'ممول أول', 'مجموعة النور'], ['2', 'ممول ثاني', 'مجموعة النور'], ['3', 'مستقل أول', ''], ['4', 'مجموعة النور', null]].map(([id, name, central_account]) => ({ id, name, central_account, legal_entity: 'الفردي', activity_start: '2020-01-01', active: true })),
    billing_services: [['1', 100], ['2', 200], ['3', 50], ['4', 10]].map(([client_id, amount], i) => ({ id: 's' + i, client_id, service_code: 'vat_return', frequency: 'monthly', amount })) });
  const errors = await openApp(page, 'gm');
  await page.evaluate(() => navigateTo('revenue-plan'));
  await page.locator('#plGroup').selectOption('central');
  const det = page.locator('#mainContent table').last().locator('tbody tr');
  await expect(det).toHaveCount(4);                                                          // المجموعة + اتنين مستقلين (واحد اسمه زي المجموعة) + الإجمالي
  await expect(det.nth(0)).toContainText('3,600');
  await expect(det.nth(1)).toContainText('مستقل أول (ممول مستقل)');
  await expect(det.nth(2)).toContainText('مجموعة النور (ممول مستقل)');
  await expect(det.nth(3)).toContainText('4,320');
  const x = await page.evaluate(() => { let o; const f = exportRowsExcel; exportRowsExcel = (...a) => { o = a[2]; }; exportRevenuePlan(); exportRowsExcel = f; return { rows: o.map(r => r[0]), dq: dqScan(['client'])[0].items.filter(i => i.miss.some(m => m[0] === 'central_account')).length, by: [cenByName('ممول أول'), cenByName('مستقل أول'), cenByName('مش متسجل')] }; });
  expect(x.rows).toContain('مستقل أول (ممول مستقل)');
  expect(x).toMatchObject({ dq: 0, by: ['مجموعة النور', 'ممول مستقل', ''] });
  await page.evaluate(() => navigateTo('clients-home'));
  await expect(page.locator('#mainContent')).toContainText('الحسابات المركزية');
  await expect(page.locator('#mainContent .g').first()).toContainText('ملفات ناقصة');
  expect(errors).toEqual([]);
});
