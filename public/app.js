/* ADB Anchor — browser side. Keeps one live snapshot from the local server and renders it. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const el = {
    adbState: $('adbState'), adbStateText: $('adbStateText'), adbInfo: $('adbInfo'),
    updateBanner: $('updateBanner'), updateText: $('updateText'), updateLink: $('updateLink'), updateDismiss: $('updateDismiss'),
    deviceList: $('deviceList'), allDevices: $('allDevices'), pairBtn: $('pairBtn'), restartBtn: $('restartBtn'),
    empty: $('empty'), detail: $('detail'),
    devName: $('devName'), devSub: $('devSub'),
    battery: $('battery'), batteryFill: $('batteryFill'), batteryText: $('batteryText'),
    laneUsb: $('laneUsb'), usbVal: $('usbVal'), laneWifi: $('laneWifi'), wifiVal: $('wifiVal'), wifiSwitch: $('wifiSwitch'),
    hint: $('hint'), diagnosisPanel: $('diagnosisPanel'), diagnosisList: $('diagnosisList'),
    emptyDiagnosis: $('emptyDiagnosis'), emptyDiagnosisList: $('emptyDiagnosisList'),
    homeHealthUptime: $('homeHealthUptime'), homeHealthDrops24: $('homeHealthDrops24'), homeHealthLastHeal: $('homeHealthLastHeal'),
    reconnectBtn: $('reconnectBtn'), copyIpBtn: $('copyIpBtn'), forgetBtn: $('forgetBtn'), 
    connReconnectBtn: $('connReconnectBtn'), connCopyIpBtn: $('connCopyIpBtn'), connPairBtn: $('connPairBtn'),
    screenshotBtn: $('screenshotBtn'), recordBtn: $('recordBtn'), revealBtn: $('revealBtn'),
    apkBtn: $('apkBtn'), apkInput: $('apkInput'), sendFileBtn: $('sendFileBtn'), fileInput: $('fileInput'), fileTransfer: $('fileTransfer'),
    dropOverlay: $('dropOverlay'), dropTitle: $('dropTitle'), dropCopy: $('dropCopy'),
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
    keepPairingSwitch: $('keepPairingSwitch'), autoWirelessSwitch: $('autoWirelessSwitch'),
    clipboardSwitch: $('clipboardSwitch'), clipboardSwitchPage: $('clipboardSwitchPage'),
    clipboardDisabledHint: $('clipboardDisabledHint'),
    unlockSwitch: $('unlockSwitch'), unlockRow: $('unlockRow'), unlockPhoneBtn: $('unlockPhoneBtn'), unlockHint: $('unlockHint'),
    ringPhoneBtn: $('ringPhoneBtn'),
    notifySwitchPage: $('notifySwitchPage'), notifEmpty: $('notifEmpty'),
    dockToggleRow: $('dockToggleRow'), dockSwitch: $('dockSwitch'),
    themeSegmented: $('themeSegmented'),
    reconnectAllBtn: $('reconnectAllBtn'), connectSavedBtn: $('connectSavedBtn'),
    pausedLine: $('pausedLine'), mutedLine: $('mutedLine'), pauseBtn: $('pauseBtn'), resumeBtn: $('resumeBtn'), muteBtn: $('muteBtn'),
    diagnosticsBtn: $('diagnosticsBtn'), renameBtn: $('renameBtn'),
    pairingWarning: $('pairingWarning'), pairingWarningText: $('pairingWarningText'), keepPairingBtn: $('keepPairingBtn'),
    historyCsv: $('historyCsv'),
    downloadUpdateBtn: $('downloadUpdateBtn'), installUpdateBtn: $('installUpdateBtn'), updateProgress: $('updateProgress'),
    setupCard: $('setupCard'), setupAdb: $('setupAdb'), setupUsb: $('setupUsb'), setupDevice: $('setupDevice'),
    setupWireless: $('setupWireless'), setupMobile: $('setupMobile'), setupWirelessBtn: $('setupWirelessBtn'),
    setupMobileBtn: $('setupMobileBtn'), setupDismiss: $('setupDismiss'),
    webhookInput: $('webhookInput'), webhookTest: $('webhookTest'), shotsDirInput: $('shotsDirInput'),
    mobileBtn: $('mobileBtn'), mobileDialog: $('mobileDialog'), mobileInstallCopy: $('mobileInstallCopy'),
    mobileInstallBtn: $('mobileInstallBtn'), mobileInstallErr: $('mobileInstallErr'), mobileCreds: $('mobileCreds'),
    mobileAddr: $('mobileAddr'), mobileAddrCopy: $('mobileAddrCopy'), mobileCode: $('mobileCode'),
    mobileCodeCopy: $('mobileCodeCopy'), mobileNewCode: $('mobileNewCode'), mobileNoNet: $('mobileNoNet'),
    mobileLinked: $('mobileLinked'), mobileLinks: $('mobileLinks'),
    mobileUnlinkAll: $('mobileUnlinkAll'), mobileDone: $('mobileDone'),
    mobileShareBtn: $('mobileShareBtn'),
    shareDialog: $('shareDialog'), shareLinkQr: $('shareLinkQr'), sharePairCard: $('sharePairCard'),
    sharePairQr: $('sharePairQr'), shareUrl: $('shareUrl'), shareCopyUrl: $('shareCopyUrl'),
    shareErr: $('shareErr'), shareDone: $('shareDone'),
    clipboardPanel: $('clipboardPanel'), clipboardClear: $('clipboardClear'),
    clipboardHint: $('clipboardHint'), clipboardList: $('clipboardList'),
    photosCard: $('photosCard'), photosRefresh: $('photosRefresh'), photosStatus: $('photosStatus'), photoGrid: $('photoGrid'),
    phoneNotifPanel: $('phoneNotifPanel'), phoneNotifList: $('phoneNotifList'),
    rulesPanel: $('rulesPanel'), rulesList: $('rulesList'),
  };

  let snap = null;
  let pendingToggle = null; // { entityId, on } while the Wi-Fi switch request is in flight
  let restarting = false;
  let lastLogKey = '';
  let installing = false;
  let mobileTargetId = null;
  let mobileInstallError = '';
  let shareBusy = false;
  let shareLink = '';
  let settingsBusy = false;
  let capturing = false;
  let recordingBusy = false;
  let installingApk = false;
  let sendingFile = false;
  let dragDepth = 0;
  let mirroring = false;
  let quickBusy = false;
  let updateDismissed = false;
  let lastArtifact = '';
  const photoState = { deviceId: null, items: [], loading: false, error: '', loadedAt: 0 };
  let photoGridKey = '';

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
  const displayName = (e) => (e && (e.nickname || e.name)) || 'Android device';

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

  const DEVICE_TONES = ['blue', 'cyan', 'violet', 'amber', 'green', 'orange', 'pink', 'red', 'slate'];
  function deviceTone(e) {
    const key = String(e.id || e.name || 'device');
    let hash = 0;
    for (let i = 0; i < key.length; i++) hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
    return DEVICE_TONES[Math.abs(hash) % DEVICE_TONES.length];
  }

  const DEVICE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M10.5 5.5h3M12 18.5h.01"/></svg>';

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
    el.allDevices.hidden = !s.entities.length;
    if (!s.entities.length) {
      el.deviceList.innerHTML = '<li class="log-empty">Nothing connected yet</li>';
    } else {
      el.deviceList.innerHTML = s.entities.map((e) => `
        <li>
          <button type="button" class="device" data-id="${esc(e.id)}" aria-current="${e.id === s.selectedId ? 'true' : 'false'}">
            <span class="device-icon tile-${deviceTone(e)}" aria-hidden="true">${DEVICE_ICON}</span>
            <span class="device-text">
              <span class="device-name">${esc(displayName(e))}</span>
              <span class="device-sub"><span class="dot" data-s="${dotState(e)}"></span><span class="device-sub-text">${esc(deviceSub(e))}</span></span>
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
    setSwitchState(el.keepPairingSwitch, s?.settings?.keepPairing === true);
    setSwitchState(el.autoWirelessSwitch, s?.settings?.autoWireless === true);
    setSwitchState(el.clipboardSwitch, s?.settings?.clipboardSync === true);
    setSwitchState(el.clipboardSwitchPage, s?.settings?.clipboardSync === true);
    setSwitchState(el.notifySwitchPage, s?.settings?.notify !== false);
    setSwitchState(el.unlockSwitch, s?.settings?.allowRemoteUnlock === true);
    const unlockEnabled = s?.settings?.allowRemoteUnlock === true;
    if (el.unlockRow) el.unlockRow.hidden = !unlockEnabled;
    if (el.unlockHint) el.unlockHint.hidden = unlockEnabled;
    const linkedPhones = Number(s?.mobile?.linked || 0) > 0;
    if (el.ringPhoneBtn) el.ringPhoneBtn.disabled = !linkedPhones;
    if (el.unlockPhoneBtn) el.unlockPhoneBtn.disabled = !linkedPhones;
    if (el.dockToggleRow) {
      const native = !!(window.adbAnchor && window.adbAnchor.isNative);
      el.dockToggleRow.hidden = !native;
      if (native) {
        const menuBarOnly = window.adbAnchor.menuBarOnly === true;
        el.dockSwitch.setAttribute('aria-checked', String(!menuBarOnly));
        el.dockSwitch.setAttribute('aria-disabled', 'false');
        el.dockSwitch.dataset.pending = 'false';
      }
    }
    const paused = s?.paused === true;
    el.pausedLine.hidden = !paused;
    if (paused) {
      const mins = Math.max(1, Math.ceil(((s.pausedUntil || 0) - Date.now()) / 60000));
      el.pausedLine.textContent = `Watching paused · ${mins} min left`;
    }
    el.resumeBtn.hidden = !paused;
    el.pauseBtn.hidden = paused;
    const muted = s?.notificationsMuted === true;
    el.mutedLine.hidden = !muted;
    if (muted) {
      const mins = Math.max(1, Math.ceil(((s.notificationsMutedUntil || 0) - Date.now()) / 60000));
      el.mutedLine.textContent = `Notifications muted for ${mins} min`;
    }
    el.historyCsv.href = `/api/history.csv?days=${encodeURIComponent(s?.historyDays || 90)}`;
    if (document.activeElement !== el.webhookInput) el.webhookInput.value = s?.settings?.webhookUrl || '';
    if (document.activeElement !== el.shotsDirInput) el.shotsDirInput.value = s?.settings?.shotsDir || '';
  }

  function renderDetail(e) {
    el.empty.hidden = !!e;
    el.detail.hidden = !e;
    if (!e) return;

    el.devName.textContent = displayName(e);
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
    const pair = e.pairing || (snap?.pairing && snap.pairing.entityId === e.id ? snap.pairing : null);
    const days = pair && Number.isFinite(pair.expiresInDays) ? pair.expiresInDays : null;
    const showPair = days !== null && days >= 0 && days <= 7 && !(pair.neverExpires || snap?.settings?.keepPairing);
    el.pairingWarning.hidden = !showPair;
    if (showPair) {
      el.pairingWarningText.textContent = days === 0
        ? 'Wireless pairing expires today.'
        : `Wireless pairing expires in ${days} day${days === 1 ? '' : 's'}.`;
      el.keepPairingBtn.hidden = false;
    }

    el.copyIpBtn.disabled = !e.ip;
    el.forgetBtn.hidden = !(e.saved || e.endpoint || e.network?.length) || !!e.wired;
    el.reconnectBtn.disabled = !!(pendingToggle || restarting);
    if (el.connReconnectBtn) el.connReconnectBtn.disabled = el.reconnectBtn.disabled;
    if (el.connCopyIpBtn) el.connCopyIpBtn.disabled = !e.ip;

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
    if (el.homeHealthUptime) el.homeHealthUptime.textContent = `${Math.round(pct * 10) / 10}%`;
    if (el.homeHealthDrops24) el.homeHealthDrops24.textContent = String(s.drops24h || 0);
    if (el.homeHealthLastHeal) {
      el.homeHealthLastHeal.textContent = timeAgo(s.lastHeal);
      el.homeHealthLastHeal.title = Number.isFinite(s.lastHeal) ? new Date(s.lastHeal).toLocaleString() : '';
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
      const tag = l.level === 'agent' ? '<span class="log-tag">agent</span> ' : '';
      return `<li class="log-row" data-level="${esc(l.level)}"><span class="log-dot"></span><time class="log-time">${esc(time)}</time><span class="log-text">${tag}${esc(l.text)}</span></li>`;
    }).join('');
    el.log.scrollTop = el.log.scrollHeight;
  }

  function renderSetup(s) {
    const show = s.setupDone === false && !updateDismissedSetup();
    el.setupCard.hidden = !show;
    if (!show) return;
    const entities = s.entities || [];
    const anyPhone = entities.some((e) => e.kind !== 'emulator');
    const onlinePhone = entities.find((e) => e.online && e.kind !== 'emulator') || null;
    const unauth = entities.some((e) => e.wired?.state === 'unauthorized' || e.status === 'unauthorized');
    const wifiDone = entities.some((e) => netConnected(e));
    const linked = Number(s.mobile?.linked || 0) > 0;
    const mark = (node, done) => { node.dataset.done = String(!!done); };
    mark(el.setupAdb, !!(s.adb && s.adb.found && s.adb.serverOk));
    mark(el.setupUsb, anyPhone);
    mark(el.setupDevice, onlinePhone !== null);
    mark(el.setupWireless, wifiDone);
    mark(el.setupMobile, linked);
    const deviceSpan = el.setupDevice.querySelector('span');
    if (deviceSpan) {
      deviceSpan.textContent = unauth && !onlinePhone
        ? 'Tap Allow on the USB debugging prompt on your phone.'
        : onlinePhone
          ? `${displayName(onlinePhone)} is connected.`
          : 'Enable USB debugging, plug the phone in, and tap Allow when asked.';
    }
    const target = onlinePhone || entities.find((e) => e.kind !== 'emulator' && e.canWireless) || null;
    el.setupWirelessBtn.disabled = !target || wifiDone || !target.canWireless;
    el.setupWirelessBtn.textContent = wifiDone ? 'Wi-Fi is on' : 'Turn on Wi-Fi';
    el.setupWirelessBtn.dataset.entityId = target ? target.id : '';
    el.setupMobileBtn.textContent = linked ? 'Phone app linked' : (s.mobile?.hasApk ? 'Install phone app' : 'Install phone app');
    el.setupMobileBtn.hidden = false;
  }
  let setupDismissedLocal = false;
  function updateDismissedSetup() { return setupDismissedLocal; }

  function renderUpdate(s) {
    const u = s.update || {};
    const d = u.download || {};
    const show = !!u.available && !updateDismissed;
    el.updateBanner.hidden = !show;
    if (!show) return;
    el.updateText.textContent = `ADB Anchor ${u.latest} is available${s.version ? ` (you have ${s.version})` : ''}.`;
    el.updateLink.href = u.url || 'https://github.com/LuqmanAsim/adb-anchor/releases/latest';
    const downloading = d.state === 'downloading';
    const ready = d.state === 'ready';
    el.downloadUpdateBtn.hidden = downloading || ready;
    el.installUpdateBtn.hidden = !ready;
    el.installUpdateBtn.textContent = `Restart & update to v${u.latest || d.version || ''}`;
    el.updateProgress.hidden = !(downloading || ready || d.state === 'error');
    if (downloading) el.updateProgress.textContent = `Downloading… ${d.pct || 0}%`;
    else if (ready) el.updateProgress.textContent = 'Downloaded and verified';
    else if (d.state === 'error') el.updateProgress.textContent = d.error || 'Download failed';
  }

  function render() {
    if (!snap) return;
    renderUpdate(snap);
    renderAdb(snap.adb || {});
    renderSetup(snap);
    renderSidebar(snap);
    renderSettings(snap);
    renderStats(snap.stats);
    const cur = selected();
    renderDetail(cur);
    renderDiagnosis(snap, cur);
    renderMdnsPicks();
    renderMobile(snap);
    renderClipboard(snap);
    renderPhoneNotifs(snap);
    renderRules(snap);
    renderTransfer(snap);
    maybeLoadPhotos(cur);
    renderPhotos();
    renderLog(snap.logs || []);
  }

  async function loadPhotos(e, manual = false) {
    if (!e || photoState.loading) return;
    photoState.loading = true;
    photoState.error = '';
    if (manual) {
      photoState.items = [];
      photoState.loadedAt = 0;
      photoGridKey = '';
    }
    renderPhotos();
    const res = await send('list-photos', { entityId: e.id, limit: 60 });
    photoState.loading = false;
    photoState.deviceId = e.id;
    photoState.loadedAt = Date.now();
    if (res.ok) photoState.items = Array.isArray(res.photos) ? res.photos : [];
    else {
      photoState.items = [];
      photoState.error = res.error || 'Could not load photos.';
    }
    photoGridKey = '';
    renderPhotos();
  }

  function maybeLoadPhotos(e) {
    if (!e || !e.online || e.busy || e.kind === 'emulator' || !snap) return;
    const fresh = photoState.deviceId === e.id && photoState.loadedAt > 0 && Date.now() - photoState.loadedAt < 60000;
    if (fresh || photoState.loading) return;
    if (photoState.deviceId === e.id && photoState.error) return;
    loadPhotos(e);
  }

  function renderPhotos() {
    const e = selected();
    const show = !!e && e.kind !== 'emulator';
    el.photosCard.hidden = !show;
    if (!show) return;
    const online = !!e.online && !e.busy;
    el.photosRefresh.disabled = !online || photoState.loading;
    if (!online) {
      el.photosStatus.textContent = e.busy ? `${e.name} is busy. Try again in a moment.` : 'Connect the phone to see its recent photos.';
    } else if (photoState.loading) {
      el.photosStatus.textContent = 'Loading photos…';
    } else if (photoState.error) {
      el.photosStatus.textContent = photoState.error;
    } else if (photoState.deviceId !== e.id) {
      el.photosStatus.textContent = 'Loading photos…';
    } else if (!photoState.items.length) {
      el.photosStatus.textContent = 'No photos found in Camera or Screenshots.';
    } else {
      const n = photoState.items.length;
      el.photosStatus.textContent = `${n} recent photo${n === 1 ? '' : 's'} — click Save to keep one on this Mac.`;
    }
    const key = `${e.id}|${photoState.items.map((i) => i.path).join('|')}|${photoState.error}|${photoState.loading}|${online}`;
    if (photoGridKey === key) return;
    photoGridKey = key;
    el.photoGrid.textContent = '';
    if (!online || photoState.loading || !photoState.items.length) return;
    for (const item of photoState.items) {
      const fig = document.createElement('figure');
      fig.className = 'photo-item';
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = item.name || 'Phone photo';
      img.src = `/api/photo?entityId=${encodeURIComponent(e.id)}&path=${encodeURIComponent(item.path)}`;
      const cap = document.createElement('figcaption');
      const name = document.createElement('span');
      name.className = 'photo-name';
      name.textContent = item.name || '';
      name.title = item.name || '';
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'btn ghost small photo-save';
      save.textContent = 'Save';
      save.addEventListener('click', async () => {
        save.disabled = true;
        const res = await send('save-photo', { entityId: e.id, path: item.path });
        save.disabled = false;
        if (res.ok) toast(res.message || 'Photo saved.', 'ok');
        else toast(res.error || 'Could not save that photo.', 'error');
      });
      cap.append(name, save);
      fig.append(img, cap);
      el.photoGrid.appendChild(fig);
    }
  }

  el.photosRefresh.addEventListener('click', () => {
    const e = selected();
    if (!e || photoState.loading) return;
    photoState.deviceId = null;
    photoState.error = '';
    loadPhotos(e, true);
  });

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

  async function settingsToggle(key, next, onMsg, offMsg) {
    if (!snap || settingsBusy) return;
    settingsBusy = true;
    renderSettings(snap);
    const res = await send('settings-set', { settings: { [key]: next } });
    settingsBusy = false;
    if (res.ok) {
      snap.settings = { ...(snap.settings || {}), ...(res.settings || {}) };
      toast(next ? onMsg : offMsg, 'ok');
    } else {
      toast(res.error || 'Could not save that setting.', 'error');
    }
    render();
  }

  el.keepPairingSwitch.addEventListener('click', () => {
    if (!snap || settingsBusy) return;
    const next = snap.settings?.keepPairing !== true;
    if (next) {
      send('keep-pairing').then((res) => {
        if (res.ok) {
          snap.settings = { ...(snap.settings || {}), ...(res.settings || { keepPairing: true }) };
          toast(res.message || 'Pairing kept.', 'ok');
        } else {
          settingsToggle('keepPairing', true, 'Pairing will be kept next time the phone connects.', 'Pairing will not be kept.');
          return;
        }
        render();
      });
    } else {
      settingsToggle('keepPairing', false, '', 'Pairing will follow Android’s normal timer.');
    }
  });

  el.autoWirelessSwitch.addEventListener('click', () => {
    const next = snap?.settings?.autoWireless !== true;
    settingsToggle('autoWireless', next, 'Auto Wi-Fi is on. Plugged-in phones will also be set up over Wi-Fi.', 'Auto Wi-Fi is off.');
  });

  el.clipboardSwitch.addEventListener('click', () => {
    const next = snap?.settings?.clipboardSync !== true;
    settingsToggle('clipboardSync', next, 'Clipboard sync is on. Copy on either device to share it.', 'Clipboard sync is off.');
  });

  el.unlockSwitch.addEventListener('click', () => {
    const next = snap?.settings?.allowRemoteUnlock !== true;
    settingsToggle('allowRemoteUnlock', next, 'Unlock from Mac is on. Use “Unlock phone” in the menu bar.', 'Unlock from Mac is off.');
  });

  el.keepPairingBtn.addEventListener('click', async () => {
    el.keepPairingBtn.disabled = true;
    const res = await send('keep-pairing', { entityId: snap?.selectedId });
    el.keepPairingBtn.disabled = false;
    if (res.ok) {
      if (snap && res.settings) snap.settings = { ...(snap.settings || {}), ...res.settings };
      toast(res.message || 'Pairing kept.', 'ok');
      render();
    } else {
      toast(res.error || 'Could not keep pairing.', 'error');
    }
  });

  el.reconnectAllBtn.addEventListener('click', () => act(el.reconnectAllBtn, async () => {
    const res = await send('reconnect-all');
    if (res.ok) toast(res.message || 'Reconnecting all devices…', 'ok');
    else toast(res.error || 'Could not reconnect devices.', 'error');
  }));
  el.connectSavedBtn.addEventListener('click', () => act(el.connectSavedBtn, async () => {
    const res = await send('connect-saved');
    if (res.ok) toast(res.message || 'Connecting saved Wi-Fi devices…', 'ok');
    else toast(res.error || 'Could not connect saved devices.', 'error');
  }));
  el.pauseBtn.addEventListener('click', () => act(el.pauseBtn, async () => {
    const res = await send('watch-pause', { minutes: 30 });
    if (res.ok) toast(res.message || 'Watching paused.', 'ok');
    else toast(res.error || 'Could not pause watching.', 'error');
  }));
  el.resumeBtn.addEventListener('click', () => act(el.resumeBtn, async () => {
    const res = await send('watch-resume');
    if (res.ok) toast(res.message || 'Watching resumed.', 'ok');
    else toast(res.error || 'Could not resume watching.', 'error');
  }));
  el.muteBtn.addEventListener('click', () => act(el.muteBtn, async () => {
    const res = await send('notify-mute', { minutes: 60 });
    if (res.ok) toast('Notifications muted for 1 hour.', 'ok');
    else toast(res.error || 'Could not mute notifications.', 'error');
  }));
  el.renameBtn.addEventListener('click', async () => {
    const e = selected();
    if (!e) return;
    const current = e.nickname || '';
    const next = window.prompt(`Nickname for ${e.name} (leave blank to clear):`, current);
    if (next === null) return;
    const res = await send('device-rename', { entityId: e.id, nickname: next });
    if (res.ok) toast(res.message || 'Nickname saved.', 'ok');
    else toast(res.error || 'Could not rename that device.', 'error');
  });

  el.diagnosticsBtn.addEventListener('click', () => act(el.diagnosticsBtn, async () => {
    const res = await send('diagnostics');
    if (!res.ok) { toast(res.error || 'Could not build diagnostics.', 'error'); return; }
    const text = res.text || JSON.stringify(res.diagnostics || {}, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      toast('Diagnostics copied to the clipboard.', 'ok');
    } catch {
      toast('Diagnostics are ready but the clipboard was blocked.', 'error');
    }
  }));

  el.downloadUpdateBtn.addEventListener('click', () => act(el.downloadUpdateBtn, async () => {
    toast('Downloading update…');
    const res = await send('update-download');
    if (res.ok) toast(res.message || 'Update downloaded.', 'ok');
    else toast(res.error || 'Could not download the update.', 'error');
    render();
  }));

  el.installUpdateBtn.addEventListener('click', () => act(el.installUpdateBtn, async () => {
    const u = snap?.update || {};
    if (!window.confirm(`Restart ADB Anchor and update to v${u.latest || ''}?`)) return;
    const res = await send('update-install');
    if (res.ok) toast(res.message || 'Installing update…', 'ok');
    else toast(res.error || 'Could not install the update.', 'error');
    render();
  }));

  el.setupWirelessBtn.addEventListener('click', () => act(el.setupWirelessBtn, async () => {
    const id = el.setupWirelessBtn.dataset.entityId;
    if (!id) return;
    const res = await send('wireless-on', { entityId: id });
    if (res.ok) toast(res.message || 'Wi-Fi is on.', 'ok');
    else toast(res.error || 'Could not turn on Wi-Fi.', 'error');
  }));
  el.setupMobileBtn.addEventListener('click', openMobileDialog);
  el.setupDismiss.addEventListener('click', () => act(el.setupDismiss, async () => {
    const res = await send('setup-dismiss');
    if (res.ok) {
      setupDismissedLocal = true;
      if (snap) snap.setupDone = true;
      toast('Setup checklist dismissed.', 'ok');
      render();
    } else {
      toast(res.error || 'Could not dismiss setup.', 'error');
    }
  }));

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

  async function sendFileToPhone(file) {
    const e = selected();
    if (!e) { toast('Select a phone first, then send a file.', 'error'); return; }
    if (!e.online || e.busy) {
      toast(e.busy ? `${e.name} is busy. Try again in a moment.` : 'Connect the phone first, then send a file.', 'error');
      return;
    }
    if (sendingFile) return;
    sendingFile = true;
    toast(`Sending ${file.name} to ${e.name}…`);
    try {
      const res = await fetch(`/api/upload-file?name=${encodeURIComponent(file.name)}&entityId=${encodeURIComponent(e.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      const out = await res.json().catch(() => ({ ok: false, error: 'ADB Anchor returned an unexpected response.' }));
      if (out.ok) toast(out.message || `Sent ${file.name}.`, 'ok');
      else toast(out.error || 'Could not send that file.', 'error');
    } catch {
      toast('Could not send the file to ADB Anchor.', 'error');
    } finally {
      sendingFile = false;
      render();
    }
  }

  el.sendFileBtn.addEventListener('click', () => {
    if (el.sendFileBtn.disabled) return;
    el.fileInput.value = '';
    el.fileInput.click();
  });
  el.fileInput.addEventListener('change', () => {
    const file = el.fileInput.files && el.fileInput.files[0];
    if (file) sendFileToPhone(file);
  });

  function renderTransfer(s) {
    const t = s?.fileTransfer;
    const active = t && (t.state === 'uploading' || t.state === 'pushing' || t.state === 'error');
    el.fileTransfer.hidden = !active;
    if (!active) return;
    if (t.state === 'uploading') {
      const pct = Number.isFinite(t.pct) ? Math.max(0, Math.min(100, t.pct)) : 0;
      el.fileTransfer.textContent = `Sending ${t.name || 'file'}… ${pct}%`;
      el.fileTransfer.dataset.state = 'busy';
    } else if (t.state === 'pushing') {
      el.fileTransfer.textContent = `Copying ${t.name || 'file'} onto the phone…`;
      el.fileTransfer.dataset.state = 'busy';
    } else {
      el.fileTransfer.textContent = t.error || 'Could not send that file.';
      el.fileTransfer.dataset.state = 'error';
    }
  }

  const hasFiles = (ev) => Array.from(ev.dataTransfer?.types || []).includes('Files');
  function showDrop(show) {
    const e = selected();
    el.dropOverlay.hidden = !show;
    if (show && e) {
      el.dropTitle.textContent = `Drop the APK to install or a file to send to ${e.name}`;
      el.dropCopy.textContent = e.online
        ? 'APKs install on the phone; other files land in its Downloads folder.'
        : 'Connect the phone first, or pick an online phone from the list.';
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
    if (file) {
      if (/\.apk$/i.test(file.name || '')) installApkFile(file);
      else sendFileToPhone(file);
    }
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

  for (const btn of [el.restartBtn, el.restartBtn2].filter(Boolean)) {
    btn.addEventListener('click', async () => {
      if (restarting) return;
      restarting = true;
      el.restartBtn.disabled = true;
      if (el.restartBtn2) el.restartBtn2.disabled = true;
      try {
        const res = await send('restart-adb');
        if (res.ok) toast(res.message || 'ADB server restarted.', 'ok');
        else toast(res.error || 'Could not restart ADB.', 'error');
      } finally {
        restarting = false;
        el.restartBtn.disabled = false;
        if (el.restartBtn2) el.restartBtn2.disabled = false;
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

    const links = Array.isArray(m.links) ? m.links : [];
    const linked = m.linked || 0;
    el.mobileLinked.innerHTML = linked
      ? `<strong>${linked} ${linked === 1 ? 'phone is' : 'phones are'} linked.</strong> Unlink a phone below, or use “Unlink all phones”.`
      : 'No phones linked yet.';
    el.mobileUnlinkAll.hidden = !linked;
    el.mobileLinks.innerHTML = '';
    for (const item of links) {
      const row = document.createElement('div');
      row.className = 'mv-link';
      const name = document.createElement('span');
      name.className = 'mv-link-name';
      name.textContent = item.name || 'Android phone';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn ghost small';
      btn.textContent = 'Unlink';
      btn.addEventListener('click', () => act(btn, async () => {
        if (!window.confirm(`Unlink ${item.name || 'this phone'} from ADB Anchor?\n\nIt will need the address and a new code to link again.`)) return;
        const res = await send('mobile-unlink-one', { id: item.id });
        if (res.ok) toast(res.message || 'Phone unlinked.', 'ok');
        else toast(res.error || 'Could not unlink that phone.', 'error');
        if (snap) renderMobile(snap);
      }));
      row.append(name, btn);
      el.mobileLinks.append(row);
    }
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

  function openShareDialog() {
    el.shareErr.textContent = '';
    el.shareLinkQr.innerHTML = '';
    el.sharePairQr.innerHTML = '';
    el.shareUrl.textContent = '';
    shareLink = '';
    el.sharePairCard.hidden = true;
    el.shareCopyUrl.disabled = true;
    if (typeof el.shareDialog.showModal === 'function') el.shareDialog.showModal();
    else el.shareDialog.setAttribute('open', '');
    refreshShareDialog();
  }
  function closeShareDialog() {
    if (typeof el.shareDialog.close === 'function') el.shareDialog.close();
    else el.shareDialog.removeAttribute('open');
  }
  async function refreshShareDialog() {
    if (shareBusy) return;
    shareBusy = true;
    el.shareErr.textContent = '';
    el.shareLinkQr.textContent = 'Making a fresh code…';
    try {
      const res = await send('mobile-qr');
      if (!res.ok) {
        el.shareLinkQr.textContent = '';
        el.sharePairCard.hidden = true;
        el.shareErr.textContent = res.error || 'Could not make a QR code right now.';
        return;
      }
      shareLink = res.url || '';
      el.shareLinkQr.innerHTML = res.svg || '';
      el.shareUrl.textContent = shareLink;
      el.shareCopyUrl.disabled = !shareLink;
      if (res.pairing && res.pairing.svg) {
        el.sharePairQr.innerHTML = res.pairing.svg;
        el.sharePairCard.hidden = false;
      } else {
        el.sharePairQr.innerHTML = '';
        el.sharePairCard.hidden = true;
      }
    } catch {
      el.shareLinkQr.textContent = '';
      el.shareErr.textContent = 'ADB Anchor is not reachable. Close and reopen the app to start it again.';
    } finally {
      shareBusy = false;
    }
  }

  el.mobileBtn.addEventListener('click', openMobileDialog);
  el.mobileDone.addEventListener('click', closeMobileDialog);
  el.mobileDialog.addEventListener('click', (ev) => { if (ev.target === el.mobileDialog) closeMobileDialog(); });
  el.mobileDialog.addEventListener('close', () => { mobileInstallError = ''; });
  el.mobileShareBtn.addEventListener('click', openShareDialog);
  el.shareDone.addEventListener('click', closeShareDialog);
  el.shareDialog.addEventListener('click', (ev) => { if (ev.target === el.shareDialog) closeShareDialog(); });
  el.shareDialog.addEventListener('close', () => {
    el.shareLinkQr.innerHTML = '';
    el.sharePairQr.innerHTML = '';
    shareLink = '';
    el.shareErr.textContent = '';
  });

  async function copyValue(text, spoken) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copied ${spoken}`, 'ok');
    } catch {
      toast(`${spoken.charAt(0).toUpperCase() + spoken.slice(1)} is ${text}`, 'ok');
    }
  }

  async function copyClip(clip) {
    try {
      if (clip.kind === 'image') {
        const res = await fetch(`/api/clip/${encodeURIComponent(clip.id)}`);
        if (!res.ok) throw new Error('missing');
        const blob = await res.blob();
        if (window.ClipboardItem && navigator.clipboard.write) {
          await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
          toast('Copied image to the clipboard.', 'ok');
          return;
        }
        throw new Error('unsupported');
      }
      await navigator.clipboard.writeText(clip.text);
      toast('Copied to the clipboard.', 'ok');
    } catch {
      toast(clip.kind === 'image'
        ? 'Could not copy the image to the browser’s clipboard.'
        : 'The browser blocked the clipboard.', 'error');
    }
  }

  function renderClipboard(s) {
    const c = s?.clipboard || {};
    const enabled = c.enabled === true;
    el.clipboardPanel.hidden = !enabled;
    el.clipboardDisabledHint.hidden = enabled;
    if (!enabled) return;
    const history = Array.isArray(c.history) ? c.history : [];
    el.clipboardHint.textContent = history.length
      ? 'Click a clip to copy it. Newest first.'
      : 'Copy text or an image on your Mac or phone and it shows up here.';
    el.clipboardList.textContent = '';
    if (!history.length) {
      const empty = document.createElement('p');
      empty.className = 'clipboard-empty';
      empty.textContent = 'Nothing copied yet.';
      el.clipboardList.appendChild(empty);
      return;
    }
    for (const clip of history) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'clipboard-item' + (clip.kind === 'image' ? ' image' : '');
      if (clip.kind === 'image') {
        const img = document.createElement('img');
        img.className = 'clipboard-thumb';
        img.loading = 'lazy';
        img.alt = 'Clipboard image';
        img.src = `/api/clip/${encodeURIComponent(clip.id)}`;
        item.appendChild(img);
      } else {
        const text = document.createElement('span');
        text.className = 'clipboard-text';
        text.textContent = clip.text;
        item.appendChild(text);
      }
      const meta = document.createElement('span');
      meta.className = 'clipboard-meta';
      meta.textContent = `${clip.source === 'phone' ? 'Phone' : 'Mac'}${clip.kind === 'image' && clip.w ? ` · ${clip.w}×${clip.h}` : ''}`;
      item.appendChild(meta);
      item.addEventListener('click', () => copyClip(clip));
      el.clipboardList.appendChild(item);
    }
  }

  function renderRules(s) {
    const rules = Array.isArray(s?.rules) ? s.rules : [];
    el.rulesPanel.hidden = rules.length === 0;
    if (!rules.length) {
      el.rulesList.textContent = '';
      return;
    }
    el.rulesList.textContent = '';
    for (const rule of rules) {
      const row = document.createElement('div');
      row.className = 'rule-row';
      const main = document.createElement('div');
      main.className = 'rule-main';
      const name = document.createElement('span');
      name.className = 'rule-name';
      name.textContent = rule.name || rule.id;
      const detail = document.createElement('span');
      detail.className = 'rule-detail';
      detail.textContent = `When ${String(rule.when || '').replace(/-/g, ' ')} → ${(Array.isArray(rule.then) ? rule.then : []).join(', ')}`;
      main.append(name, detail);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `switch compact rule-switch${rule.enabled ? ' on' : ''}`;
      btn.setAttribute('role', 'switch');
      btn.setAttribute('aria-checked', rule.enabled ? 'true' : 'false');
      btn.setAttribute('aria-label', `${rule.enabled ? 'Turn off' : 'Turn on'} ${rule.name || rule.id}`);
      btn.title = rule.enabled ? 'On' : 'Off';
      const knob = document.createElement('span');
      knob.className = 'knob';
      btn.appendChild(knob);
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        const next = !(snap?.rules?.find((r) => r.id === rule.id)?.enabled);
        const res = await send('rule-toggle', { id: rule.id, enabled: next });
        btn.disabled = false;
        if (res.ok) {
          if (snap) {
            snap.rules = Array.isArray(res.rules) ? res.rules : snap.rules;
            if (res.settings) snap.settings = { ...(snap.settings || {}), ...res.settings };
          }
          toast(`Rule “${rule.name || rule.id}” is ${next ? 'on' : 'off'}.`, 'ok');
          render();
        } else {
          toast(res.error || 'Could not change that rule.', 'error');
        }
      });
      row.append(main, btn);
      el.rulesList.appendChild(row);
    }
  }

  function phoneNotifCode(n) {
    for (const value of [n?.text, n?.title]) {
      const m = /\b\d{4,8}\b/.exec(typeof value === 'string' ? value : '');
      if (m) return m[0];
    }
    return '';
  }

  function renderPhoneNotifs(s) {
    const list = Array.isArray(s?.mobilePhoneNotifications) ? s.mobilePhoneNotifications : [];
    el.phoneNotifPanel.hidden = list.length === 0;
    el.notifEmpty.hidden = list.length > 0;
    if (!list.length) {
      el.phoneNotifList.textContent = '';
      return;
    }
    const muted = new Set(Array.isArray(s?.settings?.mutedApps) ? s.settings.mutedApps : []);
    el.phoneNotifList.textContent = '';
    for (const n of list) {
      const row = document.createElement('div');
      row.className = 'phone-notif';
      const main = document.createElement('div');
      main.className = 'phone-notif-main';
      const app = document.createElement('span');
      app.className = 'phone-notif-app';
      app.textContent = n.appLabel || n.package || 'App';
      const title = document.createElement('span');
      title.className = 'phone-notif-title';
      title.textContent = n.title || '';
      const body = document.createElement('span');
      body.className = 'phone-notif-text';
      body.textContent = n.text || '';
      main.append(app, title, body);
      const pkg = n.package || '';
      const isMuted = muted.has(pkg);
      const actions = document.createElement('div');
      actions.className = 'phone-notif-actions';
      const code = phoneNotifCode(n);
      if (code) {
        const copyCode = document.createElement('button');
        copyCode.type = 'button';
        copyCode.className = 'btn ghost small';
        copyCode.textContent = 'Copy code';
        copyCode.title = `Copy code ${code}`;
        copyCode.addEventListener('click', () => copyValue(code, 'code'));
        actions.appendChild(copyCode);
      }
      if (n.hasReply) {
        const reply = document.createElement('button');
        reply.type = 'button';
        reply.className = 'btn ghost small';
        reply.textContent = n.replyLabel || 'Reply';
        reply.title = `Reply to ${n.title || n.appLabel || 'this notification'}`;
        reply.addEventListener('click', async () => {
          const text = window.prompt(`Reply to ${n.title || n.appLabel || 'phone'}:`, '');
          if (text == null || !text.trim()) return;
          reply.disabled = true;
          const res = await send('notify-reply', {
            key: n.key,
            index: Number.isFinite(Number(n.replyIndex)) ? Number(n.replyIndex) : 0,
            text: text.trim(),
          });
          reply.disabled = false;
          if (res.ok) toast(res.message || 'Reply sent.', 'ok');
          else toast(res.error || 'Could not send the reply.', 'error');
        });
        actions.appendChild(reply);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn ghost small';
      btn.textContent = isMuted ? 'Unmute' : 'Mute';
      btn.title = isMuted ? `Unmute ${n.appLabel || pkg}` : `Mute ${n.appLabel || pkg}`;
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const cur = Array.isArray(snap?.settings?.mutedApps) ? snap.settings.mutedApps : [];
        const next = cur.includes(pkg) ? cur.filter((p) => p !== pkg) : [...cur, pkg];
        const res = await send('settings-set', { settings: { mutedApps: next } });
        btn.disabled = false;
        if (res.ok) {
          if (snap) snap.settings = { ...(snap.settings || {}), ...(res.settings || {}) };
          toast(isMuted ? `Banners for ${n.appLabel || pkg} are back on.` : `Muted banners for ${n.appLabel || pkg}.`, 'ok');
          render();
        } else {
          toast(res.error || 'Could not change that mute setting.', 'error');
        }
      });
      actions.appendChild(btn);
      row.append(main, actions);
      el.phoneNotifList.appendChild(row);
    }
  }

  el.clipboardClear.addEventListener('click', () => act(el.clipboardClear, async () => {
    const res = await send('clipboard-clear');
    if (res.ok) toast('Clipboard history cleared.', 'ok');
    else toast(res.error || 'Could not clear the clipboard.', 'error');
  }));

  el.mobileAddrCopy.addEventListener('click', () => copyValue(snap?.mobile?.address, snap?.mobile?.address || 'address'));
  el.mobileCodeCopy.addEventListener('click', () => copyValue(snap?.mobile?.code, `code ${snap?.mobile?.code || ''}`));
  el.shareCopyUrl.addEventListener('click', () => copyValue(shareLink, 'link'));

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

  // ───────────── navigation, theme, native bridge, extra controls ─────────────

  const PAGES = ['home', 'connection', 'screen', 'files', 'clipboard', 'notifications', 'controls', 'rules', 'activity', 'settings'];
  const navItems = [...document.querySelectorAll('.nav-item[data-page]')];
  let activePage = '';

  function pageFromHash() {
    const raw = String(window.location.hash || '').replace(/^#\/?/, '').split(/[?&]/)[0].toLowerCase();
    return PAGES.includes(raw) ? raw : 'home';
  }

  function showPage(page) {
    if (!PAGES.includes(page)) page = 'home';
    activePage = page;
    for (const section of document.querySelectorAll('.page[data-page]')) {
      section.hidden = section.dataset.page !== page;
    }
    for (const link of navItems) {
      const on = link.dataset.page === page;
      if (on) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    document.body.dataset.page = page;
  }

  function navigate(page) {
    if (!PAGES.includes(page)) page = 'home';
    if (window.location.hash !== `#${page}`) window.location.hash = page;
    else showPage(page);
  }

  window.addEventListener('hashchange', () => {
    const next = pageFromHash();
    const changed = next !== activePage;
    showPage(next);
    if (changed) {
      const main = document.querySelector('main.main');
      if (main) main.scrollTop = 0;
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (!ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key >= '1' && ev.key <= '9') {
      ev.preventDefault();
      navigate(PAGES[Number(ev.key) - 1]);
    } else if (ev.key === '0') {
      ev.preventDefault();
      navigate('settings');
    } else if (ev.key === ',') {
      ev.preventDefault();
      navigate('settings');
    }
  });

  const THEME_KEY = 'adbanchor-theme';
  let themeChoice = 'system';
  try { themeChoice = localStorage.getItem(THEME_KEY) || 'system'; } catch {}
  if (!['system', 'dark', 'light'].includes(themeChoice)) themeChoice = 'system';

  function resolvedTheme(choice) {
    if (choice === 'dark' || choice === 'light') return choice;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  function applyTheme(choice, persist = true) {
    themeChoice = ['system', 'dark', 'light'].includes(choice) ? choice : 'system';
    const resolved = resolvedTheme(themeChoice);
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
    if (persist) {
      try { localStorage.setItem(THEME_KEY, themeChoice); } catch {}
    }
    if (el.themeSegmented) {
      for (const btn of el.themeSegmented.querySelectorAll('[data-theme-choice]')) {
        btn.setAttribute('aria-pressed', String(btn.dataset.themeChoice === themeChoice));
      }
    }
  }

  if (el.themeSegmented) {
    el.themeSegmented.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-theme-choice]');
      if (!btn) return;
      applyTheme(btn.dataset.themeChoice);
    });
  }
  if (window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const onMediaChange = () => { if (themeChoice === 'system') applyTheme('system', false); };
    if (typeof media.addEventListener === 'function') media.addEventListener('change', onMediaChange);
    else if (typeof media.addListener === 'function') media.addListener(onMediaChange);
  }

  if (el.clipboardSwitchPage) el.clipboardSwitchPage.addEventListener('click', () => el.clipboardSwitch.click());
  if (el.notifySwitchPage) el.notifySwitchPage.addEventListener('click', () => el.notifySwitch.click());
  if (el.connReconnectBtn) el.connReconnectBtn.addEventListener('click', () => el.reconnectBtn.click());
  if (el.connCopyIpBtn) el.connCopyIpBtn.addEventListener('click', () => el.copyIpBtn.click());
  if (el.connPairBtn) el.connPairBtn.addEventListener('click', openPairDialog);

  if (el.ringPhoneBtn) {
    el.ringPhoneBtn.addEventListener('click', () => act(el.ringPhoneBtn, async () => {
      const res = await send('ring-phone', { entityId: snap?.selectedId });
      if (res.ok) toast(res.message || 'Ringing your phone…', 'ok');
      else toast(res.error || 'Could not ring your phone.', 'error');
    }));
  }

  if (el.unlockPhoneBtn) {
    el.unlockPhoneBtn.addEventListener('click', () => act(el.unlockPhoneBtn, async () => {
      const res = await send('unlock-phone');
      if (res.ok) toast(res.message || 'Unlock request sent.', 'ok');
      else toast(res.error || 'Could not unlock your phone.', 'error');
    }));
  }

  if (el.dockSwitch) {
    el.dockSwitch.addEventListener('click', () => {
      const bridge = window.adbAnchor;
      if (!bridge || !bridge.isNative) return;
      bridge.setMenuBarOnly(!(bridge.menuBarOnly === true));
      if (snap) renderSettings(snap);
    });
  }
  window.addEventListener('adbanchor:menubar', () => { if (snap) renderSettings(snap); });

  document.documentElement.classList.toggle('is-native', !!(window.adbAnchor && window.adbAnchor.isNative));
  applyTheme(themeChoice, false);
  showPage(pageFromHash());

  // ───────────── live updates ─────────────

  function accept(data) {
    if (!data || data.app !== 'adb-anchor') return;
    snap = data;
    render();
  }

  fetch('/api/snapshot').then((r) => r.json()).then((d) => { if (!snap) accept(d); }).catch(() => {});

  setInterval(() => { if (snap) renderSettings(snap); }, 30000);

  const es = new EventSource('/api/events');
  es.onmessage = (ev) => {
    try { accept(JSON.parse(ev.data)); } catch { /* ignore malformed frame */ }
  };
})();
