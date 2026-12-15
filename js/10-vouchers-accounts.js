/* ───────── بيانات الإذون ودليل الحسابات ───────── */
const EXPENSE_TYPE_RE = /مصروف|مصاريف/;   // نوع الحساب (العمود الأول في الشيت) اللي بيظهر كبنود صرف
let chartAccounts = [], cashReceipts = [], voucherReady = null, chartSel = null, chartQ = '', pendingChartImport = [];
let rcMode = 'on_account';

async function fetchVoucherData() {
  const rq = db.from('cash_receipts').select('*').order('receipt_date', { ascending: false });
  const [, c, r] = await Promise.all([
    fetchCustody(),                                     // بيملأ employeeDisbursements (إذون الصرف) ورصيد العهدة
    fetchAllRows('chart_accounts', ['id']),
    can('revenue') ? rq : Promise.resolve({ data: [], error: null })   // إذن التوريد = بيانات إيرادات
  ]);
  voucherReady = !(c.error || r.error);
  chartAccounts = c.data || []; cashReceipts = r.data || [];
  if (can('revenue')) await fetchBilling();
  else { let q = db.from('billing_clients').select('*').order('name'); if (!isAdmin()) q = q.eq('active', true); const b = await q; billingClients = b.data || []; billingServices = []; invoicesList = []; }
}
function expenseItems() { return chartAccounts.filter(a => a.active && EXPENSE_TYPE_RE.test(a.account_type)); }
function voucherNotice() { return voucherReady === false ? `<div class="panel" style="border-right:4px solid var(--red)"><b>جداول الإذون ودليل الحسابات غير موجودة.</b><p class="muted" style="margin-top:6px">شغّل ملف <code>sql/vouchers.sql</code> في Supabase → SQL Editor ثم أعد تحميل الصفحة.</p></div>` : ''; }
function vTable(heads, rows, emptyMsg) { return rows.length ? `<div class="tablewrap"><table><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<div class="empty">${emptyMsg}</div>`; }
function openVModal(id, title, body, width = 520) {
  document.getElementById(id)?.remove();
  document.getElementById('mainContent').insertAdjacentHTML('beforeend', `<div class="modal show" id="${id}"><div class="modalbox" style="width:min(${width}px,100%)"><div class="modalhead"><h2>${title}</h2><button class="btn-ghost btn-sm" onclick="document.getElementById('${id}').remove()">إغلاق ✕</button></div>${body}</div></div>`);
}
function voucherSignatures(a, b) { return `<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:20px;margin-top:44px;text-align:center;font-size:12px"><div>${a}<br><br>______________</div><div>${b}<br><br>______________</div><div>اعتماد المدير<br><br>______________</div></div>`; }
const voucherMeta = pairs => `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px 24px;margin:12px 0 16px;font-size:13px">${pairs.map(([k, v]) => `<div><b>${k}:</b> ${esc(v || '—')}</div>`).join('')}</div>`;

/* ───────── صفحة إذن صرف نقدية ───────── */
async function renderCashVouchers(el) {
  await fetchVoucherData();
  const pv = employeeDisbursements.filter(x => x.voucher_no).slice().reverse().slice(0, 200);
  el.innerHTML = `<div class="section-title"><span class="accent">💵</span> إذن صرف نقدية
      <span style="margin-right:auto;display:flex;gap:6px;flex-wrap:wrap">
        ${can('disburse') ? '<button class="btn-danger btn-sm" onclick="openDisbursementVoucher()">− إذن صرف نقدية</button>' : ''}</span></div>
    ${voucherNotice()}
    <div class="panel"><h2><span class="icon">−</span> أذون الصرف</h2>${vTable(['رقم الإذن', 'التاريخ', 'الموظف', 'بند المصروف', 'المبلغ', ''],
      pv.map(v => `<tr><td><b>${esc(v.voucher_no)}</b></td><td>${esc(v.transaction_date)}</td><td>${esc(v.employee_name)}</td><td style="text-align:right">${v.direction === 'office' ? 'مصروفات المكتب ← ' : ''}${esc(v.expense_item || v.description)}</td><td class="custody-amt-out">${fmtMoney(v.amount)}</td><td style="white-space:nowrap"><button class="btn-ghost btn-sm" onclick="viewDisbursementVoucher('${v.id}')">👁 عرض</button> <button class="btn-ghost btn-sm" onclick="printDisbursementVoucher('${v.id}')">🖨 طباعة</button>${can('vouchers') ? ` <button class="btn-ghost btn-sm" onclick="openDisbursementVoucher('${v.id}')">✏️ تعديل</button>` : ''}${pcan('vouchers-manage', 'd') ? ` <button class="btn-danger btn-sm" onclick="deleteDisbursementVoucher('${v.id}')">🗑 حذف</button>` : ''}</td></tr>`),
      'لا توجد أذون صرف بعد')}</div>`;
}

