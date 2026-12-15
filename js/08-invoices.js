/* ═══════════════════ INVOICES (الفواتير) ═══════════════════ */
// ───── استيراد دليل الحسابات: يقرأ صفوف "الممولين" فقط ─────
const BILLING_SERVICE_COLS = [
  { code: 'income_return', label: 'إقرار الدخل السنوي', freq: 4, val: 5 },
  { code: 'vat_return', label: 'إقرار القيمة المضافة', freq: 6, val: 7 },
  { code: 'payroll_return', label: 'إقرار المرتبات', freq: 8, val: 9 },
  { code: 'e_invoice', label: 'الفاتورة الإلكترونية', freq: 10, val: 11 },
  { code: 'system_follow', label: 'متابعة المنظومة', freq: 12, val: 13 },
  { code: 'archiving', label: 'أرشفة الملفات', freq: 14, val: 15 }
];
// تصنيف بنود الفواتير: اختر المجموعة أولاً ثم النوع التفصيلي.
// يمكن إضافة مجموعات أو أنواع جديدة هنا دون تغيير منطق الفاتورة.
const INVOICE_ITEM_CATALOG = {
  examinations: { label: 'الفحوصات', items: [
    'فحص القيمة المضافة', 'فحص ضريبة الدخل', 'فحص المرتبات', 'فحص الدخل', 'فحص الدمغة', 'مكافحة التهرب الضريبي'
  ]},
  tax_consulting: { label: 'استشارات ضريبية', items: ['استشارات ضريبية'] },
  final_accounts: { label: 'مراجعة الحسابات الختامية', items: ['مراجعة الحسابات الختامية'] },
  procedures: { label: 'إجراءات وتعديلات', items: [], openTasks: true },
  other_revenue: { label: 'إيرادات أخرى', items: ['بند يدوي / اكتب نوع الإيراد'] }
};
function parseBillingSheet(rows) {
  const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  const FREQ = { 'شهري': 'monthly', 'ربع سنوي': 'quarterly' };
  const MONTH = { 'يناير': 1, 'فبراير': 2, 'مارس': 3, 'ابريل': 4, 'أبريل': 4, 'مايو': 5, 'يونيو': 6, 'يوليو': 7, 'اغسطس': 8, 'أغسطس': 8, 'سبتمبر': 9, 'اكتوبر': 10, 'أكتوبر': 10, 'نوفمبر': 11, 'ديسمبر': 12 };
  const clients = [], warnings = [];
  rows.slice(1).forEach((r, i) => {
    if (clean(r[0]) !== 'الممولين') return;
    const name = clean(r[1]);
    if (!name) return;
    const services = [];
    BILLING_SERVICE_COLS.forEach(c => {
      const raw = clean(r[c.freq]);
      const amount = parseFloat(String(r[c.val] ?? '').replace(/,/g, '')) || 0;
      if (c.code === 'income_return') {
        const m = Object.keys(MONTH).find(k => raw.includes(k));
        if (m && amount > 0) services.push({ code: c.code, frequency: 'annual', amount, billing_month: MONTH[m] });
        else if (raw || amount) warnings.push(`${name}: ${c.label} غير مفهوم ("${raw}")`);
        return;
      }
      if (FREQ[raw]) {
        if (!amount) warnings.push(`${name}: ${c.label} (${raw}) بدون قيمة — اتخطّت`);
        else services.push({ code: c.code, frequency: FREQ[raw], amount, billing_month: null });
      } else if (raw && raw !== 'غير مسجل') warnings.push(`${name}: ${c.label} = "${raw}" — لم تُسجَّل كخدمة، راجعها`);
    });
    clients.push({ name, central_account: clean(r[2]), legal_entity: clean(r[3]), services });
  });
  return { clients, warnings };
}

let billingClients = [], billingServices = [], invoicesList = [], billingReady = null;
let invFilter = { q: '', status: '', month: '' }, invDraft = null, pendingBillingImport = null;
const FREQ_LABEL = { monthly: 'شهري', quarterly: 'ربع سنوي', annual: 'سنوي', none: '—' };
const INV_STATUS = { issued: ['صادرة', 'p-work'], paid: ['مدفوعة', 'p-done'], cancelled: ['ملغاة', 'p-wait'] };
const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

// PostgREST بيرجّع 1000 صف بحد أقصى، فبنجيب على دفعات
async function fetchAllRows(table, order) {
  let out = [], from = 0;
  for (;;) {
    let q = db.from(table).select('*');
    (order || []).forEach(o => { q = q.order(o, { ascending: false }); });
    const { data, error } = await q.range(from, from + 999);
    if (error) return { error };
    out = out.concat(data || []);
    if (!data || data.length < 1000) return { data: out };
    from += 1000;
  }
}

