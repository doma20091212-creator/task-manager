/* ═══════════════════ مكافآت الإنجاز الفعال: المستحق = مكافأة الإجراء × نسبة جودة الإنجاز ═══════════════════ */
let bonuses = [], bonusReady = null, bonusFilter = { employee: '', status: '', from: '', to: '' }, bonusEl = null, bonusTab = 'tasks', bonusTaskFilter = 'open';
const BONUS_STATUS = { potential: 'محتملة', approved: 'مستحقة', paid: 'مصروفة' };
const bonusAll = () => pcan('hr-bonuses') && currentView !== 'my-bonuses';
// مكافأة المهمة = سطر للمحاسب وسطر للمراجع. base_amount هنا الإجمالي، وpct نسبة المحاسب
function taskBonus(id) {
  const parts = bonuses.filter(b => b.base_amount != null && String(b.task_id) === String(id)); if (!parts.length) return null;
  const of = role => parts.find(p => (p.share_role || 'accountant') === role), sum = k => Math.round(parts.reduce((s, p) => s + Number(p[k] || 0), 0) * 100) / 100, acc = of('accountant');
  return { parts, acc, rev: of('reviewer'), base_amount: sum('base_amount'), amount: sum('amount'), pct: acc ? Number(acc.share_pct ?? 100) : 0, quality: parts[0].quality,
    status: ['potential', 'approved', 'paid'].find(s => parts.some(p => p.status === s)), locked: parts.some(p => p.status === 'paid' || p.payroll_id) };
}
const shareLabel = b => b.base_amount == null ? '' : b.share_role === 'reviewer' ? `مراجع ${Number(b.share_pct)}%` : b.share_pct != null && Number(b.share_pct) < 100 ? `محاسب ${Number(b.share_pct)}%` : '';
async function fetchBonuses() {
  let q = db.from('achievement_bonuses').select('*').order('award_date', { ascending: false }); if (!bonusAll()) q = q.eq('employee_id', currentUser.id);
  const r = await q; bonusReady = !r.error; bonuses = r.data || [];
}
function bonusRows() {
  const f = bonusFilter, all = bonusAll();
  return bonuses.filter(b => (all || b.employee_id === currentUser.id) && (!all || !f.employee || b.employee_id === f.employee) && (!f.status || b.status === f.status) && inRange(b.award_date || '', f.from, f.to));
}
function bonusTotals(rows) { const sm = st => rows.filter(b => b.status === st).reduce((s, b) => s + Number(b.amount || 0), 0), potential = sm('potential'), approved = sm('approved'), paid = sm('paid'); return { potential, approved, paid, all: potential + approved + paid }; }
function bonusTablesHtml(rows) {
  const all = bonusAll(), groups = {}, ed = b => all && pcan('hr-bonuses', 'e') && !hrSelf(b.employee_id), dl = b => all && pcan('hr-bonuses', 'd') && !hrSelf(b.employee_id);
  rows.forEach(b => { (groups[b.employee_id] = groups[b.employee_id] || { name: b.employee_name, rows: [] }).rows.push(b); });
  const list = Object.values(groups).sort((a, b) => bonusTotals(b.rows).all - bonusTotals(a.rows).all);
  if (!list.length) return '<div class="panel empty">لا توجد مكافآت</div>';
  return list.map(g => { const t = bonusTotals(g.rows);
    return `<div class="panel" style="margin-top:14px"><h2>👤 ${esc(g.name)}</h2>${vTable(['التاريخ', 'الإجراء / السبب', 'رقم الإجراء', 'قيمة المكافأة', 'جودة الإنجاز', 'المستحق', 'الحالة', ...(all ? [''] : [])],
      g.rows.map(b => `<tr><td>${esc(b.award_date || '—')}</td><td style="text-align:right">${esc(b.reason)}${shareLabel(b) ? `<div class="muted">${shareLabel(b)}</div>` : ''}${b.notes ? `<div class="muted">${esc(b.notes)}</div>` : ''}</td><td>${esc(b.procedure_no || '—')}</td><td>${fmtMoney(b.base_amount ?? b.amount)}</td><td>${b.base_amount == null ? '—' : b.quality == null ? 'لم تُقيّم' : Number(b.quality) + '%'}</td><td><b>${b.status === 'potential' ? '—' : fmtMoney(b.amount)}</b></td><td>${BONUS_STATUS[b.status] || esc(b.status)}</td>${all ? `<td style="white-space:nowrap">${b.base_amount == null && !b.payroll_id && ed(b) ? `<button class="btn-ghost btn-sm" onclick="openBonusForm('${esc(b.id)}')">✏️</button> ` : ''}${b.base_amount == null && b.status !== 'paid' && !b.payroll_id && dl(b) ? `<button class="btn-danger btn-sm" onclick="deleteBonus('${esc(b.id)}')">🗑</button>` : ''}</td>` : ''}</tr>`)
        .concat(`<tr class="stages-total"><td colspan="5">إجمالي ${esc(g.name)}</td><td>${fmtMoney(t.approved + t.paid)}</td><td colspan="${all ? 2 : 1}">محتملة ${fmtMoney(t.potential)}</td></tr>`), '')}</div>`; }).join('');
}
async function renderBonuses(el) { bonusEl = el; await fetchBonuses(); drawBonuses(); }
async function renderMyBonuses(el) { bonusFilter = { employee: '', status: '', from: '', to: '' }; return renderBonuses(el); }
function drawBonuses() {
  const el = bonusEl, all = bonusAll(); if (!el) return;
  const tabs = all ? `<div class="report-tabs"><button class="${bonusTab === 'tasks' ? 'active' : ''}" onclick="bonusTab='tasks';drawBonuses()">مكافأة كل إجراء وتقييم الجودة</button><button class="${bonusTab === 'list' ? 'active' : ''}" onclick="bonusTab='list';drawBonuses()">كشف المكافآت</button></div>` : '<div class="section-title"><span class="accent">🏆</span> مكافآتي</div>';
  if (all && bonusTab === 'tasks') { el.innerHTML = tabs + bonusTaskTable(); return; }
  const rows = bonusRows(), t = bonusTotals(rows), emps = all ? hrPeople() : [];
  const sel = (id, cur, opts, allL) => `<select id="${id}" onchange="bonusFilterChange()"><option value="">${allL}</option>${opts.map(([v, l]) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  el.innerHTML = `${tabs}<div class="panel"><div class="formgrid">${all ? `<div class="form-group"><label>الموظف</label>${sel('bnEmp', bonusFilter.employee, emps.map(u => [u.id, u.name]), 'كل الموظفين')}</div>` : ''}
      <div class="form-group"><label>الحالة</label>${sel('bnStatus', bonusFilter.status, Object.entries(BONUS_STATUS), 'كل الحالات')}</div><div class="form-group"><label>من تاريخ</label><input type="date" id="bnFrom" value="${esc(bonusFilter.from)}" onchange="bonusFilterChange()"></div><div class="form-group"><label>إلى تاريخ</label><input type="date" id="bnTo" value="${esc(bonusFilter.to)}" onchange="bonusFilterChange()"></div></div>
      <div class="actions">${all && pcan('hr-bonuses', 'e') ? '<button class="btn-success btn-sm" onclick="openBonusForm()">＋ مكافأة أخرى (بدون إجراء)</button>' : ''}<button class="btn-gold btn-sm" onclick="exportBonuses()">📊 Excel</button><button class="btn-primary btn-sm" onclick="printBonuses()">📄 PDF / طباعة</button></div></div>
    <div class="stats" style="margin-top:14px"><div class="stat"><small>محتملة (قبل الإنجاز والتقييم)</small><div class="num">${fmtMoney(t.potential)}</div></div><div class="stat"><small>مستحقة لم تُصرف</small><div class="num" style="color:var(--green)">${fmtMoney(t.approved)}</div></div><div class="stat"><small>مصروفة</small><div class="num">${fmtMoney(t.paid)}</div></div></div>${bonusTablesHtml(rows)}`;
}
function bonusTaskTable() {
  const gm = isGM(), ed = pcan('hr-bonuses', 'e'), done = t => t.status === 'مكتمل', need = t => { const b = taskBonus(t.id); return done(t) && b && b.quality == null; };
  const F = { open: ['مفتوحة', isOpen], rate: ['بانتظار تقييم الجودة', need], done: ['مكتملة', done], none: ['بدون مكافأة', t => !taskBonus(t.id)], all: ['الكل', () => true] };
  const list = tasks.filter(F[bonusTaskFilter][1]), shown = list.slice(0, 200);
  return `<div class="panel"><div class="actions" style="justify-content:flex-start;margin-bottom:12px">${Object.entries(F).map(([k, v]) => `<button class="${bonusTaskFilter === k ? 'btn-primary' : 'btn-ghost'} btn-sm" onclick="bonusTaskFilter='${k}';drawBonuses()">${v[0]} (${tasks.filter(v[1]).length})</button>`).join('')}</div>
    ${vTable(['رقم الإجراء', 'الممول / الإجراء', 'المحاسب / المراجع', 'الحالة', 'قيمة المكافأة', 'نسبة المحاسب %', 'جودة الإنجاز %', 'المستحق', ''], shown.map(t => { const b = taskBonus(t.id), lock = !ed || !hasReview || (b && b.locked) || taskHasSelf(t);
      return `<tr data-task="${esc(t.id)}"><td>${esc(getProcedureNo(t))}</td><td style="text-align:right"><b>${esc(t.client)}</b><div class="muted">${esc(t.title)}</div></td><td>${peopleCell(t)}</td><td><span class="pill ${statusClass(t)}">${esc(t.status)}</span></td>
        <td><input type="number" min="0" step="0.01" class="tb-a" style="width:110px" value="${b ? esc(b.base_amount) : ''}" placeholder="0" oninput="bonusPreview(this)" ${lock ? 'disabled' : ''}></td>
        <td>${t.reviewer ? `<input type="number" min="0" max="100" step="1" class="tb-p" style="width:80px" value="${b ? b.pct : DEFAULT_SPLIT}" ${lock ? 'disabled' : ''}>` : '100%'}</td>
        <td><input type="number" min="0" max="100" step="1" class="tb-q" style="width:90px" value="${b && b.quality != null ? Number(b.quality) : ''}" placeholder="${done(t) ? '0 – 100' : 'بعد الإنجاز'}" oninput="bonusPreview(this)" ${lock || !gm || !done(t) ? 'disabled' : ''}></td>
        <td class="tb-r"><b>${b && b.quality != null ? fmtMoney(b.amount) : '—'}</b></td><td>${lock ? (b && b.status === 'paid' ? 'مصروفة' : b && b.locked ? 'في كشف المرتب' : '') : '<button class="btn-success btn-sm" onclick="saveTaskBonusRow(this)">حفظ</button>'}</td></tr>`; }), 'لا توجد إجراءات')}
    ${list.length > 200 ? '<p class="muted">معروض أول 200 إجراء</p>' : ''}<p class="muted" style="margin-top:8px">المستحق = قيمة المكافأة × نسبة الجودة. وبيتقسم بين المحاسب والمراجع بالنسبة. مثال: مكافأة 1,000 وجودة 80% و70% للمحاسب ← المحاسب 560 والمراجع 240. الجودة بتتكتب في الاعتماد النهائي، والمستحق بيدخل مرتب الشهر تلقائياً.</p></div>`;
}
function bonusPreview(i) { const tr = i.closest('tr'), q = tr.querySelector('.tb-q').value; tr.querySelector('.tb-r').innerHTML = `<b>${q === '' ? '—' : fmtMoney(toAmount(tr.querySelector('.tb-a').value) * Math.min(100, Math.max(0, +q)) / 100)}</b>`; }
async function saveTaskBonus(id, total, pct, quality) {          // quality: undefined = من غير تغيير
  const row = { p_task: String(id), p_total: total, p_pct: pct }; if (quality !== undefined && isGM()) Object.assign(row, { p_quality: quality, p_set_quality: true });
  return db.rpc('hr_set_task_bonus', row);
}
async function saveTaskBonusRow(btn) {
  const tr = btn.closest('tr'), t = tasks.find(x => String(x.id) === tr.dataset.task), q = tr.querySelector('.tb-q').value, base = toAmount(tr.querySelector('.tb-a').value), p = tr.querySelector('.tb-p')?.value ?? '';
  if (q !== '' && !(+q >= 0 && +q <= 100)) return showToast('نسبة الجودة من 0 إلى 100');
  if (q !== '' && !base) return showToast('اكتب قيمة المكافأة الأول');
  btn.disabled = true; const { error } = await saveTaskBonus(t.id, base, clampPct(p), q !== '' ? +q : taskBonus(t.id)?.quality == null ? undefined : null); btn.disabled = false;
  if (error) return showToast('خطأ: ' + error.message + (sqlMissing(error) ? ' — شغّل sql/review.sql' : ''));
  showToast('تم الحفظ ✓'); await fetchBonuses(); keepScroll(drawBonuses); refreshGmAlerts();
}
function bonusFilterChange() { const v = id => document.getElementById(id)?.value || ''; bonusFilter = { employee: v('bnEmp'), status: v('bnStatus'), from: v('bnFrom'), to: v('bnTo') }; drawBonuses(); }
function bonusReport() {
  const rows = bonusRows(), t = bonusTotals(rows), f = bonusFilter, all = bonusAll();
  return { title: all ? 'تقرير مكافآت الإنجاز الفعال' : `مكافآت ${currentUser.name}`, html: voucherMeta([['الموظف', all ? (f.employee ? (users.find(u => u.id === f.employee) || {}).name : 'كل الموظفين') : currentUser.name], ['الحالة', BONUS_STATUS[f.status] || 'الكل'], ['الفترة', f.from || f.to ? `${f.from || 'البداية'} ← ${f.to || 'اليوم'}` : 'كل الفترات'],
    ['محتملة', fmtMoney(t.potential) + ' ج.م'], ['مستحقة', fmtMoney(t.approved) + ' ج.م'], ['مصروفة', fmtMoney(t.paid) + ' ج.م']]) + bonusTablesHtml(rows).replace(/<button[^>]*>.*?<\/button>/g, '') };
}
function printBonuses() { const r = bonusReport(); printFinancial(r.title, r.html); }
function exportBonuses() { exportRowsExcel('مكافآت_الإنجاز_الفعال', ['الموظف', 'التاريخ', 'السبب', 'الصفة والنسبة', 'رقم الإجراء', 'قيمة المكافأة', 'الجودة %', 'المستحق', 'الحالة'], bonusRows().slice().sort((a, b) => String(a.employee_name).localeCompare(String(b.employee_name), 'ar')).map(b => [b.employee_name, b.award_date, b.reason, shareLabel(b), b.procedure_no, Number(b.base_amount ?? b.amount), b.quality == null ? '' : Number(b.quality), b.status === 'potential' ? '' : Number(b.amount), BONUS_STATUS[b.status] || b.status])); }
function openBonusForm(id = '') {
  if (!pcan('hr-bonuses', 'e')) return denied();
  const old = id ? bonuses.find(x => x.id === id) : null, emps = hrPeople().filter(u => !hrSelf(u.id));
  openVModal('bnForm', old ? '✏️ تعديل مكافأة' : '＋ مكافأة أخرى', `<p class="muted" style="margin-bottom:10px">لمكافأة بقيمة ثابتة مش مربوطة بإجراء. مكافآت الإجراءات بتتكتب من جدول الإجراءات.</p>
    <div class="form-group"><label>الموظف *</label><select id="bfEmp">${emps.map(u => `<option value="${esc(u.id)}" ${old && u.id === old.employee_id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></div><div class="form-group"><label>السبب *</label><input id="bfReasonText" value="${esc(old ? old.reason : '')}"></div>
    <div class="grid2" style="gap:10px"><div class="form-group"><label>القيمة (ج.م) *</label><input type="number" min="0" step="0.01" id="bfAmt" value="${old ? esc(old.amount) : ''}"></div><div class="form-group"><label>التاريخ</label><input type="date" id="bfDate" value="${esc(old ? old.award_date : cairoToday())}"></div></div>
    <div class="form-group"><label>الحالة</label><select id="bfStatus">${Object.entries(BONUS_STATUS).map(([k, l]) => `<option value="${k}" ${(old ? old.status : 'approved') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="form-group"><label>ملاحظات</label><textarea id="bfNotes">${esc(old ? old.notes || '' : '')}</textarea></div>
    <button class="btn-primary" id="bfSave" onclick="saveBonus('${esc(id)}')">✓ حفظ</button>`, 520);
}
async function saveBonus(id = '') {
  const emp = users.find(u => u.id === document.getElementById('bfEmp').value), amount = toAmount(document.getElementById('bfAmt').value), reason = document.getElementById('bfReasonText').value.trim(); if (!emp || !reason || !amount) return showToast('اختر الموظف واكتب السبب والقيمة');
  const row = { employee_id: emp.id, employee_name: emp.name, reason, amount, status: document.getElementById('bfStatus').value, award_date: document.getElementById('bfDate').value || cairoToday(), notes: document.getElementById('bfNotes').value.trim() }, btn = document.getElementById('bfSave'); btn.disabled = true;
  const { error } = id ? await db.from('achievement_bonuses').update(row).eq('id', id) : await db.from('achievement_bonuses').insert({ id: genId('BON'), ...row, created_by: currentUser.name }); btn.disabled = false;
  if (error) return showToast('خطأ: ' + error.message);
  document.getElementById('bnForm').remove(); showToast('تم حفظ المكافأة ✓'); await fetchBonuses(); drawBonuses();
}
async function deleteBonus(id) {
  if (!pcan('hr-bonuses', 'd')) return denied(); if (!confirm('حذف المكافأة؟')) return;
  const { error } = await db.from('achievement_bonuses').delete().eq('id', id); if (error) return showToast('خطأ: ' + error.message);
  await fetchBonuses(); drawBonuses();
}
