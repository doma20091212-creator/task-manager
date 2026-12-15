/* ═══════════════════ ALL TASKS (Admin) ═══════════════════ */
let taskBonusLoaded = false;         // لحد ما المكافآت تتحمّل، العمود بيعرض … بدل «من غير مكافأة»
const TASK_FILTERS = ['q', 'fStatus', 'fEmployee', 'fCategory', 'fBonus'];
function renderAllTasks(el) {
  const keep = TASK_FILTERS.map(id => document.getElementById(id)?.value || ''), money = repBonusMode() === 'all'; taskBonusLoaded = false;     // الفلتر بيفضل زي ما هو بعد حفظ مهمة
  el.innerHTML = `
    <div class="section-title"><span class="accent">📋</span> جميع المهام والإجراءات</div>
    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        <h2 style="margin:0">سجل المهام</h2>
        <span style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn-ghost" onclick="openMyTasksReport()">🖨 تقرير المهام (PDF / طباعة)</button>${pcan('tasks-all', 'e') ? '<button class="btn-gold" onclick="openForm()">＋ إضافة مهمة جديدة</button>' : ''}</span>
      </div>
      <div class="filters">
        <input id="q" placeholder="ابحث برقم الإجراء أو العميل أو الإجراء..." oninput="filterTasks()">
        <select id="fStatus" onchange="filterTasks()"><option value="">كل الحالات</option><option>جديد</option><option>قيد التنفيذ</option><option>بانتظار مستندات</option>${hasReview ? `<option>${ST_REV}</option><option>${ST_FIN}</option>` : ''}<option>مكتمل</option><option>مؤجل</option></select>
        <select id="fEmployee" onchange="filterTasks()"><option value="">كل الموظفين</option>${getApprovedWorkers().map(u => `<option>${esc(u.name)}</option>`).join('')}</select>
        <select id="fCategory" onchange="filterTasks()"><option value="">كل الأقسام</option>${[...new Set([...SERVICE_CATEGORIES, ...tasks.map(t => t.category).filter(Boolean)])].map(c => `<option>${esc(c)}</option>`).join('')}</select>
        ${money ? '<select id="fBonus" onchange="filterTasks()"><option value="">كل المكافآت</option><option value="without">من غير مكافأة</option><option value="with">ليها مكافأة</option></select>' : ''}
      </div>
      <p class="muted" id="taskCount" style="margin-bottom:8px"></p>
      <div class="tablewrap"><table><thead><tr><th>رقم الإجراء</th><th>العميل</th><th>الإجراء</th><th>الموظف</th>${money ? '<th>المكافأة</th>' : ''}<th>الاستحقاق</th><th>الأولوية</th><th>الحالة</th><th>إجراء</th></tr></thead>
      <tbody id="allTaskRows"></tbody></table></div>
    </div>`;
  TASK_FILTERS.forEach((id, i) => { const f = document.getElementById(id); if (f && keep[i]) { f.value = keep[i]; if (f.selectedIndex === -1) f.value = ''; } });
  filterTasks();
  if (money) fetchBonuses().then(() => { taskBonusLoaded = !!bonusReady; if (document.getElementById('fBonus')) filterTasks(); });
}
function bonusCell(t) {
  if (!taskBonusLoaded) return '<td>…</td>';
  const b = taskBonus(t.id); return b ? `<td><b>${fmtMoney(b.base_amount)}</b><div class="muted">${BONUS_STATUS[b.status]}</div></td>` : '<td><span class="pill p-late">من غير مكافأة</span></td>';
}

function filterTasks() {
  const q = (document.getElementById('q')?.value || '').toLowerCase();
  const s = document.getElementById('fStatus')?.value || '';
  const e = document.getElementById('fEmployee')?.value || '';
  const c = document.getElementById('fCategory')?.value || '', m = taskBonusLoaded ? document.getElementById('fBonus')?.value || '' : '';
  const arr = tasks.filter(t => {
    const stagesText = getTaskStages(t).map(st => [st.date, st.action, st.documents, st.notes].join(' ')).join(' ');
    return (!q || [t.procedure_no, t.id, t.client, t.title, getCleanNotes(t), stagesText].join(' ').toLowerCase().includes(q)) &&
      (!s || t.status === s) && (!e || t.assignee === e) && (!c || t.category === c) && (!m || (m === 'with') === !!taskBonus(t.id));
  });
  const count = document.getElementById('taskCount'); if (count) count.textContent = `عدد المهام المعروضة: ${arr.length} من ${tasks.length}`;
  taskNavIds = arr.map(t => t.id);
  const tbody = document.getElementById('allTaskRows');
  if (!tbody) return;
  tbody.innerHTML = arr.length ? arr.map(taskRow).join('') :
    '<tr><td colspan="9" class="empty">لا توجد مهام مطابقة</td></tr>';
}

