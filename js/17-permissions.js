/* ═══════════════════ الصلاحيات التفصيلية: v رؤية | e إضافة وتعديل | d حذف ═══════════════════
   التطبيق الفعلي في قاعدة البيانات (sql/hr.sql + sql/lock.sql)، والواجهة بتخفي اللي مش مسموح. */
const ACT_LABEL = { v: 'رؤية', e: 'إضافة وتعديل', d: 'حذف' };
// [الصفحة، الاسم، الأفعال المتاحة، افتراضي المدير، افتراضي الموظف، توضيح]
const HR_CATALOG = [
  ['الموارد البشرية', [
    ['hr-employees', 'الموظفون', 'ved', '', '', 'الحذف = إزالة الموظف من المكتب'],
    ['hr-approvals', 'طلبات التسجيل', 'ved', '', '', 'التعديل = قبول ورفض الطلبات'],
    ['hr-perms', 'الصلاحيات', 've', '', '', 'لو اتمنحت لمدير: يحدد صلاحيات الموظفين فقط، وفي حدود صلاحياته هو'],
    ['hr-attendance', 'الحضور والانصراف', 'ved', '', '', 'سجل كل الموظفين'],
    ['hr-payroll', 'المرتبات', 'ved', '', '', 'مرتبات كل الموظفين'],
    ['hr-bonuses', 'مكافآت الإنجاز الفعال', 'ved', '', '', 'نسبة جودة الإنجاز يحددها المدير العام فقط']]],
  ['الإدارة والمتابعة', [
    ['dashboard', 'لوحة التحكم', 'v', 'v', ''],
    ['tasks-all', 'جميع المهام', 'ved', 'ved', ''],
    ['tasks-today', 'متابعة اليوم (كل الموظفين)', 'v', 'v', ''],
    ['completed', 'سجل المنجزات (كل الموظفين)', 'v', 'v', ''],
    ['exam-sessions', 'ميعاد جلسات الفحص', 'v', 'v', 'v'],
    ['reports', 'التقارير', 'v', 'v', '']]],
  ['المالية', [
    ['custody', 'العهدة (كل الموظفين)', 've', 've', '', 'التعديل = إيداع وصرف عهدة'],
    ['financial', 'الإدارة المالية', 'v', 'v', ''],
    ['office-expenses', 'مصروفات المكتب', 'ved', 'ved', ''],
    ['cash-vouchers', 'إذن صرف نقدية', 've', 've', 've', 'التعديل = تسجيل إذن جديد'],
    ['vouchers-manage', 'تعديل وحذف أذون الصرف المسجلة', 'ed', '', ''],
    ['clients-data', 'بيانات العملاء', 've', 'v', ''],
    ['chart-accounts', 'دليل الحسابات', 've', 've', '']]],
  ['الصفحات الشخصية', [
    ['my-tasks', 'مهامي', 'ved', '', 've'],
    ['my-today', 'متابعة اليوم', 'v', '', 'v'],
    ['my-completed', 'المنجزات', 'v', '', 'v'],
    ['my-daily', 'أعمالي اليومية', 'ved', '', 'ved'],
    ['my-custody', 'عهدتي', 'v', '', 'v'],
    ['my-attendance', 'حضوري وانصرافي', 'v', 'v', 'v', 'تسجيل الحضور والانصراف لنفسه'],
    ['my-payroll', 'مرتبي', 'v', '', '', 'يشوف مرتبه بعد الاعتماد فقط'],
    ['my-bonuses', 'مكافآتي', 'v', '', '']]],
  ['النظام', [
    ['settings', 'الإعدادات وتغيير كلمة المرور', 'v', 'v', 'v'],
    ['export', 'تصدير نسخة من المهام', 'v', 'v', ''],
    ['act-as', 'العمل بصفة موظف', 'v', 'v', '', 'على الموظفين فقط']]]];
const HR_PAGES = Object.fromEntries(HR_CATALOG.flatMap(g => g[1]).map(p => [p[0], p]));
const GM_PAGES = { invoices: 'الفواتير', 'client-statement': 'كشف حساب الممولين', 'accounts-summary': 'إجمالي حسابات الممولين', 'revenue-plan': 'خطة الإيراد', receipts: 'أذون التوريد', 'client-fees': 'أتعاب العملاء' };
const HR_TABS = [['hr-employees', '👤 الموظفون'], ['hr-approvals', '📨 طلبات التسجيل'], ['hr-perms', '🔐 الصلاحيات'], ['hr-attendance', '🕘 الحضور والانصراف'], ['hr-payroll', '💵 المرتبات'], ['hr-bonuses', '🏆 مكافآت الإنجاز الفعال']];
const AUTO_INVOICE_START = '2027-01';
let hrReady = null, hrTab = '', gmAlerts = { drafts: 0, quality: 0 };

