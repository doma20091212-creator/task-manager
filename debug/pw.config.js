// مؤقت: بيطلّع ملفات PDF حقيقية عشان نشوف شكلها (هيتشال قبل الدمج)
module.exports = {
  testDir: '.', testMatch: '*.debug.js', timeout: 300000, reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:4173', locale: 'ar-EG', timezoneId: 'Africa/Cairo' },
  webServer: { command: 'python3 -m http.server 4173 --bind 127.0.0.1', cwd: '..', url: 'http://127.0.0.1:4173/index.html', reuseExistingServer: true }
};
