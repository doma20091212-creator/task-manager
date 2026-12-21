// إعداد الاختبار التلقائي (بيشتغل على GitHub بس، مالوش دعوة بالبرنامج نفسه)
module.exports = {
  testDir: 'tests',
  timeout: 120000,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:4173', locale: 'ar-EG', timezoneId: 'Africa/Cairo' },
  webServer: { command: 'python3 -m http.server 4173 --bind 127.0.0.1', url: 'http://127.0.0.1:4173/index.html', reuseExistingServer: true }
};
