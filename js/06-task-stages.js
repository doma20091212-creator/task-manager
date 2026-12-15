/* ═══════════════════ TASK STAGES HELPERS & MODAL ═══════════════════ */
let hasStagesColumn = null;
let hasProcedureNoColumn = null;
let activeStagesTaskId = null;
let editingStages = [];
const STAGES_MARKER_RE = /\n?<!--STAGES_JSON:([\s\S]*?)-->/;
const SERVICE_CATEGORIES = ['الفحوصات', 'الالتزامات الضريبية', 'تأسيس وتعديلات', 'تجديد المستندات', 'حسابات ومراجعة', 'استشارات مهنية', 'مقابل خدمات مستمرة', 'خدمات أخرى'];

function getProcedureNo(t) {
  return (t && t.procedure_no) ? t.procedure_no : (t?.id || '—');
}

function getTaskStages(t) {
  if (!t) return [];
  if (Array.isArray(t.stages) && t.stages.length > 0) return t.stages;
  if (typeof t.stages === 'string') {
    try { const p = JSON.parse(t.stages); if (Array.isArray(p) && p.length > 0) return p; } catch {}
  }
  const m = String(t.notes || '').match(STAGES_MARKER_RE);
  if (m) {
    try { const p = JSON.parse(m[1]); if (Array.isArray(p)) return p; } catch {}
  }
  return [];
}

function getCleanNotes(t) {
  return String(t?.notes || '').replace(STAGES_MARKER_RE, '').trim();
}

function buildNotesWithStages(cleanNotes, stages) {
  const base = String(cleanNotes || '').trim();
  if (!stages || !stages.length) return base;
  return (base ? base + '\n' : '') + `<!--STAGES_JSON:${JSON.stringify(stages)}-->`;
}

function stagesBtn(t) {
  const count = getTaskStages(t).length;
  return `<button class="btn-stages btn-sm" type="button" onclick="openStagesModal('${t.id}')">📋 المراحل${count > 0 ? `<span class="stages-count">${count}</span>` : ''}</button>`;
}

function openStagesModal(id) {
  const t = tasks.find(x => x.id === id);
  if (!t) return;
  activeStagesTaskId = id;
  editingStages = getTaskStages(t).map(s => ({
    date: s.date || '',
    action: s.action || '',
    documents: s.documents || '',
    notes: s.notes || '',
    expense_type: s.expense_type || '',
    expense_amount: s.expense_amount ?? '',
    fee_type: s.fee_type || '',
    fee_amount: s.fee_amount ?? '',
    by: s.by || ''
  }));
  document.getElementById('stagesMeta').innerHTML = `
    <div><b>رقم الإجراء:</b> ${esc(getProcedureNo(t))}</div>
    <div><b>العميل:</b> ${esc(t.client)}</div>
    <div><b>الإجراء:</b> ${esc(t.title)}</div>
    <div><b>القسم:</b> ${esc(t.category || '—')}</div>
    <div><b>المحاسب المسؤول:</b> ${esc(t.assignee || '—')}</div>
    ${t.reviewer ? `<div><b>المراجع:</b> ${esc(t.reviewer)}</div>` : ''}
    <div><b>الحالة:</b> <span class="pill ${statusClass(t)}">${esc(t.status)}</span></div>
  ` + reviewLogHtml(t);
  document.getElementById('newStageDate').value = todayStr();
  document.getElementById('newStageAction').value = '';
  document.getElementById('newStageDocs').value = '';
  document.getElementById('newStageNotes').value = '';
  clearStageMoneyInputs();
  renderStagesTable();
  document.getElementById('saveStagesBtn').style.display = canEditTask(t) ? '' : 'none';
  document.querySelector('#stagesModal .stages-add-box').style.display = canEditTask(t) ? '' : 'none';
  document.getElementById('stagesModal').classList.add('show');
}

function closeStagesModal() {
  document.getElementById('stagesModal').classList.remove('show');
  activeStagesTaskId = null;
}

