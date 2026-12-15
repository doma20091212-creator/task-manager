/* ═══════════════════ AUTO-LOGIN ON LOAD ═══════════════════ */
(async function init() {
  showPage('loginPage');
  let session = null;
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { session = null; }
  if (!session?.token) { localStorage.removeItem(SESSION_KEY); return; }

  const btn = document.getElementById('loginBtn');
  btn.disabled = true;
  showMsg('loginMsg', 'جاري فتح حسابك...', 'warning');
  setSessionClient(session.token);

  // انقطاع النت لحظة مايخرّجش المستخدم: بنحاول كذا مرة والجلسة بتفضل محفوظة
  let data = null, error = null;
  for (let i = 0; i < 4; i++) {
    ({ data, error } = await db.rpc('app_me'));
    if (!error) break;
    await new Promise(done => setTimeout(done, 1000 * (i + 1)));
  }
  btn.disabled = false;
  if (error) {
    console.error('Session restore error:', error);
    return showMsg('loginMsg', 'تعذر الاتصال بقاعدة البيانات. جلستك محفوظة — تأكد من الإنترنت وحدّث الصفحة.', 'error');
  }
  if (!data) {                       // السيرفر رد إن الجلسة انتهت فعلاً
    localStorage.removeItem(SESSION_KEY);
    setSessionClient(null);
    return showMsg('loginMsg', 'انتهت الجلسة. سجّل الدخول مرة أخرى.', 'warning');
  }
  document.getElementById('loginMsg').className = 'auth-msg';
  currentUser = data;
  await enterApp();
})();