function taskRow(t) {
  const cleanNotes = getCleanNotes(t);
  return `<tr>
    <td><span class="muted">${esc(getProcedureNo(t))}</span></td>
    <td><b>${esc(t.client)}</b><div class="muted">${esc(t.category)}</div></td>
    <td>${esc(t.title)}${cleanNotes ? `<div class="muted">${esc(cleanNotes)}</div>` : ''}${returnedNote(t)}</td>
    <td>${peopleCell(t)}</td>${document.getElementById('fBonus') ? bonusCell(t) : ''}
    <td>${esc(t.due_date || '—')}${isLate(t) ? '<div><span class="pill p-late">متأخرة</span></div>' : ''}</td>
    <td>${esc(t.priority)}</td>
    <td><span class="pill ${statusClass(t)}">${esc(t.status)}</span></td>
    <td style="white-space:nowrap">
      ${stagesBtn(t)}
      ${!canEditTask(t) ? reviewBtn(t) : `<button class="btn-ghost btn-sm" onclick="editTask('${t.id}')">تعديل</button>
      ${isOpen(t) ? finishBtn(t) :
        `<button class="btn-ghost btn-sm" onclick="reopenTask('${t.id}')">إعادة فتح</button>`}`}
      ${canDeleteTask(t) ? `<button class="btn-danger btn-sm" onclick="deleteTask('${t.id}')">حذف</button>` : ''}
    </td></tr>`;
}

/* ═══════════════════ TODAY TASKS ═══════════════════ */
function renderTodayTasks(el) {
  const arr = tasks.filter(t => isOpen(t) && t.due_date && t.due_date <= todayStr()).sort((a, b) => a.due_date.localeCompare(b.due_date));
  el.innerHTML = `
    <div class="section-title"><span class="accent">📅</span> متابعة اليوم والمهام المتأخرة</div>
    <div class="panel">
      <p class="muted" style="margin-bottom:12px">تاريخ اليوم: ${todayStr()}</p>
      <div class="tablewrap"><table><thead><tr><th>رقم الإجراء</th><th>العميل</th><th>المهمة</th><th>الموظف</th><th>الاستحقاق</th><th>الحالة</th><th>إجراء</th></tr></thead>
      <tbody>${arr.length ? arr.map(t => `<tr>
        <td>${esc(getProcedureNo(t))}</td><td>${esc(t.client)}</td><td>${esc(t.title)}</td><td>${peopleCell(t)}</td>
        <td>${esc(t.due_date)}${isLate(t) ? ' <span class="pill p-late">متأخرة</span>' : ''}</td>
        <td><span class="pill ${statusClass(t)}">${esc(t.status)}</span></td>
        <td style="white-space:nowrap">${stagesBtn(t)}
        ${canEditTask(t) ? `<button class="btn-ghost btn-sm" onclick="editTask('${t.id}')">تعديل</button>
        ${finishBtn(t)}` : reviewBtn(t)}${canDeleteTask(t) && currentView === 'my-tasks' ? ` <button class="btn-danger btn-sm" onclick="deleteTask('${t.id}')">حذف</button>` : ''}</td>
      </tr>`).join('') : '<tr><td colspan="7" class="empty">لا توجد مهام مستحقة اليوم أو متأخرة 🎉</td></tr>'}</tbody></table></div>
    </div>`;
}

/* ═══════════════════ COMPLETED ═══════════════════ */
function renderCompleted(el) {
  const arr = tasks.filter(t => t.status === 'مكتمل').sort((a, b) => (b.completed_date || '').localeCompare(a.completed_date || ''));
  el.innerHTML = `
    <div class="section-title"><span class="accent">✅</span> سجل الإجراءات المنتهية</div>
    <div class="panel">
      <div class="tablewrap"><table><thead><tr><th>رقم الإجراء</th><th>العميل</th><th>الإجراء</th><th>الموظف</th><th>الاستحقاق</th><th>تاريخ الإنجاز</th><th>ملاحظات</th><th>المراحل</th></tr></thead>
      <tbody>${arr.length ? arr.map(t => `<tr>
        <td>${esc(getProcedureNo(t))}</td><td>${esc(t.client)}</td><td>${esc(t.title)}</td><td>${peopleCell(t)}</td>
        <td>${esc(t.due_date)}</td><td>${esc(t.completed_date || '—')}</td><td>${esc(getCleanNotes(t))}</td>
        <td>${stagesBtn(t)}</td>
      </tr>`).join('') : '<tr><td colspan="8" class="empty">لا توجد إجراءات منتهية حتى الآن</td></tr>'}</tbody></table></div>
    </div>`;
}
