/* ═══════════════════ أعمالي اليومية (أعمال خارج المهام) + تقرير إنجازات الموظفين ═══════════════════ */
const DAILY_WORK_TYPES = ['اتصال بالممول', 'زيارة مأمورية ضرائب', 'زيارة تأمينات اجتماعية', 'زيارة سجل تجاري أو جهة حكومية', 'استلام / تسليم مستندات', 'مراجعة وتجهيز مستندات', 'إدخال بيانات على المنظومة', 'مشوار إداري (بنك / بريد)', 'اجتماع', 'مساعدة زميل', 'أخرى'];
let dailyLogs = [], dailyLogsReady = null, dwViewDate = '', dwEditId = null, dwClients = [];

async function fetchDailyLogs() {
  const r = await db.from('daily_work_logs').select('*').order('work_date', { ascending: false }).limit(5000);
  dailyLogsReady = !r.error; dailyLogs = r.data || [];
}
function dwMinutes(from, to) {
  const p = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  const a = p(from), b = p(to);
  return a === null || b === null || b <= a ? null : b - a;
}
function dwFmt(m) { m = +m || 0; const h = Math.floor(m / 60), r = m % 60; return h ? `${h} س ${r} د` : `${r} د`; }
function dwCanEdit(l, a = 'e') { return pcan('tasks-all', a) || (pcan('my-daily', a) && l.employee_id === currentUser.id && l.work_date === todayStr()); }

