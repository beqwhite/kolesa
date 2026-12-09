const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createServer } = require('node:http');
const { mkdtemp, mkdir, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { chromium, webkit } = require('playwright');

const root = resolve(__dirname, '..');
const base = process.env.KOLESA_V20_REF || '9c85cfb';
const old = Object.fromEntries(['index.html', 'sw.js'].map((path) => [
  path, execFileSync('git', ['show', `${base}:${path}`], { cwd: root }),
]));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.json': 'application/manifest+json', '.png': 'image/png' };
const screenshotDir = process.env.KOLESA_SCREENSHOTS;
const keys = {
  state: 'beqwhite:kolesa:state', appearance: 'beqwhite:kolesa:appearance',
  migration: 'beqwhite:kolesa:before-migration',
};
let release = '2.1.0';
let wrongAsset = false;
const server = createServer(async (req, res) => {
  const match = new URL(req.url, 'http://localhost').pathname.match(
    /^\/kolesa\/(?:(index\.html|sw\.js|manifest\.json|icons\/[\w-]+\.png|v2\.[01]\.0\/[\w.-]+\.(?:css|js)))?$/,
  );
  if (!match) {
    res.writeHead(404).end();
    return;
  }
  const path = match[1] || 'index.html';
  try {
    let body = release === '2.0.0' && old[path] || await readFile(join(root, path));
    if (release === '2.2.0' && old[path]) {
      const currentIndex = (await readFile(join(root, 'index.html'), 'utf8'));
      const updatedIndex = currentIndex.replace('data-release="2.1.0"', 'data-release="2.2.0"');
      const hash = createHash('sha256').update(updatedIndex).digest('hex');
      body = path === 'index.html' ? updatedIndex : body.toString()
        .replace("const RELEASE = '2.1.0'", "const RELEASE = '2.2.0'")
        .replace("const PREVIOUS = '2.0.0'", "const PREVIOUS = '2.1.0'")
        .replace(/"index\.html": "[a-f0-9]+"/, `"index.html": "${hash}"`);
    }
    if (wrongAsset && path === 'v2.1.0/style.css') body = 'body { color: red }';
    res.writeHead(200, {
      'Content-Type': mime[path.match(/\.[^.]+$/)[0]], 'Cache-Control': 'no-store',
    }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});

const scheme = { daysOn: 21, daysOff: 7, startDate: '2024-12-01' };
const previous = {
  settings: scheme,
  markedDays: { '2024-12-02': 'take', '2024-12-22': 'break' },
};
const legacy = { ...previous, markedDays: { '2024-12-31': 'take' } };
const state = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), keys.state);
function waitText(page, id, value) {
  return page.waitForFunction(([id, value]) => document.getElementById(id)?.textContent.includes(value), [id, value]);
}
const click = (page, id) => page.locator('#' + id).click();
async function close(page, id) {
  await page.locator(`#${id} [data-close]`).click();
  await page.waitForFunction((id) => !document.getElementById(id).open &&
    (document.querySelector('dialog[open]') || !document.documentElement.classList.contains('sheet-open')), id);
}
const waitRelease = (page, value) => page.waitForFunction((version) =>
  document.documentElement.dataset.release === version, value);

async function expectTheme(page, theme, accent) {
  const [selected, palette, scheme] = await page.evaluate(() => [
    document.documentElement.dataset.theme, document.documentElement.dataset.accent,
    getComputedStyle(document.documentElement).colorScheme,
  ]);
  assert.deepEqual([selected, palette, scheme], [theme, accent, theme === 'light' ? 'light' : 'dark']);
}

async function measureContrast(page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const rgb = (selector, property) => {
      context.clearRect(0, 0, 1, 1);
      let node = document.querySelector(selector);
      const fixture = !node;
      if (fixture) {
        node = document.createElement('button');
        node.className = 'day day-neutral';
        node.hidden = true;
        document.body.append(node);
      }
      context.fillStyle = getComputedStyle(node)[property];
      if (fixture) node.remove();
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const luminance = (channels) => channels.map((channel) => {
      const value = channel / 255;
      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
    }).reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0);
    return ['.day.take.marked', '.day.take:not(.marked)', '.day.break.marked',
      '.day.break:not(.marked)', '.day.day-neutral', '.phase .primary'].map((selector) => {
      const colors = [luminance(rgb(selector, 'color')), luminance(rgb(selector, 'backgroundColor'))].sort((a, b) => b - a);
      return [selector, (colors[0] + .05) / (colors[1] + .05)];
    });
  });
}