function renderStagesTable() {
  const tbody = document.getElementById('stagesTableBody');
  if (!tbody) return;
  if (!editingStages.length) {
    document.getElementById('stagesTableFoot').innerHTML = '';
    tbody.innerHTML = '<tr><td colspan="10" class="empty">لا توجد مراحل مسجلة لهذا الإجراء بعد — أضف أول مرحلة من الأسفل</td></tr>';
    return;
  }
  tbody.innerHTML = editingStages.map((s, idx) => `<tr>
    <td class="stages-num">${idx + 1}</td>
    <td><input type="date" value="${esc(s.date)}" oninput="updateStageField(${idx},'date',this.value,this)"><div class="print-only-text">${esc(s.date || '—')}</div></td>
    <td><textarea oninput="updateStageField(${idx},'action',this.value,this)" placeholder="الإجراء...">${esc(s.action)}</textarea><div class="print-only-text">${esc(s.action || '—')}</div></td>
    <td><textarea oninput="updateStageField(${idx},'documents',this.value,this)" placeholder="المستندات...">${esc(s.documents)}</textarea><div class="print-only-text">${esc(s.documents || '—')}</div></td>
    <td><input type="text" value="${esc(s.expense_type)}" oninput="updateStageField(${idx},'expense_type',this.value,this)" placeholder="نوع المصروف"><div class="print-only-text">${esc(s.expense_type || '—')}</div></td>
    <td><input type="number" min="0" step="0.01" class="money" value="${esc(s.expense_amount)}" oninput="updateStageField(${idx},'expense_amount',this.value,this);renderStagesTotals()" placeholder="0"><div class="print-only-text">${s.expense_amount !== '' ? fmtMoney(s.expense_amount) : '—'}</div></td>
    <td><input type="text" value="${esc(s.fee_type)}" oninput="updateStageField(${idx},'fee_type',this.value,this)" placeholder="نوع الرسوم"><div class="print-only-text">${esc(s.fee_type || '—')}</div></td>
    <td><input type="number" min="0" step="0.01" class="money" value="${esc(s.fee_amount)}" oninput="updateStageField(${idx},'fee_amount',this.value,this);renderStagesTotals()" placeholder="0"><div class="print-only-text">${s.fee_amount !== '' ? fmtMoney(s.fee_amount) : '—'}</div></td>
    <td><textarea oninput="updateStageField(${idx},'notes',this.value,this)" placeholder="ملاحظات...">${esc(s.notes)}</textarea><div class="print-only-text">${esc(s.notes || '—')}</div></td>
    <td class="no-print" style="text-align:center;vertical-align:middle">
      <button class="btn-danger btn-sm" type="button" onclick="removeStageRow(${idx})" title="حذف المرحلة">✕</button>
    </td>
  </tr>`).join('');
  renderStagesTotals();
}

function fmtMoney(n) { return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }); }
function toAmount(v) { const n = parseFloat(v); return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0; }

function renderStagesTotals() {
  const exp = editingStages.reduce((a, s) => a + toAmount(s.expense_amount), 0);
  const fee = editingStages.reduce((a, s) => a + toAmount(s.fee_amount), 0);
  document.getElementById('stagesTableFoot').innerHTML = `<tr class="stages-total">
    <td colspan="4" style="text-align:left">الإجمالي</td>
    <td colspan="2">مصاريف: ${fmtMoney(exp)} ج.م</td>
    <td colspan="2">رسوم: ${fmtMoney(fee)} ج.م</td>
    <td colspan="2">الكل: ${fmtMoney(exp + fee)} ج.م</td></tr>`;
}

function clearStageMoneyInputs() {
  ['newStageExpType','newStageExpAmt','newStageFeeType','newStageFeeAmt'].forEach(id => document.getElementById(id).value = '');
}

function readStageMoneyInputs() {
  return {
    expense_type: document.getElementById('newStageExpType').value.trim(),
    expense_amount: document.getElementById('newStageExpAmt').value.trim(),
    fee_type: document.getElementById('newStageFeeType').value.trim(),
    fee_amount: document.getElementById('newStageFeeAmt').value.trim()
  };
}

