/* ───────── مصروفات المكتب: أذون الصرف الموجّهة لمصروفات المكتب بتظهر في تقريرها ───────── */
function mergeOfficeVouchers(office, disbs) {
  const v = (disbs || []).filter(x => x.direction === 'office').map(x => ({
    id: 'PV:' + x.id, expense_date: x.transaction_date, category: x.expense_item || x.description,
    description: `إذن صرف ${x.voucher_no || ''} — ${x.employee_name || ''}`.trim(), amount: x.amount,
    payment_method: 'عهدة موظف', notes: x.notes || '', _voucher: true }));
  return [...office, ...v].sort((a, b) => String(b.expense_date || '').localeCompare(String(a.expense_date || '')));
}

/* ───────── التنقل بين السجلات: الأول / السابق / التالي / الأخير ───────── */
const byDate = (df, nf) => (a, b) => String(a[df] || '').localeCompare(String(b[df] || '')) || String(a[nf] || '').localeCompare(String(b[nf] || ''), undefined, { numeric: true });
function navBar(ids, id, fn) {          // الترتيب من الأقدم للأحدث: الأول = الأقدم، الأخير = الأحدث
  const i = ids.indexOf(id), n = ids.length; if (i < 0) return '';
  const b = (label, t, off) => `<button type="button" class="btn-ghost btn-sm" ${off ? 'disabled' : `onclick="${fn}('${t}')"`}>${label}</button>`;
  return `<div class="rec-nav">${b('⏮ الأول', ids[0], i === 0)}${b('◀ السابق', ids[i - 1], i === 0)}<span class="rec-pos">${i + 1} / ${n}</span>${b('التالي ▶', ids[i + 1], i === n - 1)}${b('الأخير ⏭', ids[n - 1], i === n - 1)}</div>`;
}
function viewInvoice(id) {
  const inv = invoicesList.find(x => x.id === id); if (!inv) return;
  let ids = filteredInvoices().slice().sort(byDate('issue_date', 'invoice_no')).map(x => x.id);
  if (!ids.includes(id)) ids = invoicesList.slice().sort(byDate('issue_date', 'invoice_no')).map(x => x.id);
  const rows = (inv.items || []).map((it, n) => `<tr><td>${n + 1}</td><td style="text-align:right">${esc(it.description)}</td><td>${fmtMoney(it.amount)}</td></tr>`);
  rows.push(`<tr class="stages-total"><td colspan="2">الإجمالي</td><td>${fmtMoney(inv.total)}</td></tr>`);
  openVModal('invView', `🧾 ${INVOICE_TITLE}`, `${navBar(ids, id, 'viewInvoice')}
    ${voucherMeta([['رقم الفاتورة', inv.invoice_no], ['التاريخ', inv.issue_date], ['الممول', inv.client_name], ['الفترة', inv.period_label], ['الحالة', (INV_STATUS[inv.status] || [''])[0]]])}
    ${vTable(['#', 'البيان', 'المبلغ (ج.م)'], rows, '')}
    ${inv.notes ? `<p style="margin-top:10px;font-size:13px"><b>ملاحظات:</b> ${esc(inv.notes)}</p>` : ''}
    <div class="actions" style="margin-top:12px"><button class="btn-primary btn-sm" onclick="printInvoice('${id}')">🖨 طباعة / PDF</button>
      <button class="btn-ghost btn-sm" data-s="c:${esc(inv.client_name)}" onclick="document.getElementById('invView').remove();openStatementFor(this.dataset.s)">📄 كشف حساب الممول</button></div>`, 640);
}
function viewDisbursementVoucher(id) {
  const v = employeeDisbursements.find(x => x.id === id); if (!v) return;
  const ids = employeeDisbursements.filter(x => x.voucher_no).slice().sort(byDate('transaction_date', 'voucher_no')).map(x => x.id);
  openVModal('pvView', '− إذن صرف نقدية', `${navBar(ids, id, 'viewDisbursementVoucher')}
    ${voucherMeta([['رقم الإذن', v.voucher_no], ['التاريخ', v.transaction_date], ['الموظف', v.employee_name], ['التوجيه', v.direction === 'office' ? 'مصروفات المكتب' : ''], ['بند المصروف', v.expense_item || v.description], ['المبلغ', fmtMoney(v.amount) + ' ج.م'], ['المرجع', v.reference], ['ملاحظات', v.notes]])}
    <div class="actions"><button class="btn-primary btn-sm" onclick="printDisbursementVoucher('${id}')">🖨 طباعة</button>${can('vouchers') ? `<button class="btn-ghost btn-sm" onclick="openDisbursementVoucher('${id}')">✏️ تعديل</button>` : ''}${pcan('vouchers-manage', 'd') ? `<button class="btn-danger btn-sm" onclick="deleteDisbursementVoucher('${id}')">🗑 حذف</button>` : ''}</div>`);
}
function viewReceiptVoucher(id) {
  if (!can('revenue')) return showToast('غير مصرّح لك بهذا الإجراء');
  const r = cashReceipts.find(x => x.id === id); if (!r) return;
  const ids = cashReceipts.slice().sort(byDate('receipt_date', 'receipt_no')).map(x => x.id), m = PAY_METHODS.find(x => x.id === r.method);
  openVModal('rcView', '＋ إذن توريد نقدية', `${navBar(ids, id, 'viewReceiptVoucher')}
    ${voucherMeta([['رقم الإذن', r.receipt_no], ['التاريخ', r.receipt_date], ['الممول', r.client_name], ['المبلغ', fmtMoney(r.amount) + ' ج.م'], ['النوع', r.mode === 'procedure' ? `مقابل إجراء ${r.procedure_no} — ${r.procedure_title}` : 'تحت الحساب'], ['طريقة الاستلام', (m ? m.label : r.method) + (r.reference ? ' (' + r.reference + ')' : '')], ['المستلم', r.received_by_name], ['ملاحظات', r.notes]])}
    <div class="actions"><button class="btn-primary btn-sm" onclick="printReceiptVoucher('${id}')">🖨 طباعة</button><button class="btn-ghost btn-sm" onclick="openReceiptVoucher('', '${id}')">✏️ تعديل</button><button class="btn-danger btn-sm" onclick="deleteReceiptVoucher('${id}')">🗑 حذف</button></div>`);
}
// المهام: الشريط بيظهر في نافذة تعديل المهمة، والتنقل جوه القايمة المعروضة (بعد البحث والفلاتر)
let taskNavIds = [];
function renderTaskNav(t) {
  const box = document.getElementById('taskNav'); if (!box) return;
  const order = list => list.map(id => tasks.find(x => x.id === id)).filter(Boolean).sort(byDate('created_date', 'procedure_no')).map(x => x.id);
  let ids = order(taskNavIds);
  if (!t || !ids.includes(t.id)) ids = order(tasks.map(x => x.id));
  box.innerHTML = t ? navBar(ids, t.id, 'goTask') : '';
}
function goTask(id) { const t = tasks.find(x => x.id === id); if (t) openForm(t); }

