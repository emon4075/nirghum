import { EVENT_TYPES, SAFE_FINISH_SNIPPET } from './state.js';

const el = {
  toggleEnabled: document.getElementById('toggle-enabled'),
  statusBadge: document.getElementById('status-badge'),
  statusDetail: document.getElementById('status-detail'),
  timerCountdown: document.getElementById('timer-countdown'),
  driftBanner: document.getElementById('drift-banner'),
  driftBannerText: document.getElementById('drift-banner-text'),
  btnSwitchDisplay: document.getElementById('btn-switch-display'),
  btnDismissDrift: document.getElementById('btn-dismiss-drift'),
  modeSystem: document.getElementById('mode-system'),
  modeDisplay: document.getElementById('mode-display'),
  modeHint: document.getElementById('mode-hint'),
  scopeAuto: document.getElementById('scope-auto'),
  scopePinned: document.getElementById('scope-pinned'),
  colabCount: document.getElementById('colab-count'),
  btnPinCurrent: document.getElementById('btn-pin-current'),
  colabTabsList: document.getElementById('colab-tabs-list'),
  safetyTimerSelect: document.getElementById('safety-timer-select'),
  customTimerWrap: document.getElementById('custom-timer-wrap'),
  customTimerMinutes: document.getElementById('custom-timer-minutes'),
  btnApplyCustomTimer: document.getElementById('btn-apply-custom-timer'),
  customTimerError: document.getElementById('custom-timer-error'),
  btnToggleSnippet: document.getElementById('btn-toggle-snippet'),
  snippetPreview: document.getElementById('snippet-preview'),
  snippetCode: document.getElementById('snippet-code'),
  btnInsertSafeFinish: document.getElementById('btn-insert-safe-finish'),
  btnCopySafeFinish: document.getElementById('btn-copy-safe-finish'),
  insertStatus: document.getElementById('insert-status'),
  logDetails: document.getElementById('log-details'),
  logCount: document.getElementById('log-count'),
  btnExportLog: document.getElementById('btn-export-log'),
  btnClearLog: document.getElementById('btn-clear-log'),
  auditLogList: document.getElementById('audit-log-list')
};

let currentState = null;
let countdownInterval = null;

function sendMessage(payload) {
  return chrome.runtime.sendMessage(payload);
}

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatLocalTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function renderCountdown() {
  const deadline = currentState?.config?.safetyDeadlineMs;
  if (!currentState?.config?.wakeLockActive || typeof deadline !== 'number') {
    el.timerCountdown.classList.add('hidden');
    return;
  }

  const remaining = deadline - Date.now();
  el.timerCountdown.classList.remove('hidden');
  el.timerCountdown.textContent =
    remaining > 0
      ? `Auto-off in ${formatDuration(remaining)}`
      : 'Safety timer expiring…';
}

function renderStatus(config, colabTabs) {
  el.toggleEnabled.checked = Boolean(config.enabled);
  el.statusBadge.classList.remove('status-active', 'status-idle', 'status-off');

  if (config.wakeLockActive) {
    el.statusBadge.classList.add('status-active');
    el.statusBadge.textContent = 'Active';
    const modeLabel = config.powerMode === 'display' ? 'Display mode' : 'System mode';
    const protectedCount =
      config.scope === 'pinned'
        ? colabTabs.filter((t) => t.pinned).length
        : colabTabs.length;
    el.statusDetail.textContent =
      `Keeping awake (${modeLabel}) · ${protectedCount} Colab tab${protectedCount === 1 ? '' : 's'} protected.`;
  } else if (!config.enabled) {
    el.statusBadge.classList.add('status-off');
    el.statusBadge.textContent = 'Off';
    el.statusDetail.textContent = 'Paused. Turn on to protect open Colab sessions.';
  } else {
    el.statusBadge.classList.add('status-idle');
    el.statusBadge.textContent = 'Idle';
    el.statusDetail.textContent =
      config.scope === 'pinned'
        ? 'Waiting for a pinned Colab tab.'
        : 'Open a Google Colab notebook to start automatically.';
  }

  renderCountdown();
}