/* ───────── أذون التوريد (التحصيل من الممولين) — للمدير العام فقط ───────── */
async function renderReceipts(el) {
  if (!can('revenue')) return;
  await fetchVoucherData();
  const rc = cashReceipts.slice(0, 200);
  el.innerHTML = `<div class="section-title"><span class="accent">💵</span> أذون توريد النقدية
      <span style="margin-right:auto"><button class="btn-success btn-sm" onclick="openReceiptVoucher()">＋ إذن توريد نقدية</button></span></div>
    ${voucherNotice()}
    <div class="panel"><h2><span class="icon">＋</span> أذون التوريد</h2>${vTable(['رقم الإذن', 'التاريخ', 'الممول', 'النوع', 'المبلغ', 'المستلم', ''],
      rc.map(r => `<tr><td><b>${esc(r.receipt_no)}</b></td><td>${esc(r.receipt_date)}</td><td style="text-align:right">${esc(r.client_name)}</td><td>${r.mode === 'procedure' ? 'مقابل إجراء ' + esc(r.procedure_no) : 'تحت الحساب'}</td><td class="custody-amt-in">${fmtMoney(r.amount)}</td><td>${esc(r.received_by_name)}</td><td style="white-space:nowrap"><button class="btn-ghost btn-sm" onclick="viewReceiptVoucher('${r.id}')">👁 عرض</button> <button class="btn-ghost btn-sm" onclick="printReceiptVoucher('${r.id}')">🖨 طباعة</button>${can('revenue') ? ` <button class="btn-ghost btn-sm" onclick="openReceiptVoucher('', '${r.id}')">✏️ تعديل</button> <button class="btn-danger btn-sm" onclick="deleteReceiptVoucher('${r.id}')">🗑 حذف</button>` : ''}</td></tr>`),
      'لا توجد أذون توريد بعد')}</div>`;
}