async function mobileChecks(page, url, engine) {
  await page.goto(url);
  await waitText(page, 'offlineStatus', 'Готово к работе офлайн');
  assert.equal(await page.locator('#nextPack').isVisible(), false);
  await click(page, 'openSettings');
  await page.locator('#startDate').fill(scheme.startDate);
  await page.locator('#settingsForm [type=submit]').click();
  await waitText(page, 'actionStatus', 'Настройки сохранены');
  await click(page, 'markToday');
  await waitText(page, 'actionStatus', 'Отметка сохранена');
  await click(page, 'markToday');
  await waitText(page, 'actionStatus', 'Отметка снята');
  await page.locator('[data-date="2024-12-20"]').click();
  await page.locator('[data-date="2024-12-22"]').click();
  await waitText(page, 'actionStatus', 'Отметка сохранена');
  for (const width of [320, 375, 390, 430, 800]) {
    await page.setViewportSize({ width, height: width === 800 ? 390 : 844 });
    for (const dialog of ['Settings', 'Data']) {
      const trigger = page.locator('#open' + dialog);
      await trigger.focus();
      await trigger.press('Enter');
      assert.equal(await page.locator('dialog[open]').count(), 1);
      assert.equal(await page.evaluate(() => {
        const dialog = document.querySelector('dialog[open]');
        return dialog.scrollWidth <= dialog.clientWidth &&
          document.documentElement.scrollWidth <= window.innerWidth &&
          document.documentElement.classList.contains('sheet-open');
      }), true);
      await close(page, dialog.toLowerCase() + 'Dialog');
      await page.waitForFunction(() => !document.documentElement.classList.contains('sheet-open'));
      assert.equal(await trigger.evaluate((node) => node === document.activeElement), true);
    }
  }

  await page.setViewportSize({ width: 390, height: screenshotDir && engine === 'chromium' ? 930 : 844 });
  await expectTheme(page, 'dark', 'mint');
  for (const theme of ['system', 'light', 'dark', 'oled']) {
    await click(page, 'openSettings');
    await page.locator('#theme').selectOption(theme);
    if (theme === 'system') {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      await expectTheme(page, 'dark', 'mint');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    }
    for (const accent of ['mint', 'lavender', 'blue', 'pink', 'peach', 'mono']) {
      await page.locator(`input[name=accent][value=${accent}]`).evaluate((node) => node.click());
      await expectTheme(page, theme === 'system' ? 'light' : theme, accent);
      for (const [selector, ratio] of await measureContrast(page)) {
        assert.ok(ratio >= 4.5, `${theme}/${accent} ${selector} contrast = ${ratio}`);
      }
      if (screenshotDir && engine === 'chromium') {
        await close(page, 'settingsDialog');
        await page.screenshot({ path: join(screenshotDir, `kolesa-21-${theme}-${accent}.png`) });
        await click(page, 'openSettings');
      }
    }
    await close(page, 'settingsDialog');
    // Keep the system test starting point predictable after later reloads.
    await page.emulateMedia({ colorScheme: 'dark' });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expectTheme(page, 'oled', 'mono');
  await click(page, 'openSettings');
  if (screenshotDir && engine === 'chromium') {
    await page.screenshot({ path: join(screenshotDir, 'kolesa-21-settings.png') });
  }
  await click(page, 'resetAppearance');
  await expectTheme(page, 'dark', 'mint');
  await close(page, 'settingsDialog');
  await page.evaluate((key) => localStorage.setItem(key, '{corrupt'), keys.appearance);
  await page.reload();
  await expectTheme(page, 'dark', 'mint');
  console.log(`PASS ${engine}: widths 320/375/390/430/800, dialogs, keyboard focus, 24 theme/accent combinations and contrast, system theme, persistence`);
}

async function backupChecks(page, context) {
  await context.setOffline(true);
  await page.reload();
  await waitText(page, 'offlineStatus', 'Готово к работе офлайн');
  await click(page, 'openData');
  const downloadPromise = page.waitForEvent('download');
  await click(page, 'exportFile');
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), 'kolesa-backup.json');
  const downloaded = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(downloaded.version, 2);
  assert.equal(downloaded.markedDays['2024-12-22'], 'break');

  const upload = (value) => page.locator('#importFile').setInputFiles({
    name: 'copy.json', mimeType: 'application/json', buffer: Buffer.from(value),
  });
  const before = await state(page);
  await upload('{broken');
  await waitText(page, 'dataStatus', 'корректный JSON');
  assert.deepEqual(await state(page), before);
  await upload(JSON.stringify(legacy));
  await page.locator('#shiftControls input[value="1"]').check();
  await waitText(page, 'restoreDates', '1 января 2025');
  await waitText(page, 'restoreSummary', '1 декабря 2024');
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    window.endQuotaSimulation = () => { Storage.prototype.setItem = original; };
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('beqwhite:kolesa:snapshot:')) throw new DOMException('Full', 'QuotaExceededError');
      original.call(this, key, value);
    };
  });
  page.once('dialog', (dialog) => dialog.accept());
  await click(page, 'confirmRestore');
  await waitText(page, 'restoreError', 'Хранилище заполнено');
  assert.deepEqual(await state(page), before);
  await page.evaluate(() => window.endQuotaSimulation());
  page.once('dialog', (dialog) => dialog.accept());
  await click(page, 'confirmRestore');
  await waitText(page, 'actionStatus', 'отметки восстановлены');
  assert.deepEqual((await state(page)).markedDays, { '2025-01-01': 'take' });
  await click(page, 'openData');
  await page.locator('#snapshotList summary').click();
  await waitText(page, 'snapshots', 'До восстановления');
  assert.equal(await page.locator('#snapshots button:not(.delete-snapshot)').count(), 2);
  await page.locator('#snapshots button:not(.delete-snapshot)').filter({ hasText: 'До восстановления' }).click();
  await waitText(page, 'restoreDates', '22 декабря 2024');
  assert.equal(await page.locator('#shiftControls').isVisible(), false);
  page.once('dialog', (dialog) => dialog.accept());
  await click(page, 'confirmRestore');
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key)).markedDays['2024-12-22'], keys.state);

  await click(page, 'openData');
  const deletion = page.locator('#snapshots .delete-snapshot').first();
  const snapshotsBefore = await page.locator('#snapshots .delete-snapshot').count();
  assert.ok(snapshotsBefore >= 3);
  await deletion.click();
  assert.equal(await page.locator('#snapshots .delete-snapshot').count(), snapshotsBefore);
  page.once('dialog', (dialog) => dialog.accept());
  await deletion.click();
  await waitText(page, 'dataStatus', 'Локальный снимок удалён');
  assert.equal(await page.locator('#snapshots .delete-snapshot').count(), snapshotsBefore - 1);
  assert.deepEqual(await state(page), before);
  await click(page, 'export');
  await click(page, 'copy');
  await waitText(page, 'dataStatus', 'Скопируйте выделенный код вручную');
  const code = await page.locator('#backupCode').inputValue();
  await click(page, 'share');
  assert.equal(await page.locator('#dataStatus').textContent(), '');
  await click(page, 'import');
  await page.locator('#backupCode').fill(code);
  await click(page, 'restore');
  await waitText(page, 'restoreSummary', 'Отметок: 2');
  await close(page, 'restoreDialog');
  await close(page, 'dataDialog');
  await context.setOffline(false);
}