function isGM() { return !!currentUser && !!currentUser.is_gm; }
function isAdmin() { return !!currentUser && currentUser.role === 'admin'; }
function defaultActs(u) { const i = u && u.role === 'admin' ? 3 : 4; return Object.fromEntries(Object.values(HR_PAGES).map(p => [p[0], p[i]])); }
function pcan(page, act = 'v') {
  if (!currentUser) return false;
  if (isGM()) return true;
  if (GM_PAGES[page]) return false;
  return ((currentUser.acts || defaultActs(currentUser))[page] || '').includes(act);
}
// أسماء الصلاحيات القديمة المستخدمة في باقي الكود
const can = p => p === 'revenue' ? isGM() : p === 'vouchers' ? pcan('vouchers-manage', 'e') : p === 'chart' ? pcan('chart-accounts', 'e') : p === 'disburse' ? pcan('cash-vouchers', 'e') : p === 'exam' ? pcan('exam-sessions') : p === 'bonus' ? pcan('my-bonuses') : pcan(p);
const roleLabel = u => u.is_gm ? 'مدير عام' : u.role === 'admin' ? 'مدير' : 'موظف';
const ROUTE_ALIAS = { employees: 'hr-employees', approvals: 'hr-approvals' };
const hrTabs = () => HR_TABS.filter(t => pcan(t[0]));
const routeAllowed = v => v === 'hr' ? hrTabs().length > 0 : v === 'daily-report' ? pcan('reports') : v === 'task-review' ? !!hasReview && (pcan('tasks-all') || tasks.some(isReviewer)) : pcan(v);
function homeView() { return pcan('dashboard') ? 'dashboard' : pcan('my-tasks') ? 'my-tasks' : (navList()[0] || { pages: [['settings']] }).pages[0][0]; }
const ownTask = t => !!t && t.assignee === currentUser.name;
const canEditTask = t => pcan('tasks-all', 'e') || (ownTask(t) && pcan('my-tasks', 'e'));
// مسار الاعتماد: المحاسب ← المراجع ← المدير العام. التطبيق الفعلي في sql/review.sql
const ST_REV = 'بانتظار المراجعة', ST_FIN = 'بانتظار الاعتماد', DEFAULT_SPLIT = 70;
let hasReview = null;
const isReviewer = t => !!t && !!t.reviewer && t.reviewer === currentUser.name;
const canReview = t => !!t && t.status === ST_REV && (isReviewer(t) || isGM());
const canFinal = t => !!t && t.status === ST_FIN && isGM();
const needsMe = t => (t.status === ST_REV && isReviewer(t)) || canFinal(t);
const canDeleteTask = t => pcan('tasks-all', 'd') || (ownTask(t) && pcan('my-tasks', 'd'));
const denied = () => showToast('غير مصرّح لك بهذا الإجراء');
const sqlMissing = e => !!e && /schema cache|does not exist|could not find/i.test(e.message || '');
const cairoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

async function loadMyPerms() {
  const me = realUser || currentUser; if (!me) return;
  const r = await db.rpc('hr_my_perms');
  if (r.error) { if (sqlMissing(r.error)) hrReady = false; return; }
  hrReady = true;
  if (r.data) Object.assign(me, { role: r.data.role, is_gm: r.data.is_gm, acts: r.data.acts });
}
let _permTs = 0;
async function refreshMyPerms() {         // لو المدير العام غيّر صلاحياتك وانت فاتح، بتتحدّث خلال ثواني
  if (!currentUser || isActing() || Date.now() - _permTs < 15000) return; _permTs = Date.now();
  const me = currentUser, snap = u => JSON.stringify([u.role, !!u.is_gm, u.is_gm ? 0 : u.acts]), before = snap(me);
  await loadMyPerms();
  if (!currentUser || currentUser !== me || snap(me) === before) return;
  showToast('تم تحديث صلاحياتك'); buildSidebar();
  if (!routeAllowed(currentView)) navigateTo(homeView());
}
function hrNotice() { return hrReady === false ? '<div class="panel" style="border-right:4px solid var(--red);margin-bottom:14px"><b>تحديث الموارد البشرية لم يُفعّل بعد.</b><p class="muted" style="margin-top:6px">شغّل ملف <code>sql/hr.sql</code> في Supabase → SQL Editor ثم أعد تحميل الصفحة.</p></div>' : ''; }

/* ── تنبيهات المدير العام: مسودات فواتير وتقييمات جودة منتظرة ── */
async function refreshGmAlerts(ensure = false) {
  if (!realUser || !realUser.is_gm || isActing() || hrReady === false) return;
  if (ensure && cairoToday().slice(0, 7) >= AUTO_INVOICE_START) await db.rpc('hr_ensure_invoices');
  const [d, b] = await Promise.all([
    db.from('invoices').select('id', { count: 'exact', head: true }).eq('status', 'draft').gte('period_key', AUTO_INVOICE_START),
    db.from('achievement_bonuses').select('task_id').eq('status', 'potential').not('base_amount', 'is', null)]);
  const done = new Set(tasks.filter(t => t.status === 'مكتمل').map(t => String(t.id)));
  gmAlerts = { drafts: d.count || 0, quality: new Set((b.data || []).map(x => String(x.task_id)).filter(id => done.has(id))).size };
  if (!currentUser || isActing()) return;
  buildSidebar(); drawGmAlerts();
}
function drawGmAlerts() {
  const box = document.getElementById('gmAlerts'); if (!box) return;
  const card = (n, txt, go) => n ? `<div class="panel" style="border-right:4px solid var(--gold);display:flex;align-items:center;gap:12px;flex-wrap:wrap"><b>${txt}: ${n}</b><button class="btn-gold btn-sm" style="margin-right:auto" onclick="${go}">مراجعة</button></div>` : '';
  const rev = tasks.filter(t => t.status === ST_REV && isReviewer(t)).length;
  box.innerHTML = reviewNotice() + card(rev, '🔍 مهام بانتظار مراجعتك', "navigateTo('task-review')") + (isGM() ? card(tasks.filter(canFinal).length, '✅ مهام بانتظار تقييمك واعتمادك النهائي', "navigateTo('task-review')") + card(gmAlerts.drafts, '🧾 فواتير تلقائية بانتظار تأكيدك', "navigateTo('invoices')") + card(gmAlerts.quality, '🏆 إجراءات مكتملة بانتظار تقييم الجودة', "bonusTab='tasks';bonusTaskFilter='rate';navigateTo('hr-bonuses')") : '');
}
