/* ═══════════════════ SIDEBAR / NAVIGATION ═══════════════════ */
// القائمة أقسام، وكل قسم جواه صفحاته كتبويبات فوق المحتوى. كل صفحة بتظهر حسب صلاحيتها زي ما هي.
// page = [المعرّف، اسم التبويب، الاسم الكامل لو هي الصفحة الوحيدة الظاهرة في القسم، الأيقونة]
const SECTIONS = [
  { key: 'home', icon: '🏠', label: 'الرئيسية', pages: [['dashboard', 'الرئيسية']] },
  { key: 'tasks', icon: '📋', label: 'المهام', pages: [['tasks-all', 'كل المهام', 'جميع المهام', '📋'], ['tasks-today', 'اليوم', 'متابعة اليوم', '📅'], ['task-review', 'المراجعة والاعتماد', 'المراجعة والاعتماد', '🔍'], ['completed', 'المنجزات', 'سجل المنجزات', '✅'], ['exam-sessions', 'جلسات الفحص', 'جلسات الفحص', '⚖️']] },
  { key: 'clients', icon: '👥', label: 'العملاء', pages: [['clients-data', 'العملاء']] },
  { key: 'billing', icon: '🧾', label: 'الفواتير والتحصيل', pages: [['invoices', 'الفواتير'], ['receipts', 'التوريدات'], ['client-statement', 'كشف الحساب'], ['accounts-summary', 'إجمالي الحسابات'], ['revenue-plan', 'خطة الإيراد']] },
  { key: 'cash', icon: '💰', label: 'الخزنة والمصروفات', pages: [['cash-vouchers', 'أذون الصرف', 'إذن صرف نقدية', '💵'], ['custody', 'العهدة', 'العهدة', '💰'], ['office-expenses', 'مصروفات المكتب', 'مصروفات المكتب', '🧮'], ['financial', 'ملخص الإدارة المالية', 'الإدارة المالية', '📒'], ['chart-accounts', 'دليل الحسابات', 'دليل الحسابات', '📚']] },
  { key: 'hr', icon: '🏢', label: 'الموارد البشرية', pages: [['hr', 'الموارد البشرية']] },
  { key: 'reports', icon: '📑', label: 'التقارير', pages: [['reports', 'التقارير']] },
  { key: 'my-work', personal: true, icon: '📋', label: 'مهامي', pages: [['my-tasks', 'كل مهامي', 'مهامي', '📋'], ['my-today', 'اليوم', 'متابعة اليوم', '📅'], ['task-review', 'للمراجعة', 'للمراجعة', '🔍'], ['my-completed', 'المنجزات', 'المنجزات', '✅'], ['exam-sessions', 'جلسات الفحص', 'جلسات الفحص', '⚖️']] },
  { key: 'my-daily', personal: true, icon: '📝', label: 'أعمالي اليومية', pages: [['my-daily', 'أعمالي اليومية']] },
  { key: 'my-money', personal: true, icon: '💰', label: 'العهدة والصرف', pages: [['my-custody', 'عهدتي', 'عهدتي', '💰'], ['cash-vouchers', 'أذون الصرف', 'إذن صرف نقدية', '💵']] },
  { key: 'my-file', personal: true, icon: '👤', label: 'ملفي', pages: [['my-attendance', 'الحضور والانصراف', 'حضوري وانصرافي', '🕘'], ['my-payroll', 'المرتب', 'مرتبي', '💵'], ['my-bonuses', 'المكافآت', 'مكافآتي', '🏆']] },
  { key: 'settings', icon: '⚙️', label: 'الإعدادات', pages: [['settings', 'الإعدادات']] },
];
// صفحات مشتركة: بتروح لقسم الإدارة لو المستخدم عنده صفحات تانية فيه، وإلا بتتحط مع صفحاته الشخصية
const SHARED_PAGES = { 'task-review': ['tasks', 'my-work'], 'exam-sessions': ['tasks', 'my-work'], 'cash-vouchers': ['cash', 'my-money'] };
function navSections() {        // المسموح فقط، والقسم الفاضي بيختفي. الصفحات الشخصية مش للمدير العام
  const allowed = (sec, id) => !(sec.personal && isGM()) && routeAllowed(id);
  const home = id => {
    const [office, mine] = SHARED_PAGES[id], sec = SECTIONS.find(x => x.key === office);
    return isGM() || sec.pages.some(p => !SHARED_PAGES[p[0]] && allowed(sec, p[0])) ? office : mine;
  };
  const list = SECTIONS.map(sec => ({ ...sec, pages: sec.pages.filter(([id]) => allowed(sec, id) && (!SHARED_PAGES[id] || home(id) === sec.key)) }))
    .filter(sec => sec.pages.length)
    .map(sec => sec.pages.length === 1 && sec.pages[0][2] ? { ...sec, label: sec.pages[0][2], icon: sec.pages[0][3] } : sec);
  const office = list.filter(x => !x.personal && x.key !== 'settings'), mine = list.filter(x => x.personal);
  return { office, mine, settings: list.filter(x => x.key === 'settings') };
}
const navList = () => { const n = navSections(); return isAdmin() ? [...n.office, ...n.mine, ...n.settings] : [...n.mine, ...n.office, ...n.settings]; };
const sectionOf = view => navList().find(sec => sec.pages.some(p => p[0] === (view === 'daily-report' ? 'reports' : view)));
function navBadges() {
  const pending = pcan('hr-approvals') ? users.filter(u => u.status === 'pending').length : 0;
  return { hr: pending + (isGM() ? gmAlerts.quality : 0), invoices: isGM() ? gmAlerts.drafts : 0, 'task-review': tasks.filter(needsMe).length };
}

