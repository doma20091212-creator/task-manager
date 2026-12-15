/* ═══════════════════ CUSTODY (العهدة) ═══════════════════ */
let custodyDeposits = [];
let hasCustodyTable = null;
const PAY_METHODS = [
  { id: 'cash', label: '💵 نقدي', ref: '' },
  { id: 'bank', label: '🏦 تحويل بنكي', ref: 'رقم التحويل' },
  { id: 'wallet', label: '📱 محفظة', ref: 'رقم المحفظة' },
  { id: 'visa', label: '💳 فيزا', ref: 'آخر 4 أرقام من الكارت' },
  { id: 'instapay', label: '⚡ إنستاباي', ref: 'رقم عملية إنستاباي' },
];
let depMethod = 'cash';
let custodyViewUserId = null; // null = all employees (admin list)

async function fetchCustody() {
  const seeAll = pcan('custody') || pcan('financial');
  const depositsQuery = seeAll
    ? db.from('custody_deposits').select('*').order('deposit_date', { ascending: true })
    : db.from('custody_deposits').select('*').eq('user_id', currentUser?.id || '').order('deposit_date', { ascending: true });
  const disbursementQuery = seeAll
    ? db.from('employee_disbursements').select('*').order('transaction_date', { ascending: true })
    : db.from('employee_disbursements').select('*').eq('employee_id', currentUser?.id || '').order('transaction_date', { ascending: true });
  const [{ data, error }, disb] = await Promise.all([
    depositsQuery,
    disbursementQuery
  ]);
  if (error) { hasCustodyTable = false; custodyDeposits = []; return; }
  hasCustodyTable = true;
  custodyDeposits = data || [];
  if (!disb.error) employeeDisbursements = disb.data || [];
}

// Every expense/fee line from procedure stages, attributed to the employee who recorded it
function custodySpendLines(name) {
  const lines = [];
  tasks.forEach(t => getTaskStages(t).forEach(s => {
    const who = s.by || t.assignee;
    if (who !== name) return;
    const ref = `${getProcedureNo(t)} · ${t.client || ''}`;
    if (toAmount(s.expense_amount)) lines.push({ date: s.date || '', ref, item: s.expense_type || 'مصروف', kind: 'exp', amount: -toAmount(s.expense_amount) });
    if (toAmount(s.fee_amount)) lines.push({ date: s.date || '', ref, item: s.fee_type || 'رسوم', kind: 'fee', amount: -toAmount(s.fee_amount) });
  }));
  return lines;
}

function custodyLedger(user) {
  const deps = custodyDeposits.filter(d => d.user_id === user.id).map(d => ({
    date: d.deposit_date || '', ref: 'إيداع عهدة' + (d.notes ? ' — ' + d.notes : ''),
    item: (PAY_METHODS.find(m => m.id === d.method)?.label || d.method || '') + (d.reference ? ' (' + d.reference + ')' : ''),
    kind: 'in', amount: Number(d.amount) || 0
  }));
  // deposits first within the same day so balance doesn't dip artificially
  const standalone = employeeDisbursements.filter(x => x.employee_id === user.id).map(x => ({ date:x.transaction_date || '', ref:(x.voucher_no ? 'إذن صرف ' + x.voucher_no : 'صرف مستقل خارج الإجراءات') + (x.reference ? ' — ' + x.reference : ''), item:x.description || 'مصروف متنوع', kind:'disb', amount:-(Number(x.amount)||0), notes:x.notes || '' }));
  const all = [...deps, ...custodySpendLines(user.name), ...standalone].sort((a, b) => a.date === b.date ? (a.kind === 'in' ? -1 : 1) : (a.date < b.date ? -1 : 1));
  let bal = 0;
  all.forEach(l => { bal = Math.round((bal + l.amount) * 100) / 100; l.balance = bal; });
  const deposited = deps.reduce((a, l) => a + l.amount, 0);
  const spent = -all.filter(l => l.kind !== 'in').reduce((a, l) => a + l.amount, 0);
  return { lines: all, deposited, spent, balance: bal };
}

function custodyMissingNotice() {
  return hasCustodyTable === false ? `<div class="panel" style="border-right:4px solid var(--red)"><b>جدول العهدة غير موجود في قاعدة البيانات.</b>
    <p class="muted" style="margin-top:6px">شغّل ملف <code>sql/custody.sql</code> في Supabase SQL Editor ثم أعد تحميل الصفحة. المصروفات من مراحل الإجراءات ظاهرة، لكن الإيداعات لن تُحفظ قبل ذلك.</p></div>` : '';
}