async function ensureChart() {
  if (chartAccounts.length) return;
  const r = await fetchAllRows('chart_accounts', ['id']);
  if (!r.error) chartAccounts = r.data || [];
}

/* ───────── الاختيار من قوائم فقط: نموذج المهمة (الممول + الإجراء) ───────── */
const PROCEDURES = {
  'الفحوصات': ['فحص ضريبة الدخل', 'فحص ضريبة القيمة المضافة', 'فحص ضريبة المرتبات', 'فحص ضريبة الدمغة', 'فحص مكافحة التهرب الضريبي'],
  'الالتزامات الضريبية': ['تقديم إقرار القيمة المضافة', 'تقديم إقرار ضريبة الدخل', 'تقديم إقرار المرتبات', 'تقديم إقرار التسوية المرتبات السنوية', 'تقديم إقرار الضريبة العقارية'],
  'تأسيس وتعديلات': ['تأسيس جديد', 'اعتماد جمعية غير عادية', 'تعديل في عقد تأسيس شركة أشخاص', 'اعتماد جمعية عادية', 'اعتماد محضر مجلس إدارة', 'التسجيل في سجل المستوردين', 'التسجيل في سجل المصدرين',
    'التسجيل في سجل الوكلاء العقاريين', 'التسجيل في القيمة المضافة', 'التوقف النهائي ومحو السجل التجاري', 'عمل تصفية للمنشأة', 'عمل تعديل على منظومة الساب', 'التسجيل في منظومة الفاتورة الإلكترونية', 'خدمات تعديل أخرى'],
  'تجديد المستندات': ['تجديد البطاقة الضريبية', 'تجديد السجل التجاري', 'تجديد البطاقة الاستيرادية', 'تجديد البطاقة التصديرية', 'تجديد شهادة القيمة المضافة', 'تجديد توكين الفاتورة الإلكترونية'],
  'حسابات ومراجعة': ['مراجعة القوائم المالية'],
  'استشارات مهنية': ['استشارات مهنية'],
  'مقابل خدمات مستمرة': ['إصدار فواتير إلكترونية شهرية', 'الأرشيف الإلكتروني', 'متابعة منظومة الساب', 'تكويد الأصناف على منظومة الفاتورة الإلكترونية'],
  'خدمات أخرى': null };                                   // مربع كتابة يدوي
