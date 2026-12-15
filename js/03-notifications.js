/* ═══════════════════ NOTIFICATION CENTER ═══════════════════ */
let notifications = [];
let hasNotificationsTable = null;
const LOCAL_NOTIFS_KEY = 'haa_local_notifications_v1';

function getReadNotifsSet() {
  if (!currentUser) return new Set();
  try {
    return new Set(JSON.parse(localStorage.getItem('haa_notif_read_' + currentUser.id) || '[]'));
  } catch { return new Set(); }
}

function saveReadNotifsSet(set) {
  if (!currentUser) return;
  localStorage.setItem('haa_notif_read_' + currentUser.id, JSON.stringify([...set].slice(-200)));
}

async function fetchNotifications() {
  if (hasNotificationsTable === false) {
    try { notifications = JSON.parse(localStorage.getItem(LOCAL_NOTIFS_KEY) || '[]'); } catch { notifications = []; }
    renderNotifCenter();
    return;
  }
  const { data, error } = await db.from('notifications').select('*').order('created_at', { ascending: false }).limit(60);
  if (error) {
    if (/relation|does not exist|schema/i.test(error.message)) {
      hasNotificationsTable = false;
      try { notifications = JSON.parse(localStorage.getItem(LOCAL_NOTIFS_KEY) || '[]'); } catch { notifications = []; }
      renderNotifCenter();
    }
    return;
  }
  hasNotificationsTable = true;
  notifications = data || [];
  renderNotifCenter();
}

async function logActivity(actionType, title, details = '', taskId = null) {
  if (!currentUser) return;
  const entry = {
    id: genId('N'),
    action_type: /فاتور|فواتير|ممولين|توريد|مكافأ|مرتب|تصنيف/.test(title) ? 'revenue' : actionType,
    title,
    details,
    actor_name: isActing() ? `${currentUser.name} (بواسطة ${realUser.name})` : currentUser.name,
    actor_id: currentUser.id,
    task_id: taskId,
    created_at: new Date().toISOString()
  };

  if (hasNotificationsTable !== false) {
    const { error } = await db.from('notifications').insert(entry);
    if (!error) {
      hasNotificationsTable = true;
      await fetchNotifications();
      return;
    }
    if (/relation|does not exist|schema/i.test(error.message)) {
      hasNotificationsTable = false;
    } else {
      console.error('logActivity error:', error);
      return;
    }
  }

  try {
    const arr = JSON.parse(localStorage.getItem(LOCAL_NOTIFS_KEY) || '[]');
    arr.unshift(entry);
    localStorage.setItem(LOCAL_NOTIFS_KEY, JSON.stringify(arr.slice(0, 60)));
    notifications = arr.slice(0, 60);
    renderNotifCenter();
  } catch {}
}

function notifIcon(type) {
  return ({ add:'➕', edit:'✏️', complete:'✅', reopen:'🔄', delete:'🗑️', stages:'📋', user:'👤' }[type]) || '🔔';
}

function formatNotifTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return String(iso);
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'الآن';
  if (diffMin < 60) return `منذ ${diffMin} دقيقة`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `منذ ${diffHr} ساعة`;
  return d.toLocaleDateString('ar-EG') + ' ' + d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function renderNotifCenter() {
  const badge = document.getElementById('notifBadge');
  const list = document.getElementById('notifList');
  if (!badge || !list) return;
  const readSet = getReadNotifsSet();
  const unreadCount = notifications.filter(n => !readSet.has(n.id) && n.actor_id !== currentUser?.id).length;
  badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
  badge.classList.toggle('show', unreadCount > 0);

  if (!notifications.length) {
    list.innerHTML = '<div class="notif-empty">لا توجد إشعارات مسجلة حتى الآن</div>';
    return;
  }
  list.innerHTML = notifications.map(n => {
    const isUnread = !readSet.has(n.id) && n.actor_id !== currentUser?.id;
    return `<div class="notif-item${isUnread ? ' unread' : ''}" onclick="openNotifItem('${n.id}')">
      <div class="notif-icon">${notifIcon(n.action_type)}</div>
      <div class="notif-body">
        <div class="notif-title"><b>${esc(n.actor_name)}</b> — ${esc(n.title)}</div>
        ${n.details ? `<div class="notif-details">${esc(n.details)}</div>` : ''}
        <div class="notif-time">${esc(formatNotifTime(n.created_at))}</div>
      </div>
    </div>`;
  }).join('');
}

function toggleNotifPanel(e) {
  e.stopPropagation();
  const p = document.getElementById('notifPanel');
  if (!p) return;
  p.classList.toggle('show');
  if (p.classList.contains('show')) fetchNotifications();
}

function closeNotifPanel() {
  document.getElementById('notifPanel')?.classList.remove('show');
}

function markAllNotifsRead() {
  const readSet = getReadNotifsSet();
  notifications.forEach(n => readSet.add(n.id));
  saveReadNotifsSet(readSet);
  renderNotifCenter();
}

function openNotifItem(id) {
  const n = notifications.find(x => x.id === id);
  const readSet = getReadNotifsSet();
  readSet.add(id);
  saveReadNotifsSet(readSet);
  renderNotifCenter();
  closeNotifPanel();
  if (n && n.task_id) {
    const t = tasks.find(x => x.id === n.task_id);
    if (t) {
      if (canReview(t) || canFinal(t)) (canFinal(t) ? openFinal : openReview)(t.id);
      else if (n.action_type === 'stages') openStagesModal(t.id);
      else if (canEditTask(t)) editTask(t.id);
      else openStagesModal(t.id);
    }
  }
}

document.addEventListener('click', (e) => {
  const wrap = document.getElementById('notifWrap');
  if (wrap && !wrap.contains(e.target)) closeNotifPanel();
});

/* ═══════════════════ REAL-TIME SUBSCRIPTIONS ═══════════════════ */
let realtimeStarted = false;
function setupRealtime() {
  if (realtimeStarted) return;   // خروج ثم دخول من غير تحديث الصفحة: الاشتراك شغال بالفعل
  realtimeStarted = true;
  db.channel('app-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'app_users' }, async () => {
      if (!currentUser) return;                 // بعد تسجيل الخروج الاشتراك بيفضل شغال
      await fetchUsers();
      if (!currentUser) return;
      buildSidebar();
      // نافذة مفتوحة (حتى في الرئيسية) ماتتقفلش لوحدها لما بيانات موظف تتغيّر
      if ((currentView === 'dashboard' || (currentView === 'hr' && ['hr-employees', 'hr-approvals'].includes(hrTab))) && !document.querySelector('.modal.show')) navigateTo(currentView);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, async () => {
      if (!currentUser) return;
      await fetchTasks(); if (!currentUser) return; buildSidebar();
      if (['dashboard','tasks-all','tasks-today','completed','my-tasks','my-today','my-completed','task-review'].includes(currentView) && !document.querySelector('#mainContent .modal.show')) navigateTo(currentView);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, async (payload) => {
      await fetchNotifications();
      const n = payload?.new;
      if (n && currentUser && n.actor_id !== currentUser.id) {
        showToast(`🔔 ${n.actor_name}: ${n.title}`);
      }
    })
    .subscribe();
}