function renderDriftBanner(config) {
  if (!config.sleepDriftDetected) {
    el.driftBanner.classList.add('hidden');
    return;
  }

  el.driftBanner.classList.remove('hidden');
  const mins = config.lastDriftDurationMs
    ? Math.round((config.lastDriftDurationMs / 60000) * 10) / 10
    : '>3';
  el.driftBannerText.textContent =
    `OS sleep occurred (${mins}m gap) under System Mode. Switch to Display Mode for Modern Standby laptops.`;
}

function renderModeAndScope(config) {
  const isSystem = config.powerMode === 'system';
  el.modeSystem.classList.toggle('active', isSystem);
  el.modeSystem.setAttribute('aria-pressed', String(isSystem));
  el.modeDisplay.classList.toggle('active', !isSystem);
  el.modeDisplay.setAttribute('aria-pressed', String(!isSystem));

  el.modeHint.textContent = isSystem
    ? 'Screen sleeps normally; CPU and network stay awake.'
    : 'Keeps display dim/awake for laptops that ignore System mode.';

  const isAuto = config.scope === 'auto';
  el.scopeAuto.classList.toggle('active', isAuto);
  el.scopeAuto.setAttribute('aria-pressed', String(isAuto));
  el.scopePinned.classList.toggle('active', !isAuto);
  el.scopePinned.setAttribute('aria-pressed', String(!isAuto));
}