async function renderDailyWork(el) {
  dwEditId = null; if (!dwViewDate) dwViewDate = todayStr();
  el.innerHTML = '<div class="empty">جاري التحميل…</div>';
  await fetchDailyLogs();
  if (!dwClients.length) { const r = await db.from('billing_clients').select('name').eq('active', true).order('name'); dwClients = (r.data || []).map(x => x.name).filter(Boolean); }
  drawDailyWork(el);
}
function drawDailyWork(el) {
  el = el || document.getElementById('mainContent');
  const mine = dailyLogs.filter(l => l.employee_id === currentUser.id);
  const day = mine.filter(l => l.work_date === dwViewDate);
  const total = day.reduce((s, l) => s + (+l.minutes || 0), 0);
  const e = dwEditId ? dailyLogs.find(l => l.id === dwEditId) : null;
  const opt = (arr, cur) => arr.map(x => `<option value="${esc(x)}" ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('');
  const notice = dailyLogsReady === false ? `<div class="panel" style="border-right:4px solid var(--red)"><b>جدول الأعمال اليومية غير موجود.</b><p class="muted" style="margin-top:6px">شغّل ملف <code>sql/daily_work.sql</code> في Supabase → SQL Editor ثم حدّث الصفحة.</p></div>` : '';
  el.innerHTML = `<div class="section-title"><span class="accent">📝</span> أعمالي اليومية <span class="muted" style="font-size:12px">— أعمال قمت بها خارج المهام المفتوحة</span></div>${notice}
  <div class="panel"><h2>${e ? '✏️ تعديل عمل' : '＋ تسجيل عمل جديد'}</h2>
    <div class="form-grid">
      <div class="form-group"><label>التاريخ</label><input type="date" id="dwDate" value="${esc(e ? e.work_date : todayStr())}" ${pcan('tasks-all', 'e') ? '' : 'disabled'}></div>
      <div class="form-group"><label>نوع العمل *</label><select id="dwType"><option value="">اختر نوع العمل</option>${opt(DAILY_WORK_TYPES, e && e.work_type)}</select></div>
      <div class="form-group"><label>الممول</label><select id="dwClient"><option value="">بدون ممول</option>${opt(dwClients, e && e.client_name)}</select></div>
      <div class="form-group"><label>من الساعة *</label><input type="time" id="dwFrom" value="${esc(e ? e.time_from : '')}"></div>
      <div class="form-group"><label>إلى الساعة *</label><input type="time" id="dwTo" value="${esc(e ? e.time_to : '')}"></div>
      <div class="form-group full"><label>تفاصيل (اختياري)</label><textarea id="dwDetails" rows="2" placeholder="مثال: تسليم إقرار القيمة المضافة لمأمورية شبرا">${esc(e ? e.details : '')}</textarea></div>
    </div>
    <div class="actions"><button class="btn-success" onclick="saveDailyWork()">${e ? 'حفظ التعديل' : 'تسجيل'}</button>${e ? '<button class="btn-ghost" onclick="dwEditId=null;drawDailyWork()">إلغاء</button>' : ''}</div>
  </div>
  <div class="panel"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px"><h2 style="margin:0">أعمال يوم</h2><input type="date" value="${esc(dwViewDate)}" max="${todayStr()}" onchange="dwViewDate=this.value||todayStr();drawDailyWork()"><b style="margin-right:auto">الإجمالي: ${day.length} عمل — ${dwFmt(total)}</b></div>
  ${vTable(['من', 'إلى', 'المدة', 'نوع العمل', 'الممول', 'التفاصيل', ''], day.slice().sort((a, b) => (a.time_from || '').localeCompare(b.time_from || '')).map(l => `<tr><td>${esc(l.time_from)}</td><td>${esc(l.time_to)}</td><td>${dwFmt(l.minutes)}</td><td>${esc(l.work_type)}</td><td>${esc(l.client_name || '—')}</td><td>${esc(l.details || '—')}</td><td>${dwCanEdit(l) ? `<button class="btn-ghost btn-sm" onclick="editDailyWork('${l.id}')">تعديل</button><button class="btn-danger btn-sm" onclick="deleteDailyWork('${l.id}')">حذف</button>` : '<span class="muted">🔒</span>'}</td></tr>`), 'لا توجد أعمال مسجلة في هذا اليوم')}
  <p class="muted" style="margin-top:8px">التعديل والحذف متاحان في نفس يوم التسجيل فقط.</p></div>`;
}
function editDailyWork(id) { const l = dailyLogs.find(x => x.id === id); if (!l || !dwCanEdit(l)) return showToast('لا يمكن تعديل هذا العمل'); dwEditId = id; drawDailyWork(); }
async function saveDailyWork() {
  const g = id => (document.getElementById(id)?.value || '').trim();
  const old = dwEditId ? dailyLogs.find(l => l.id === dwEditId) : null;
  if (old && !dwCanEdit(old)) return showToast('لا يمكن تعديل هذا العمل');
  if (!old && !pcan('my-daily', 'e')) return denied();
  const date = pcan('tasks-all', 'e') ? (g('dwDate') || todayStr()) : (old ? old.work_date : todayStr());
  const type = g('dwType'), from = g('dwFrom'), to = g('dwTo');
  if (!type) return showToast('اختر نوع العمل');
  if (!from || !to) return showToast('حدّد وقت البداية والنهاية');
  const minutes = dwMinutes(from, to);
  if (minutes === null) return showToast('وقت النهاية يجب أن يكون بعد وقت البداية');
  const row = { employee_id: old ? old.employee_id : currentUser.id, employee_name: old ? old.employee_name : currentUser.name, work_date: date, work_type: type, client_name: g('dwClient'), time_from: from, time_to: to, minutes, details: g('dwDetails') };
  const r = old ? await db.from('daily_work_logs').update(row).eq('id', old.id) : await db.from('daily_work_logs').insert({ id: genId('DW'), ...row });
  if (r.error) return showToast('خطأ: ' + r.error.message);
  showToast(old ? 'تم حفظ التعديل ✓' : 'تم تسجيل العمل ✓');
  dwEditId = null; dwViewDate = date; await fetchDailyLogs(); drawDailyWork();
}
async function deleteDailyWork(id) {
  const l = dailyLogs.find(x => x.id === id); if (!l || !dwCanEdit(l, 'd')) return showToast('لا يمكن حذف هذا العمل');
  if (!confirm('حذف هذا العمل؟')) return;
  const r = await db.from('daily_work_logs').delete().eq('id', id);
  if (r.error) return showToast('خطأ: ' + r.error.message);
  await fetchDailyLogs(); drawDailyWork();
}

/* ── تقرير إنجازات الموظفين: مهام + خارج المهام + إجراءات مكتملة ── */
function dailyTaskWork() {            // الإجراءات المسجلة داخل المهام (stages)
  const f = dailyReportFilters, out = [];
  tasks.forEach(t => {
    if (f.client && t.client !== f.client) return;
    if (f.procedure && t.title !== f.procedure) return;
    getTaskStages(t).forEach(s => {
      const who = s.by || t.assignee; if (!who) return;
      if (f.employee && who !== f.employee) return;
      const d = s.date || ''; if ((f.from && d < f.from) || (f.to && d > f.to)) return;
      out.push({ employee: who, date: d, client: t.client || '', title: t.title || '', no: getProcedureNo(t), action: [s.action, s.documents && ('مستندات: ' + s.documents), s.notes].filter(Boolean).join(' — ') || '—' });
    });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
function dailyOutWork() {
  const f = dailyReportFilters;
  return dailyLogs.filter(l => (!f.employee || l.employee_name === f.employee) && (!f.client || l.client_name === f.client) && (!f.from || l.work_date >= f.from) && (!f.to || l.work_date <= f.to) && !f.procedure)
    .sort((a, b) => a.work_date.localeCompare(b.work_date) || (a.time_from || '').localeCompare(b.time_from || ''));
}
function dailyEmployees() {
  const f = dailyReportFilters; return [...new Set(users.filter(u => u.status === 'approved').map(u => u.name))].filter(n => !f.employee || n === f.employee);
}
function dailyReportSections(forPrint) {
  const f = dailyReportFilters, active = Object.keys(DAILY_FIELDS).filter(k => f.fields[k]);
  const tw = dailyTaskWork(), ow = dailyOutWork(), cw = dailyRows();
  const wrap = h => `<div class="tablewrap"><table>${h}</table></div>`;
  return dailyEmployees().map(n => {
    const a = tw.filter(x => x.employee === n), b = ow.filter(x => x.employee_name === n), c = cw.filter(t => t.assignee === n);
    const mins = b.reduce((s, l) => s + (+l.minutes || 0), 0);
    const head = forPrint ? `<h3 style="margin:14px 0 4px">${esc(n)}</h3>` : `<h2>${esc(n)}</h2>`;
    const sum = `<p class="muted" style="margin:4px 0 8px">أعمال على المهام: <b>${a.length}</b> — أعمال خارج المهام: <b>${b.length}</b> (${dwFmt(mins)}) — إجراءات مكتملة: <b>${c.length}</b></p>`;
    const t1 = wrap(`<thead><tr><th>التاريخ</th><th>الممول</th><th>الإجراء</th><th>ما تم</th></tr></thead><tbody>${a.map(x => `<tr><td>${esc(x.date)}</td><td>${esc(x.client)}</td><td>${esc(x.title)}</td><td>${esc(x.action)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">لا توجد بيانات</td></tr>'}</tbody>`);
    const t2 = wrap(`<thead><tr><th>التاريخ</th><th>من</th><th>إلى</th><th>المدة</th><th>نوع العمل</th><th>الممول</th><th>التفاصيل</th></tr></thead><tbody>${b.map(l => `<tr><td>${esc(l.work_date)}</td><td>${esc(l.time_from)}</td><td>${esc(l.time_to)}</td><td>${dwFmt(l.minutes)}</td><td>${esc(l.work_type)}</td><td>${esc(l.client_name || '—')}</td><td>${esc(l.details || '—')}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">لا توجد بيانات</td></tr>'}</tbody>`);
    const t3 = wrap(`<thead><tr>${active.map(k => `<th>${DAILY_FIELDS[k]}</th>`).join('')}</tr></thead><tbody>${c.map(t => `<tr>${active.map(k => `<td>${esc(dailyCell(t, k))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${active.length}" class="empty">لا توجد بيانات</td></tr>`}</tbody>`);
    const box = h => forPrint ? h : `<div class="panel" style="margin-top:14px">${h}</div>`;
    return box(`${head}${sum}<h4 style="margin:8px 0 4px">① الأعمال المسجلة على المهام</h4>${t1}<h4 style="margin:10px 0 4px">② الأعمال خارج المهام</h4>${t2}<h4 style="margin:10px 0 4px">③ الإجراءات المكتملة</h4>${t3}`);
  }).join('');
}
async function renderDailyActivityReport(el) {
  if (!pcan('reports')) return;
  await fetchDailyLogs();
  const f = dailyReportFilters, workers = [...new Set(users.filter(u => u.status === 'approved').map(u => u.name))], clients = [...new Set([...tasks.map(t => t.client), ...dailyLogs.map(l => l.client_name)].filter(Boolean))], procedures = [...new Set(tasks.map(t => t.title).filter(Boolean))];
  const sel = (key, all, arr) => `<select onchange="setDailyFilter('${key}',this.value)"><option value="">${all}</option>${arr.map(x => `<option value="${esc(x)}" ${f[key] === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
  el.innerHTML = `<div class="section-title"><span class="accent">🗓️</span> تقرير إنجازات الموظفين <button class="btn-primary btn-sm" style="margin-right:auto" onclick="printDailyActivity()">📄 طباعة / PDF</button><button class="btn-gold btn-sm" onclick="exportDailyActivity()">📊 Excel</button></div>
  ${dailyLogsReady === false ? '<div class="panel" style="border-right:4px solid var(--red)"><b>جدول الأعمال اليومية غير موجود</b> — شغّل <code>sql/daily_work.sql</code> ليظهر قسم «خارج المهام».</div>' : ''}
  <div class="panel"><div class="filters"><div class="form-group"><label>الموظف</label>${sel('employee', 'كل الموظفين', workers)}</div><div class="form-group"><label>الممول</label>${sel('client', 'كل الممولين', clients)}</div><div class="form-group"><label>الإجراء (للمهام فقط)</label>${sel('procedure', 'كل الإجراءات', procedures)}</div><div class="form-group"><label>من تاريخ</label><input type="date" value="${f.from}" onchange="setDailyFilter('from',this.value)"></div><div class="form-group"><label>إلى تاريخ</label><input type="date" value="${f.to}" onchange="setDailyFilter('to',this.value)"></div></div>
  <div class="form-group"><label>بيانات «الإجراءات المكتملة» التي تظهر في التقرير والطباعة</label><div class="actions">${Object.entries(DAILY_FIELDS).map(([k, v]) => `<label style="font-size:12px"><input type="checkbox" ${f.fields[k] ? 'checked' : ''} onchange="setDailyField('${k}',this.checked)"> ${v}</label>`).join('')}</div></div></div>${dailyReportSections(false)}`;
}
function printDailyActivity() {
  const f = dailyReportFilters;
  printFinancial(`تقرير إنجازات الموظفين${f.employee ? ' — ' + f.employee : ''}`, `<p>${f.from || f.to ? `الفترة: ${esc(f.from || '…')} إلى ${esc(f.to || '…')}` : 'كل الفترات'}</p>${dailyReportSections(true)}`);
}
function exportDailyActivity() {
  const tw = dailyTaskWork(), ow = dailyOutWork(), cw = dailyRows(), emp = new Set(dailyEmployees()), rows = [];
  tw.filter(x => emp.has(x.employee)).forEach(x => rows.push([x.employee, 'عمل على مهمة', x.date, x.client, x.title, '', '', '', x.action]));
  ow.filter(l => emp.has(l.employee_name)).forEach(l => rows.push([l.employee_name, 'خارج المهام', l.work_date, l.client_name, l.work_type, l.time_from, l.time_to, dwFmt(l.minutes), l.details]));
  cw.filter(t => emp.has(t.assignee)).forEach(t => rows.push([t.assignee, 'إجراء مكتمل', t.completed_date, t.client, t.title, '', '', '', getCleanNotes(t) || '']));
  exportRowsExcel('تقرير_إنجازات_الموظفين', ['الموظف', 'النوع', 'التاريخ', 'الممول', 'الإجراء / نوع العمل', 'من', 'إلى', 'المدة', 'التفاصيل'], rows);
}