async function renderCustodyEmployee(el, user, backToAdmin = false) {
  if (!pcan('custody') && user.id !== currentUser.id) user = currentUser; // employees only see their own
  await fetchCustody();
  const L = custodyLedger(user);
  const kindPill = { in: '<span class="pill p-done">إيداع</span>', exp: '<span class="pill p-work">مصروف إجراء</span>', fee: '<span class="pill p-wait">رسوم إجراء</span>', disb: '<span class="pill p-late">صرف مستقل</span>' };
  el.innerHTML = `
    <div class="section-title"><span class="accent">💰</span> العهدة — ${esc(user.name)}
      ${backToAdmin ? `<button class="btn-ghost btn-sm" style="margin-right:auto" onclick="navigateTo('custody')">→ كل الموظفين</button>` : ''}
      ${pcan('custody', 'e') ? `<button class="btn-success btn-sm" ${backToAdmin ? '' : 'style="margin-right:auto"'} onclick="openDepositModal('${user.id}')">＋ إيداع عهدة</button><button class="btn-danger btn-sm" onclick="openDisbursementForm('${user.id}')">− صرف مستقل</button>` : ''}
      ${pcan('custody') ? `<button class="btn-gold btn-sm" onclick="exportCustodyExcel()">📊 Excel</button>
      <button class="btn-primary btn-sm" onclick="exportCustodyPDF()">📄 PDF</button>` : ''}</div>
    ${custodyMissingNotice()}
    <div class="stats">
      <div class="stat"><small>إجمالي العهدة المستلمة</small><div class="num">${fmtMoney(L.deposited)}</div></div>
      <div class="stat"><small>إجمالي المصروف</small><div class="num" style="color:var(--red)">${fmtMoney(L.spent)}</div></div>
      <div class="stat"><small>الرصيد المتبقي</small><div class="num" style="color:${L.balance < 0 ? 'var(--red)' : 'var(--green)'}">${fmtMoney(L.balance)}</div></div>
    </div>
    <div class="panel"><h2><span class="icon">🧾</span> حركة العهدة</h2>
    ${L.lines.length ? `<div class="tablewrap"><table><thead><tr><th>التاريخ</th><th>الإجراء / البيان</th><th>البند</th><th>النوع</th><th>المبلغ</th><th>الرصيد بعده</th></tr></thead>
    <tbody>${L.lines.slice().reverse().map(l => `<tr${l.balance < 0 ? ' class="custody-neg"' : ''}>
      <td>${esc(l.date || '—')}</td><td>${esc(l.ref)}</td><td>${esc(l.item)}</td><td>${kindPill[l.kind]}</td>
      <td class="${l.amount >= 0 ? 'custody-amt-in' : 'custody-amt-out'}">${l.amount >= 0 ? '+' : '−'} ${fmtMoney(Math.abs(l.amount))}</td>
      <td><b>${fmtMoney(l.balance)}</b></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty">لا توجد حركات بعد — المصاريف والرسوم المسجلة في مراحل الإجراءات تظهر هنا تلقائياً</div>'}
    </div>`;
}

async function renderCustodyAdmin(el) {
  if (!pcan('custody')) return renderCustodyEmployee(el, currentUser);
  custodyViewUserId = null;
  await fetchCustody();
  const emps = users.filter(u => u.status === 'approved');
  const rows = emps.map(u => ({ u, L: custodyLedger(u) }));
  const sum = k => rows.reduce((a, r) => a + r.L[k], 0);
  el.innerHTML = `
    <div class="section-title"><span class="accent">💰</span> العهدة — كل الموظفين
      <span style="margin-right:auto"></span>${pcan('custody', 'e') ? '<button class="btn-success btn-sm" onclick="openDepositModal()">＋ إيداع عهدة</button><button class="btn-danger btn-sm" onclick="openDisbursementForm()">− صرف مستقل</button>' : ''}
      <button class="btn-gold btn-sm" onclick="exportCustodyExcel()">📊 Excel</button>
      <button class="btn-primary btn-sm" onclick="exportCustodyPDF()">📄 PDF</button></div>
    ${custodyMissingNotice()}
    <div class="stats">
      <div class="stat"><small>إجمالي العهد المسلّمة</small><div class="num">${fmtMoney(sum('deposited'))}</div></div>
      <div class="stat"><small>إجمالي المصروف</small><div class="num" style="color:var(--red)">${fmtMoney(sum('spent'))}</div></div>
      <div class="stat"><small>الرصيد الكلي المتبقي</small><div class="num" style="color:var(--green)">${fmtMoney(sum('balance'))}</div></div>
      <div class="stat"><small>موظفين رصيدهم سالب</small><div class="num" style="color:var(--red)">${rows.filter(r => r.L.balance < 0).length}</div></div>
    </div>
    <div class="panel"><div class="tablewrap"><table><thead><tr><th>الموظف</th><th>العهدة المستلمة</th><th>المصروف</th><th>الرصيد</th><th>آخر حركة</th><th>إجراء</th></tr></thead>
    <tbody>${rows.map(({ u, L }) => `<tr${L.balance < 0 ? ' class="custody-neg"' : ''}>
      <td><b>${esc(u.name)}</b></td><td>${fmtMoney(L.deposited)}</td><td>${fmtMoney(L.spent)}</td>
      <td style="color:${L.balance < 0 ? 'var(--red)' : 'var(--green)'};font-weight:700">${fmtMoney(L.balance)}</td>
      <td>${esc(L.lines.length ? L.lines[L.lines.length - 1].date : '—')}</td>
      <td><button class="btn-ghost btn-sm" onclick="viewEmployeeCustody('${u.id}')">عرض</button>
          ${pcan('custody', 'e') ? `<button class="btn-success btn-sm" onclick="openDepositModal('${u.id}')">إيداع</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
}

function viewEmployeeCustody(id) {
  const u = users.find(x => x.id === id);
  if (u && pcan('custody')) custodyViewUserId = id;
  if (u && pcan('custody')) renderCustodyEmployee(document.getElementById('mainContent'), u, true);
}

function openDepositModal(userId = '') {
  if (!pcan('custody', 'e')) return denied();
  const sel = document.getElementById('depUser');
  sel.innerHTML = users.filter(u => u.status === 'approved').map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('');
  if (userId) sel.value = userId;
  ['depAmount', 'depRef', 'depNotes'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('depDate').value = todayStr();
  depMethod = 'cash';
  renderPayMethods();
  updateDepositPreview();
  document.getElementById('depositModal').classList.add('show');
}

function closeDepositModal() { document.getElementById('depositModal').classList.remove('show'); }

function renderPayMethods() {
  document.getElementById('depMethods').innerHTML = PAY_METHODS.map(m =>
    `<button type="button" class="${m.id === depMethod ? 'on' : ''}" onclick="depMethod='${m.id}';renderPayMethods()">${m.label}</button>`).join('');
  const m = PAY_METHODS.find(x => x.id === depMethod);
  document.getElementById('depRefGroup').style.display = m.ref ? 'block' : 'none';
  document.getElementById('depRefLabel').textContent = m.ref;
}

function updateDepositPreview() {
  const u = users.find(x => x.id === document.getElementById('depUser').value);
  const cur = u ? custodyLedger(u).balance : 0;
  document.getElementById('depCurrent').textContent = fmtMoney(cur) + ' ج.م';
  document.getElementById('depAfter').textContent = fmtMoney(cur + toAmount(document.getElementById('depAmount').value)) + ' ج.م';
}

async function saveDeposit() {
  if (!pcan('custody', 'e')) return denied();
  const u = users.find(x => x.id === document.getElementById('depUser').value);
  const amount = toAmount(document.getElementById('depAmount').value);
  if (!u) return showToast('اختر الموظف');
  if (!amount) return showToast('أدخل مبلغ أكبر من صفر');
  const btn = document.getElementById('depSaveBtn');
  btn.disabled = true;
  const { error } = await db.from('custody_deposits').insert({
    id: genId('DEP'), user_id: u.id, user_name: u.name, amount, method: depMethod,
    reference: depMethod === 'cash' ? '' : document.getElementById('depRef').value.trim(),
    deposit_date: document.getElementById('depDate').value || todayStr(),
    notes: document.getElementById('depNotes').value.trim(), created_by: currentUser.name
  });
  btn.disabled = false;
  if (error) return showToast('خطأ في حفظ الإيداع: ' + error.message + (/relation|exist/i.test(error.message) ? ' — شغّل sql/custody.sql' : ''));
  showToast('تم إيداع العهدة ✓');
  await logActivity('user', 'إيداع عهدة', `${u.name} — ${fmtMoney(amount)} ج.م`);
  closeDepositModal();
  navigateTo(currentView);
}

function custodyExportScope() {
  const all = users.filter(u => u.status === 'approved');
  return custodyViewUserId ? all.filter(u => u.id === custodyViewUserId) : all;
}
const CUSTODY_KIND = { in: 'إيداع', exp: 'مصروف إجراء', fee: 'رسوم إجراء', disb: 'صرف مستقل' };

async function exportCustodyExcel() {
  if (!pcan('custody')) return denied();
  if (typeof XLSX === 'undefined') return showToast('تعذر تحميل مكتبة Excel');
  await fetchCustody();
  const emps = custodyExportScope();
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  const addSheet = (name, rows, cols) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!views'] = [{ rightToLeft: true }];
    ws['!cols'] = cols.map(w => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  const summary = emps.map(u => { const L = custodyLedger(u); return [u.name, L.deposited, L.spent, L.balance, L.lines.length ? L.lines[L.lines.length - 1].date : '']; });
  addSheet('ملخص العهدة', [['الموظف', 'العهدة المستلمة', 'المصروف', 'الرصيد', 'آخر حركة'], ...summary], [24, 16, 14, 14, 13]);
  const used = new Set(['ملخص العهدة']);
  emps.forEach((u, i) => {
    const L = custodyLedger(u);
    let name = String(u.name).replace(/[\\\/?*:\[\]]/g, '').slice(0, 28) || ('موظف ' + (i + 1));
    while (used.has(name)) name = name.slice(0, 25) + ' ' + (i + 1);
    used.add(name);
    addSheet(name, [['التاريخ', 'الإجراء / البيان', 'البند', 'النوع', 'المبلغ', 'الرصيد بعده'],
      ...L.lines.map(l => [l.date, l.ref, l.item, CUSTODY_KIND[l.kind], l.amount, l.balance]),
      [], ['', '', '', 'الإجمالي', '', L.balance]], [12, 34, 24, 10, 12, 13]);
  });
  const who = emps.length === 1 ? '_' + emps[0].name : '';
  XLSX.writeFile(wb, `custody${who}_${todayStr()}.xlsx`);
  showToast('تم تصدير العهدة إلى Excel ✓');
}

async function exportCustodyPDF() {
  if (!pcan('custody')) return denied();
  await fetchCustody();
  const emps = custodyExportScope();
  const area = document.getElementById('pdfPrintArea');
  const ledgers = emps.map(u => ({ u, L: custodyLedger(u) }));
  const summary = emps.length > 1 ? `<div class="tablewrap" style="margin-bottom:14px"><table>
    <thead><tr><th>الموظف</th><th>العهدة المستلمة</th><th>المصروف</th><th>الرصيد</th></tr></thead>
    <tbody>${ledgers.map(({ u, L }) => `<tr><td><b>${esc(u.name)}</b></td><td>${fmtMoney(L.deposited)}</td><td>${fmtMoney(L.spent)}</td><td><b>${fmtMoney(L.balance)}</b></td></tr>`).join('')}</tbody></table></div>` : '';
  const details = ledgers.map(({ u, L }) => `
    <h3 style="margin:14px 0 6px;color:#1b2a4a;font-size:13px">${esc(u.name)} — مستلم ${fmtMoney(L.deposited)} | مصروف ${fmtMoney(L.spent)} | رصيد ${fmtMoney(L.balance)} ج.م</h3>
    <div class="tablewrap"><table>
      <colgroup><col style="width:12%"><col style="width:32%"><col style="width:22%"><col style="width:10%"><col style="width:12%"><col style="width:12%"></colgroup>
      <thead><tr><th>التاريخ</th><th>الإجراء / البيان</th><th>البند</th><th>النوع</th><th>المبلغ</th><th>الرصيد بعده</th></tr></thead>
      <tbody>${L.lines.map(l => `<tr><td>${esc(l.date || '—')}</td><td>${esc(l.ref)}</td><td>${esc(l.item)}</td><td>${CUSTODY_KIND[l.kind]}</td>
        <td>${l.amount >= 0 ? '+' : '−'} ${fmtMoney(Math.abs(l.amount))}</td><td><b>${fmtMoney(l.balance)}</b></td></tr>`).join('') || '<tr><td colspan="6">لا توجد حركات</td></tr>'}</tbody>
    </table></div>`).join('');
  area.innerHTML = `
    <div class="pdf-header">
      <div><h1>Hamada Ahmed Ali — تقرير العهدة</h1><div class="sub">ACCOUNTING, AUDITING AND TAXATION</div></div>
      <div class="meta"><div>تاريخ التقرير: ${todayStr()}</div><div>عدد الموظفين: ${emps.length}</div></div>
    </div>${summary}${details}`;
  document.body.classList.add('printing-report');
  const cleanup = () => document.body.classList.remove('printing-report');
  window.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(() => { window.print(); setTimeout(cleanup, 1000); }, 150);
}
