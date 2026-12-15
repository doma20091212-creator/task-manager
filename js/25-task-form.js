/* ═══════════════════ TASK FORM ═══════════════════ */
function populateAssignee() {
  const sel = document.getElementById('assignee');
  sel.innerHTML = getApprovedWorkers().map(u => `<option>${esc(u.name)}</option>`).join('');
}

function openForm(t = null) {
  if (t ? !canEditTask(t) : !(pcan('tasks-all', 'e') || pcan('my-tasks', 'e'))) return denied();
  renderTaskNav(t);
  document.getElementById('taskForm').reset();
  populateAssignee();
  document.getElementById('editId').value = t?.id || '';
  examReset();
  populateTaskPickers(t);
  document.getElementById('formTitle').textContent = t ? `تعديل المهمة — ${getProcedureNo(t)}` : 'إضافة مهمة جديدة';
  document.getElementById('created').value = t?.created_date || todayStr();
  if (t) {
    document.getElementById('client').value = t.client || '';
    document.getElementById('category').value = t.category || '';
    document.getElementById('title').value = t.title || '';
    document.getElementById('assignee').value = t.assignee || '';
    document.getElementById('due').value = t.due_date || '';
    document.getElementById('priority').value = t.priority || 'متوسطة';
    document.getElementById('status').value = t.status || 'جديد';
    document.getElementById('completedDate').value = t.completed_date || '';
    document.getElementById('notes').value = getCleanNotes(t);
  }
  fillReviewer(t);
  fillTaskBonus(t);
  if (!pcan('tasks-all', 'e')) {
    document.getElementById('assignee').value = currentUser.name;
    document.getElementById('assignee').disabled = true;
  } else {
    document.getElementById('assignee').disabled = false;
  }
  taskPeopleChange();
  document.getElementById('taskModal').classList.add('show');
}

function fillReviewer(t) {
  const sel = document.getElementById('reviewer'), cur = (t && t.reviewer) || '', names = getApprovedWorkers().map(u => u.name);
  document.getElementById('reviewerBox').style.display = hasReview ? '' : 'none';
  if (cur && !names.includes(cur)) names.push(cur);
  sel.innerHTML = `${cur && !isGM() ? '' : '<option value="">بدون مراجع</option>'}${names.map(n => `<option>${esc(n)}</option>`).join('')}`; sel.value = cur;
  sel.disabled = !!cur && !isGM() && (ownTask(t) || !pcan('tasks-all', 'e'));       // المحاسب مايغيّرش المراجع بتاعه
}
function taskPeopleChange() {          // الشخص الواحد مايبقاش محاسب ومراجع في نفس المهمة، وحالات الاعتماد بتظهر لو المهمة واقفة عندها بس
  const a = document.getElementById('assignee').value, sel = document.getElementById('reviewer'), st = document.getElementById('status');
  [...sel.options].forEach(o => { o.disabled = !!o.value && o.value === a; }); if (sel.value && sel.value === a) sel.value = '';
  [...st.options].forEach(o => { if (o.value === ST_REV || o.value === ST_FIN) o.hidden = o.disabled = o.value !== st.value; });
  taskSharePreview();
}
let _taskBonusWas = null, _taskPctWas = DEFAULT_SPLIT;           // null = الخانة مش متاحة أو لسه بتتحمّل: مش بنلمس المكافأة
async function fillTaskBonus(t) {
  const box = document.getElementById('taskBonusBox'), inp = document.getElementById('taskBonus'), pct = document.getElementById('taskPct');
  _taskBonusWas = null; inp.value = ''; pct.value = DEFAULT_SPLIT; inp.disabled = pct.disabled = true;
  box.style.display = pcan('hr-bonuses', 'e') && hrReady !== false && hasReview ? '' : 'none'; if (box.style.display) return;
  const id = t ? t.id : ''; if (t) await fetchBonuses(); if (document.getElementById('editId').value !== id) return;
  const b = t ? taskBonus(t.id) : null; _taskBonusWas = b ? b.base_amount : 0; inp.value = b ? b.base_amount : '';
  _taskPctWas = b && t.reviewer ? b.pct : DEFAULT_SPLIT; pct.value = _taskPctWas;
  inp.disabled = pct.disabled = !!(b && b.locked) || !!(t && taskHasSelf(t));
  taskSharePreview();
}
function taskSharePreview() {
  const rev = document.getElementById('reviewer').value, total = toAmount(document.getElementById('taskBonus').value), p = clampPct(document.getElementById('taskPct').value);
  document.getElementById('taskPctBox').style.display = rev ? '' : 'none';
  document.getElementById('taskShare').textContent = !total ? '' : rev ? `${document.getElementById('assignee').value} (محاسب) ${p}% = ${fmtMoney(total * p / 100)} ج.م — ${rev} (مراجع) ${100 - p}% = ${fmtMoney(total - total * p / 100)} ج.م. المستحق الفعلي بعد تقييم الجودة.` : 'من غير مراجع: المكافأة كلها للمحاسب.';
}
const clampPct = v => v === '' || isNaN(+v) ? DEFAULT_SPLIT : Math.min(100, Math.max(0, Math.round(+v * 100) / 100));
function closeForm() { document.getElementById('taskModal').classList.remove('show'); }

