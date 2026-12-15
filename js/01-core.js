/* ═══════════════════ SUPABASE CONFIG ═══════════════════ */
const SUPABASE_URL = 'https://hdyrhzcstbmqorlqyhaw.supabase.co';
const SUPABASE_KEY = 'sb_publishable__oFIqrq5q9AsqpAeac0qOQ_9TU6DKxB';

const { createClient } = supabase;

let db = createClient(SUPABASE_URL, SUPABASE_KEY);

function setSessionClient(token = null) {
  db = createClient(SUPABASE_URL, SUPABASE_KEY, {
    global: {
      headers: token
        ? { 'x-app-session': token }
        : {}
    }
  });
}

/* ═══════════════════ STATE ═══════════════════ */
let users = [];
let tasks = [];
let currentUser = null;
let realUser = null; // the logged-in account; differs from currentUser while an admin acts as an employee
let currentView = '';
const SESSION_KEY = 'haa_session_v3';

/* ═══════════════════ HELPERS ═══════════════════ */
// تاريخ اليوم بتوقيت القاهرة (toISOString بيرجّع تاريخ UTC، فبعد نص الليل لحد 2 الصبح كان بيطلع تاريخ امبارح)
function todayStr() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()); }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
function genId(prefix) { return prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2500);
}
