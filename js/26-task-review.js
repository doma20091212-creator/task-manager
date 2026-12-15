/* ═══════════════════ المراجعة والاعتماد النهائي ═══════════════════ */
const peopleCell = t => `${esc(t.assignee || '—')}${t.reviewer ? `<div class="muted">مراجع: ${esc(t.reviewer)}</div>` : ''}`;
const taskHasSelf = t => users.some(u => (u.name === t.assignee || (t.reviewer && u.name === t.reviewer)) && hrSelf(u.id));
const REVIEW_ACTS = { submit: ['رفع للمراجعة', 'رفع مهمة للمراجعة', 'اترفعت للمراجعة ✓'], approve: ['اعتماد المراجع', 'اعتماد المراجع', 'تم الاعتماد، والمهمة راحت للمدير العام ✓'], return: ['إرجاع للتعديل', 'إرجاع مهمة للتعديل', 'رجعت للمحاسب ✓'], final: ['اعتماد نهائي', 'اعتماد نهائي لإجراء', 'تم الاعتماد النهائي ✓'] };
const reviewLog = t => Array.isArray(t.review_log) ? t.review_log : [];
const reviewTime = d => new Date(d).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
function reviewLogHtml(t) {
  return reviewLog(t).length ? `<div style="grid-column:1/-1"><b>سجل المراجعة:</b>${reviewLog(t).map(x => `<div class="muted">${esc(reviewTime(x.at))} — ${esc(x.by)}: ${esc((REVIEW_ACTS[x.action] || [x.action])[0])}${x.note ? ` — «${esc(x.note)}»` : ''}</div>`).join('')}</div>` : '';
}
function returnedNote(t) {
  const l = reviewLog(t), x = l[l.length - 1]; if (!x || x.action !== 'return' || !isOpen(t) || t.status === ST_REV || t.status === ST_FIN) return '';
  return `<div style="color:var(--red);font-size:12px">↩ رجعت من ${esc(x.by)}: ${esc(x.note)}</div>`;
}
function reviewBtn(t) {
  return canFinal(t) ? ` <button class="btn-gold btn-sm" onclick="openFinal('${t.id}')">تقييم واعتماد</button>` : canReview(t) ? ` <button class="btn-gold btn-sm" onclick="openReview('${t.id}')">مراجعة</button>` : '';
}
function finishBtn(t) { return t.status === ST_REV || t.status === ST_FIN ? reviewBtn(t) : `<button class="btn-success btn-sm" onclick="completeTask('${t.id}')">إنهاء</button>`; }
function reviewNotice() { return isGM() && hasReview === false ? '<div class="panel" style="border-right:4px solid var(--red);margin-bottom:14px"><b>المراجع وتقسيم المكافأة لسه متفعلوش.</b><p class="muted" style="margin-top:6px">شغّل ملف <code>sql/review.sql</code> في Supabase → SQL Editor ثم أعد تحميل الصفحة.</p></div>' : ''; }
function renderTaskReview(el) {
  const byDue = (a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')), all = pcan('tasks-all'), get = f => tasks.filter(f).sort(byDue);
  const table = (list, empty) => vTable(['رقم الإجراء', 'العميل', 'الإجراء', 'المحاسب / المراجع', 'الاستحقاق', 'الحالة', 'إجراء'], list.map(t => `<tr><td><span class="muted">${esc(getProcedureNo(t))}</span></td><td><b>${esc(t.client)}</b><div class="muted">${esc(t.category)}</div></td><td>${esc(t.title)}</td><td>${peopleCell(t)}</td>
      <td>${esc(t.due_date || '—')}${isLate(t) ? '<div><span class="pill p-late">متأخرة</span></div>' : ''}</td><td><span class="pill ${statusClass(t)}">${esc(t.status)}</span></td><td style="white-space:nowrap">${reviewBtn(t)} ${stagesBtn(t)}</td></tr>`), empty);
  const box = (title, list, empty, always) => list.length || always ? `<div class="panel" style="margin-bottom:14px"><h2>${title} (${list.length})</h2>${table(list, empty)}</div>` : '';
  el.innerHTML = `<div class="section-title"><span class="accent">🔍</span> المراجعة والاعتماد</div>
    ${isGM() ? box('✅ بانتظار تقييمك واعتمادك النهائي', get(canFinal), 'مفيش مهام مستنية اعتمادك 🎉', true) : ''}
    ${box('🔍 بانتظار مراجعتك', get(t => t.status === ST_REV && isReviewer(t)), 'مفيش مهام مستنية مراجعتك 🎉', !isGM())}
    ${all ? box('⏳ عند المراجعين', get(t => t.status === ST_REV && !isReviewer(t)), '') : ''}
    ${isGM() ? '' : box('⏳ عند المدير العام', get(t => t.status === ST_FIN && (all || isReviewer(t))), '')}
    ${box('📋 مهام شغالة انت مراجعها', get(t => isOpen(t) && t.status !== ST_REV && t.status !== ST_FIN && isReviewer(t)), '')}`;
}
const reviewHead = t => `<div class="dep-box" style="display:block;background:#f3f0ea;margin-bottom:12px"><div><b>${esc(t.client)}</b> — ${esc(t.title)}</div><div class="muted">${esc(getProcedureNo(t))} | المحاسب: ${esc(t.assignee)}${t.reviewer ? ` | المراجع: ${esc(t.reviewer)}` : ''} | الاستحقاق: ${esc(t.due_date || '—')}</div>${getCleanNotes(t) ? `<div class="muted">${esc(getCleanNotes(t))}</div>` : ''}${reviewLogHtml(t)}</div>`;
const reviewNote = '<div class="form-group"><label>ملاحظات (إجبارية عند الإرجاع)</label><textarea id="rvNote" maxlength="1000"></textarea></div>';
function openReview(id) {
  const t = tasks.find(x => x.id === id); if (!canReview(t)) return denied();
  openVModal('reviewForm', '🔍 مراجعة مهمة', `${reviewHead(t)}<div class="actions" style="justify-content:flex-start;margin-bottom:10px">${stagesBtn(t)}</div>${reviewNote}
    <div class="actions"><button class="btn-success" onclick="sendReview('${t.id}','approve',this)">✓ اعتماد ورفع للمدير العام</button><button class="btn-danger" onclick="sendReview('${t.id}','return',this)">↩ إرجاع للمحاسب</button></div>`, 620);
}
async function openFinal(id) {
  if (!isGM()) return denied();
  await Promise.all([fetchTasks(), fetchBonuses()]);
  const t = tasks.find(x => x.id === id); if (!t || !isOpen(t)) return showToast('المهمة معتمدة بالفعل');
  const b = taskBonus(id), waiting = t.reviewer && t.status !== ST_FIN, back = t.status === ST_REV || t.status === ST_FIN;
  openVModal('reviewForm', '✅ تقييم واعتماد نهائي', `${reviewHead(t)}${waiting ? `<p style="color:var(--red);margin-bottom:10px">المراجع (${esc(t.reviewer)}) لسه ما اعتمدش المهمة. لو اعتمدتها دلوقتي هتكتمل من غير مراجعته.</p>` : ''}
    <div class="actions" style="justify-content:flex-start;margin-bottom:10px">${stagesBtn(t)}</div>
    <div class="form-group"><label>تقييم جودة الإنجاز % ${b ? '*' : '(اختياري)'}</label><input type="number" min="0" max="100" step="1" id="rvQ" placeholder="0 – 100" oninput="finalPreview()"></div>
    <div class="dep-box" style="display:block;background:#f3f0ea;margin-bottom:12px" id="rvShares" data-task="${esc(t.id)}"></div>${reviewNote}
    <div class="actions"><button class="btn-success" onclick="sendReview('${t.id}','final',this)">✓ اعتماد نهائي</button>${back ? `<button class="btn-danger" onclick="sendReview('${t.id}','return',this)">↩ إرجاع للمحاسب</button>` : ''}</div>`, 620);
  finalPreview();
}
function finalPreview() {
  const box = document.getElementById('rvShares'), b = taskBonus(box.dataset.task), q = document.getElementById('rvQ').value, k = q === '' ? null : Math.min(100, Math.max(0, +q)) / 100;
  box.innerHTML = !b ? 'المهمة دي من غير مكافأة.' : `<b>المكافأة: ${fmtMoney(b.base_amount)} ج.م</b>${b.parts.map(p => `<div>${esc(p.employee_name)} (${p.share_role === 'reviewer' ? 'مراجع' : 'محاسب'} ${Number(p.share_pct)}%): ${fmtMoney(p.base_amount)}${k === null ? '' : ` ← المستحق <b>${fmtMoney(Math.round(p.base_amount * k * 100) / 100)}</b>`}</div>`).join('')}`;
}
async function sendReview(id, action, btn) {
  const t = tasks.find(x => x.id === id), note = action === 'submit' ? '' : (document.getElementById('rvNote')?.value || '').trim(), q = action === 'final' ? document.getElementById('rvQ').value : '';
  if (action === 'return' && !note) return showToast('اكتب سبب الإرجاع في الملاحظات');
  if (action === 'final' && q === '' && taskBonus(id)) return showToast('اكتب تقييم الجودة الأول');
  if (q !== '' && !(+q >= 0 && +q <= 100)) return showToast('نسبة الجودة من 0 إلى 100');
  if (btn) btn.disabled = true;
  const { data, error } = await db.rpc('task_review', { p_task: String(id), p_action: action, p_note: note, p_quality: q === '' ? null : +q });
  if (btn) btn.disabled = false;
  if (error) return showToast('خطأ: ' + error.message);
  document.getElementById('reviewForm')?.remove();
  showToast(action === 'submit' && data === ST_FIN ? 'اترفعت للمدير العام للاعتماد ✓' : REVIEW_ACTS[action][2]);
  await logActivity(action === 'final' ? 'complete' : action === 'return' ? 'reopen' : 'edit', REVIEW_ACTS[action][1], `${getProcedureNo(t)} — ${t.client} | ${t.title}`, id);
  await fetchTasks(); buildSidebar(); navigateTo(routeAllowed(currentView) ? currentView : homeView()); refreshGmAlerts();
}

async function reopenTask(id) {
  const t = tasks.find(x => x.id === id);
  if (!canEditTask(t)) return denied();
  const { error } = await db.from('tasks').update({
    status: 'قيد التنفيذ', completed_date: null, updated_date: todayStr()
  }).eq('id', id);
  if (error) return showToast('خطأ: ' + error.message);
  showToast('تم إعادة فتح المهمة');
  await logActivity('reopen', 'إعادة فتح إجراء', t ? `${getProcedureNo(t)} — ${t.client} | ${t.title}` : id, id);
  await fetchTasks(); navigateTo(currentView);
}

async function deleteTask(id) {
  const t = tasks.find(x => x.id === id);
  if (!canDeleteTask(t)) return denied();
  if (!confirm('هل تريد حذف المهمة نهائياً؟')) return;
  const { error } = await db.from('tasks').delete().eq('id', id);
  if (error) return showToast('خطأ: ' + error.message);
  showToast('تم حذف المهمة');
  await logActivity('delete', 'حذف إجراء', t ? `${getProcedureNo(t)} — ${t.client} | ${t.title}` : id);
  await fetchTasks(); navigateTo(currentView);
}
