/* ═══════════════════ AUTH PAGES ═══════════════════ */
function showPage(id) {
  ['loginPage', 'signupPage'].forEach(p => {
    document.getElementById(p).style.display = p === id ? '' : 'none';
  });
  document.getElementById('appShell').classList.remove('active');
}

function showMsg(elId, text, type) {
  const el = document.getElementById(elId);
  el.className = 'auth-msg ' + type;
  el.textContent = text;
}

async function doLogin() {
  const email = document.getElementById('loginEmail').value.trim();
  const pass = document.getElementById('loginPass').value;

  if (!email || !pass) {
    return showMsg('loginMsg', 'يرجى إدخال البريد وكلمة المرور', 'error');
  }

  const btn = document.getElementById('loginBtn');
  btn.disabled = true;
  btn.innerHTML = 'جاري الدخول... <span class="spinner"></span>';

  try {
    const { data, error } = await db.rpc('app_login', {
      p_login: email,
      p_password: pass
    });

    if (error) throw error;

    if (!data) {
      return showMsg('loginMsg', 'بيانات الدخول غير صحيحة', 'error');
    }

    const user = data.user;
    const token = data.token;

    if (!user) {
      return showMsg('loginMsg', 'بيانات الدخول غير صحيحة', 'error');
    }

    if (user.status === 'pending') {
      return showMsg('loginMsg', 'حسابك بانتظار موافقة المدير.', 'warning');
    }

    if (user.status === 'rejected') {
      return showMsg('loginMsg', 'تم رفض طلب تسجيلك.', 'error');
    }

    if (!token) {
      return showMsg('loginMsg', 'تعذر إنشاء جلسة الدخول.', 'error');
    }

    localStorage.setItem(SESSION_KEY, JSON.stringify({
      id: user.id,
      token: token
    }));

    setSessionClient(token);

    currentUser = user;
    await enterApp();

  } catch (err) {
    console.error('Login error:', err);
    showMsg('loginMsg', 'خطأ في تسجيل الدخول: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'تسجيل الدخول';
  }
}


async function doSignup() {
  const name = document.getElementById('signupName').value.trim();
  const email = document.getElementById('signupEmail').value.trim().toLowerCase();
  const phone = document.getElementById('signupPhone').value.trim();
  const pass = document.getElementById('signupPass').value;
  const pass2 = document.getElementById('signupPass2').value;

  if (!name || !email || !pass) return showMsg('signupMsg', 'يرجى ملء جميع الحقول المطلوبة', 'error');
  if (pass.length < 6) return showMsg('signupMsg', 'كلمة المرور يجب أن تكون 6 أحرف على الأقل', 'error');
  if (pass !== pass2) return showMsg('signupMsg', 'كلمتا المرور غير متطابقتين', 'error');

  const btn = document.getElementById('signupBtn');
  btn.disabled = true; btn.innerHTML = 'جاري التسجيل... <span class="spinner"></span>';

  // Check if email exists
  const { data: existing } = await db.from('app_users').select('id').eq('email', email);
  if (existing && existing.length > 0) {
    btn.disabled = false; btn.textContent = 'إنشاء الحساب';
    return showMsg('signupMsg', 'هذا البريد مسجل بالفعل', 'error');
  }

  const { error } = await db.from('app_users').insert({
    id: genId('user'), name, email, phone, password: pass,
    role: 'worker', status: 'pending', created_at: todayStr()
  });

  btn.disabled = false; btn.textContent = 'إنشاء الحساب';

  if (error) return showMsg('signupMsg', 'خطأ في التسجيل: ' + error.message, 'error');

  showMsg('signupMsg', 'تم إنشاء حسابك بنجاح! بانتظار موافقة المدير للدخول.', 'success');
  document.getElementById('signupName').value = '';
  document.getElementById('signupEmail').value = '';
  document.getElementById('signupPhone').value = '';
  document.getElementById('signupPass').value = '';
  document.getElementById('signupPass2').value = '';
}
  
async function doLogout() {
  try {
    await db.rpc('app_logout');
  } catch (err) {
    console.error('Logout error:', err);
  }

  currentUser = null;
  realUser = null;

  localStorage.removeItem(SESSION_KEY);

  setSessionClient(null);

  showPage('loginPage');

  document.getElementById('loginMsg').className = 'auth-msg';
  document.getElementById('loginEmail').value = '';
  document.getElementById('loginPass').value = '';
}
  
/* ═══════════════════ APP INIT ═══════════════════ */
async function enterApp() {
  document.getElementById('loginPage').style.display = 'none';
  document.getElementById('signupPage').style.display = 'none';
  document.getElementById('appShell').classList.add('active');

  realUser = currentUser;
  updateUserPill();

  await Promise.all([fetchAll(), loadMyPerms()]);
  if (!currentUser) return;
  hrTab = ''; gmAlerts = { drafts: 0, quality: 0 };
  buildSidebar();
  setupRealtime();
  navigateTo(homeView());
  refreshGmAlerts(true);
}