async function drag(page, dx, dy, touch) {
  const box = await page.locator('[data-date^="2024-12-"], #calendar .day').nth(10).boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (touch) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 5; i++) {
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: x + dx * i / 5, y: y + dy * i / 5 }],
      });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
  }
}

async function swipeChecks(page, context, engine) {
  await page.locator('#calendarStage').scrollIntoViewIfNeeded();
  const before = await state(page);
  const cdp = engine === 'chromium' ? await context.newCDPSession(page) : null;
  await drag(page, -105, 3, cdp);
  await waitText(page, 'monthTitle', 'январь');
  await drag(page, -105, 3, cdp);
  await waitText(page, 'monthTitle', 'февраль');
  await drag(page, 105, 3, cdp);
  await waitText(page, 'monthTitle', 'январь');
  await click(page, 'todayMonth');
  await page.locator('#calendarStage').scrollIntoViewIfNeeded();
  await drag(page, -16, 0, cdp);
  await waitText(page, 'monthTitle', 'декабрь');
  await drag(page, 1, -65, cdp);
  await waitText(page, 'monthTitle', 'декабрь');
  await page.locator('#calendarStage').scrollIntoViewIfNeeded();
  if (cdp) {
    const box = await page.locator('#calendar .day').nth(10).boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 60, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 33, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 33, y, id: 0 }, { x: x + 5, y, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await waitText(page, 'monthTitle', 'декабрь');
  assert.deepEqual(await state(page), before);
}

async function updateFrom20(page, context, url) {
  release = '2.0.0';
  await page.goto(url);
  await waitText(page, 'offlineStatus', 'Готово к работе офлайн');
  await page.evaluate(({ keys, previous }) => {
    localStorage.setItem(keys.state, JSON.stringify({ app: 'beqwhite/kolesa', version: 2, ...previous }));
    localStorage.setItem(keys.migration, JSON.stringify({
      current: null, legacySettings: JSON.stringify(previous.settings), legacyMarks: JSON.stringify(previous.markedDays),
    }));
    return caches.open('other-app');
  }, { keys, previous });
  release = '2.1.0';
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await waitText(page, 'offlineStatus', 'Обновление готово');
  await page.reload();
  await waitRelease(page, '2.0.0');
  await page.close();
  const next = await context.newPage();
  await next.goto(url);
  if (await next.locator('html').getAttribute('data-release') === '2.0.0') await next.reload();
  await waitRelease(next, '2.1.0');
  await waitText(next, 'offlineStatus', 'Готово к работе офлайн');
  assert.deepEqual(await state(next), { app: 'beqwhite/kolesa', version: 2, ...previous });
  assert.equal(await next.evaluate((key) => !!localStorage.getItem(key), keys.migration), true);
  return next;
}

async function cacheChecks(page, context, url) {
  async function damage(badResponse) {
    await page.evaluate(async ({ url, badResponse }) => {
      const name = (await caches.keys()).find((value) => value.endsWith('shell:2.1.0'));
      const cache = await caches.open(name);
      const path = new URL('v2.1.0/style.css', url).href;
      if (badResponse) await cache.put(path, new Response('body {}'));
      else await cache.delete(path);
    }, { url, badResponse });
  }

  await damage(false);
  await context.setOffline(true);
  await page.reload();
  assert.match(await page.locator('h1').textContent(), /Офлайн-копия неполная/);
  await context.setOffline(false);
  wrongAsset = true;
  await page.reload();
  assert.match(await page.locator('h1').textContent(), /Офлайн-копия неполная/);
  wrongAsset = false;
  await page.reload();
  await waitText(page, 'offlineStatus', 'Готово к работе офлайн');
  await damage(true);
  await page.reload();
  await waitText(page, 'offlineStatus', 'Готово к работе офлайн');
  assert.equal(await page.evaluate(async () => (await caches.keys()).includes('other-app')), true);
  await context.setOffline(true);
  await page.reload();
  await waitRelease(page, '2.1.0');
  await context.setOffline(false);
}

async function updateAction(page, context, url) {
  const another = await context.newPage();
  await another.goto(url);
  release = '2.2.0';
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await page.locator('#applyUpdate').waitFor();
  await click(page, 'openSettings');
  await page.locator('#daysOn').fill('32');
  await page.waitForFunction(() => document.documentElement.dataset.release === '2.1.0');
  assert.equal(await page.locator('#daysOn').inputValue(), '32');
  await close(page, 'settingsDialog');
  await click(page, 'applyUpdate');
  await waitText(page, 'updateText', 'Закройте другие окна');
  await another.close();
  await click(page, 'applyUpdate');
  await waitRelease(page, '2.2.0');
  await waitText(page, 'offlineStatus', 'Готово к работе офлайн');
  assert.deepEqual(await state(page), { app: 'beqwhite/kolesa', version: 2, ...previous });
}

async function concurrency(context, url) {
  const left = await context.newPage();
  const right = await context.newPage();
  await Promise.all([left.goto(url), right.goto(url)]);
  await Promise.all([
    left.evaluate(() => {
      document.querySelector('[data-date="2024-12-08"]').click();
      document.querySelector('[data-date="2024-12-09"]').click();
    }),
    right.evaluate(() => {
      document.querySelector('[data-date="2024-12-10"]').click();
      document.querySelector('[data-date="2024-12-11"]').click();
    }),
  ]);
  await left.waitForFunction((key) => {
    const { markedDays } = JSON.parse(localStorage.getItem(key));
    return ['08', '09', '10', '11'].every((day) => markedDays['2024-12-' + day]);
  }, keys.state);
  await left.close();
  await right.close();
}

async function migrationAndMidnight(page, keys) {
  await page.evaluate(({ keys, legacy }) => {
    localStorage.removeItem(keys.state);
    localStorage.setItem('settings', JSON.stringify(legacy.settings));
    localStorage.setItem('markedDays', JSON.stringify(legacy.markedDays));
  }, { keys, legacy });
  await page.reload();
  await click(page, 'migrate');
  await page.locator('#shiftControls input[value="-1"]').check();
  await waitText(page, 'restoreDates', '30 декабря 2024');
  assert.equal(await state(page), null);
  await click(page, 'confirmRestore');
  await waitText(page, 'actionStatus', 'Данные перенесены');
  assert.deepEqual((await state(page)).markedDays, { '2024-12-30': 'take' });
  assert.equal((await state(page)).settings.startDate, legacy.settings.startDate);

  await click(page, 'nextMonth');
  await click(page, 'nextMonth');
  await page.evaluate(() => {
    window.testClock = new Date('2025-01-01T00:01:00+03:00').getTime();
    window.dispatchEvent(new Event('focus'));
  });
  await waitText(page, 'monthTitle', 'февраль');
  assert.equal(await page.locator('#todayDate').getAttribute('datetime'), '2025-01-01');
  await click(page, 'todayMonth');
  await waitText(page, 'monthTitle', 'январь');

  await click(page, 'openData');
  page.once('dialog', (dialog) => dialog.accept());
  await click(page, 'resetCourse');
  await waitText(page, 'dataStatus', 'Курс сброшен');
  assert.equal(await page.evaluate(() => localStorage.getItem('markedDays')), JSON.stringify(legacy.markedDays));
  await page.reload();
  assert.equal(await page.locator('#migrate').isVisible(), false);
  assert.equal((await state(page)).settings.startDate, null);
}

function installTestClock(disableLocks) {
  const NativeDate = Date;
  window.testClock = new NativeDate('2024-12-29T12:00:00+03:00').getTime();
  window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [window.testClock])); }
    static now() { return window.testClock; }
  };
  if (disableLocks) Object.defineProperty(navigator, 'locks', { value: undefined });
  Object.defineProperty(navigator, 'clipboard', { value: undefined });
  Object.defineProperty(navigator, 'share', { value: () => Promise.reject(new DOMException('Cancel', 'AbortError')) });
}