async function fetchBilling() {
  const [c, s, i] = await Promise.all([
    db.from('billing_clients').select('*').order('name'),
    can('revenue') ? fetchAllRows('billing_services') : Promise.resolve({ data: [] }),
    can('revenue') ? fetchAllRows('invoices', ['issue_date', 'created_at']) : Promise.resolve({ data: [] })
  ]);
  billingReady = !(c.error || s.error || i.error);
  billingClients = c.data || []; billingServices = s.data || []; const inv = i.data || [];
  draftInvoices = inv.filter(x => x.status === 'draft'); invoicesList = inv.filter(x => x.status !== 'draft');   // المسودات مش محسوبة في أي رصيد أو تقرير
}

async function renderInvoices(el) {
  if (!can('revenue')) return;
  await fetchBilling();
  const notice = billingReady === false ? `<div class="panel" style="border-right:4px solid var(--red);margin-bottom:14px"><b>جداول الفواتير غير موجودة.</b>
    <p class="muted" style="margin-top:6px">شغّل ملف <code>sql/billing.sql</code> في Supabase → SQL Editor ثم أعد تحميل الصفحة.</p></div>` : '';
  el.innerHTML = `
    <div class="section-title"><span class="accent">🧾</span> ${INVOICE_TITLE}
      <span style="margin-right:auto;display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn-success btn-sm" onclick="openInvoiceBuilder()">＋ فاتورة جديدة</button>
        <button class="btn-gold btn-sm" onclick="openGenerateInvoices()">⚙ تجهيز مسودات شهر</button>
      </span></div>
    ${notice}
    <div id="invoicesBody"></div>`;
  renderInvoicesTab();
}

function filteredInvoices() {
  const f = invFilter, q = f.q.trim().toLowerCase();
  return invoicesList.filter(i => (!q || i.client_name.toLowerCase().includes(q) || i.invoice_no.toLowerCase().includes(q))
    && (f.status ? i.status === f.status : !(i.status === 'cancelled' && /^مسودة/.test(i.invoice_no))) && (!f.month || (i.issue_date || '').startsWith(f.month)));
}