/* ── إذن صرف نقدية: بيتخصم من عهدة الموظف تلقائياً. التسجيل للموظفين، والتعديل والحذف للمدير العام فقط ── */
let pvEditId = '';
async function openDisbursementVoucher(editId = '') {
  if (!editId && !can('disburse') && !pcan('custody', 'e')) return denied();
  await ensureChart();
  const old = editId ? employeeDisbursements.find(x => x.id === editId) : null;
  if (editId && !can('vouchers')) return showToast('غير مصرّح لك بهذا الإجراء');
  if (editId && !old) return;
  pvEditId = editId;
  const items = expenseItems(), groups = {};
  items.forEach(a => (groups[a.account_type] = groups[a.account_type] || []).push(a));
  const emps = old || pcan('custody', 'e') ? users.filter(u => u.status === 'approved') : [currentUser];
  const keep = old && !old.expense_account_id && old.expense_item ? `<p class="muted" style="margin-top:4px">البند الحالي: ${esc(old.expense_item)} — اتركه كما هو أو اختر بنداً من الدليل.</p>` : '';
  const itemField = items.length
    ? `<select id="pvItem"><option value="">${old ? 'بدون تغيير' : 'اختر بند المصروف'}</option>${Object.entries(groups).map(([t, arr]) => `<optgroup label="${esc(t)}">${arr.map(a => `<option value="${esc(a.id)}" ${old && old.expense_account_id === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</optgroup>`).join('')}</select>${keep}`
    : `<select id="pvItem" disabled><option value="">لا توجد بنود مصروفات — أضفها من "دليل الحسابات"</option></select>${keep}`;
  openVModal('pvForm', old ? `✏️ تعديل إذن صرف ${esc(old.voucher_no)}` : '− إذن صرف نقدية', `
    <div class="form-group"><label>الموظف *</label><select id="pvEmp" onchange="updatePvBalance()">${emps.map(u => `<option value="${u.id}" ${u.id === (old ? old.employee_id : currentUser.id) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></div>
    <div class="dep-box" style="background:#f3f0ea"><span>رصيد العهدة ${old ? 'قبل هذا الإذن' : 'الحالي'}</span><b id="pvBal">0</b></div>
    <div class="form-group"><label>توجيه المصروف *</label><select id="pvDir"><option value="office">مصروفات المكتب</option></select></div>
    <div class="form-group"><label>بند المصروف * (من دليل الحسابات)</label>${itemField}</div>
    <div class="grid2" style="gap:10px"><div class="form-group"><label>المبلغ *</label><input type="number" min="0" step="0.01" id="pvAmt" value="${old ? esc(old.amount) : ''}" oninput="updatePvBalance()"></div>
      <div class="form-group"><label>التاريخ</label><input type="date" id="pvDate" value="${esc(old ? old.transaction_date : todayStr())}"></div></div>
    <div class="form-group"><label>رقم إيصال / مرفق (اختياري)</label><input id="pvRef" value="${esc(old ? old.reference || '' : '')}"></div>
    <div class="form-group"><label>ملاحظات</label><textarea id="pvNotes">${esc(old ? old.notes || '' : '')}</textarea></div>
    <div class="dep-box" style="background:#fde7e5;color:#a52d24;font-weight:700"><span>الرصيد بعد الصرف</span><span id="pvAfter">0</span></div>
    <button class="btn-primary" id="pvSave" onclick="saveDisbursementVoucher('${esc(editId)}')">${old ? '✓ حفظ التعديل' : '✓ تسجيل إذن الصرف'}</button>`);
  updatePvBalance();
}
function updatePvBalance() {
  const u = users.find(x => x.id === document.getElementById('pvEmp')?.value); if (!u) return;
  const old = pvEditId ? employeeDisbursements.find(x => x.id === pvEditId) : null;   // عند التعديل: نرجّع مبلغ الإذن نفسه للرصيد
  const bal = custodyLedger(u).balance + (old && old.employee_id === u.id ? Number(old.amount) : 0);
  document.getElementById('pvBal').textContent = fmtMoney(bal) + ' ج.م';
  document.getElementById('pvAfter').textContent = fmtMoney(bal - toAmount(document.getElementById('pvAmt').value)) + ' ج.م';
}
async function saveDisbursementVoucher(editId = '') {
  if (editId && !can('vouchers')) return showToast('غير مصرّح لك بهذا الإجراء');
  const old = editId ? employeeDisbursements.find(x => x.id === editId) : null;
  const u = users.find(x => x.id === document.getElementById('pvEmp').value), amount = toAmount(document.getElementById('pvAmt').value);
  const sel = document.getElementById('pvItem');
  let acc = sel ? chartAccounts.find(a => a.id === sel.value) : null;
  let item = acc ? acc.name : (document.getElementById('pvItemText')?.value.trim() || '');
  if (!item && old) { item = old.expense_item || old.description || ''; acc = old.expense_account_id ? chartAccounts.find(a => a.id === old.expense_account_id) || null : null; }
  if (!u || !amount || !item) return showToast('أكمل الموظف وبند المصروف والمبلغ');
  const btn = document.getElementById('pvSave'); btn.disabled = true;
  const row = {
    employee_id: u.id, employee_name: u.name, transaction_date: document.getElementById('pvDate').value || todayStr(),
    amount, description: item, expense_item: item, expense_account_id: acc ? acc.id : (old ? old.expense_account_id : null), direction: document.getElementById('pvDir').value,
    reference: document.getElementById('pvRef').value.trim(), notes: document.getElementById('pvNotes').value.trim()
  };
  const q = editId ? db.from('employee_disbursements').update({ ...row, updated_at: new Date().toISOString() }).eq('id', editId)
                   : db.from('employee_disbursements').insert({ id: genId('DISB'), ...row, created_by: currentUser.name });
  const { data, error } = await q.select().single();
  btn.disabled = false;
  if (error) return showToast('خطأ: ' + error.message + (/column|voucher|expense/i.test(error.message) ? ' — شغّل sql/vouchers.sql' : ''));
  await logActivity('user', editId ? 'تعديل إذن صرف' : 'إذن صرف نقدية', `${data.voucher_no} — ${u.name} — ${item} — ${fmtMoney(amount)} ج.م`);
  showToast(editId ? 'تم تعديل إذن الصرف ✓' : 'تم تسجيل إذن الصرف ✓');
  document.getElementById('pvForm').remove(); document.getElementById('pvView')?.remove();
  navigateTo(routeAllowed('cash-vouchers') ? 'cash-vouchers' : currentView);
}
async function deleteDisbursementVoucher(id) {
  if (!pcan('vouchers-manage', 'd')) return denied();
  const v = employeeDisbursements.find(x => x.id === id); if (!v) return;
  if (!confirm(`حذف إذن الصرف ${v.voucher_no}؟ مبلغه هيرجع لعهدة الموظف.`)) return;
  const { error } = await db.from('employee_disbursements').delete().eq('id', id);
  if (error) return showToast('خطأ: ' + error.message);
  await logActivity('user', 'حذف إذن صرف', `${v.voucher_no} — ${v.employee_name} — ${fmtMoney(v.amount)} ج.م`);
  showToast('تم حذف إذن الصرف');
  document.getElementById('pvView')?.remove();
  navigateTo(routeAllowed('cash-vouchers') ? 'cash-vouchers' : currentView);
}
function printDisbursementVoucher(id) {
  const v = employeeDisbursements.find(x => x.id === id); if (!v) return;
  printFinancial(`إذن صرف نقدية رقم ${v.voucher_no}`, voucherMeta([['رقم الإذن', v.voucher_no], ['التاريخ', v.transaction_date], ['الموظف', v.employee_name], ['توجيه المصروف', v.direction === 'office' ? 'مصروفات المكتب' : ''], ['بند المصروف', v.expense_item || v.description], ['المبلغ', fmtMoney(v.amount) + ' ج.م'], ['المرجع', v.reference], ['ملاحظات', v.notes]]) + voucherSignatures('المستلم (الموظف)', 'أمين الخزينة'));
}

/* ── إذن توريد نقدية: تحت الحساب أو مقابل إجراء مفتوح ── */
function openReceiptVoucher(clientId = '', editId = '') {
  if (!can('revenue')) return showToast('غير مصرّح لك بهذا الإجراء');
  const old = editId ? cashReceipts.find(x => x.id === editId) : null;
  if (editId && !old) return;
  const clients = billingClients.filter(c => c.active || (old && c.id === old.client_id));
  if (!clients.length) return showToast('أضف الممولين من "دليل الحسابات" أولاً');
  const emps = users.filter(u => u.status === 'approved'), cid = old ? old.client_id : clientId;
  rcMode = old ? old.mode : 'on_account';
  openVModal('rcForm', old ? `✏️ تعديل إذن توريد ${esc(old.receipt_no)}` : '＋ إذن توريد نقدية', `
    <div class="form-group"><label>الممول *</label><select id="rcClient" onchange="renderReceiptTasks()">${clients.map(c => `<option value="${c.id}" ${c.id === cid ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
    <div class="grid2" style="gap:10px"><div class="form-group"><label>المبلغ *</label><input type="number" min="0" step="0.01" id="rcAmt" value="${old ? esc(old.amount) : ''}"></div>
      <div class="form-group"><label>التاريخ</label><input type="date" id="rcDate" value="${esc(old ? old.receipt_date : todayStr())}"></div></div>
    <div class="form-group"><label>التوريد يكون *</label><div class="pay-methods" id="rcModes" style="grid-template-columns:1fr 1fr">
      <button type="button" class="${rcMode === 'on_account' ? 'on' : ''}" data-m="on_account" onclick="setReceiptMode('on_account')">تحت الحساب</button>
      <button type="button" class="${rcMode === 'procedure' ? 'on' : ''}" data-m="procedure" onclick="setReceiptMode('procedure')">مقابل إجراء</button></div></div>
    <div class="form-group" id="rcTaskGroup" style="display:${rcMode === 'procedure' ? '' : 'none'}"><label>الإجراء *</label><select id="rcTask" onchange="updateReceiptInfo()"></select></div>
    <div class="dep-box" style="background:#f3f0ea" id="rcInfo"></div>
    <div class="grid2" style="gap:10px"><div class="form-group"><label>طريقة الاستلام</label><select id="rcMethod">${PAY_METHODS.map(m => `<option value="${m.id}" ${old && old.method === m.id ? 'selected' : ''}>${m.label}</option>`).join('')}</select></div>
      <div class="form-group"><label>رقم المرجع (للتحويل/المحفظة)</label><input id="rcRef" value="${esc(old ? old.reference || '' : '')}"></div></div>
    <div class="form-group"><label>المستلم</label><select id="rcBy">${emps.map(u => `<option value="${u.id}" ${u.id === (old ? old.received_by_id : currentUser.id) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></div>
    <div class="form-group"><label>ملاحظات</label><textarea id="rcNotes">${esc(old ? old.notes || '' : '')}</textarea></div>
    <button class="btn-primary" id="rcSave" onclick="saveReceiptVoucher('${esc(editId)}')">${old ? '✓ حفظ التعديل' : '✓ تسجيل إذن التوريد'}</button>`);
  renderReceiptTasks();
  if (old && old.mode === 'procedure') {                       // الإجراء ممكن يكون اتقفل: نضيفه للقايمة ونختاره
    const sel = document.getElementById('rcTask');
    if (![...sel.options].some(o => o.value === old.task_id)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(old.task_id)}">${esc(old.procedure_no)} — ${esc(old.procedure_title)}</option>`);
    sel.value = old.task_id; updateReceiptInfo();
  }
}

function setReceiptMode(m) {
  rcMode = m;
  document.querySelectorAll('#rcModes button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
  document.getElementById('rcTaskGroup').style.display = m === 'procedure' ? '' : 'none';
  updateReceiptInfo();
}
function renderReceiptTasks() {
  const c = billingClients.find(x => x.id === document.getElementById('rcClient').value), open = clientOpenTasks(c);
  document.getElementById('rcTask').innerHTML = open.length
    ? `<option value="">اختر الإجراء المفتوح</option>${open.map(t => `<option value="${t.id}">${esc(getProcedureNo(t))} — ${esc(t.title)}</option>`).join('')}`
    : '<option value="">لا توجد إجراءات مفتوحة لهذا الممول</option>';
  updateReceiptInfo();
}
function updateReceiptInfo() {
  const cid = document.getElementById('rcClient').value, box = document.getElementById('rcInfo');
  const mine = cashReceipts.filter(r => r.client_id === cid), sum = a => a.reduce((s, r) => s + Number(r.amount), 0);
  const t = rcMode === 'procedure' ? tasks.find(x => x.id === document.getElementById('rcTask').value) : null;
  box.innerHTML = t
    ? `<span>مصروفات + رسوم الإجراء: <b>${fmtMoney(taskStagesTotal(t))}</b></span><span>مورَّد عليه: <b>${fmtMoney(sum(mine.filter(r => r.task_id === t.id)))}</b> ج.م</span>`
    : `<span>رصيد التوريدات تحت الحساب لهذا الممول</span><b>${fmtMoney(sum(mine.filter(r => r.mode === 'on_account')))} ج.م</b>`;
}
async function saveReceiptVoucher(editId = '') {
  if (!can('revenue')) return showToast('غير مصرّح لك بهذا الإجراء');
  const c = billingClients.find(x => x.id === document.getElementById('rcClient').value), amount = toAmount(document.getElementById('rcAmt').value);
  const t = rcMode === 'procedure' ? tasks.find(x => x.id === document.getElementById('rcTask').value) : null;
  if (!c || !amount) return showToast('اختر الممول وأدخل المبلغ');
  if (rcMode === 'procedure' && !t) return showToast('اختر الإجراء');
  const by = users.find(u => u.id === document.getElementById('rcBy').value) || currentUser, btn = document.getElementById('rcSave'); btn.disabled = true;
  const row = {
    client_id: c.id, client_name: c.name, receipt_date: document.getElementById('rcDate').value || todayStr(), amount, mode: rcMode,
    task_id: t ? t.id : null, procedure_no: t ? getProcedureNo(t) : '', procedure_title: t ? t.title : '',
    method: document.getElementById('rcMethod').value, reference: document.getElementById('rcRef').value.trim(),
    received_by_id: by.id, received_by_name: by.name, notes: document.getElementById('rcNotes').value.trim()
  };
  const q = editId ? db.from('cash_receipts').update(row).eq('id', editId) : db.from('cash_receipts').insert({ id: genId('RCPT'), ...row, created_by: currentUser.name });
  const { error } = await q.select().single();
  btn.disabled = false;
  if (error) return showToast('خطأ: ' + error.message + (/relation|exist/i.test(error.message) ? ' — شغّل sql/vouchers.sql' : ''));
  showToast(editId ? 'تم تعديل إذن التوريد ✓' : 'تم تسجيل إذن التوريد ✓');
  document.getElementById('rcForm').remove(); document.getElementById('rcView')?.remove();
  navigateTo(currentView);
}
async function deleteReceiptVoucher(id) {
  if (!can('revenue')) return showToast('غير مصرّح لك بهذا الإجراء');
  const r = cashReceipts.find(x => x.id === id); if (!r) return;
  if (!confirm(`حذف إذن التوريد ${r.receipt_no}؟`)) return;
  const { error } = await db.from('cash_receipts').delete().eq('id', id);
  if (error) return showToast('خطأ: ' + error.message);
  showToast('تم حذف إذن التوريد');
  document.getElementById('rcView')?.remove();
  navigateTo(currentView);
}
function printReceiptVoucher(id) {
  if (!can('revenue')) return showToast('غير مصرّح لك بهذا الإجراء');
  const r = cashReceipts.find(x => x.id === id); if (!r) return;
  const m = PAY_METHODS.find(x => x.id === r.method);
  printFinancial(`إذن توريد نقدية رقم ${r.receipt_no}`, voucherMeta([['رقم الإذن', r.receipt_no], ['التاريخ', r.receipt_date], ['الممول', r.client_name], ['المبلغ', fmtMoney(r.amount) + ' ج.م'],
    ['النوع', r.mode === 'procedure' ? `مقابل إجراء ${r.procedure_no} — ${r.procedure_title}` : 'تحت الحساب'], ['طريقة الاستلام', (m ? m.label : r.method) + (r.reference ? ' (' + r.reference + ')' : '')], ['المستلم', r.received_by_name], ['ملاحظات', r.notes]]) + voucherSignatures('المستلم', 'الممول / المورِّد'));
}

/* ───────── دليل الحسابات (قايمة يمين + تفاصيل) ───────── */
async function renderChartAccounts(el) {
  if (!pcan('chart-accounts')) return;
  await fetchVoucherData();
  el.innerHTML = `<div class="section-title"><span class="accent">📚</span> دليل الحسابات
      <span style="margin-right:auto">${isGM() ? `<button class="btn-ghost btn-sm" onclick="document.getElementById('chartImportFile').click()">📥 استيراد Excel</button>` : ''}
      <input type="file" id="chartImportFile" accept=".xlsx,.xls" style="display:none" onchange="handleChartImport(this)"></span></div>
    ${voucherNotice()}
    <div class="chart-layout">
      <div class="panel" style="margin:0">${can('chart') ? '<button class="btn-success btn-sm" style="width:100%;margin-bottom:10px" onclick="openNewAccount()">＋ حساب جديد</button>' : ''}
        <input type="text" placeholder="بحث في الدليل" value="${esc(chartQ)}" oninput="chartQ=this.value;renderChartList()">
        <div id="chartList" style="margin-top:8px;max-height:68vh;overflow:auto"></div></div>
      <div id="chartDetail"></div></div>`;
  renderChartList(); renderChartDetail();
}
const CHART_ORDER = ['النقدية', 'الممولين', 'الإيرادات', 'المصروفات'];
const REVENUE_TYPE_RE = /إيراد/;
// ربط كود بند الفاتورة بحساب الإيراد في الدليل (بالاسم زي ما هو في الإكسل)
const REVENUE_BY_CODE = { income_return: 'اقرارات الدخل السنوية', vat_return: 'اقرارات القيمة المضافة', payroll_return: 'اقرارات المرتبات',
  e_invoice: 'الفاتورة الالكترونية', system_follow: 'متابعة المنظومة', archiving: 'ارشفة الملفات', exam_vat: 'فحص القيمة المضافة',
  exam_income: 'فحص ضريبة الدخل', exam_payroll: 'فحص المرتبات', exam_evasion: 'مكافحة التهرب الضريبي', tax_consulting: 'استشارات ضريبية',
  final_accounts_review: 'مراجعة الميزانيات', final_accounts: 'مراجعة الميزانيات', procedures: 'تعديلات وإجراءات', other_revenue: 'اخري' };
function itemRevenueName(it) {
  const parts = String(it.code || '').split(':'), head = parts[0];
  if (head === 'examinations') return (parts[1] || '').trim();   // اسم الفحص نفسه = اسم حساب الإيراد
  return REVENUE_BY_CODE[head] || '';
}
function revenueItems() {
  const out = [];
  invoicesList.filter(i => i.status !== 'cancelled').forEach(i => (i.items || []).forEach(it => {
    const name = itemRevenueName(it);
    if (name) out.push({ name, amount: Number(it.amount) || 0, invoice_no: i.invoice_no, date: i.issue_date, client: i.client_name });
  }));
  return out;
}
function chartGroups() {
  const q = chartQ.trim().toLowerCase(), hit = n => !q || String(n).toLowerCase().includes(q);
  const rev = {}, spent = {};
  revenueItems().forEach(x => { rev[x.name] = (rev[x.name] || 0) + x.amount; });
  employeeDisbursements.forEach(x => { if (x.expense_account_id) spent[x.expense_account_id] = (spent[x.expense_account_id] || 0) + Number(x.amount); });
  const g = [{ type: 'الممولين', rows: billingClients.filter(c => hit(c.name)).map(c => ({ key: 'c:' + c.id, name: c.name, sub: c.legal_entity, off: !c.active })) }], by = {};
  chartAccounts.filter(a => hit(a.name) && (isGM() || !REVENUE_TYPE_RE.test(a.account_type))).forEach(a => {
    const tot = REVENUE_TYPE_RE.test(a.account_type) ? rev[a.name.trim()] : EXPENSE_TYPE_RE.test(a.account_type) ? spent[a.id] : 0;
    (by[a.account_type] = by[a.account_type] || []).push({ key: 'a:' + a.id, name: a.name.trim(), sub: tot ? fmtMoney(tot) : (a.central_account || ''), off: !a.active });
  });
  Object.entries(by).forEach(([type, rows]) => g.push({ type, rows }));
  const pos = t => { const i = CHART_ORDER.indexOf(t); return i < 0 ? 99 : i; };
  return g.sort((a, b) => pos(a.type) - pos(b.type));
}
function renderChartList() {
  document.getElementById('chartList').innerHTML = chartGroups().map(g => `<div class="chart-type">${esc(g.type)} <span class="muted">(${g.rows.length})</span>${can('chart') ? ` <span title="إضافة حساب في هذا التصنيف" data-t="${esc(g.type)}" onclick="openNewAccount(this.dataset.t)" style="cursor:pointer;color:var(--green);font-size:15px;margin-right:6px">＋</span>` : ''}</div>`
    + (g.rows.slice(0, 300).map(r => `<div class="chart-item${chartSel === r.key ? ' sel' : ''}${r.off ? ' muted' : ''}" data-k="${esc(r.key)}" onclick="selectChart(this.dataset.k)"><span>${esc(r.name)}</span><span class="muted">${esc(r.sub || '')}</span></div>`).join('')
      + (g.rows.length > 300 ? '<div class="muted" style="padding:4px 10px">استخدم البحث لعرض الباقي</div>' : '') || '<div class="muted" style="padding:4px 10px">لا يوجد</div>')).join('');
}
function selectChart(k) { chartSel = k; renderChartList(); renderChartDetail(); }
function renderChartDetail() {
  const box = document.getElementById('chartDetail'); if (!box) return;
  if (!chartSel) { box.innerHTML = '<div class="panel empty">اختر حساباً من الدليل على اليمين</div>'; return; }
  const [kind, ...rest] = chartSel.split(':'), id = rest.join(':'), sum = (a, f = 'amount') => a.reduce((s, x) => s + Number(x[f] || 0), 0);
  if (kind === 'c') {
    const c = billingClients.find(x => x.id === id); if (!c) { box.innerHTML = '<div class="panel empty">الحساب غير موجود</div>'; return; }
    const svc = billingServices.filter(s => s.client_id === id), billed = sum(invoicesList.filter(i => i.client_id === id && i.status !== 'cancelled'), 'total');
    const recs = cashReceipts.filter(r => r.client_id === id), received = sum(recs), onAcc = sum(recs.filter(r => r.mode === 'on_account')), open = clientOpenTasks(c);
    const lbl = code => BILLING_SERVICE_COLS.find(x => x.code === code)?.label || code, rv = can('revenue');
    box.innerHTML = `<div class="panel"><h2><span class="icon">👤</span> ${esc(c.name)}</h2>
      <p class="muted">${esc(c.legal_entity || '—')} · الحساب المركزي: ${esc(c.central_account || '—')}</p>${rv ? `<p class="muted">الإيراد المخطط من الأتعاب: <b>${fmtMoney(planClientAnnual(c.id))}</b> ج.م سنوياً · متوسط شهري <b>${fmtMoney(planClientAnnual(c.id) / 12)}</b> ج.م</p>` : ''}
      <div class="actions">${pcan('clients-data', 'e') ? `<button class="btn-ghost btn-sm" onclick="openBillingClientForm('${c.id}')">تعديل البيانات</button>` : ''}
        ${rv ? `<button class="btn-gold btn-sm" onclick="openInvoiceFor('${c.id}')">🧾 ${INVOICE_TITLE}</button>
        <button class="btn-success btn-sm" onclick="openReceiptVoucher('${c.id}')">＋ إذن توريد نقدية</button>
        <button class="btn-primary btn-sm" data-s="c:${esc(c.name)}" onclick="openStatementFor(this.dataset.s)">📄 كشف حساب الممول</button>
        ${(c.central_account || '').trim() ? `<button class="btn-primary btn-sm" data-s="z:${esc(c.central_account.trim())}" onclick="openStatementFor(this.dataset.s)">📄 كشف الحساب المركزي (${esc(c.central_account.trim())})</button>` : ''}` : ''}</div></div>
      ${rv ? `<div class="stats"><div class="stat"><small>إجمالي الفواتير</small><div class="num">${fmtMoney(billed)}</div></div>
        <div class="stat"><small>إجمالي التوريدات</small><div class="num" style="color:var(--green)">${fmtMoney(received)}</div></div>
        <div class="stat"><small>تحت الحساب</small><div class="num">${fmtMoney(onAcc)}</div></div>
        <div class="stat"><small>الفواتير − التوريدات</small><div class="num" style="color:${billed - received > 0 ? 'var(--red)' : 'var(--green)'}">${fmtMoney(billed - received)}</div></div></div>` : ''}
      <div class="panel"><h2>الإجراءات المفتوحة</h2>${vTable(['رقم الإجراء', 'الإجراء', 'الحالة', 'مصروفات + رسوم', ...(rv ? ['مورَّد عليه'] : [])],
        open.map(t => `<tr><td>${esc(getProcedureNo(t))}</td><td style="text-align:right">${esc(t.title)}</td><td><span class="pill ${statusClass(t)}">${esc(t.status)}</span></td><td>${fmtMoney(taskStagesTotal(t))}</td>${rv ? `<td>${fmtMoney(sum(recs.filter(r => r.task_id === t.id)))}</td>` : ''}</tr>`), 'لا توجد إجراءات مفتوحة')}</div>
      ${rv ? `<div class="panel"><h2>الأتعاب المسجلة</h2>${vTable(['الخدمة', 'الدورية', 'القيمة'], svc.map(s => `<tr><td style="text-align:right">${esc(lbl(s.service_code))}</td><td>${FREQ_LABEL[s.frequency] || '—'}</td><td>${fmtMoney(s.amount)}</td></tr>`), 'لا توجد خدمات مسجلة')}</div>
      <div class="panel"><h2>آخر التوريدات</h2>${vTable(['الإذن', 'التاريخ', 'النوع', 'المبلغ'], recs.slice(0, 10).map(r => `<tr><td>${esc(r.receipt_no)}</td><td>${esc(r.receipt_date)}</td><td>${r.mode === 'procedure' ? 'مقابل إجراء ' + esc(r.procedure_no) : 'تحت الحساب'}</td><td>${fmtMoney(r.amount)}</td></tr>`), 'لا توجد توريدات')}</div>` : ''}`;
    return;
  }
  const a = chartAccounts.find(x => x.id === id); if (!a) { box.innerHTML = '<div class="panel empty">الحساب غير موجود</div>'; return; }
  const head = `<div class="panel"><h2><span class="icon">📄</span> ${esc(a.name.trim())}</h2><p class="muted">${esc(a.account_type)}${a.central_account ? ' · ' + esc(a.central_account) : ''}</p></div>`;
  if (REVENUE_TYPE_RE.test(a.account_type)) {
    if (!can('revenue')) { box.innerHTML = head + '<div class="panel empty">🔒 تفاصيل الإيرادات متاحة بصلاحية بيانات الإيرادات فقط</div>'; return; }
    const rows = revenueItems().filter(x => x.name === a.name.trim());
    box.innerHTML = head + `<div class="stats"><div class="stat"><small>إجمالي الإيراد (فواتير غير ملغاة)</small><div class="num" style="color:var(--green)">${fmtMoney(sum(rows))}</div></div><div class="stat"><small>عدد البنود</small><div class="num">${rows.length}</div></div></div>
      <div class="panel"><h2>آخر الفواتير على هذا الإيراد</h2>${vTable(['الفاتورة', 'التاريخ', 'الممول', 'المبلغ'], rows.slice(0, 20).map(x => `<tr><td>${esc(x.invoice_no)}</td><td>${esc(x.date)}</td><td style="text-align:right">${esc(x.client)}</td><td>${fmtMoney(x.amount)}</td></tr>`), 'لا توجد فواتير على هذا الإيراد')}</div>`;
    return;
  }
  if (EXPENSE_TYPE_RE.test(a.account_type)) {
    const rows = employeeDisbursements.filter(x => x.expense_account_id === a.id);
    box.innerHTML = head + `<div class="stats"><div class="stat"><small>إجمالي المصروف على البند</small><div class="num" style="color:var(--red)">${fmtMoney(sum(rows))}</div></div><div class="stat"><small>عدد أذون الصرف</small><div class="num">${rows.length}</div></div></div>
      <div class="panel"><h2>آخر أذون الصرف</h2>${vTable(['الإذن', 'التاريخ', 'الموظف', 'المبلغ'], rows.slice().reverse().slice(0, 20).map(v => `<tr><td>${esc(v.voucher_no || '—')}</td><td>${esc(v.transaction_date)}</td><td>${esc(v.employee_name)}</td><td>${fmtMoney(v.amount)}</td></tr>`), 'لا توجد أذون صرف على هذا البند')}</div>`;
    return;
  }
  box.innerHTML = head;
}

/* ── استيراد شيت الإكسل: الممولين → billing_clients (نفس المنطق القديم)، باقي الصفوف → chart_accounts ── */
function parseChartSheet(rows) {
  const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim(), out = [], seen = new Set();
  rows.slice(1).forEach(r => {
    const type = clean(r[0]), name = clean(r[1]);
    if (!type || !name || type === 'الممولين' || seen.has(type + '|' + name)) return;
    seen.add(type + '|' + name);
    out.push({ account_type: type, name, central_account: clean(r[2]), legal_entity: clean(r[3]) });
  });
  return out;
}
function handleChartImport(input) {
  const file = input.files[0]; input.value = '';
  if (!file || !can('revenue')) return;
  if (typeof XLSX === 'undefined') return showToast('تعذر تحميل مكتبة Excel');
  const rd = new FileReader();
  rd.onload = e => {
    try {
      const wb = XLSX.read(e.target.result, { type: 'array' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
      const parsed = parseBillingSheet(rows), accts = parseChartSheet(rows);
      if (!parsed.clients.length && !accts.length) return showToast('الملف مفيهوش بيانات دليل حسابات');
      pendingBillingImport = parsed; pendingChartImport = accts;
      const types = {}; accts.forEach(a => { types[a.account_type] = (types[a.account_type] || 0) + 1; });
      // نفس IDs المودال القديم عشان confirmBillingImport يقفله ويحدّث الصفحة
      openVModal('impPrev', '📥 استيراد دليل الحسابات', `
        <p><b>${parsed.clients.length}</b> ممول (هيتحدّث جدول أتعابهم) و<b>${accts.length}</b> حساب آخر:</p>
        <ul style="margin:6px 18px;font-size:13px">${Object.entries(types).map(([t, n]) => `<li>${esc(t)}: ${n}</li>`).join('') || '<li>—</li>'}</ul>
        ${parsed.warnings.length ? `<div class="dep-box" style="background:#fff6df;display:block"><b>${parsed.warnings.length} ملاحظة للمراجعة:</b><ul style="margin:6px 18px;font-size:12px;max-height:150px;overflow:auto">${parsed.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
        <p class="muted" style="margin-bottom:10px">الفواتير والأذون القديمة مش بتتأثر.</p>
        <button class="btn-primary" id="impBtn" onclick="confirmChartImport()">تأكيد الاستيراد</button>`, 640);
    } catch (err) { showToast('تعذر قراءة الملف: ' + err.message); }
  };
  rd.readAsArrayBuffer(file);
}
async function confirmChartImport() {
  if (!can('revenue')) return;
  const btn = document.getElementById('impBtn'); btn.disabled = true;
  for (let i = 0; i < pendingChartImport.length; i += 200) {
    const rows = pendingChartImport.slice(i, i + 200).map(a => ({ id: `CA:${a.account_type}:${a.name}`, ...a, active: true }));
    const r = await db.from('chart_accounts').upsert(rows, { onConflict: 'id' });
    if (r.error) { btn.disabled = false; return showToast('خطأ: ' + r.error.message + (/relation|exist/i.test(r.error.message) ? ' — شغّل sql/vouchers.sql' : '')); }
  }
  await logActivity('user', 'استيراد دليل الحسابات', `${pendingChartImport.length} حساب`);
  pendingChartImport = [];
  if (pendingBillingImport && pendingBillingImport.clients.length) return confirmBillingImport();  // بيقفل المودال ويحدّث الصفحة
  document.getElementById('impPrev')?.remove();
  showToast('تم استيراد دليل الحسابات ✓');
  navigateTo('chart-accounts');
}