function renderColabTabs(config, colabTabs, activeTab) {
  el.colabCount.textContent = String(colabTabs.length);

  if (activeTab && activeTab.isColab) {
    const isPinned = config.pinnedTabIds.includes(activeTab.id);
    el.btnPinCurrent.classList.remove('hidden');
    el.btnPinCurrent.textContent = isPinned ? 'Unpin current tab' : 'Pin current tab';
  } else {
    el.btnPinCurrent.classList.add('hidden');
  }

  el.colabTabsList.replaceChildren();

  if (colabTabs.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'colab-tab-empty';
    empty.textContent = 'None open right now.';
    el.colabTabsList.appendChild(empty);
    return;
  }

  for (const tab of colabTabs) {
    const li = document.createElement('li');
    li.className = 'colab-tab-item';

    const title = document.createElement('span');
    title.className = 'colab-tab-title';
    title.textContent = tab.title;
    title.title = tab.title;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn btn-xs ${tab.pinned ? 'btn-pinned' : 'btn-outline'}`;
    btn.textContent = tab.pinned ? 'Pinned' : 'Pin';
    btn.addEventListener('click', async () => {
      await sendMessage({
        type: 'TOGGLE_PIN_TAB',
        tabId: tab.id,
        switchToPinned: !tab.pinned && config.scope !== 'pinned'
      });
      await refresh();
    });

    li.appendChild(title);
    li.appendChild(btn);
    el.colabTabsList.appendChild(li);
  }
}

function renderSafetyTimer(config) {
  const mins = config.safetyTimerMinutes;
  if (mins === null) {
    el.safetyTimerSelect.value = 'none';
    el.customTimerWrap.classList.add('hidden');
  } else if (mins === 360 || mins === 720 || mins === 2) {
    el.safetyTimerSelect.value = String(mins);
    el.customTimerWrap.classList.add('hidden');
  } else {
    el.safetyTimerSelect.value = 'custom';
    el.customTimerMinutes.value = String(mins);
    el.customTimerWrap.classList.remove('hidden');
  }
}

function getLogTypeClass(type) {
  if (type === EVENT_TYPES.WAKE_LOCK_ON) return 'type-ON';
  if (type === EVENT_TYPES.SLEEP_DRIFT_DETECTED || type === EVENT_TYPES.SAFETY_TIMER_EXPIRED) {
    return 'type-WARN';
  }
  return 'type-OFF';
}

function renderAuditLog(auditLog) {
  el.logCount.textContent = String(auditLog.length);
  el.auditLogList.replaceChildren();

  if (auditLog.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'colab-tab-empty';
    empty.textContent = 'No events recorded yet.';
    el.auditLogList.appendChild(empty);
    return;
  }

  const recent = [...auditLog].reverse();
  for (const entry of recent) {
    const li = document.createElement('li');
    li.className = 'audit-log-item';

    const typeSpan = document.createElement('span');
    typeSpan.className = `audit-log-type ${getLogTypeClass(entry.type)}`;
    typeSpan.textContent = entry.type;

    const metaSpan = document.createElement('span');
    metaSpan.className = 'audit-log-meta';
    const reason = entry.details?.reason ? ` (${entry.details.reason})` : '';
    metaSpan.textContent = `${formatLocalTime(entry.timestamp)}${reason}`;

    li.appendChild(typeSpan);
    li.appendChild(metaSpan);
    el.auditLogList.appendChild(li);
  }
}

function render(state) {
  currentState = state;
  renderStatus(state.config, state.colabTabs);
  renderDriftBanner(state.config);
  renderModeAndScope(state.config);
  renderColabTabs(state.config, state.colabTabs, state.activeTab);
  renderSafetyTimer(state.config);
  renderAuditLog(state.auditLog);
}

async function refresh() {
  const response = await sendMessage({ type: 'GET_STATE' });
  if (response?.ok) {
    render(response);
  }
}

// --- Event Listeners ---

el.toggleEnabled.addEventListener('change', async () => {
  await sendMessage({ type: 'SET_ENABLED', enabled: el.toggleEnabled.checked });
  await refresh();
});

el.modeSystem.addEventListener('click', async () => {
  await sendMessage({ type: 'SET_POWER_MODE', powerMode: 'system' });
  await refresh();
});

el.modeDisplay.addEventListener('click', async () => {
  await sendMessage({ type: 'SET_POWER_MODE', powerMode: 'display' });
  await refresh();
});

el.btnSwitchDisplay.addEventListener('click', async () => {
  await sendMessage({ type: 'SET_POWER_MODE', powerMode: 'display' });
  await refresh();
});

el.btnDismissDrift.addEventListener('click', async () => {
  await sendMessage({ type: 'DISMISS_DRIFT_WARNING' });
  await refresh();
});

el.scopeAuto.addEventListener('click', async () => {
  await sendMessage({ type: 'SET_SCOPE', scope: 'auto' });
  await refresh();
});

el.scopePinned.addEventListener('click', async () => {
  await sendMessage({ type: 'SET_SCOPE', scope: 'pinned' });
  await refresh();
});

el.btnPinCurrent.addEventListener('click', async () => {
  if (!currentState?.activeTab?.isColab) return;
  const tabId = currentState.activeTab.id;
  const isPinned = currentState.config.pinnedTabIds.includes(tabId);
  await sendMessage({
    type: 'TOGGLE_PIN_TAB',
    tabId,
    switchToPinned: !isPinned
  });
  await refresh();
});

el.safetyTimerSelect.addEventListener('change', async () => {
  const value = el.safetyTimerSelect.value;
  el.customTimerError.classList.add('hidden');
  if (value === 'custom') {
    el.customTimerWrap.classList.remove('hidden');
    return;
  }
  el.customTimerWrap.classList.add('hidden');
  const minutes = value === 'none' ? null : Number(value);
  await sendMessage({ type: 'SET_SAFETY_TIMER', minutes });
  await refresh();
});

el.btnApplyCustomTimer.addEventListener('click', async () => {
  const parsed = Number.parseInt(el.customTimerMinutes.value, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 1440) {
    el.customTimerError.textContent = 'Enter a whole number between 1 and 1440 minutes.';
    el.customTimerError.classList.remove('hidden');
    el.customTimerMinutes.focus();
    return;
  }
  el.customTimerError.classList.add('hidden');
  await sendMessage({ type: 'SET_SAFETY_TIMER', minutes: parsed });
  await refresh();
});

el.btnToggleSnippet.addEventListener('click', () => {
  const isHidden = el.snippetPreview.classList.toggle('hidden');
  el.btnToggleSnippet.textContent = isHidden ? 'Preview' : 'Hide';
  el.btnToggleSnippet.setAttribute('aria-expanded', String(!isHidden));
  if (!isHidden && el.logDetails.open) {
    el.logDetails.open = false;
  }
});

el.logDetails.addEventListener('toggle', () => {
  if (el.logDetails.open && !el.snippetPreview.classList.contains('hidden')) {
    el.snippetPreview.classList.add('hidden');
    el.btnToggleSnippet.textContent = 'Preview';
    el.btnToggleSnippet.setAttribute('aria-expanded', 'false');
  }
});

function showInsertStatus(message) {
  el.insertStatus.textContent = message;
  el.insertStatus.classList.remove('hidden');
}

/**
 * Executed in the active Colab tab via chrome.scripting.executeScript.
 * Appends (or reuses an empty trailing) code cell and inserts the Safe-Finish snippet.
 */
async function insertSafeFinishCellInColab(snippet) {
  function queryAllDeep(root, selector, results = []) {
    results.push(...root.querySelectorAll(selector));
    for (const node of root.querySelectorAll('*')) {
      if (node.shadowRoot) {
        queryAllDeep(node.shadowRoot, selector, results);
      }
    }
    return results;
  }

  function queryDeep(root, selector) {
    const direct = root.querySelector(selector);
    if (direct) return direct;
    for (const node of root.querySelectorAll('*')) {
      if (node.shadowRoot) {
        const found = queryDeep(node.shadowRoot, selector);
        if (found) return found;
      }
    }
    return null;
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const cells = queryAllDeep(document, 'div.cell');
  const lastCell = cells.length > 0 ? cells[cells.length - 1] : null;

  let reuseEmptyLastCell = false;
  if (lastCell && lastCell.classList.contains('code')) {
    const linesText = (lastCell.querySelector('.view-lines')?.textContent || '').replace(/\u00a0/g, ' ').trim();
    if (linesText.length === 0) {
      reuseEmptyLastCell = true;
    }
  }

  if (reuseEmptyLastCell && lastCell) {
    lastCell.scrollIntoView({ block: 'end' });
    const existingInput = queryDeep(lastCell, 'textarea.inputarea');
    if (existingInput) {
      existingInput.focus();
      await sleep(80);
    }
  } else {
    if (lastCell) {
      lastCell.scrollIntoView({ block: 'end' });
      lastCell.click();
      await sleep(80);
    }

    const addCodeBtn =
      queryDeep(document, '#toolbar-add-code') ||
      queryDeep(document, 'button[aria-label="Add code cell"]') ||
      queryDeep(document, '[command="add-code-cell"]');

    if (!addCodeBtn) {
      return { ok: false, reason: 'add_button_not_found' };
    }

    addCodeBtn.click();
    await sleep(220);
  }

  const updatedCells = queryAllDeep(document, 'div.cell.code');
  const targetCell = updatedCells.length > 0 ? updatedCells[updatedCells.length - 1] : null;
  const activeEl = document.activeElement;
  const textarea =
    (activeEl && activeEl.tagName === 'TEXTAREA' && activeEl.classList.contains('inputarea') ? activeEl : null) ||
    (targetCell ? queryDeep(targetCell, 'textarea.inputarea') : null);

  if (!textarea) {
    return { ok: false, reason: 'editor_not_found' };
  }

  textarea.focus();
  await sleep(60);

  const inserted = document.execCommand('insertText', false, snippet);
  await sleep(60);

  const editorText = (targetCell?.querySelector('.view-lines')?.textContent || '').replace(/\u00a0/g, ' ');
  if (inserted && editorText.includes('runtime.unassign')) {
    return { ok: true };
  }

  // Fallback: synthetic paste event for Monaco editor
  try {
    const dt = new DataTransfer();
    dt.setData('text/plain', snippet);
    textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    await sleep(60);
    const afterPaste = (targetCell?.querySelector('.view-lines')?.textContent || '').replace(/\u00a0/g, ' ');
    if (afterPaste.includes('runtime.unassign')) {
      return { ok: true };
    }
  } catch {
    // Ignore DataTransfer/ClipboardEvent restriction if any
  }

  return { ok: false, reason: 'insert_failed' };
}

el.btnInsertSafeFinish.addEventListener('click', async () => {
  if (!currentState?.activeTab?.isColab) {
    showInsertStatus('Switch to an open Google Colab tab first.');
    return;
  }

  const originalText = el.btnInsertSafeFinish.textContent;
  el.btnInsertSafeFinish.disabled = true;

  try {
    const granted = await chrome.permissions.request({
      permissions: ['scripting'],
      origins: ['https://colab.research.google.com/*']
    });

    if (!granted) {
      showInsertStatus('Permission declined. Use "Copy" instead.');
      return;
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId: currentState.activeTab.id },
      func: insertSafeFinishCellInColab,
      args: [SAFE_FINISH_SNIPPET]
    });

    const outcome = results?.[0]?.result;
    if (outcome?.ok) {
      el.btnInsertSafeFinish.textContent = 'Inserted!';
      showInsertStatus('Safe-Finish cell added at the end of your notebook.');
      setTimeout(() => {
        el.btnInsertSafeFinish.textContent = originalText;
      }, 1800);
    } else {
      await navigator.clipboard.writeText(SAFE_FINISH_SNIPPET).catch(() => {});
      showInsertStatus(`Could not focus Colab editor (${outcome?.reason || 'unknown'}); copied to clipboard.`);
    }
  } catch (err) {
    await navigator.clipboard.writeText(SAFE_FINISH_SNIPPET).catch(() => {});
    showInsertStatus(`Could not insert (${err?.message || 'access denied'}); copied to clipboard.`);
  } finally {
    el.btnInsertSafeFinish.disabled = false;
  }
});

el.btnCopySafeFinish.addEventListener('click', async () => {
  const originalText = el.btnCopySafeFinish.textContent;
  try {
    await navigator.clipboard.writeText(SAFE_FINISH_SNIPPET);
    el.btnCopySafeFinish.textContent = 'Copied!';
    setTimeout(() => {
      el.btnCopySafeFinish.textContent = originalText;
    }, 1500);
  } catch {
    el.btnCopySafeFinish.textContent = 'Copy failed';
    setTimeout(() => {
      el.btnCopySafeFinish.textContent = originalText;
    }, 1500);
  }
});

el.btnExportLog.addEventListener('click', () => {
  const payload = {
    extension: 'Nirghum',
    version: chrome.runtime.getManifest().version,
    exportedAt: new Date().toISOString(),
    config: {
      enabled: currentState?.config?.enabled ?? true,
      powerMode: currentState?.config?.powerMode ?? 'system',
      scope: currentState?.config?.scope ?? 'auto',
      safetyTimerMinutes: currentState?.config?.safetyTimerMinutes ?? null,
      sleepDriftDetected: currentState?.config?.sleepDriftDetected ?? false
    },
    events: currentState?.auditLog ?? []
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `nirghum-audit-log-${dateStamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

el.btnClearLog.addEventListener('click', async () => {
  await sendMessage({ type: 'CLEAR_AUDIT_LOG' });
  await refresh();
});

// Initialize popup
el.snippetCode.textContent = SAFE_FINISH_SNIPPET;
refresh();
countdownInterval = setInterval(renderCountdown, 1000);
window.addEventListener('unload', () => {
  if (countdownInterval) {
    clearInterval(countdownInterval);
  }
});