const TASK_CATEGORIES = Object.keys(PROCEDURES);
let taskPickClients = [];
function renderCategoryOptions(cur) {
  const c = document.getElementById('category'); if (!c) return;
  const list = TASK_CATEGORIES.slice(); if (cur && !list.includes(cur)) list.push(cur);
  c.innerHTML = `<option value="">اختر القسم</option>${list.map(x => `<option value="${esc(x)}">${esc(x)}${TASK_CATEGORIES.includes(x) ? '' : ' (قديم)'}</option>`).join('')}`;
  c.value = cur || '';
}
function renderTitleField(cat, cur) {        // اسم الإجراء: قايمة حسب القسم، ومربع كتابة لـ "خدمات أخرى"
  const el = document.getElementById('title'); if (!el) return;
  if (cat === 'خدمات أخرى') { el.outerHTML = `<input id="title" required placeholder="اكتب نوع الخدمة الأخرى" value="${esc(cur || '')}" oninput="examToggle()">`; return; }
  const list = PROCEDURES[cat], opts = (list || []).slice(); if (cur && !opts.includes(cur)) opts.push(cur);
  el.outerHTML = `<select id="title" required onchange="examToggle()"><option value="">${list ? 'اختر الإجراء' : 'اختر القسم أولاً'}</option>${opts.map(x => `<option value="${esc(x)}" ${x === cur ? 'selected' : ''}>${esc(x)}${list && list.includes(x) ? '' : ' (قديم)'}</option>`).join('')}</select>`;
}
function categoryChange() {
  const cat = document.getElementById('category').value, t = document.getElementById('title'), cur = t ? t.value : '';
  renderTitleField(cat, cat === 'خدمات أخرى' || (PROCEDURES[cat] || []).includes(cur) ? cur : '');
  examToggle();
}
async function populateTaskPickers(t) {
  const fill = () => {
    const c = document.getElementById('client'); if (!c) return;
    const curC = t ? t.client || '' : c.value;
    c.innerHTML = `<option value="">اختر الممول</option>` + taskPickClients.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('') + (curC && !taskPickClients.includes(curC) ? `<option value="${esc(curC)}">${esc(curC)} (غير مسجّل في الدليل)</option>` : '');
    c.value = curC;
    const catEl = document.getElementById('category'), titleEl = document.getElementById('title');
    const curCat = t ? t.category || '' : (catEl ? catEl.value : ''), curTitle = t ? t.title || '' : (titleEl ? titleEl.value : '');
    renderCategoryOptions(curCat); renderTitleField(curCat, curTitle);
    examToggle(t);
  };
  fill();
  const cl = await db.from('billing_clients').select('name').eq('active', true).order('name');
  if (!cl.error) taskPickClients = (cl.data || []).map(x => x.name);
  fill();
}