async function checkNoLocks(browser, url) {
  const context = await browser.newContext();
  await context.addInitScript(installTestClock, true);
  await context.addInitScript(() => Object.defineProperty(globalThis, 'indexedDB', { value: undefined }));
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  await Promise.all(pages.map((page) => page.goto(url)));
  await pages[0].evaluate(({ key, previous }) => {
    localStorage.setItem(key, JSON.stringify({ app: 'beqwhite/kolesa', version: 2, ...previous }));
  }, { key: keys.state, previous });
  await Promise.all(pages.map((page) => page.reload()));
  await Promise.all(pages.map((page) => click(page, 'markToday')));
  await Promise.all(pages.map((page) => waitText(page, 'actionStatus', 'Безопасная запись недоступна')));
  for (const page of pages) assert.deepEqual((await state(page)).markedDays, previous.markedDays);
  await click(pages[0], 'openData');
  await click(pages[0], 'export');
  assert.ok(await pages[0].locator('#backupCode').inputValue());
  await context.close();
  console.log('PASS chromium: two unlocked tabs reject writes explicitly and can export unchanged data');
}

async function installedUpdate(url) {
  const profile = await mkdtemp(join(tmpdir(), 'kolesa-installed-'));
  const launchProfile = () => chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, args: ['--no-sandbox'],
  });
  const manifestId = new URL('/pill-app-1', url).href;
  let context;
  try {
    context = await launchProfile();
    const control = await context.newCDPSession(context.pages()[0]);
    release = '2.0.0';
    const original = context.pages()[0];
    await original.goto(url);
    await waitText(original, 'offlineStatus', 'Готово к работе офлайн');
    await original.evaluate(({ key, previous }) => {
      localStorage.setItem(key, JSON.stringify({ app: 'beqwhite/kolesa', version: 2, ...previous }));
    }, { key: keys.state, previous });
    await control.send('PWA.install', { manifestId, installUrlOrBundleUrl: url });
    await control.send('PWA.changeAppUserSettings', { manifestId, displayMode: 'standalone' });
    const firstWindow = context.waitForEvent('page', { timeout: 8000 });
    await control.send('PWA.launch', { manifestId });
    const installed = await firstWindow;
    await waitRelease(installed, '2.0.0');
    assert.equal(await installed.evaluate(() => matchMedia('(display-mode: standalone)').matches), true);
    release = '2.1.0';
    await installed.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await waitText(installed, 'offlineStatus', 'Обновление готово');
    await context.close();
    context = await launchProfile();
    const reopenedControl = await context.newCDPSession(context.pages()[0]);
    const nextWindow = context.waitForEvent('page', { timeout: 8000 });
    await reopenedControl.send('PWA.launch', { manifestId });
    const next = await nextWindow;
    await next.waitForLoadState();
    if (await next.locator('html').getAttribute('data-release') === '2.0.0') await next.reload();
    await waitRelease(next, '2.1.0');
    await waitText(next, 'offlineStatus', 'Готово к работе офлайн');
    assert.deepEqual((await state(next)).markedDays, previous.markedDays);
    await context.setOffline(true);
    await next.reload();
    await waitRelease(next, '2.1.0');
    assert.equal(await next.evaluate(() => matchMedia('(display-mode: standalone)').matches), true);
    console.log('PASS chromium installed PWA: 2.0 → 2.1, same manifest ID, standalone launch and offline data');
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

async function run(engine, url) {
  release = '2.1.0';
  assert.ok(['chromium', 'webkit'].includes(engine), 'Use chromium or webkit');
  const browser = engine === 'chromium'
    ? await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, args: ['--no-sandbox'] })
    : await webkit.launch();
  try {
    const context = await browser.newContext({
      isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
      timezoneId: 'Europe/Moscow', locale: 'ru-RU', reducedMotion: 'reduce', acceptDownloads: true,
    });
    const errors = [];
    context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
    await context.addInitScript(installTestClock, true);
    const page = await context.newPage();
    await mobileChecks(page, url, engine);
    await swipeChecks(page, context, engine);
    await backupChecks(page, context);
    await concurrency(context, url);
    await migrationAndMidnight(page, keys);
    await context.close();
    assert.deepEqual(errors, []);
    console.log(`PASS ${engine}: swipe, no accidental marks, offline JSON/Base64 and snapshots, rapid cross-tab changes without Web Locks, migration, midnight, safe reset, no JavaScript errors`);

    if (engine === 'chromium') {
      await checkNoLocks(browser, url);
      const updates = await browser.newContext();
      await updates.addInitScript(installTestClock, false);
      const original = await updates.newPage();
      const updated = await updateFrom20(original, updates, url);
      await cacheChecks(updated, updates, url);
      await updateAction(updated, updates, url);
      await concurrency(updates, url);
      console.log('PASS chromium: 2.0 → 2.1, data/snapshot retention, offline recovery, corrupted and wrong-version assets, safe update action, rapid cross-tab changes with Web Locks');
    }
  } finally {
    await browser.close();
  }
}

(async () => {
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const engine = process.argv[2] || 'chromium';
  const url = `http://127.0.0.1:${server.address().port}/kolesa/`;
  if (engine === 'installed') await installedUpdate(url);
  else await run(engine, url);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => server.close());