async function saveTask(e) {
  e.preventDefault();
  const editId = document.getElementById('editId').value;
  const id = editId || genId('T');
  const status = document.getElementById('status').value;
  const existingTask = editId ? tasks.find(x => x.id === editId) : null;
  const existingStages = existingTask ? getTaskStages(existingTask) : [];
  const cleanNotes = document.getElementById('notes').value.trim();
  const reviewer = hasReview ? document.getElementById('reviewer').value : '', bonusNow = toAmount(document.getElementById('taskBonus').value);
  if (reviewer && reviewer === document.getElementById('assignee').value) return showToast('المراجع لازم يكون شخص تاني غير المحاسب المسؤول');
  // «مكتمل» لمهمة ليها مراجع أو مكافأة بتعدي على مسار الاعتماد بعد الحفظ
  const finishing = status === 'مكتمل' && (!existingTask || isOpen(existingTask)) && !!hasReview && (!!reviewer || (isGM() && bonusNow > 0));

  const obj = {
    id,
    client: document.getElementById('client').value.trim(),
    category: document.getElementById('category').value,
    title: document.getElementById('title').value.trim(),
    assignee: document.getElementById('assignee').value,
    created_date: document.getElementById('created').value || todayStr(),
    due_date: document.getElementById('due').value || null,
    priority: document.getElementById('priority').value,
    status: finishing ? (existingTask ? existingTask.status : 'قيد التنفيذ') : status,
    completed_date: status === 'مكتمل' && !finishing ? (document.getElementById('completedDate').value || todayStr()) : null,
    notes: hasStagesColumn === false ? buildNotesWithStages(cleanNotes, existingStages) : cleanNotes,
    updated_date: todayStr()
  };
  if (!editId) obj.created_by = currentUser.name;   // التعديل مايغيّرش منشئ المهمة
  if (hasReview) obj.reviewer = reviewer;
  if (hasStagesColumn === true) obj.stages = existingStages;
  if (!(await attachExam(obj))) return;

  const isEdit = !!editId;
  let error, savedRows;
  if (isEdit) {
    ({ data: savedRows, error } = await db.from('tasks').update(obj).eq('id', id).select());
  } else {
    ({ data: savedRows, error } = await db.from('tasks').insert(obj).select());
  }
  if (error && /stages|column|schema/i.test(error.message)) {
    delete obj.stages;
    obj.notes = buildNotesWithStages(cleanNotes, existingStages);
    hasStagesColumn = false;
    if (isEdit) {
      ({ data: savedRows, error } = await db.from('tasks').update(obj).eq('id', id).select());
    } else {
      ({ data: savedRows, error } = await db.from('tasks').insert(obj).select());
    }
  }
  if (error) return showToast('خطأ في الحفظ: ' + error.message);

  const savedTask = savedRows && savedRows[0];
  const bonusInp = document.getElementById('taskBonus'), pctNew = clampPct(document.getElementById('taskPct').value);
  if (_taskBonusWas !== null && !bonusInp.disabled && (bonusNow !== _taskBonusWas || (bonusNow && reviewer && (pctNew !== _taskPctWas || reviewer !== (existingTask?.reviewer || ''))))) {
    const br = await saveTaskBonus(id, bonusNow, pctNew); if (br.error) alert('المهمة اتحفظت، لكن المكافأة لم تُحفظ: ' + br.error.message);
  }
  const procNo = savedTask?.procedure_no || getProcedureNo(existingTask || { id });
  const procLabel = savedTask?.procedure_no ? ` (${savedTask.procedure_no})` : '';
  showToast(isEdit ? 'تم تحديث المهمة ✓' : `تم إضافة المهمة${procLabel} ✓`);
  await logActivity(
    isEdit ? 'edit' : 'add',
    isEdit ? 'تعديل إجراء' : 'إضافة إجراء جديد',
    `${procNo} — ${obj.client} | ${obj.title} (${obj.status})`,
    id
  );
  closeForm();
  await fetchTasks(); buildSidebar(); navigateTo(currentView); refreshGmAlerts();
  if (finishing) await completeTask(id);
}

async function editTask(id) { const t = tasks.find(x => x.id === id); if (t) openForm(t); }

async function completeTask(id) {
  const t = tasks.find(x => x.id === id);
  if (!canEditTask(t)) return denied();
  if (hasReview) {
    if (canReview(t) && !isGM()) return openReview(id);
    if (isGM()) { await fetchBonuses(); if (t.reviewer || t.status === ST_FIN || taskBonus(id)) return openFinal(id); }
    else if (t.reviewer) return sendReview(id, 'submit');
  }
  const { error } = await db.from('tasks').update({
    status: 'مكتمل', completed_date: todayStr(), updated_date: todayStr()
  }).eq('id', id);
  if (error) return showToast('خطأ: ' + error.message);
  showToast('تم إنهاء المهمة ✓');
  await logActivity('complete', 'إنهاء إجراء', t ? `${getProcedureNo(t)} — ${t.client} | ${t.title}` : id, id);
  await fetchTasks(); navigateTo(currentView); refreshGmAlerts();
}