/* ───────── مصروفات المكتب: البند من دليل الحسابات، وطريقة الدفع قايمة ───────── */
async function openOfficeExpenseForm(id = '') {
  if (!pcan('office-expenses', 'e')) return denied();
  await ensureChart();
  const x = officeExpenses.find(v => v.id === id) || {};
  if (x._voucher) return;
  const cats = expenseItems().map(a => a.name.trim());
  if (x.category && !cats.includes(x.category)) cats.push(x.category);
  const methods = PAY_METHODS.map(m => [m.id, m.label]), curM = x.payment_method || 'cash';
  if (!methods.some(m => m[0] === curM)) methods.push([curM, curM]);
  document.getElementById('mainContent').insertAdjacentHTML('beforeend', `<div class="modal show" id="officeForm"><div class="modalbox"><div class="modalhead"><h2>${id ? 'تعديل' : 'إضافة'} مصروف مكتب</h2><button class="btn-ghost btn-sm" onclick="document.getElementById('officeForm').remove()">إغلاق</button></div>
    <div class="form-group"><label>التاريخ</label><input id="ofDate" type="date" value="${esc(x.expense_date || todayStr())}"></div>
    <div class="form-group"><label>بند المصروف * (من دليل الحسابات)</label><select id="ofCat"><option value="">اختر البند</option>${cats.map(c => `<option value="${esc(c)}" ${c === x.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
    <div class="form-group"><label>البيان (اختياري)</label><input id="ofDesc" value="${esc(x.description || '')}"></div>
    <div class="form-group"><label>المبلغ</label><input id="ofAmt" type="number" step="0.01" min="0" value="${esc(x.amount || '')}"></div>
    <div class="form-group"><label>طريقة الدفع</label><select id="ofMethod">${methods.map(([v, l]) => `<option value="${esc(v)}" ${v === curM ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
    <div class="form-group"><label>ملاحظات</label><textarea id="ofNotes">${esc(x.notes || '')}</textarea></div>
    <button class="btn-primary" onclick="saveOfficeExpense('${id}')">حفظ</button></div></div>`);
}
async function saveOfficeExpense(id) {
  const cat = document.getElementById('ofCat').value;
  const v = { expense_date: document.getElementById('ofDate').value, category: cat, description: document.getElementById('ofDesc').value.trim() || cat,
    amount: toAmount(document.getElementById('ofAmt').value), payment_method: document.getElementById('ofMethod').value, notes: document.getElementById('ofNotes').value.trim(), created_by: currentUser.name };
  if (!v.category || !v.amount) return showToast('اختر البند وأدخل المبلغ');
  const q = id ? db.from('office_expenses').update(v).eq('id', id) : db.from('office_expenses').insert({ id: genId('OFF'), ...v });
  const { error } = await q;
  if (error) return showToast('خطأ: ' + error.message);
  document.getElementById('officeForm').remove(); navigateTo('office-expenses');
}
// الصرف المستقل القديم بقى بيفتح إذن الصرف (بند من الدليل + توجيه + رقم إذن)
async function openDisbursementForm(userId = '') {
  if (!pcan('custody', 'e')) return denied();
  await openDisbursementVoucher();
  const s = document.getElementById('pvEmp'); if (s && userId) { s.value = userId; updatePvBalance(); }
}

/* ───────── الحساب المركزي: اختيار من قايمة في نموذج الممول ───────── */
function centralSelectHtml(cur) {
  const list = [...new Set(billingClients.map(c => (c.central_account || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
  if (cur && !list.includes(cur)) list.push(cur);
  return `<select id="bcCentral" onchange="document.getElementById('bcCentralNew').style.display = this.value === '__new' ? '' : 'none'"><option value="">بدون حساب مركزي (ممول مستقل)</option>${list.map(z => `<option value="${esc(z)}" ${z === cur ? 'selected' : ''}>${esc(z)}</option>`).join('')}<option value="__new">＋ حساب مركزي جديد…</option></select><input id="bcCentralNew" placeholder="اسم الحساب المركزي الجديد" style="display:none;margin-top:6px">`;
}
function centralValue() { const v = document.getElementById('bcCentral').value; return v === '__new' ? document.getElementById('bcCentralNew').value.trim() : v; }

/* ───────── دليل الحسابات: إضافة حساب جديد بتصنيف ───────── */
const ACCT_TYPES_ALL = [['الممولين', 'ممول'], ['الإيرادات', 'إيراد'], ['المصروفات', 'مصروف'], ['النقدية', 'خزينة / نقدية']];
const NA_HINTS = {
  'الممولين': 'ممول: هتكمّل بياناته (الكيان القانوني والحساب المركزي والأتعاب) في الخطوة التالية.',
  'الإيرادات': 'إيراد: بيظهر كنوع إجراء في المهام الجديدة، وفي تقرير الإيرادات وتفاصيل الفواتير.',
  'المصروفات': 'مصروف: بيظهر كبند في إذن الصرف وفي مصروفات المكتب.',
  'النقدية': 'خزينة / نقدية: حساب نقدية في الدليل (نوع خزينة).' };
async function openNewAccount(preset = '') {
  if (!can('chart')) return;
  await ensureChart();
  const ACCT_TYPES = ACCT_TYPES_ALL.filter(t => isGM() || t[0] !== 'الإيرادات');
  const extra = [...new Set(chartAccounts.map(a => a.account_type))].filter(t => !ACCT_TYPES_ALL.some(x => x[0] === t) && (isGM() || !REVENUE_TYPE_RE.test(t)));
  openVModal('naForm', '＋ حساب جديد في دليل الحسابات', `
    <div class="form-group"><label>نوع الحساب *</label><select id="naType" onchange="naToggle()">${[...ACCT_TYPES, ...extra.map(t => [t, t])].map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}<option value="__new">＋ تصنيف جديد…</option></select>
      <input id="naTypeNew" placeholder="اسم التصنيف الجديد (مثال: البنوك)" style="display:none;margin-top:6px"></div>
    <div class="form-group" id="naNameBox" style="display:none"><label>اسم الحساب *</label><input id="naName"></div>
    <p class="muted" id="naHint" style="margin-bottom:10px"></p>
    <button class="btn-primary" id="naSave" onclick="saveNewAccount()">التالي</button>`, 480);
  const sel = document.getElementById('naType');
  if (preset && [...sel.options].some(o => o.value === preset)) sel.value = preset;
  naToggle();
}
function naToggle() {
  const t = document.getElementById('naType').value, client = t === 'الممولين';
  document.getElementById('naTypeNew').style.display = t === '__new' ? '' : 'none';
  document.getElementById('naNameBox').style.display = client ? 'none' : '';
  document.getElementById('naHint').textContent = NA_HINTS[t] || (t === '__new' ? 'تصنيف جديد: اكتب اسمه واسم الحساب الأول فيه.' : '');
  document.getElementById('naSave').textContent = client ? 'التالي ← بيانات الممول' : '✓ حفظ الحساب';
}
async function saveNewAccount() {
  if (!can('chart')) return;
  let type = document.getElementById('naType').value;
  if (type === 'الممولين') { document.getElementById('naForm').remove(); return openBillingClientForm(); }
  if (type === '__new') type = document.getElementById('naTypeNew').value.replace(/\s+/g, ' ').trim();
  const name = document.getElementById('naName').value.replace(/\s+/g, ' ').trim();
  if (!type || !name) return showToast('اكتب التصنيف واسم الحساب');
  if (type === 'الممولين') return showToast('الممولين بيتضافوا من خيار "ممول" في القايمة');
  const id = `CA:${type}:${name}`;
  if (chartAccounts.some(a => a.id === id)) return showToast('الحساب موجود بالفعل في هذا التصنيف');
  const { error } = await db.from('chart_accounts').insert({ id, account_type: type, name });
  if (error) return showToast('خطأ: ' + error.message + (/relation|exist/i.test(error.message) ? ' — شغّل sql/vouchers.sql' : ''));
  chartSel = 'a:' + id; showToast('تمت إضافة الحساب ✓');
  document.getElementById('naForm').remove(); navigateTo('chart-accounts');
}