function renderInvoicesTab() {
  const typing = document.activeElement?.id === 'invQ';     // البحث كان بيفقد التركيز بعد أول حرف لأن الجدول بيترسم من جديد
  const list = filteredInvoices(), shown = list.slice(0, 300);
  const live = list.filter(i => i.status !== 'cancelled');
  const total = live.reduce((a, i) => a + Number(i.total), 0), paid = live.filter(i => i.status === 'paid').reduce((a, i) => a + Number(i.total), 0);
  document.getElementById('invoicesBody').innerHTML = draftsPanel() + `
    <div class="panel"><h2>الفواتير الصادرة</h2><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <input type="text" id="invQ" placeholder="بحث باسم العميل أو رقم الفاتورة" value="${esc(invFilter.q)}" oninput="invFilter.q=this.value;renderInvoicesTab()" style="flex:1;min-width:200px">
      <input type="month" value="${esc(invFilter.month)}" onchange="invFilter.month=this.value;renderInvoicesTab()">
      <select onchange="invFilter.status=this.value;renderInvoicesTab()"><option value="">كل الحالات</option>
        ${Object.entries(INV_STATUS).map(([k, v]) => `<option value="${k}" ${invFilter.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>
    </div>
    <div class="dep-box" style="background:#fff6df;color:var(--navy);font-weight:700;flex-wrap:wrap;gap:12px">
      <span>عدد الفواتير: ${list.length}</span><span>الإجمالي: ${fmtMoney(total)} ج.م</span><span style="color:var(--green)">المحصّل: ${fmtMoney(paid)}</span><span style="color:var(--red)">المتبقي: ${fmtMoney(total - paid)}</span></div>
    ${shown.length ? `<div class="tablewrap"><table><thead><tr><th>رقم الفاتورة</th><th>التاريخ</th><th>العميل</th><th>الفترة</th><th>الإجمالي</th><th>الحالة</th><th>إجراء</th></tr></thead>
    <tbody>${shown.map(i => `<tr${i.status === 'cancelled' ? ' style="opacity:.5"' : ''}>
      <td><b>${esc(i.invoice_no)}</b>${i.auto ? ' <span class="muted" title="تلقائية">⚙</span>' : ''}</td><td>${esc(i.issue_date)}</td><td style="text-align:right">${esc(i.client_name)}</td>
      <td>${esc(i.period_label || '—')}</td><td><b>${fmtMoney(i.total)}</b></td>
      <td><select onchange="setInvoiceStatus('${i.id}',this.value)">${Object.entries(INV_STATUS).map(([k, v]) => `<option value="${k}" ${i.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></td>
      <td><button class="btn-ghost btn-sm" onclick="viewInvoice('${i.id}')">👁 عرض</button> <button class="btn-ghost btn-sm" onclick="printInvoice('${i.id}')">🖨 طباعة / PDF</button></td></tr>`).join('')}</tbody></table></div>
    ${list.length > shown.length ? `<p class="muted" style="margin-top:8px">معروض أول ${shown.length} من ${list.length} — استخدم البحث أو الشهر للتضييق.</p>` : ''}`
    : '<div class="empty">لا توجد فواتير — اضغط "توليد فواتير شهر" أو "فاتورة جديدة"</div>'}</div>`;
  if (typing) { const q = document.getElementById('invQ'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}

async function setInvoiceStatus(id, status) {
  if (!can('revenue')) return showToast('متاح للمدير فقط');
  const { error } = await db.from('invoices').update({ status }).eq('id', id);
  if (error) return showToast('خطأ: ' + error.message);
  const inv = invoicesList.find(x => x.id === id); if (inv) inv.status = status;
  await logActivity('user', 'تغيير حالة فاتورة', `${inv ? inv.invoice_no : id} → ${INV_STATUS[status][0]}`);
  renderInvoicesTab();
}

function printInvoice(id) {
  const inv = invoicesList.find(x => x.id === id); if (!inv) return;
  const rows = (inv.items || []).map((it, n) => `<tr><td>${n + 1}</td><td style="text-align:right">${esc(it.description)}</td><td>${fmtMoney(it.amount)}</td></tr>`).join('');
  printFinancial(`${INVOICE_TITLE} رقم ${inv.invoice_no}`, `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 24px;margin:10px 0 16px;font-size:13px">
      <div><b>العميل:</b> ${esc(inv.client_name)}</div><div><b>رقم الفاتورة:</b> ${esc(inv.invoice_no)}</div>
      <div><b>الفترة:</b> ${esc(inv.period_label || '—')}</div><div><b>تاريخ الإصدار:</b> ${esc(inv.issue_date)}</div></div>
    <div class="tablewrap"><table><thead><tr><th style="width:40px">#</th><th>البيان</th><th style="width:120px">المبلغ (ج.م)</th></tr></thead>
      <tbody>${rows}<tr class="stages-total"><td colspan="2" style="text-align:left">الإجمالي</td><td>${fmtMoney(inv.total)}</td></tr></tbody></table></div>
    ${inv.notes ? `<p style="margin-top:12px;font-size:12px"><b>ملاحظات:</b> ${esc(inv.notes)}</p>` : ''}
    <p style="margin-top:28px;font-size:12px;text-align:center;color:#666">شكراً لتعاملكم معنا</p>`);
}

/* ── فاتورة يدوية لأي عميل في أي وقت ── */
function openInvoiceBuilder() {
  if (!can('revenue')) return showToast('متاح للمدير فقط');
  if (!billingClients.length) return showToast('استورد الممولين من Excel أولاً');
  const now = new Date(), ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  invDraft = { client_id: billingClients[0].id, month: ym, items: [] };
  document.getElementById('mainContent').insertAdjacentHTML('beforeend', `<div class="modal show" id="invBuilder"><div class="modalbox" style="width:min(760px,100%)">
    <div class="modalhead"><h2>🧾 ${INVOICE_TITLE}</h2><button class="btn-ghost btn-sm" onclick="document.getElementById('invBuilder').remove()">إغلاق ✕</button></div>
    <div class="grid2" style="gap:10px">
      <div class="form-group"><label>العميل *</label><select id="invClient" onchange="invDraft.client_id=this.value;invDraft.items=[];renderInvItems();renderInvoiceOpenTasks()">
        ${billingClients.filter(c => c.active).map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
      <div class="form-group"><label>تاريخ الإصدار</label><input type="date" id="invDate" value="${todayStr()}"></div>
      <div class="form-group"><label>الشهر</label><input type="month" id="invMonth" value="${ym}" onchange="invDraft.month=this.value"></div>
      <div class="form-group"><label>وصف الفترة (يظهر في الفاتورة)</label><input type="text" id="invPeriod" placeholder="مثلاً: ديسمبر 2026"></div></div>
    <div class="panel" style="margin:12px 0;background:var(--cream)"><h2 style="font-size:14px">إضافة بند من أنواع الإجراءات</h2><p class="muted" style="margin:6px 0 10px">اختر التصنيف، ثم البند التفصيلي، ثم الإجراء المفتوح من مهام هذا العميل.</p><div class="grid2" style="gap:10px;margin-top:8px"><div class="form-group"><label>نوع الإجراء</label><select id="invItemGroup" onchange="renderInvoiceItemTypes()"><option value="">اختر النوع</option>${Object.entries(INVOICE_ITEM_CATALOG).map(([k,v])=>`<option value="${k}">${v.label}</option>`).join('')}</select></div><div class="form-group"><label>البند التفصيلي</label><select id="invItemType" disabled onchange="renderInvoiceOpenTasks()"><option>اختر النوع أولاً</option></select></div></div><div class="form-group"><label>الإجراءات المفتوحة للعميل</label><select id="invOpenTask" disabled><option>اختر العميل والبند أولاً</option></select></div><button class="btn-success btn-sm" onclick="addCatalogInvoiceItem()">＋ إضافة البند للفاتورة</button></div>
    <div style="margin-bottom:10px"><button class="btn-gold btn-sm" onclick="suggestInvoiceItems()">✨ اقتراح البنود من جدول الأتعاب</button>
      <button class="btn-ghost btn-sm" onclick="addInvoiceLine()">＋ بند يدوي</button></div>
    <div class="tablewrap"><table><thead><tr><th>البيان</th><th style="width:130px">المبلغ</th><th style="width:50px"></th></tr></thead><tbody id="invItems"></tbody></table></div>
    <div class="dep-box" style="background:#e1f3e8;color:#167044;font-weight:700;margin-top:12px"><span>الإجمالي</span><span id="invTotal">0</span></div>
    <div class="form-group"><label>ملاحظات</label><textarea id="invNotes"></textarea></div>
    <div class="actions" style="justify-content:flex-start"><button class="btn-primary" onclick="saveInvoice(false)">✓ إصدار الفاتورة</button>
      <button class="btn-gold" onclick="saveInvoice(true)">🖨 إصدار وطباعة</button></div></div></div>`);
  invDraft.client_id = document.getElementById('invClient').value;
  renderInvItems();
}

async function suggestInvoiceItems() {
  const m = document.getElementById('invMonth').value;
  if (!m) return showToast('اختر الشهر');
  const { data, error } = await db.rpc('billing_preview', { p_client: invDraft.client_id, p_month: m + '-01' });
  if (error) return showToast('خطأ: ' + error.message);
  invDraft.items = (data || []).map(x => ({ description: x.description, amount: Number(x.amount), code: x.code }));
  const [y, mm] = m.split('-'); document.getElementById('invPeriod').value = `${AR_MONTHS[+mm - 1]} ${y}`;
  if (!invDraft.items.length) showToast('لا توجد خدمات مستحقة للعميل ده في الشهر ده — أضف بنود يدوياً');
  renderInvItems();
}

function addInvoiceLine() { invDraft.items.push({ description: '', amount: '' }); renderInvItems(); }
function renderInvItems() {
  document.getElementById('invItems').innerHTML = invDraft.items.map((it, i) => `<tr>
    <td><input type="text" value="${esc(it.description)}" oninput="invDraft.items[${i}].description=this.value"></td>
    <td><input type="number" min="0" step="0.01" class="money" value="${esc(it.amount)}" oninput="invDraft.items[${i}].amount=this.value;updateInvTotal()"></td>
    <td><button class="btn-danger btn-sm" onclick="invDraft.items.splice(${i},1);renderInvItems()">✕</button></td></tr>`).join('')
    || '<tr><td colspan="3" class="empty">لا توجد بنود — اضغط "اقتراح" أو "بند يدوي"</td></tr>';
  updateInvTotal();
}
function updateInvTotal() { document.getElementById('invTotal').textContent = fmtMoney(invDraft.items.reduce((a, x) => a + toAmount(x.amount), 0)) + ' ج.م'; }

async function saveInvoice(print) {
  if (!can('revenue')) return showToast('متاح للمدير فقط');
  const c = billingClients.find(x => x.id === invDraft.client_id);
  const items = invDraft.items.map(x => ({ code: x.code || 'custom', description: (x.description || '').trim(), amount: toAmount(x.amount) })).filter(x => x.description && x.amount);
  if (!c) return showToast('اختر العميل');
  if (!items.length) return showToast('أضف بنداً واحداً على الأقل');
  const row = { id: genId('INV'), client_id: c.id, client_name: c.name, issue_date: document.getElementById('invDate').value || todayStr(),
    period_label: document.getElementById('invPeriod').value.trim(), items, total: Math.round(items.reduce((a, x) => a + x.amount, 0) * 100) / 100,
    status: 'issued', auto: false, notes: document.getElementById('invNotes').value.trim(), created_by: currentUser.name };
  const { data, error } = await db.from('invoices').insert(row).select().single();
  if (error) return showToast('خطأ: ' + error.message);
  await logActivity('user', 'إصدار فاتورة', `${data.invoice_no} — ${c.name}`);
  showToast('تم إصدار الفاتورة ✓');
  await renderInvoices(document.getElementById('mainContent'));
  if (print) printInvoice(data.id);
}

/* ── توليد فواتير شهر (نفس الدالة اللي بيشغلها الجدول الزمني تلقائياً كل شهر) ── */
function openGenerateInvoices() {
  const now = new Date(), ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  document.getElementById('mainContent').insertAdjacentHTML('beforeend', `<div class="modal show" id="genInv"><div class="modalbox" style="width:min(420px,100%)">
    <div class="modalhead"><h2>⚙ تجهيز مسودات فواتير شهر</h2><button class="btn-ghost btn-sm" onclick="document.getElementById('genInv').remove()">إغلاق ✕</button></div>
    <p class="muted" style="margin-bottom:10px">بيجهّز مسودة لكل عميل عليه خدمات مستحقة في الشهر ده حسب خطة الأتعاب، وبتستنى تأكيدك قبل الإصدار. بداية من يناير 2027، ومش بيكرر اللي اتعمل قبل كده.</p>
    <div class="form-group"><label>الشهر</label><input type="month" id="genMonth" min="${AUTO_INVOICE_START}" value="${ym < AUTO_INVOICE_START ? AUTO_INVOICE_START : ym}"></div>
    <button class="btn-primary" id="genBtn" onclick="runGenerateInvoices()">تجهيز المسودات</button></div></div>`);
}
async function runGenerateInvoices() {
  if (!can('revenue')) return showToast('متاح للمدير فقط');
  const m = document.getElementById('genMonth').value; if (!m) return showToast('اختر الشهر');
  if (m < AUTO_INVOICE_START) return showToast('الفوترة التلقائية بداية من يناير 2027');
  const b = document.getElementById('genBtn'); b.disabled = true;
  const { data, error } = await db.rpc('generate_invoices', { p_month: m + '-01' });
  b.disabled = false;
  if (error) return showToast('خطأ: ' + error.message);
  await logActivity('user', 'توليد فواتير', `${m}: ${data} فاتورة جديدة`);
  showToast(data ? `تم تجهيز ${data} مسودة — راجعها وأكّدها ✓` : 'مفيش مسودات جديدة للشهر ده');
  draftMonth = m;
  await renderInvoices(document.getElementById('mainContent')); refreshGmAlerts();
}

/* ── جدول أتعاب الممولين ── */
async function renderClientsData(el) {
  if (!pcan('clients-data')) return;
  const gm = isGM(), ed = pcan('clients-data', 'e');
  await fetchBilling();
  const by = {}; billingServices.forEach(s => { (by[s.client_id] = by[s.client_id] || {})[s.service_code] = s; });
  const labelFor = code => BILLING_SERVICE_COLS.find(x => x.code === code)?.label || code;
  const serviceSummary = c => Object.values(by[c.id] || {}).map(s => `${labelFor(s.service_code)} (${fmtMoney(s.amount)} ج.م — ${FREQ_LABEL[s.frequency] || '—'})`).join('، ') || (can('revenue') ? 'لا توجد خدمات مسجلة' : '🔒');
  el.innerHTML = `<div class="section-title"><span class="accent">👥</span> ${gm ? 'بيانات العملاء وجدول الأتعاب' : 'بيانات العملاء'}
    <span style="margin-right:auto;display:flex;gap:6px;flex-wrap:wrap">${ed ? `<button class="btn-success btn-sm" onclick="openBillingClientForm()">＋ عميل جديد</button>` : ''}${gm ? `<button class="btn-ghost btn-sm" onclick="document.getElementById('billingImportFileClients').click()">📥 استيراد Excel</button>` : ''}<input type="file" id="billingImportFileClients" accept=".xlsx,.xls" style="display:none" onchange="handleBillingImport(this)"></span></div>
    ${billingReady===false?'<div class="panel" style="border-right:4px solid var(--red);margin-bottom:14px">شغّل <code>sql/billing.sql</code> في Supabase لإتاحة بيانات العملاء.</div>':''}
    ${planStrip()}<div class="panel">${billingClients.length?`<div class="tablewrap"><table><thead><tr><th>العميل</th><th>الكيان</th><th>الحساب المركزي</th>${gm ? '<th>الخدمات والأتعاب</th><th>الإيراد المخطط سنوياً</th>' : ''}${ed ? '<th>إجراء</th>' : ''}</tr></thead><tbody>${billingClients.map(c=>`<tr${c.active?'':' style="opacity:.5"'}><td><b>${esc(c.name)}</b></td><td>${esc(c.legal_entity||'—')}</td><td>${esc(c.central_account||'—')}</td>${gm ? `<td>${esc(serviceSummary(c))}</td><td><b>${fmtMoney(planClientAnnual(c.id))}</b></td>` : ''}${ed ? `<td><button class="btn-ghost btn-sm" onclick="openBillingClientForm('${c.id}')">تعديل</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`:'<div class="empty">لا توجد بيانات عملاء بعد — أضف عميلاً أو استورد ملف Excel.</div>'}</div>`;
}

function renderScheduleTab() {
  const by = {}; billingServices.forEach(s => { (by[s.client_id] = by[s.client_id] || {})[s.service_code] = s; });
  const cell = (c, code) => { const s = (by[c.id] || {})[code]; return s ? `${fmtMoney(s.amount)}<br><small class="muted">${FREQ_LABEL[s.frequency]}</small>` : '<span class="muted">—</span>'; };
  document.getElementById('invoicesBody').innerHTML = `<div class="panel">
    <div style="display:flex;gap:8px;margin-bottom:12px"><button class="btn-success btn-sm" onclick="openNewAccount()">＋ حساب جديد</button></div>
    ${billingClients.length ? `<div class="tablewrap"><table><thead><tr><th>الممول</th><th>الكيان</th><th>المركزي</th>${BILLING_SERVICE_COLS.map(c => `<th>${c.label}</th>`).join('')}<th></th></tr></thead>
    <tbody>${billingClients.map(c => `<tr${c.active ? '' : ' style="opacity:.5"'}><td style="text-align:right"><b>${esc(c.name)}</b></td><td>${esc(c.legal_entity || '—')}</td><td>${esc(c.central_account || '—')}</td>
      ${BILLING_SERVICE_COLS.map(sc => `<td>${cell(c, sc.code)}</td>`).join('')}
      <td><button class="btn-ghost btn-sm" onclick="openBillingClientForm('${c.id}')">تعديل</button></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty">لا يوجد ممولين — استورد ملف دليل الحسابات بزر "استيراد من Excel"</div>'}</div>`;
}

function openBillingClientForm(id = '') {
  if (!(pcan('clients-data', 'e') || (!id && can('chart')))) return denied();
  const c = billingClients.find(x => x.id === id) || { active: true, legal_entity: 'الفردي' };
  const sv = {}; billingServices.filter(s => s.client_id === id).forEach(s => { sv[s.service_code] = s; });
  const opt = (v, cur, l) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`;
  document.getElementById('mainContent').insertAdjacentHTML('beforeend', `<div class="modal show" id="bcForm"><div class="modalbox" style="width:min(720px,100%)">
    <div class="modalhead"><h2>${id ? 'تعديل' : 'إضافة'} ممول</h2><button class="btn-ghost btn-sm" onclick="document.getElementById('bcForm').remove()">إغلاق ✕</button></div>
    <div class="grid2" style="gap:10px"><div class="form-group"><label>اسم الممول *</label><input id="bcName" value="${esc(c.name || '')}"></div>
      <div class="form-group"><label>الكيان القانوني</label><select id="bcEntity">${opt('الفردي', c.legal_entity, 'الفردي')}${opt('الشركات', c.legal_entity, 'الشركات')}</select></div>
      <div class="form-group"><label>الحساب المركزي</label>${centralSelectHtml((c.central_account || '').trim())}</div>
      <div class="form-group"><label>الحالة</label><select id="bcActive">${opt('1', c.active ? '1' : '0', 'نشط (يُصدر له فواتير)')}${opt('0', c.active ? '1' : '0', 'موقوف')}</select></div></div>
    ${planCopyHtml(id)}
    <div class="tablewrap" style="${can('revenue') ? '' : 'display:none'}"><table><thead><tr><th>الخدمة</th><th>الدورية</th><th>القيمة</th></tr></thead><tbody>
    ${BILLING_SERVICE_COLS.map(sc => { const s = sv[sc.code] || { frequency: 'none', amount: '' }, annual = sc.code === 'income_return'; return `<tr><td style="text-align:right">${sc.label}</td>
      <td><select id="bs_f_${sc.code}">${opt('none', s.frequency, 'غير مسجل / لا يوجد')}${annual ? opt('annual', s.frequency, 'سنوي') : opt('monthly', s.frequency, 'شهري') + opt('quarterly', s.frequency, 'ربع سنوي')}</select>
      ${annual ? `<input type="number" min="1" max="12" id="bs_m_${sc.code}" value="${s.billing_month || 4}" title="شهر الاستحقاق (3 أفراد / 4 شركات)" style="width:70px;margin-top:4px">` : ''}</td>
      <td><input type="number" min="0" step="0.01" class="money" id="bs_a_${sc.code}" value="${esc(s.amount)}"></td></tr>`; }).join('')}
    </tbody></table></div>
    <div class="actions" style="justify-content:flex-start;margin-top:12px"><button class="btn-primary" onclick="saveBillingClient('${id}')">حفظ</button></div></div></div>`);
}

/* نفس خطة أتعاب عميل تاني: بتملا الخانات بس، ومفيش حاجة بتتسجل غير بعد "حفظ" */
const planRows = cid => BILLING_SERVICE_COLS.map(sc => billingServices.find(s => s.client_id === cid && s.service_code === sc.code && s.frequency !== 'none' && +s.amount > 0)).filter(Boolean);
const planSources = exceptId => billingClients.filter(c => c.id !== exceptId && planRows(c.id).length);

function planCopyHtml(id) {
  if (!can('revenue')) return '';
  const list = planSources(id);
  if (!list.length) return '';
  return `<div class="form-group" style="border:1px dashed var(--gold,#C79A2B);border-radius:10px;padding:10px 12px;margin:4px 0 12px"><label for="bcPlanFrom">✨ نفس خطة أتعاب عميل تاني (اختياري)</label>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><input id="bcPlanFrom" list="bcPlanList" autocomplete="off" placeholder="اكتب أو اختار اسم العميل" style="flex:1 1 220px;width:auto" oninput="previewPlanCopy('${id}')" onkeydown="if(event.key==='Enter'){event.preventDefault();applyPlanCopy('${id}')}">
      <button type="button" class="btn-gold btn-sm" id="bcPlanBtn" disabled onclick="applyPlanCopy('${id}')">نفّذ نفس الخطة</button></div>
    <datalist id="bcPlanList">${list.map(c => `<option value="${esc(c.name)}"></option>`).join('')}</datalist>
    <p class="muted" id="bcPlanHint" style="margin-top:6px"></p></div>`;
}

const planSource = id => { const n = document.getElementById('bcPlanFrom').value.trim(); return n ? planSources(id).find(c => c.name.trim() === n) : null; };

function previewPlanCopy(id) {
  const src = planSource(id), typed = document.getElementById('bcPlanFrom').value.trim();
  document.getElementById('bcPlanBtn').disabled = !src;
  document.getElementById('bcPlanHint').textContent = src
    ? planRows(src.id).map(s => `${BILLING_SERVICE_COLS.find(x => x.code === s.service_code).label}: ${fmtMoney(s.amount)} ج.م ${FREQ_LABEL[s.frequency]}${s.frequency === 'annual' ? ` (شهر ${s.billing_month || 4})` : ''}`).join(' • ') + ` — الإجمالي سنوياً: ${fmtMoney(planClientAnnual(src.id))} ج.م`
    : typed && !planSources(id).some(c => c.name.includes(typed)) ? 'مفيش عميل بالاسم ده ليه خطة أتعاب مسجلة.' : '';
}

function applyPlanCopy(id) {
  const src = planSource(id);
  if (!src) return showToast('اختار اسم عميل من القائمة');
  const rows = planRows(src.id);
  BILLING_SERVICE_COLS.forEach(sc => {
    const s = rows.find(x => x.service_code === sc.code), month = document.getElementById('bs_m_' + sc.code);
    const freq = document.getElementById('bs_f_' + sc.code), want = s ? s.frequency : 'none';
    if (![...freq.options].some(o => o.value === want)) freq.add(new Option(FREQ_LABEL[want], want));   // دورية مستوردة من Excel ومش في القائمة
    freq.value = want;
    document.getElementById('bs_a_' + sc.code).value = s ? s.amount : '';
    if (month && s) month.value = s.billing_month || 4;
  });
  const other = src.legal_entity && src.legal_entity !== document.getElementById('bcEntity').value && rows.some(s => s.frequency === 'annual');
  document.getElementById('bcPlanHint').textContent = `اتنقلت خطة «${src.name}». راجع القيم واضغط حفظ.` + (other ? ' خد بالك: الكيان القانوني مختلف، راجع شهر استحقاق إقرار الدخل.' : '');
  showToast('اتنقلت الخطة — اضغط حفظ');
}

async function saveBillingClient(id) {
  if (!(pcan('clients-data', 'e') || (!id && can('chart')))) return denied();
  const name = document.getElementById('bcName').value.trim();
  if (!name) return showToast('اسم الممول مطلوب');
  const cid = id || genId('BC');
  const crow = { name, legal_entity: document.getElementById('bcEntity').value, central_account: centralValue(), active: document.getElementById('bcActive').value === '1' };
  const { error } = id ? await db.from('billing_clients').update(crow).eq('id', id) : await db.from('billing_clients').insert({ id: cid, ...crow });
  if (error) return showToast('خطأ: ' + error.message);
  const noFees = !can('revenue');
  const rows = noFees ? [] : BILLING_SERVICE_COLS.map(sc => {
    const f = document.getElementById('bs_f_' + sc.code).value, a = toAmount(document.getElementById('bs_a_' + sc.code).value);
    return f !== 'none' && a ? { id: genId('BS'), client_id: cid, service_code: sc.code, frequency: f, amount: a,
      billing_month: sc.code === 'income_return' ? (parseInt(document.getElementById('bs_m_' + sc.code).value) || 4) : null } : null;
  }).filter(Boolean);
  const del = noFees ? { error: null } : await db.from('billing_services').delete().eq('client_id', cid);
  if (del.error) return showToast('خطأ: ' + del.error.message);
  if (rows.length) { const ins = await db.from('billing_services').insert(rows); if (ins.error) return showToast('خطأ: ' + ins.error.message); }
  showToast('تم حفظ الممول ✓');
  document.getElementById('bcForm').remove();
  await fetchBilling();
  navigateTo(currentView === 'chart-accounts' ? 'chart-accounts' : 'clients-data');
}

/* ── استيراد دليل الحسابات من Excel ── */
function handleBillingImport(input) {
  const file = input.files[0]; input.value = '';
  if (!file || !can('revenue')) return;
  if (typeof XLSX === 'undefined') return showToast('تعذر تحميل مكتبة Excel');
  const rd = new FileReader();
  rd.onload = e => {
    try {
      const wb = XLSX.read(e.target.result, { type: 'array' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
      const parsed = parseBillingSheet(rows);
      if (!parsed.clients.length) return showToast('مفيش صفوف "الممولين" في الملف ده');
      pendingBillingImport = parsed;
      const svc = parsed.clients.reduce((a, c) => a + c.services.length, 0), existing = new Set(billingClients.map(c => c.name));
      const upd = parsed.clients.filter(c => existing.has(c.name)).length;
      document.getElementById('mainContent').insertAdjacentHTML('beforeend', `<div class="modal show" id="impPrev"><div class="modalbox" style="width:min(640px,100%)">
        <div class="modalhead"><h2>📥 استيراد الممولين</h2><button class="btn-ghost btn-sm" onclick="document.getElementById('impPrev').remove()">إلغاء ✕</button></div>
        <p>هيتم استيراد <b>${parsed.clients.length}</b> ممول و<b>${svc}</b> خدمة (منهم <b>${upd}</b> موجودين وهيتحدّث جدول أتعابهم).</p>
        ${parsed.warnings.length ? `<div class="dep-box" style="background:#fff6df;display:block"><b>${parsed.warnings.length} ملاحظة محتاجة مراجعة (مش هتتسجل كخدمات):</b>
          <ul style="margin:6px 18px;font-size:12px;max-height:180px;overflow:auto">${parsed.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
        <p class="muted" style="margin-bottom:10px">الفواتير اللي اتعملت قبل كده مش بتتأثر.</p>
        <button class="btn-primary" id="impBtn" onclick="confirmBillingImport()">تأكيد الاستيراد</button></div></div>`);
    } catch (err) { showToast('تعذر قراءة الملف: ' + err.message); }
  };
  rd.readAsArrayBuffer(file);
}

async function confirmBillingImport() {
  if (!can('revenue') || !pendingBillingImport) return;
  const btn = document.getElementById('impBtn'); btn.disabled = true;
  const byName = new Map(billingClients.map(c => [c.name, c.id]));
  const cl = [], sv = [];
  pendingBillingImport.clients.forEach(c => {
    const id = byName.get(c.name) || genId('BC');
    cl.push({ id, name: c.name, central_account: c.central_account, legal_entity: c.legal_entity, active: true });
    c.services.forEach(s => sv.push({ id: genId('BS'), client_id: id, service_code: s.code, frequency: s.frequency, amount: s.amount, billing_month: s.billing_month }));
  });
  const fail = m => { btn.disabled = false; showToast('خطأ: ' + m); };
  for (let i = 0; i < cl.length; i += 200) { const r = await db.from('billing_clients').upsert(cl.slice(i, i + 200), { onConflict: 'name' }); if (r.error) return fail(r.error.message); }
  const ids = cl.map(c => c.id);
  for (let i = 0; i < ids.length; i += 100) { const r = await db.from('billing_services').delete().in('client_id', ids.slice(i, i + 100)); if (r.error) return fail(r.error.message); }
  for (let i = 0; i < sv.length; i += 200) { const r = await db.from('billing_services').insert(sv.slice(i, i + 200)); if (r.error) return fail(r.error.message); }
  await logActivity('user', 'استيراد ممولين', `${cl.length} ممول / ${sv.length} خدمة`);
  showToast(`تم استيراد ${cl.length} ممول ✓`);
  pendingBillingImport = null;
  document.getElementById('impPrev').remove();
  await fetchBilling();
  navigateTo(currentView === 'chart-accounts' ? 'chart-accounts' : 'clients-data');
}
