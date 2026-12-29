/* ADB Anchor — browser side. Keeps one live snapshot from the local server and renders it. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const el = {
    adbState: $('adbState'), adbStateText: $('adbStateText'), adbInfo: $('adbInfo'),
    updateBanner: $('updateBanner'), updateText: $('updateText'), updateLink: $('updateLink'), updateDismiss: $('updateDismiss'),
    deviceList: $('deviceList'), pairBtn: $('pairBtn'), restartBtn: $('restartBtn'),
    empty: $('empty'), detail: $('detail'),
    devName: $('devName'), devSub: $('devSub'),
    battery: $('battery'), batteryFill: $('batteryFill'), batteryText: $('batteryText'),
    laneUsb: $('laneUsb'), usbVal: $('usbVal'), laneWifi: $('laneWifi'), wifiVal: $('wifiVal'), wifiSwitch: $('wifiSwitch'),
    hint: $('hint'), diagnosisPanel: $('diagnosisPanel'), diagnosisList: $('diagnosisList'),
    emptyDiagnosis: $('emptyDiagnosis'), emptyDiagnosisList: $('emptyDiagnosisList'),
    reconnectBtn: $('reconnectBtn'), copyIpBtn: $('copyIpBtn'), forgetBtn: $('forgetBtn'), restartBtn2: $('restartBtn2'),
    screenshotBtn: $('screenshotBtn'), recordBtn: $('recordBtn'), revealBtn: $('revealBtn'),
    apkBtn: $('apkBtn'), apkInput: $('apkInput'), dropOverlay: $('dropOverlay'), dropTitle: $('dropTitle'), dropCopy: $('dropCopy'),
    mirrorBtn: $('mirrorBtn'), mirrorHint: $('mirrorHint'),
    quickWirelessBtn: $('quickWirelessBtn'), quickDeveloperBtn: $('quickDeveloperBtn'),
    stayAwakeOnBtn: $('stayAwakeOnBtn'), stayAwakeOffBtn: $('stayAwakeOffBtn'), rebootBtn: $('rebootBtn'),
    statUptime: $('statUptime'), statsSpark: $('statsSpark'), statDrops24: $('statDrops24'), statDrops7: $('statDrops7'),
    statLastDrop: $('statLastDrop'), statLastHeal: $('statLastHeal'),
    log: $('log'), toasts: $('toasts'),
    pairDialog: $('pairDialog'), pairForm: $('pairForm'), pairAddr: $('pairAddr'), pairCode: $('pairCode'),
    pairErr: $('pairErr'), pairCancel: $('pairCancel'), pairSubmit: $('pairSubmit'),
    pairPicks: $('pairPicks'), pairPicksList: $('pairPicksList'),
    connectPicks: $('connectPicks'), connectPicksList: $('connectPicksList'),
    addrForm: $('addrForm'), addrInput: $('addrInput'), addrErr: $('addrErr'), addrSubmit: $('addrSubmit'),
    keepSwitch: $('keepSwitch'), loginSwitch: $('loginSwitch'), notifySwitch: $('notifySwitch'),
    webhookInput: $('webhookInput'), webhookTest: $('webhookTest'), shotsDirInput: $('shotsDirInput'),
    mobileBtn: $('mobileBtn'), mobileDialog: $('mobileDialog'), mobileInstallCopy: $('mobileInstallCopy'),
    mobileInstallBtn: $('mobileInstallBtn'), mobileInstallErr: $('mobileInstallErr'), mobileCreds: $('mobileCreds'),
    mobileAddr: $('mobileAddr'), mobileAddrCopy: $('mobileAddrCopy'), mobileCode: $('mobileCode'),
    mobileCodeCopy: $('mobileCodeCopy'), mobileNewCode: $('mobileNewCode'), mobileNoNet: $('mobileNoNet'),
    mobileLinked: $('mobileLinked'), mobileUnlinkAll: $('mobileUnlinkAll'), mobileDone: $('mobileDone'),
  };

  let snap = null;
  let pendingToggle = null; // { entityId, on } while the Wi-Fi switch request is in flight
  let restarting = false;
  let lastLogKey = '';
  let installing = false;
  let mobileTargetId = null;
  let mobileInstallError = '';
  let settingsBusy = false;
  let capturing = false;
  let recordingBusy = false;
  let installingApk = false;
  let dragDepth = 0;
  let mirroring = false;
  let quickBusy = false;
  let updateDismissed = false;
  let lastArtifact = '';

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dots = (s) => String(s || '').replace(/\.+$/, '') + '…';

  async function send(type, extra = {}) {
    try {
      const res = await fetch('/api/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, ...extra }),
      });
      return await res.json();
    } catch {
      return { ok: false, error: 'ADB Anchor is not reachable. Close and reopen the app to start it again.' };
    }
  }

  function toast(message, kind = '') {
    if (!message) return;
    const t = document.createElement('div');
    t.className = 'toast' + (kind ? ' ' + kind : '');
    t.textContent = message;
    el.toasts.appendChild(t);
    while (el.toasts.children.length > 4) el.toasts.firstElementChild.remove();
    setTimeout(() => {
      t.classList.add('out');
      setTimeout(() => t.remove(), 260);
    }, kind === 'error' ? 6500 : 3800);
  }

  const selected = () => (snap ? snap.entities.find((e) => e.id === snap.selectedId) || null : null);

  // ───────────── derived bits ─────────────

  const netConnected = (e) => e.endpoint?.state === 'device' || (e.network || []).some((n) => n.state === 'device');

  function deviceSub(e) {
    if (e.kind === 'emulator') return 'Emulator';
    if (e.busy) return dots(e.busy);
    if (e.wired?.state === 'unauthorized' || e.status === 'unauthorized') return 'Needs permission on phone';
    if (e.wired?.state === 'device') return 'Wired via USB';
    if (netConnected(e)) return e.ip ? `Wi-Fi, ${e.ip}` : 'Wi-Fi';
    if (e.endpoint?.enabled || e.wirelessOn) return 'Looking over Wi-Fi…';
    if (e.wired?.state === 'offline' || e.endpoint?.state === 'offline') return 'Offline';
    if (e.saved) return 'Not connected';
    return 'Not connected';
  }

  function dotState(e) {
    if (e.online) return 'online';
    if (e.wired?.state === 'unauthorized' || e.status === 'unauthorized') return 'warn';
    if (e.busy || e.endpoint?.enabled || e.status === 'searching') return 'busy';
    return 'idle';
  }

  function deviceHeading(e) {
    if (e.kind === 'emulator') return e.model ? `Emulator · ${e.model}` : 'Emulator';
    const parts = [];
    if (e.android) parts.push(`Android ${e.android}`);
    if (e.brand) parts.push(e.brand);
    else if (e.model) parts.push(e.model);
    return parts.join(' · ') || 'Android phone';
  }

  // ───────────── rendering ─────────────

  function renderAdb(adb) {
    const dot = el.adbState.querySelector('.dot');
    if (!adb.found) {
      dot.dataset.s = 'error';
      el.adbStateText.textContent = 'adb not found';
      el.adbInfo.textContent = 'Android platform-tools (adb) was not found on this Mac.';
    } else if (!adb.serverOk) {
      dot.dataset.s = 'error';
      el.adbStateText.textContent = 'ADB not responding';
      el.adbInfo.textContent = `${(adb.version || 'ADB').replace(/^Android Debug Bridge version\s*/i, 'ADB ')} · server problem`;
    } else {
      dot.dataset.s = 'online';
      el.adbStateText.textContent = 'ADB ready';
      el.adbInfo.textContent = (adb.version || 'ADB').replace(/^Android Debug Bridge version\s*/i, 'ADB ');
    }
  }

  function renderSidebar(s) {
    const focusId = el.deviceList.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    if (!s.entities.length) {
      el.deviceList.innerHTML = '<li class="log-empty">Nothing connected yet</li>';
    } else {
      el.deviceList.innerHTML = s.entities.map((e) => `
        <li>
          <button type="button" class="device" data-id="${esc(e.id)}" aria-current="${e.id === s.selectedId ? 'true' : 'false'}">
            <span class="dot" data-s="${dotState(e)}"></span>
            <span class="device-text">
              <span class="device-name">${esc(e.name)}</span>
              <span class="device-sub">${esc(deviceSub(e))}</span>
            </span>
          </button>
        </li>`).join('');
    }
    if (focusId) {
      const again = el.deviceList.querySelector(`[data-id="${CSS.escape(focusId)}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }

  function setSwitchState(node, on) {
    node.setAttribute('aria-checked', String(on));
    node.setAttribute('aria-disabled', String(settingsBusy));
    node.dataset.pending = String(settingsBusy);
  }

  function renderSettings(s) {
    setSwitchState(el.keepSwitch, s?.settings?.keepRunning === true);
    setSwitchState(el.loginSwitch, s?.settings?.launchAtLogin === true);
    setSwitchState(el.notifySwitch, s?.settings?.notify !== false);
    if (document.activeElement !== el.webhookInput) el.webhookInput.value = s?.settings?.webhookUrl || '';
    if (document.activeElement !== el.shotsDirInput) el.shotsDirInput.value = s?.settings?.shotsDir || '';
  }

  function renderDetail(e) {
    el.empty.hidden = !!e;
    el.detail.hidden = !e;
    if (!e) return;

    el.devName.textContent = e.name;
    el.devSub.textContent = deviceHeading(e);

    if (e.battery && Number.isFinite(e.battery.level)) {
      el.battery.hidden = false;
      const level = Math.max(0, Math.min(100, e.battery.level));
      el.batteryFill.style.width = `${level}%`;
      el.batteryFill.dataset.low = String(level <= 15 && !e.battery.charging);
      const state = e.battery.statusText && e.battery.statusText !== 'Unknown'
        ? `, ${e.battery.statusText.charAt(0).toLowerCase()}${e.battery.statusText.slice(1)}`
        : '';
      el.batteryText.textContent = `${level}%${state}`;
    } else {
      el.battery.hidden = true;
    }

    const p = pendingToggle && pendingToggle.entityId === e.id ? pendingToggle : null;
    const wired = e.wired;
    const wiredOk = wired?.state === 'device';
    const wiredUnauth = wired?.state === 'unauthorized';
    const netOk = netConnected(e);
    const busy = e.busy || null;
    const intentOn = p ? p.on : !!(e.wirelessOn || e.endpoint?.enabled);
    const canWifi = e.kind !== 'emulator' && e.canWireless;

    // Wired lane
    let usbState = 'off', usbText = 'Not plugged in', usbTone = '';
    if (wiredOk) { usbState = 'on'; usbText = 'Connected'; }
    else if (wiredUnauth) { usbText = 'Waiting for you to tap Allow'; usbTone = 'warn'; }
    else if (wired?.state === 'offline') { usbText = 'Offline'; usbTone = 'warn'; }
    else if (wired) { usbText = 'Connecting…'; usbState = 'connecting'; }
    el.laneUsb.dataset.state = usbState;
    el.usbVal.textContent = usbText;
    el.usbVal.dataset.tone = usbTone;
    el.usbVal.title = wired?.serial || '';

    // Wi-Fi lane + switch
    let wifiState = 'off', wifiText = 'Off';
    let checked = intentOn;
    let connecting = false;

    if (p) {
      connecting = true;
      wifiText = p.on ? 'Turning on…' : 'Turning off…';
    } else if (busy) {
      connecting = true;
      wifiText = dots(busy);
      if (/turning wi-fi on|connecting|trying/i.test(busy)) checked = true;
    } else if (intentOn && !netOk) {
      connecting = true;
      checked = true;
      wifiText = 'Connecting…';
    }

    if (!canWifi) {
      wifiState = 'off'; connecting = false; checked = false;
      wifiText = e.kind === 'emulator' ? 'Not available' : 'Plug in USB to set up';
    } else if (connecting) {
      wifiState = 'connecting';
    } else if (netOk) {
      wifiState = 'on'; checked = true;
      wifiText = `Connected, ${e.ip || e.endpoint?.host || 'Wi-Fi'}`;
    } else if (wiredOk) {
      wifiState = 'off'; wifiText = 'Off';
    } else if (e.saved) {
      wifiState = 'off'; wifiText = 'Off';
    }

    el.laneWifi.dataset.state = wifiState;
    el.wifiVal.textContent = wifiText;
    el.wifiSwitch.setAttribute('aria-checked', String(checked));
    el.wifiSwitch.dataset.pending = String(connecting);
    const switchBlocked = !canWifi || !!pendingToggle;
    el.wifiSwitch.setAttribute('aria-disabled', String(switchBlocked));
    el.wifiSwitch.setAttribute('aria-label', `Wi-Fi connection for ${e.name}`);

    // Hint line under the diagram
    let hint;
    if (e.kind === 'emulator') hint = 'Wi-Fi isn’t available for emulators. They only connect over USB.';
    else if (wiredUnauth || (e.status === 'unauthorized' && !netOk)) hint = 'Unlock your phone and tap “Allow” on the USB debugging prompt. If you don’t see it, unplug the cable and plug it back in.';
    else if (!canWifi) hint = 'Plug the phone in with a USB cable once to turn on Wi-Fi. Already set up wireless debugging on the phone? Use “Pair a phone…” instead.';
    else if (connecting || (intentOn && !netOk)) hint = 'Looking for the phone over Wi-Fi. Keep it unlocked, on the same Wi-Fi as this Mac, and make sure wireless debugging (or “ADB over network”) is still on.';
    else if (netOk) hint = wiredOk ? 'Wi-Fi is on. You can unplug the USB cable now. ADB Anchor watches the link and reconnects by itself if it drops.' : 'Connected over Wi-Fi. ADB Anchor keeps this link alive and reconnects by itself if it drops.';
    else if (wiredOk) hint = 'Wi-Fi is off. Turn it on to keep using the phone after you unplug the cable. The phone and this Mac need to be on the same Wi-Fi.';
    else if (e.saved) hint = 'This phone is saved but not connected. Plug it in over USB, or turn on Wi-Fi if wireless debugging is still on.';
    else hint = 'Plug the phone in with its USB cable to connect.';
    el.hint.textContent = hint;

    el.copyIpBtn.disabled = !e.ip;
    el.forgetBtn.hidden = !(e.saved || e.endpoint || e.network?.length) || !!e.wired;
    el.reconnectBtn.disabled = !!(pendingToggle || restarting);

    const recording = (snap?.recordings || []).some((r) => r.entityId === e.id);
    el.screenshotBtn.disabled = !e.online || capturing || installingApk;
    el.screenshotBtn.textContent = capturing ? 'Taking screenshot…' : 'Screenshot';
    el.recordBtn.disabled = !e.online || recordingBusy || installingApk;
    el.recordBtn.textContent = recordingBusy ? (recording ? 'Saving recording…' : 'Starting…') : (recording ? 'Stop recording' : 'Start recording');
    el.recordBtn.dataset.recording = String(recording);
    el.revealBtn.disabled = !lastArtifact;
    el.revealBtn.title = lastArtifact || '';
    el.apkBtn.disabled = !e.online || installingApk || !!e.busy;
    el.apkBtn.textContent = installingApk ? 'Installing APK…' : 'Install APK…';

    const hasScrcpy = snap?.scrcpy?.found === true;
    el.mirrorBtn.hidden = !hasScrcpy;
    el.mirrorHint.hidden = hasScrcpy;
    el.mirrorBtn.disabled = !e.online || mirroring || quickBusy;
    el.mirrorBtn.textContent = mirroring ? 'Opening scrcpy…' : 'Mirror';
    const quickDisabled = !e.online || quickBusy || mirroring;
    for (const btn of [el.quickWirelessBtn, el.quickDeveloperBtn, el.stayAwakeOnBtn, el.stayAwakeOffBtn, el.rebootBtn]) {
      btn.disabled = quickDisabled;
    }
  }

  function renderCauses(panel, list, causes) {
    panel.hidden = !causes.length;
    if (!causes.length) {
      list.innerHTML = '';
      delete list.dataset.key;
      return;
    }
    const key = JSON.stringify(causes);
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    list.innerHTML = causes.map((c) => `
      <li class="diagnosis-item" data-severity="${esc(c.severity || 'warn')}">
        <span class="diagnosis-dot" aria-hidden="true"></span>
        <div class="diagnosis-copy">
          <p class="diagnosis-title">${esc(c.title || '')}</p>
          <p class="diagnosis-detail">${esc(c.detail || '')}</p>
        </div>
      </li>`).join('');
  }

  function renderDiagnosis(s, e) {
    const d = s.diagnosis || {};
    const globalCauses = d.global?.causes || [];
    const deviceCauses = e ? (d.devices?.[e.id]?.causes || []) : [];
    const detailCauses = e
      ? [...globalCauses.filter((c) => c.code !== 'no-devices'), ...deviceCauses]
      : [];
    renderCauses(el.diagnosisPanel, el.diagnosisList, detailCauses);
    renderCauses(el.emptyDiagnosis, el.emptyDiagnosisList, e ? [] : globalCauses);
  }

  function timeAgo(ts) {
    if (!Number.isFinite(ts)) return 'None yet';
    const diff = Math.max(0, Date.now() - ts);
    if (diff < 60000) return 'Just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    if (diff < 7 * 86400000) return `${Math.floor(diff / 86400000)}d ago`;
    return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function renderStats(stats) {
    const s = stats || {};
    const pct = Number.isFinite(s.uptimePct7d) ? s.uptimePct7d : 100;
    const series = Array.isArray(s.series7d) ? s.series7d.slice(-7).map((n) => Math.max(0, Number(n) || 0)) : [];
    while (series.length < 7) series.unshift(0);

    el.statUptime.textContent = `${Math.round(pct * 10) / 10}%`;
    el.statDrops24.textContent = String(s.drops24h || 0);
    el.statDrops7.textContent = String(s.drops7d || 0);
    for (const [node, ts] of [[el.statLastDrop, s.lastDrop], [el.statLastHeal, s.lastHeal]]) {
      node.textContent = timeAgo(ts);
      node.title = Number.isFinite(ts) ? new Date(ts).toLocaleString() : '';
    }

    const width = 112, height = 32, pad = 4, top = 5, bottom = 27;
    const max = Math.max(1, ...series);
    const points = series.map((value, i) => [
      pad + (i * (width - pad * 2)) / (series.length - 1),
      bottom - (value / max) * (bottom - top),
    ]);
    const line = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const area = `${pad},${bottom} ${line} ${width - pad},${bottom}`;
    const dots = points.map(([x, y], i) => {
      const daysAgo = series.length - 1 - i;
      const when = daysAgo === 0 ? 'Today' : daysAgo === 1 ? 'Yesterday' : `${daysAgo} days ago`;
      const count = series[i];
      return `<circle class="spark-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.8"><title>${when}: ${count} ${count === 1 ? 'drop' : 'drops'}</title></circle>`;
    }).join('');
    el.statsSpark.setAttribute('aria-label', `Drops per day over the last 7 days: ${series.join(', ')}`);
    el.statsSpark.innerHTML = `<line class="spark-base" x1="${pad}" y1="${bottom}" x2="${width - pad}" y2="${bottom}"></line><polygon class="spark-area" points="${area}"></polygon><polyline class="spark-line" points="${line}"></polyline>${dots}`;
  }

  function renderLog(logs) {
    const key = logs.map((l) => `${l.t}:${l.level}:${l.text}`).join('|');
    if (key === lastLogKey) return;
    lastLogKey = key;
    if (!logs.length) {
      el.log.innerHTML = '<li class="log-empty">Nothing yet. Whatever happens with your connection shows up here.</li>';
      return;
    }
    el.log.innerHTML = logs.map((l) => {
      const time = new Date(l.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return `<li class="log-row" data-level="${esc(l.level)}"><span class="log-dot"></span><time class="log-time">${esc(time)}</time><span class="log-text">${esc(l.text)}</span></li>`;
    }).join('');
    el.log.scrollTop = el.log.scrollHeight;
  }

  function renderUpdate(s) {
    const u = s.update || {};
    const show = !!u.available && !updateDismissed;
    el.updateBanner.hidden = !show;
    if (!show) return;
    el.updateText.textContent = `ADB Anchor ${u.latest} is available${s.version ? ` (you have ${s.version})` : ''}.`;
    el.updateLink.href = u.url || 'https://github.com/LuqmanAsim/adb-anchor/releases/latest';
  }

  function render() {
    if (!snap) return;
    renderUpdate(snap);
    renderAdb(snap.adb || {});
    renderSidebar(snap);
    renderSettings(snap);
    renderStats(snap.stats);
    const cur = selected();
    renderDetail(cur);
    renderDiagnosis(snap, cur);
    renderMdnsPicks();
    renderMobile(snap);
    renderLog(snap.logs || []);
  }

  // ───────────── actions ─────────────

  async function toggleWireless() {
    const e = selected();
    if (!e || pendingToggle) return;
    if (e.kind === 'emulator' || !e.canWireless) return;
    const on = !(e.wirelessOn || e.endpoint?.enabled);
    pendingToggle = { entityId: e.id, on };
    render();
    const res = await send('wireless', { entityId: e.id, on });
    pendingToggle = null;
    if (!res.ok) toast(res.error || 'Could not change the Wi-Fi connection.', 'error');
    else if (res.message) toast(res.message, 'ok');
    render();
  }

  async function act(btn, fn) {
    if (btn.disabled) return;
    btn.disabled = true;
    try { await fn(); } finally { if (btn) btn.disabled = false; }
  }

  el.deviceList.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.device');
    if (!btn || !snap) return;
    const id = btn.dataset.id;
    if (id === snap.selectedId) return;
    snap.selectedId = id;
    render();
    send('select', { id }).then((res) => { if (!res.ok) toast(res.error || 'Could not select that device.', 'error'); });
  });

  el.wifiSwitch.addEventListener('click', () => {
    if (el.wifiSwitch.getAttribute('aria-disabled') === 'true') return;
    toggleWireless();
  });

  el.keepSwitch.addEventListener('click', async () => {
    if (!snap || settingsBusy) return;
    const next = snap.settings?.keepRunning !== true;
    settingsBusy = true;
    renderSettings(snap);
    const res = await send('settings-set', { settings: { keepRunning: next } });
    settingsBusy = false;
    if (res.ok) {
      snap.settings = { ...(snap.settings || {}), ...(res.settings || {}) };
      toast(next ? 'ADB Anchor will stay running in the background.' : 'ADB Anchor will quit about 5 minutes after the window closes.', 'ok');
    } else {
      toast(res.error || 'Could not save that setting.', 'error');
    }
    render();
  });

  el.loginSwitch.addEventListener('click', async () => {
    if (!snap || settingsBusy) return;
    const next = snap.settings?.launchAtLogin !== true;
    settingsBusy = true;
    renderSettings(snap);
    const res = await send('settings-set', { settings: { launchAtLogin: next } });
    settingsBusy = false;
    if (res.ok) {
      snap.settings = { ...(snap.settings || {}), ...(res.settings || {}) };
      toast(next ? 'ADB Anchor will start automatically when you log in.' : 'ADB Anchor won’t start automatically when you log in.', 'ok');
    } else {
      toast(res.error || 'Could not save that setting.', 'error');
    }
    render();
  });

  el.notifySwitch.addEventListener('click', async () => {
    if (!snap || settingsBusy) return;
    const next = snap.settings?.notify === false;
    settingsBusy = true;
    renderSettings(snap);
    const res = await send('settings-set', { settings: { notify: next } });
    settingsBusy = false;
    if (res.ok) {
      snap.settings = { ...(snap.settings || {}), ...(res.settings || {}) };
      toast(next ? 'Notifications are on.' : 'Notifications are off.', 'ok');
    } else {
      toast(res.error || 'Could not save that setting.', 'error');
    }
    render();
  });

  el.webhookInput.addEventListener('change', async () => {
    if (!snap) return;
    const value = el.webhookInput.value.trim();
    const res = await send('settings-set', { settings: { webhookUrl: value } });
    if (res.ok) {
      snap.settings = { ...(snap.settings || {}), ...(res.settings || {}) };
      toast(value ? 'Webhook saved.' : 'Webhook cleared.', 'ok');
    } else {
      toast(res.error || 'Could not save the webhook.', 'error');
      el.webhookInput.value = snap.settings?.webhookUrl || '';
    }
    render();
  });

  el.shotsDirInput.addEventListener('change', async () => {
    if (!snap) return;
    const value = el.shotsDirInput.value.trim();
    const res = await send('settings-set', { settings: { shotsDir: value } });
    if (res.ok) {
      snap.settings = { ...(snap.settings || {}), ...(res.settings || {}) };
      toast(value ? 'Screenshots folder saved.' : 'Screenshots will save to Desktop.', 'ok');
    } else {
      toast(res.error || 'Could not save the screenshots folder.', 'error');
      el.shotsDirInput.value = snap.settings?.shotsDir || '';
    }
    render();
  });

  el.webhookTest.addEventListener('click', async () => {
    if (el.webhookTest.disabled) return;
    const url = el.webhookInput.value.trim();
    if (!url) {
      toast('Add a webhook URL first.', 'error');
      el.webhookInput.focus();
      return;
    }
    el.webhookTest.disabled = true;
    el.webhookTest.textContent = 'Sending…';
    const res = await send('webhook-test', { url });
    el.webhookTest.disabled = false;
    el.webhookTest.textContent = 'Test';
    if (res.ok) {
      if (snap && res.settings) snap.settings = { ...(snap.settings || {}), ...res.settings };
      toast(res.message || 'Test webhook delivered.', 'ok');
    } else {
      if (snap && res.settings) snap.settings = { ...(snap.settings || {}), ...res.settings };
      toast(res.error || 'Webhook delivery failed.', 'error');
    }
    render();
  });

  el.reconnectBtn.addEventListener('click', act(el.reconnectBtn, async () => {
    const e = selected();
    if (!e) return;
    const res = await send('reconnect', { entityId: e.id });
    if (res.ok) toast(res.message || 'Reconnecting…', 'ok');
    else toast(res.error || 'Could not reconnect.', 'error');
  }));

  el.screenshotBtn.addEventListener('click', async () => {
    const e = selected();
    if (!e || !snap || capturing) return;
    capturing = true;
    renderDetail(e);
    const res = await send('screenshot', { entityId: e.id });
    capturing = false;
    if (res.ok) {
      lastArtifact = res.path || '';
      toast(res.message || 'Screenshot saved.', 'ok');
    } else {
      toast(res.error || 'Could not take a screenshot.', 'error');
    }
    render();
  });

  el.recordBtn.addEventListener('click', async () => {
    const e = selected();
    if (!e || !snap || recordingBusy) return;
    const recording = (snap.recordings || []).some((r) => r.entityId === e.id);
    recordingBusy = true;
    renderDetail(e);
    const res = await send('record', { entityId: e.id, op: recording ? 'stop' : 'start' });
    recordingBusy = false;
    if (res.ok) {
      snap.recordings = Array.isArray(snap.recordings) ? snap.recordings : [];
      if (recording) {
        snap.recordings = snap.recordings.filter((r) => r.entityId !== e.id);
        if (res.path) lastArtifact = res.path;
        toast(res.message || 'Recording saved.', 'ok');
      } else if (res.recording && !snap.recordings.some((r) => r.entityId === e.id)) {
        snap.recordings.push({ entityId: e.id, startedAt: res.recording.startedAt });
        toast(res.message || 'Recording started.', 'ok');
      }
    } else {
      toast(res.error || 'Could not record the screen.', 'error');
    }
    render();
  });

  el.revealBtn.addEventListener('click', async () => {
    if (!lastArtifact || el.revealBtn.disabled) return;
    const res = await send('reveal', { path: lastArtifact });
    if (!res.ok) toast(res.error || 'Could not reveal the file.', 'error');
  });

  async function installApkFile(file) {
    const e = selected();
    if (!e) { toast('Select a phone first, then drop the APK.', 'error'); return; }
    if (!/\.apk$/i.test(file.name || '')) { toast('Drop an .apk file to install it.', 'error'); return; }
    if (!e.online || e.busy || installingApk) {
      toast(e.busy ? `${e.name} is busy. Try again in a moment.` : 'Connect the phone first, then drop the APK.', 'error');
      return;
    }
    installingApk = true;
    renderDetail(e);
    toast(`Installing ${file.name} on ${e.name}…`);
    try {
      const res = await fetch(`/api/upload-apk?name=${encodeURIComponent(file.name)}&entityId=${encodeURIComponent(e.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/vnd.android.package-archive' },
        body: file,
      });
      const out = await res.json().catch(() => ({ ok: false, error: 'ADB Anchor returned an unexpected response.' }));
      if (out.ok) toast(out.message || `Installed ${file.name}.`, 'ok');
      else toast(out.error || 'Could not install that APK.', 'error');
    } catch {
      toast('Could not send the APK to ADB Anchor.', 'error');
    } finally {
      installingApk = false;
      render();
    }
  }

  el.apkBtn.addEventListener('click', () => {
    if (el.apkBtn.disabled) return;
    el.apkInput.value = '';
    el.apkInput.click();
  });
  el.apkInput.addEventListener('change', () => {
    const file = el.apkInput.files && el.apkInput.files[0];
    if (file) installApkFile(file);
  });

  const hasFiles = (ev) => Array.from(ev.dataTransfer?.types || []).includes('Files');
  function showDrop(show) {
    const e = selected();
    el.dropOverlay.hidden = !show;
    if (show && e) {
      el.dropTitle.textContent = `Drop the APK to install on ${e.name}`;
      el.dropCopy.textContent = e.online ? 'The app will replace any installed copy with the same package.' : 'Connect the phone first, or pick an online phone from the list.';
    }
  }
  window.addEventListener('dragenter', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth++;
    showDrop(true);
  });
  window.addEventListener('dragover', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (ev) => {
    if (!hasFiles(ev)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) showDrop(false);
  });
  window.addEventListener('drop', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth = 0;
    showDrop(false);
    const file = ev.dataTransfer?.files && ev.dataTransfer.files[0];
    if (file) installApkFile(file);
  });

  el.mirrorBtn.addEventListener('click', async () => {
    const e = selected();
    if (!e || mirroring) return;
    mirroring = true;
    renderDetail(e);
    const res = await send('mirror', { entityId: e.id });
    mirroring = false;
    if (res.ok) toast(res.message || `Mirroring ${e.name}.`, 'ok');
    else toast(res.error || 'Could not launch scrcpy.', 'error');
    render();
  });

  async function runQuick(name, okFallback) {
    const e = selected();
    if (!e || quickBusy) return;
    quickBusy = true;
    renderDetail(e);
    const res = await send('quick', { entityId: e.id, name });
    quickBusy = false;
    if (res.ok) toast(res.message || okFallback, 'ok');
    else toast(res.error || 'Could not run that quick action.', 'error');
    render();
  }

  el.quickWirelessBtn.addEventListener('click', () => runQuick('wireless-debugging', 'Opened Wireless debugging.'));
  el.quickDeveloperBtn.addEventListener('click', () => runQuick('developer-options', 'Opened Developer options.'));
  el.stayAwakeOnBtn.addEventListener('click', () => runQuick('stay-awake-on', 'Stay awake is on.'));
  el.stayAwakeOffBtn.addEventListener('click', () => runQuick('stay-awake-off', 'Stay awake is off.'));
  el.rebootBtn.addEventListener('click', () => {
    const e = selected();
    if (!e || quickBusy) return;
    if (!window.confirm(`Reboot ${e.name}?\n\nThe phone will restart and disconnect for a moment.`)) return;
    runQuick('reboot', `Rebooting ${e.name}…`);
  });

  el.copyIpBtn.addEventListener('click', async () => {
    const e = selected();
    if (!e?.ip) return;
    try {
      await navigator.clipboard.writeText(e.ip);
      toast(`Copied ${e.ip}`, 'ok');
    } catch {
      toast(`The phone’s IP is ${e.ip}`, 'ok');
    }
  });

  el.forgetBtn.addEventListener('click', async () => {
    const e = selected();
    if (!e) return;
    if (!window.confirm(`Forget ${e.name}? You can plug it in or pair it again any time.`)) return;
    const res = await send('forget', { entityId: e.id });
    if (res.ok) toast(res.message || 'Forgotten.', 'ok');
    else toast(res.error || 'Could not forget that phone.', 'error');
  });

  for (const btn of [el.restartBtn, el.restartBtn2]) {
    btn.addEventListener('click', async () => {
      if (restarting) return;
      restarting = true;
      el.restartBtn.disabled = true;
      el.restartBtn2.disabled = true;
      try {
        const res = await send('restart-adb');
        if (res.ok) toast(res.message || 'ADB server restarted.', 'ok');
        else toast(res.error || 'Could not restart ADB.', 'error');
      } finally {
        restarting = false;
        el.restartBtn.disabled = false;
        el.restartBtn2.disabled = false;
        render();
      }
    });
  }

  // ───────────── pair / connect dialog ─────────────

  function dialogOpen(dialog) {
    return !!(dialog && (dialog.open || dialog.hasAttribute('open')));
  }

  function uniqueMdns(services, type) {
    const seen = new Set();
    const out = [];
    for (const s of services || []) {
      if (!s || s.type !== type) continue;
      const address = `${s.host}:${s.port}`;
      if (seen.has(address)) continue;
      seen.add(address);
      out.push({ address, host: s.host, port: s.port, instance: s.instance || '' });
    }
    return out;
  }

  function renderMdnsPickList(panel, list, entries, type) {
    panel.hidden = !entries.length;
    if (!entries.length) {
      list.innerHTML = '';
      delete list.dataset.key;
      return;
    }
    const key = entries.map((e) => `${e.address}|${e.instance}`).join(',');
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    const label = type === 'pairing' ? 'Use pairing address' : 'Connect to';
    list.innerHTML = entries.map((e) => `
      <button type="button" class="btn ghost small mdns-pick" data-address="${esc(e.address)}" aria-label="${label} ${esc(e.address)}">${esc(e.address)}</button>`).join('');
  }

  function renderMdnsPicks() {
    if (!snap) return;
    const services = snap.diagnosis?.global?.mdns?.services || [];
    const pairing = uniqueMdns(services, 'pairing');
    const connects = uniqueMdns(services, 'connect');
    renderMdnsPickList(el.pairPicks, el.pairPicksList, pairing, 'pairing');
    renderMdnsPickList(el.connectPicks, el.connectPicksList, connects, 'connect');
    if (dialogOpen(el.pairDialog) && pairing.length === 1 && !el.pairAddr.value.trim()) {
      el.pairAddr.value = pairing[0].address;
      if (document.activeElement === el.pairAddr) el.pairCode.focus();
    }
  }

  async function refreshMdnsPicks() {
    const res = await send('mdns-refresh');
    if (res.ok && snap) {
      snap.diagnosis = snap.diagnosis || {};
      snap.diagnosis.global = snap.diagnosis.global || {};
      snap.diagnosis.global.mdns = { ...(snap.diagnosis.global.mdns || {}), services: Array.isArray(res.services) ? res.services : [] };
      renderMdnsPicks();
      if (dialogOpen(el.pairDialog) && !el.pairAddr.value.trim()) el.pairAddr.focus();
    }
  }

  function openPairDialog() {
    el.pairErr.textContent = '';
    el.addrErr.textContent = '';
    if (typeof el.pairDialog.showModal === 'function') el.pairDialog.showModal();
    else el.pairDialog.setAttribute('open', '');
    renderMdnsPicks();
    refreshMdnsPicks();
    setTimeout(() => {
      if (!el.pairAddr.value.trim()) el.pairAddr.focus();
      else el.pairCode.focus();
    }, 30);
  }
  function closePairDialog() {
    if (typeof el.pairDialog.close === 'function') el.pairDialog.close();
    else el.pairDialog.removeAttribute('open');
  }

  el.pairPicksList.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.mdns-pick');
    if (!btn) return;
    el.pairAddr.value = btn.dataset.address || '';
    el.pairErr.textContent = '';
    el.pairCode.focus();
  });

  el.pairBtn.addEventListener('click', openPairDialog);
  el.pairCancel.addEventListener('click', closePairDialog);
  el.pairDialog.addEventListener('click', (ev) => { if (ev.target === el.pairDialog) closePairDialog(); });
  el.pairDialog.addEventListener('close', () => { el.pairErr.textContent = ''; el.addrErr.textContent = ''; });

  el.pairForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const address = el.pairAddr.value.trim();
    const code = el.pairCode.value.trim();
    if (!address) { el.pairErr.textContent = 'Enter the address shown on your phone, like 192.168.1.4:37123.'; el.pairAddr.focus(); return; }
    if (!/^\d{6}$/.test(code)) { el.pairErr.textContent = 'Enter the 6-digit pairing code shown on your phone.'; el.pairCode.focus(); return; }
    el.pairErr.textContent = '';
    el.pairSubmit.disabled = true;
    el.pairSubmit.textContent = 'Pairing…';
    const res = await send('pair', { address, code });
    el.pairSubmit.disabled = false;
    el.pairSubmit.textContent = 'Pair phone';
    if (!res.ok) { el.pairErr.textContent = res.error || 'Pairing did not work. Check the address and code on your phone and try again.'; return; }
    toast(res.message || 'Paired. Turn on the Wi-Fi switch to connect.', 'ok');
    el.pairForm.reset();
    closePairDialog();
  });

  async function connectByAddress(address, btn) {
    if (!address) return;
    el.addrInput.value = address;
    el.addrErr.textContent = '';
    if (btn) btn.disabled = true;
    el.addrSubmit.disabled = true;
    const res = await send('connect-address', { address });
    if (btn) btn.disabled = false;
    el.addrSubmit.disabled = false;
    if (!res.ok) {
      el.addrErr.textContent = res.error || 'Could not connect to that address.';
      return;
    }
    toast(res.message || 'Connected over Wi-Fi.', 'ok');
    el.addrForm.reset();
    closePairDialog();
  }

  el.addrForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const address = el.addrInput.value.trim();
    if (!address) { el.addrErr.textContent = 'Enter the IP address and port shown on your phone, like 192.168.1.4:41235.'; el.addrInput.focus(); return; }
    await connectByAddress(address, el.addrSubmit);
  });

  el.connectPicksList.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('.mdns-pick');
    if (!btn || btn.disabled) return;
    await connectByAddress(btn.dataset.address || '', btn);
  });

  // ───────────── phone app dialog ─────────────

  function installTarget(s) {
    const usable = (e) => !!e && e.kind !== 'emulator' && (
      e.wired?.state === 'device' || e.endpoint?.state === 'device' || (e.network || []).some((n) => n.state === 'device')
    );
    const sel = s.entities.find((e) => e.id === s.selectedId);
    return usable(sel) ? sel : (s.entities.find(usable) || null);
  }

  function renderMobile(s) {
    const m = s.mobile || {};
    el.mobileInstallErr.textContent = mobileInstallError;

    if (!m.hasApk) {
      el.mobileInstallCopy.textContent = 'The phone app file isn’t in the ADB Anchor folder yet, so there is nothing to install from here.';
      el.mobileInstallBtn.hidden = true;
      mobileTargetId = null;
    } else {
      const target = installTarget(s);
      mobileTargetId = target ? target.id : null;
      if (target) {
        el.mobileInstallCopy.textContent = `ADB Anchor can put the app on ${target.name} and link it for you. Keep the phone unlocked.`;
        el.mobileInstallBtn.hidden = false;
        el.mobileInstallBtn.textContent = installing ? 'Installing…' : `Install on ${target.name}`;
        el.mobileInstallBtn.disabled = installing;
      } else {
        el.mobileInstallCopy.textContent = 'Connect your phone to this Mac over USB or Wi-Fi and it will appear here — then ADB Anchor can install the app in one click. Or copy ADB-Anchor-Mobile.apk from the ADB Anchor folder to your phone yourself.';
        el.mobileInstallBtn.hidden = true;
      }
    }

    const hasNet = !!m.host;
    el.mobileCreds.hidden = !hasNet;
    el.mobileNoNet.hidden = hasNet;
    el.mobileAddr.textContent = m.address || '';
    el.mobileCode.textContent = m.code || '••••••';
    el.mobileAddrCopy.disabled = !hasNet;

    const linked = m.linked || 0;
    el.mobileLinked.innerHTML = linked
      ? `<strong>${linked} ${linked === 1 ? 'phone is' : 'phones are'} linked.</strong> Unlink from inside the app, or use “Unlink all phones”.`
      : 'No phones linked yet.';
    el.mobileUnlinkAll.hidden = !linked;
  }

  function openMobileDialog() {
    mobileInstallError = '';
    if (snap) renderMobile(snap);
    if (typeof el.mobileDialog.showModal === 'function') el.mobileDialog.showModal();
    else el.mobileDialog.setAttribute('open', '');
  }
  function closeMobileDialog() {
    if (typeof el.mobileDialog.close === 'function') el.mobileDialog.close();
    else el.mobileDialog.removeAttribute('open');
  }

  el.mobileBtn.addEventListener('click', openMobileDialog);
  el.mobileDone.addEventListener('click', closeMobileDialog);
  el.mobileDialog.addEventListener('click', (ev) => { if (ev.target === el.mobileDialog) closeMobileDialog(); });
  el.mobileDialog.addEventListener('close', () => { mobileInstallError = ''; });

  async function copyValue(text, spoken) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copied ${spoken}`, 'ok');
    } catch {
      toast(`${spoken.charAt(0).toUpperCase() + spoken.slice(1)} is ${text}`, 'ok');
    }
  }

  el.mobileAddrCopy.addEventListener('click', () => copyValue(snap?.mobile?.address, snap?.mobile?.address || 'address'));
  el.mobileCodeCopy.addEventListener('click', () => copyValue(snap?.mobile?.code, `code ${snap?.mobile?.code || ''}`));

  el.mobileNewCode.addEventListener('click', () => act(el.mobileNewCode, async () => {
    const res = await send('mobile-new-code');
    if (res.ok) toast(res.message || 'New code.', 'ok');
    else toast(res.error || 'Could not make a new code.', 'error');
  }));

  el.mobileUnlinkAll.addEventListener('click', () => act(el.mobileUnlinkAll, async () => {
    if (!window.confirm('Unlink all phones from ADB Anchor?\n\nThose phones will need the address and a new code to link again.')) return;
    const res = await send('mobile-unlink-all');
    if (res.ok) toast(res.message || 'All phones unlinked.', 'ok');
    else toast(res.error || 'Could not unlink the phones.', 'error');
  }));

  el.mobileInstallBtn.addEventListener('click', async () => {
    if (installing || !mobileTargetId) return;
    installing = true;
    mobileInstallError = '';
    if (snap) renderMobile(snap);
    const res = await send('install-mobile', { entityId: mobileTargetId });
    installing = false;
    if (res.ok) {
      toast(res.message || 'Phone app installed.', 'ok');
    } else {
      mobileInstallError = res.error || 'Could not install the phone app.';
      toast(mobileInstallError, 'error');
    }
    if (snap) renderMobile(snap);
  });

  el.updateDismiss.addEventListener('click', () => {
    updateDismissed = true;
    if (snap) renderUpdate(snap);
  });

  // ───────────── live updates ─────────────

  function accept(data) {
    if (!data || data.app !== 'adb-anchor') return;
    snap = data;
    render();
  }

  fetch('/api/snapshot').then((r) => r.json()).then((d) => { if (!snap) accept(d); }).catch(() => {});

  const es = new EventSource('/api/events');
  es.onmessage = (ev) => {
    try { accept(JSON.parse(ev.data)); } catch { /* ignore malformed frame */ }
  };
})();