function updateStageField(idx, field, val, el) {
  if (editingStages[idx]) editingStages[idx][field] = val;
  if (el && el.nextElementSibling && el.nextElementSibling.classList.contains('print-only-text')) {
    el.nextElementSibling.textContent = val || '—';
  }
}

function printStagesModal() {
  document.body.classList.remove('printing-report');
  window.print();
}

function addStageRow() {
  const date = document.getElementById('newStageDate').value || todayStr();
  const action = document.getElementById('newStageAction').value.trim();
  const documents = document.getElementById('newStageDocs').value.trim();
  const notes = document.getElementById('newStageNotes').value.trim();
  const money = readStageMoneyInputs();
  if (!action && !documents && !notes && !money.expense_amount && !money.fee_amount) {
    return showToast('يرجى إدخال تفاصيل الإجراء أو المستندات أولاً');
  }
  editingStages.push({ date, action, documents, notes, ...money, by: currentUser.name });
  document.getElementById('newStageAction').value = '';
  document.getElementById('newStageDocs').value = '';
  document.getElementById('newStageNotes').value = '';
  clearStageMoneyInputs();
  renderStagesTable();
}

function removeStageRow(idx) {
  editingStages.splice(idx, 1);
  renderStagesTable();
}

async function saveTaskStages() {
  if (!activeStagesTaskId) return;
  const t = tasks.find(x => x.id === activeStagesTaskId);
  if (!t) return;
  if (!canEditTask(t)) return denied();

  // Auto-include pending input in the add-box if user typed an action without clicking add
  const pendingAction = document.getElementById('newStageAction').value.trim();
  const pendingDocs = document.getElementById('newStageDocs').value.trim();
  const pendingNotes = document.getElementById('newStageNotes').value.trim();
  const pendingMoney = readStageMoneyInputs();
  if (pendingAction || pendingDocs || pendingNotes || pendingMoney.expense_amount || pendingMoney.fee_amount) {
    editingStages.push({
      date: document.getElementById('newStageDate').value || todayStr(),
      action: pendingAction,
      documents: pendingDocs,
      notes: pendingNotes,
      ...pendingMoney,
      by: currentUser.name
    });
  }

  const cleaned = editingStages
    .map(s => ({
      date: (s.date || '').trim(),
      action: (s.action || '').trim(),
      documents: (s.documents || '').trim(),
      notes: (s.notes || '').trim(),
      expense_type: (s.expense_type || '').trim(),
      expense_amount: toAmount(s.expense_amount),
      fee_type: (s.fee_type || '').trim(),
      fee_amount: toAmount(s.fee_amount),
      by: s.by || t.assignee || currentUser.name
    }))
    .filter(s => s.date || s.action || s.documents || s.notes || s.expense_amount || s.fee_amount);

  const btn = document.getElementById('saveStagesBtn');
  btn.disabled = true;

  const cleanNotes = getCleanNotes(t);
  let error = null;

  if (hasStagesColumn !== false) {
    ({ error } = await db.from('tasks').update({
      stages: cleaned,
      notes: cleanNotes,
      updated_date: todayStr()
    }).eq('id', t.id));
    if (error && /stages|column|schema/i.test(error.message)) {
      hasStagesColumn = false;
      error = null;
    } else if (!error) {
      hasStagesColumn = true;
    }
  }

  if (hasStagesColumn === false) {
    ({ error } = await db.from('tasks').update({
      notes: buildNotesWithStages(cleanNotes, cleaned),
      updated_date: todayStr()
    }).eq('id', t.id));
  }

  btn.disabled = false;
  if (error) return showToast('خطأ في حفظ المراحل: ' + error.message);

  showToast('تم حفظ مراحل الإجراء ✓');
  await logActivity('stages', 'تحديث مراحل الإجراء', `${getProcedureNo(t)} — ${t.client} (${t.title}) | عدد المراحل: ${cleaned.length}`, t.id);
  closeStagesModal();
  await fetchTasks();
  navigateTo(currentView);
}