/* ═══════════════════ ACT AS EMPLOYEE (admin only) ═══════════════════ */
function isActing() { return !!(realUser && currentUser && realUser.id !== currentUser.id); }

function updateUserPill() {
  document.getElementById('userNameDisplay').textContent = isActing() ? `بصفة: ${currentUser.name}` : currentUser.name;
  document.getElementById('avatarInit').textContent = currentUser.name.charAt(0);
  document.getElementById('userPill').classList.toggle('acting', isActing());
}

const mayActAs = () => !!realUser && (!!realUser.is_gm || ((realUser.acts || defaultActs(realUser))['act-as'] || '').includes('v'));
const actTargets = () => mayActAs() ? users.filter(u => u.status === 'approved' && u.id !== realUser.id && (realUser.is_gm || (u.role === 'worker' && !u.is_gm))) : [];
function renderActAsSelect() {
  const sel = document.getElementById('actAsSelect');
  const emps = actTargets();
  if (!emps.length) { sel.style.display = 'none'; return; }
  sel.innerHTML = `<option value="">👤 حسابي (${esc(realUser.name)})</option>` +
    emps.map(u => `<option value="${u.id}">🔁 العمل بصفة: ${esc(u.name)}</option>`).join('');
  sel.value = isActing() ? currentUser.id : '';
  sel.style.display = '';
}

async function switchActingUser(id) {
  if (!realUser) return;
  let target = id ? actTargets().find(u => u.id === id) : realUser;
  if (!target) return;
  if (id) { const r = await db.rpc('hr_perms_of', { p_user: id }); target = { ...target, acts: r.error ? defaultActs(target) : r.data }; }
  currentUser = target;
  custodyViewUserId = null;
  closeNotifPanel();
  updateUserPill();
  buildSidebar();
  navigateTo(homeView());
  showToast(isActing() ? `تعمل الآن بصفة ${target.name}` : 'رجعت لحسابك');
}

function buildSidebar() {
  renderActAsSelect();
  const { office, mine, settings } = navSections(), badges = navBadges();
  const count = sec => sec.pages.reduce((n, p) => n + (badges[p[0]] || 0), 0);
  const item = sec => `<div class="nav-item" data-sec="${sec.key}" onclick="navigateTo('${sec.pages[0][0]}')">
      <span class="icon">${sec.icon}</span>${sec.label}${count(sec) ? `<span class="badge">${count(sec)}</span>` : ''}</div>`;
  const group = (title, list) => list.length ? `${title ? `<div class="nav-group">${title}</div>` : ''}${list.map(item).join('')}` : '';
  const both = office.length && mine.length;
  const parts = [group(both ? 'إدارة المكتب' : '', office), group(both ? 'صفحاتي' : '', mine)];
  if (!isAdmin()) parts.reverse();
  document.getElementById('sidebarNav').innerHTML = [...parts, group('', settings)].filter(Boolean).join('<div class="nav-sep"></div>');
  document.getElementById('mobileNav').innerHTML = navList().map(sec => `<button class="mob-item" data-sec="${sec.key}" onclick="navigateTo('${sec.pages[0][0]}')" style="position:relative">
      <span class="icon">${sec.icon}</span>${sec.label}${count(sec) ? `<span class="badge" style="position:absolute;top:-2px;right:-2px">${count(sec)}</span>` : ''}</button>`).join('');
  markNav();
}

