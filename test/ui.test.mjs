import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

const html = read('public', 'index.html');
const appJs = read('public', 'app.js');
const css = read('public', 'style.css');
const swift = read('menubar', 'main.swift');

test('desktop UI pages are hash-routed and every page has a sidebar link', () => {
  const pages = [...html.matchAll(/<section class="page" id="page-([^"]+)" data-page="([^"]+)"/g)]
    .map((m) => m[1]);
  assert.deepEqual(pages, [
    'home', 'connection', 'screen', 'files', 'clipboard',
    'notifications', 'controls', 'rules', 'activity', 'settings',
  ]);
  for (const page of pages) {
    assert.match(html, new RegExp(`class="nav-item" href="#${page}" data-page="${page}"`));
    assert.equal(pages.includes(page), true);
  }
  assert.match(appJs, /const PAGES = \[/);
  assert.match(appJs, /hashchange/);
  assert.match(appJs, /metaKey/);
});

test('every element ID referenced by app.js exists once in index.html', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const counts = new Map();
  for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
  assert.deepEqual([...counts].filter(([, count]) => count > 1), []);

  const refs = new Set([...appJs.matchAll(/\$\(\s*'([^']+)'\s*\)/g)].map((m) => m[1]));
  const missing = [...refs].filter((id) => !counts.has(id));
  assert.deepEqual(missing, []);
  assert.ok(refs.size > 100);
});

test('Home stays focused and advanced features live on their own pages', () => {
  const home = html.slice(html.indexOf('id="page-home"'), html.indexOf('id="page-connection"'));
  assert.match(home, /id="devName"/);
  assert.match(home, /id="wifiSwitch"/);
  assert.match(home, /id="reconnectBtn"/);
  assert.match(home, /id="homeHealthUptime"/);
  assert.doesNotMatch(home, /id="clipboardPanel"/);
  assert.doesNotMatch(home, /id="rulesPanel"/);
  assert.doesNotMatch(home, /id="log"/);
  assert.doesNotMatch(home, /id="webhookInput"/);

  assert.match(html, /id="page-connection"[\s\S]*id="quickWirelessBtn"[\s\S]*id="diagnosisPanel"/);
  assert.match(html, /id="page-screen"[\s\S]*id="mirrorBtn"[\s\S]*id="recordBtn"/);
  assert.match(html, /id="page-files"[\s\S]*id="sendFileBtn"[\s\S]*id="photoGrid"/);
  assert.match(html, /id="page-clipboard"[\s\S]*id="clipboardSwitchPage"[\s\S]*id="clipboardList"/);
  assert.match(html, /id="page-notifications"[\s\S]*id="notifySwitchPage"[\s\S]*id="phoneNotifList"/);
  assert.match(html, /id="page-controls"[\s\S]*id="ringPhoneBtn"[\s\S]*id="unlockPhoneBtn"/);
  assert.match(html, /id="page-rules"[\s\S]*id="rulesList"/);
  assert.match(html, /id="page-activity"[\s\S]*id="statUptime"[\s\S]*id="historyCsv"/);
  assert.match(html, /id="page-settings"[\s\S]*id="dockSwitch"[\s\S]*id="themeSegmented"/);
});

test('notifications page supports reply, copy code and per-app mute', () => {
  assert.match(appJs, /notify-reply/);
  assert.match(appJs, /Copy code/);
  assert.match(appJs, /phoneNotifCode/);
  assert.match(appJs, /mutedApps/);
});

test('dark-first blue theme tokens and a full light theme are defined', () => {
  assert.match(css, /--accent:\s*#0A84FF/i);
  assert.match(css, /html\[data-theme="light"\]/);
  assert.match(html, /prefers-color-scheme:\s*light/);
  assert.match(appJs, /matchMedia\('\(prefers-color-scheme: light\)'\)/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /focus-visible/);
  assert.match(css, /\.tile-blue/);
  assert.match(css, /@media \(max-width: 800px\)/);
  assert.match(html, /localStorage\.getItem\('adbanchor-theme'\)/);
});

test('native bridge feature-detects the Dock toggle and WKWebView wiring exists', () => {
  assert.match(html, /id="dockToggleRow"[^>]*hidden/);
  assert.match(appJs, /window\.adbAnchor/);
  assert.match(appJs, /setMenuBarOnly/);
  assert.match(appJs, /adbanchor:menubar/);

  assert.match(swift, /import WebKit/);
  assert.match(swift, /WKWebView/);
  assert.match(swift, /WKUIDelegate/);
  assert.match(swift, /WKNavigationDelegate/);
  assert.match(swift, /WKDownloadDelegate/);
  assert.match(swift, /NSOpenPanel/);
  assert.match(swift, /runJavaScriptAlertPanelWithMessage/);
  assert.match(swift, /runJavaScriptConfirmPanelWithMessage/);
  assert.match(swift, /runJavaScriptTextInputPanelWithPrompt/);
  assert.match(swift, /setMenuBarOnly/);
  assert.match(swift, /ensureServerRunning/);
  assert.match(swift, /applicationShouldTerminateAfterLastWindowClosed/);
  assert.match(swift, /windowShouldClose/);
  assert.match(swift, /local\.adbanchor\.showWindow/);
});

test('app bundle plist and build script match the Swift executable', () => {
  const plist = read('ADB Anchor.app', 'Contents', 'Info.plist');
  assert.match(plist, /<key>CFBundleExecutable<\/key><string>adb-anchor<\/string>/);
  assert.match(plist, /<key>LSUIElement<\/key><false\/>/);
  assert.match(plist, /<key>NSAllowsLocalNetworking<\/key>\s*<true\/>/);
  assert.equal(fs.existsSync(path.join(ROOT, 'ADB Anchor.app', 'Contents', 'MacOS', 'adb-anchor')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'ADB Anchor.app', 'Contents', 'MacOS', 'adbanchor-menubar')), false);
  assert.match(read('menubar', 'build.sh'), /Contents\/MacOS\/adb-anchor/);
});

test('README screenshots exist and the old Phase 6 placeholder is gone', () => {
  const readme = read('README.md');
  assert.doesNotMatch(readme, /planned for the Phase 6 UI\/UX pass/i);
  for (const name of ['desktop.png', 'desktop-light.png', 'notifications.png', 'clipboard.png', 'files.png']) {
    assert.ok(readme.includes(`docs/screenshots/${name}`), `README should reference ${name}`);
    const stat = fs.statSync(path.join(ROOT, 'docs', 'screenshots', name));
    assert.ok(stat.size > 5000, `${name} should be a real screenshot`);
  }
  assert.match(read('CHANGELOG.md'), /Native macOS app shell/);
});

test('release workflow stages a clean dist copy of the checked-in bundle', () => {
  const workflow = read('.github', 'workflows', 'release.yml');
  assert.match(workflow, /rm -rf dist/);
  assert.match(workflow, /cp -R "ADB Anchor\.app" "dist\/ADB Anchor\.app"/);
  assert.match(read('.gitignore'), /^\/dist\/$/m);
});
