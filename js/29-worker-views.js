/* ═══════════════════ WORKER VIEWS ═══════════════════ */
function renderWorkerTasks(el) {
  const myTasks = tasks.filter(t => t.assignee === currentUser.name && isOpen(t));
  const myDone = tasks.filter(t => t.assignee === currentUser.name && t.status === 'مكتمل');
  el.innerHTML = `
    <div class="section-title"><span class="accent">📋</span> مهامي الحالية</div>
    <div class="stats">
      <div class="stat"><small>مهام مفتوحة</small><div class="num">${myTasks.length}</div></div>
      <div class="stat"><small>مستحقة اليوم</small><div class="num">${myTasks.filter(t => t.due_date === todayStr()).length}</div></div>
      <div class="stat"><small>متأخرة</small><div class="num" style="color:var(--red)">${myTasks.filter(isLate).length}</div></div>
      <div class="stat"><small>منتهية</small><div class="num" style="color:var(--green)">${myDone.length}</div></div>
    </div>
    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px">
        <h2 style="margin:0">المهام المُسندة إليّ</h2>
        <span style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn-ghost" onclick="openMyTasksReport()">🖨 تقرير مهامي (طباعة / PDF)</button>${pcan('my-tasks', 'e') ? '<button class="btn-gold" onclick="openForm()">＋ إضافة مهمة</button>' : ''}</span>
      </div>
      <div class="tablewrap"><table><thead><tr><th>رقم الإجراء</th><th>العميل</th><th>الإجراء</th><th>الاستحقاق</th><th>الأولوية</th><th>الحالة</th><th>إجراء</th></tr></thead>
      <tbody>${myTasks.length ? myTasks.map(t => {
        const cleanNotes = getCleanNotes(t);
        return `<tr>
        <td><span class="muted">${esc(getProcedureNo(t))}</span></td>
        <td><b>${esc(t.client)}</b><div class="muted">${esc(t.category)}</div></td>
        <td>${esc(t.title)}${cleanNotes ? `<div class="muted">${esc(cleanNotes)}</div>` : ''}${returnedNote(t)}</td>
        <td>${esc(t.due_date || '—')}${isLate(t) ? '<div><span class="pill p-late">متأخرة</span></div>' : ''}</td>
        <td>${esc(t.priority)}</td>
        <td><span class="pill ${statusClass(t)}">${esc(t.status)}</span></td>
        <td style="white-space:nowrap">${stagesBtn(t)}
        ${canEditTask(t) ? `<button class="btn-ghost btn-sm" onclick="editTask('${t.id}')">تعديل</button>
        ${finishBtn(t)}` : reviewBtn(t)}${canDeleteTask(t) && currentView === 'my-tasks' ? ` <button class="btn-danger btn-sm" onclick="deleteTask('${t.id}')">حذف</button>` : ''}</td>
      </tr>`;
      }).join('') : '<tr><td colspan="7" class="empty">لا توجد مهام مُسندة إليك حالياً 🎉</td></tr>'}</tbody></table></div>
    </div>`;
}

function renderWorkerToday(el) {
  const arr = tasks.filter(t => t.assignee === currentUser.name && isOpen(t) && t.due_date && t.due_date <= todayStr())
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  el.innerHTML = `
    <div class="section-title"><span class="accent">📅</span> متابعة اليوم</div>
    <div class="panel">
      <p class="muted" style="margin-bottom:12px">تاريخ اليوم: ${todayStr()}</p>
      <div class="tablewrap"><table><thead><tr><th>رقم الإجراء</th><th>العميل</th><th>المهمة</th><th>الاستحقاق</th><th>الحالة</th><th>إجراء</th></tr></thead>
      <tbody>${arr.length ? arr.map(t => `<tr>
        <td>${esc(getProcedureNo(t))}</td><td>${esc(t.client)}</td><td>${esc(t.title)}</td>
        <td>${esc(t.due_date)}${isLate(t) ? ' <span class="pill p-late">متأخرة</span>' : ''}</td>
        <td><span class="pill ${statusClass(t)}">${esc(t.status)}</span></td>
        <td style="white-space:nowrap">${stagesBtn(t)}
        ${canEditTask(t) ? `<button class="btn-ghost btn-sm" onclick="editTask('${t.id}')">تعديل</button>
        ${finishBtn(t)}` : reviewBtn(t)}${canDeleteTask(t) && currentView === 'my-tasks' ? ` <button class="btn-danger btn-sm" onclick="deleteTask('${t.id}')">حذف</button>` : ''}</td>
      </tr>`).join('') : '<tr><td colspan="6" class="empty">لا توجد مهام مستحقة اليوم 🎉</td></tr>'}</tbody></table></div>
    </div>`;
}

function renderWorkerCompleted(el) {
  const arr = tasks.filter(t => t.assignee === currentUser.name && t.status === 'مكتمل')
    .sort((a, b) => (b.completed_date || '').localeCompare(a.completed_date || ''));
  el.innerHTML = `
    <div class="section-title"><span class="accent">✅</span> المهام المنجزة<span style="margin-right:auto"><button class="btn-ghost btn-sm" onclick="openMyTasksReport()">🖨 تقرير مهامي</button></span></div>
    <div class="panel">
      <div class="tablewrap"><table><thead><tr><th>رقم الإجراء</th><th>العميل</th><th>الإجراء</th><th>الاستحقاق</th><th>تاريخ الإنجاز</th><th>ملاحظات</th><th>المراحل</th></tr></thead>
      <tbody>${arr.length ? arr.map(t => `<tr>
        <td>${esc(getProcedureNo(t))}</td><td>${esc(t.client)}</td><td>${esc(t.title)}</td>
        <td>${esc(t.due_date)}</td><td>${esc(t.completed_date || '—')}</td><td>${esc(getCleanNotes(t))}</td>
        <td>${stagesBtn(t)}</td>
      </tr>`).join('') : '<tr><td colspan="7" class="empty">لا توجد إجراءات منتهية بعد</td></tr>'}</tbody></table></div>
    </div>`;
}