// يظلّل القسم المفتوح ويرسم تبويبات صفحاته
function markNav() {
  const sec = sectionOf(currentView), bar = document.getElementById('sectionTabs'), badges = navBadges();
  document.querySelectorAll('.nav-item,.mob-item').forEach(el => el.classList.toggle('active', !!sec && el.dataset.sec === sec.key));
  const pages = sec && sec.pages.length > 1 ? sec.pages : [];
  bar.hidden = !pages.length;
  bar.setAttribute('aria-label', sec ? sec.label : '');
  bar.innerHTML = pages.map(([id, label]) => `<button type="button" ${id === currentView ? 'class="active" aria-current="page"' : ''} onclick="navigateTo('${id}')">${label}${badges[id] ? `<span class="badge">${badges[id]}</span>` : ''}</button>`).join('');
  const on = bar.querySelector('.active');
  if (on) bar.scrollLeft += on.getBoundingClientRect().left + on.offsetWidth / 2 - bar.getBoundingClientRect().left - bar.clientWidth / 2;
}

function navigateTo(view) {
  view = ROUTE_ALIAS[view] || (view === 'bonuses' ? (pcan('hr-bonuses') ? 'hr-bonuses' : 'my-bonuses') : view);
  if (view.startsWith('hr-')) { hrTab = view; view = 'hr'; }
  currentView = view;
  markNav();
  const main = document.getElementById('mainContent');
  let pending = null;
  refreshMyPerms();
  if (!routeAllowed(view)) { main.innerHTML = '<div class="empty">🔒 غير مصرّح لك بفتح هذه الصفحة</div>'; return; }

  switch (view) {
    case 'dashboard': renderAdminDashboard(main); break;
    case 'hr': pending = renderHR(main); break;
    case 'my-attendance': pending = renderMyAttendance(main); break;
    case 'my-payroll': pending = renderMyPayroll(main); break;
    case 'my-bonuses': pending = renderMyBonuses(main); break;
    case 'tasks-all': renderAllTasks(main); break;
    case 'tasks-today': renderTodayTasks(main); break;
    case 'completed': renderCompleted(main); break;
    case 'task-review': renderTaskReview(main); break;
    case 'settings': renderSettings(main); break;
    case 'my-tasks': renderWorkerTasks(main); break;
    case 'my-today': renderWorkerToday(main); break;
    case 'my-daily': pending = renderDailyWork(main); break;
    case 'my-completed': renderWorkerCompleted(main); break;
    case 'financial': pending = renderFinancialCenter(main); break;
    case 'clients-data': pending = renderClientsData(main); break;
    case 'invoices': pending = renderInvoices(main); break;
    case 'chart-accounts': pending = renderChartAccounts(main); break;
    case 'accounts-summary': pending = renderAccountsSummary(main); break;
    case 'revenue-plan': pending = renderRevenuePlan(main); break;
    case 'exam-sessions': pending = renderExamSessions(main); break;
    case 'cash-vouchers': pending = renderCashVouchers(main); break;
    case 'receipts': pending = renderReceipts(main); break;
    case 'reports': pending = renderReportsHub(main); break;
    case 'daily-report': renderDailyActivityReport(main); break;
    case 'office-expenses': pending = renderOfficeExpenses(main); break;
    case 'client-statement': pending = renderClientStatement(main); break;
    case 'custody': pending = renderCustodyAdmin(main); break;
    case 'my-custody': pending = renderCustodyEmployee(main, currentUser); break;
    default: main.innerHTML = '<div class="empty">صفحة غير موجودة</div>';
  }
  if (isActing()) {
    const addBanner = () => { if (!main.querySelector('.acting-banner')) main.insertAdjacentHTML('afterbegin',
      `<div class="acting-banner">🔁 أنت تعمل الآن بصفة <b>${esc(currentUser.name)}</b> — أي إضافة أو تعديل هيتسجل باسمه
        <button class="btn-gold btn-sm" style="margin-right:auto" onclick="switchActingUser('')">رجوع لحسابي</button></div>`); };
    Promise.resolve(pending).then(addBanner); // custody views render after an async fetch
  }
}
