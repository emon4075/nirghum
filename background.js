import {
  DEFAULT_CONFIG,
  EVENT_TYPES,
  appendAuditLog,
  computeNextState,
  createAuditEvent,
  evaluateHeartbeat,
  isColabUrl,
  normalizeConfig,
  togglePinTab,
  updateSafetyTimer
} from './state.js';

const STORAGE_KEYS = Object.freeze({
  CONFIG: 'nirghumConfig',
  AUDIT_LOG: 'nirghumAuditLog',
  KNOWN_COLAB_TABS: 'nirghumKnownColabTabIds'
});

const ALARMS = Object.freeze({
  HEARTBEAT: 'nirghum-heartbeat',
  SAFETY_SHUTOFF: 'nirghum-safety-shutoff'
});

// Serialize all state mutations to prevent race conditions across rapid tab/alarm events.
let operationQueue = Promise.resolve();

function enqueue(task) {
  const run = operationQueue.then(task, task);
  operationQueue = run.catch(() => {});
  return run;
}

async function readStorage() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.CONFIG,
    STORAGE_KEYS.AUDIT_LOG,
    STORAGE_KEYS.KNOWN_COLAB_TABS
  ]);

  return {
    config: normalizeConfig(data[STORAGE_KEYS.CONFIG] || DEFAULT_CONFIG),
    auditLog: Array.isArray(data[STORAGE_KEYS.AUDIT_LOG]) ? data[STORAGE_KEYS.AUDIT_LOG] : [],
    knownColabTabIds: Array.isArray(data[STORAGE_KEYS.KNOWN_COLAB_TABS])
      ? data[STORAGE_KEYS.KNOWN_COLAB_TABS]
      : []
  };
}

async function syncAlarms(wakeLockActive, safetyDeadlineMs) {
  if (!wakeLockActive) {
    await chrome.alarms.clear(ALARMS.HEARTBEAT);
    await chrome.alarms.clear(ALARMS.SAFETY_SHUTOFF);
    return;
  }

  const existingHeartbeat = await chrome.alarms.get(ALARMS.HEARTBEAT);
  if (!existingHeartbeat) {
    chrome.alarms.create(ALARMS.HEARTBEAT, { periodInMinutes: 1 });
  }

  if (typeof safetyDeadlineMs === 'number' && Number.isFinite(safetyDeadlineMs)) {
    const existingSafety = await chrome.alarms.get(ALARMS.SAFETY_SHUTOFF);
    if (!existingSafety || Math.abs(existingSafety.scheduledTime - safetyDeadlineMs) > 1000) {
      chrome.alarms.create(ALARMS.SAFETY_SHUTOFF, { when: safetyDeadlineMs });
    }
  } else {
    await chrome.alarms.clear(ALARMS.SAFETY_SHUTOFF);
  }
}

async function applySideEffects(result) {
  // 1. OS Wake Lock
  if (result.wakeLockActive && result.powerMode) {
    chrome.power.requestKeepAwake(result.powerMode);
  } else {
    chrome.power.releaseKeepAwake();
  }

  // 2. Tab autoDiscardable protection
  for (const tabId of result.tabsToProtect) {
    try {
      await chrome.tabs.update(tabId, { autoDiscardable: false });
    } catch {
      // Tab may have closed mid-sync; next tab event will reconcile.
    }
  }

  for (const tabId of result.tabsToUnprotect) {
    try {
      await chrome.tabs.update(tabId, { autoDiscardable: true });
    } catch {
      // Tab may have closed mid-sync.
    }
  }

  // 3. Toolbar Badge
  await chrome.action.setBadgeText({ text: result.badge.text });
  await chrome.action.setBadgeBackgroundColor({ color: result.badge.color });

  // 4. Alarms
  await syncAlarms(result.wakeLockActive, result.nextConfig.safetyDeadlineMs);
}

async function syncWithTabs(mutator = null, extraEvents = []) {
  const now = Date.now();
  const { config: storedConfig, auditLog, knownColabTabIds } = await readStorage();
  const config = mutator ? mutator(storedConfig, now) : storedConfig;

  const tabs = await chrome.tabs.query({});
  const result = computeNextState(config, tabs, now);
  const nextKnownColabTabIds = result.colabTabs.map((t) => t.id);

  const combinedEvents = [...extraEvents, ...result.events];
  const nextAuditLog =
    combinedEvents.length > 0 ? appendAuditLog(auditLog, combinedEvents) : auditLog;

  await chrome.storage.local.set({
    [STORAGE_KEYS.CONFIG]: result.nextConfig,
    [STORAGE_KEYS.AUDIT_LOG]: nextAuditLog,
    [STORAGE_KEYS.KNOWN_COLAB_TABS]: nextKnownColabTabIds
  });

  await applySideEffects(result);

  return {
    config: result.nextConfig,
    auditLog: nextAuditLog,
    colabTabs: result.colabTabs,
    protectedTabs: result.protectedTabs,
    knownColabTabIds
  };
}

// --- Lifecycle Listeners ---

chrome.runtime.onInstalled.addListener(() => {
  enqueue(() => syncWithTabs());
});

chrome.runtime.onStartup.addListener(() => {
  enqueue(() => syncWithTabs());
});

// --- Tab Listeners ---

chrome.tabs.onCreated.addListener((tab) => {
  if (isColabUrl(tab.url || tab.pendingUrl)) {
    enqueue(() => syncWithTabs());
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const urlIsColab = isColabUrl(tab?.url || tab?.pendingUrl || changeInfo.url);
  if (!urlIsColab && changeInfo.autoDiscardable === undefined && changeInfo.url === undefined) {
    return;
  }

  enqueue(async () => {
    const now = Date.now();
    const { config, knownColabTabIds } = await readStorage();
    const extraEvents = [];

    // Log reload only when an already-known Colab tab begins loading without a URL navigation change.
    const isTrackedColab = knownColabTabIds.includes(tabId) && isColabUrl(tab?.url);
    if (isTrackedColab && changeInfo.status === 'loading' && !changeInfo.url && config.wakeLockActive) {
      const isProtected =
        config.scope === 'auto' || config.pinnedTabIds.includes(tabId);
      if (isProtected) {
        extraEvents.push(createAuditEvent(EVENT_TYPES.TAB_RELOADED, now, { tabId }));
      }
    }

    await syncWithTabs(null, extraEvents);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  enqueue(async () => {
    const now = Date.now();
    const { config, knownColabTabIds } = await readStorage();
    const wasKnownColab = knownColabTabIds.includes(tabId);
    const extraEvents = [];

    if (wasKnownColab && config.wakeLockActive) {
      const wasProtected =
        config.scope === 'auto' || config.pinnedTabIds.includes(tabId);
      if (wasProtected) {
        extraEvents.push(createAuditEvent(EVENT_TYPES.TAB_CLOSED, now, { tabId }));
      }
    }

    await syncWithTabs(null, extraEvents);
  });
});

chrome.tabs.onReplaced.addListener(() => {
  enqueue(() => syncWithTabs());
});

// --- Alarm Listener ---

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARMS.HEARTBEAT) {
    enqueue(async () => {
      const now = Date.now();
      const { config } = await readStorage();
      const heartbeat = evaluateHeartbeat(config, now);
      const extraEvents = heartbeat.event ? [heartbeat.event] : [];

      await syncWithTabs(() => heartbeat.nextConfig, extraEvents);
    });
    return;
  }

  if (alarm.name === ALARMS.SAFETY_SHUTOFF) {
    enqueue(() => syncWithTabs());
  }
});

// --- Popup RPC Message Handler ---

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  const handle = async () => {
    switch (message.type) {
      case 'GET_STATE': {
        const snapshot = await enqueue(() => syncWithTabs());
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        return {
          ok: true,
          config: snapshot.config,
          auditLog: snapshot.auditLog,
          colabTabs: snapshot.colabTabs.map((t) => ({
            id: t.id,
            title: t.title || 'Google Colab',
            autoDiscardable: t.autoDiscardable !== false,
            pinned: snapshot.config.pinnedTabIds.includes(t.id),
            isActive: activeTab ? activeTab.id === t.id : false
          })),
          activeTab: activeTab
            ? {
                id: activeTab.id,
                isColab: isColabUrl(activeTab.url || activeTab.pendingUrl),
                title: activeTab.title || 'Current Tab'
              }
            : null
        };
      }

      case 'SET_ENABLED': {
        const enabled = Boolean(message.enabled);
        const snapshot = await enqueue(() =>
          syncWithTabs((cfg) => ({ ...cfg, enabled }))
        );
        return { ok: true, config: snapshot.config, auditLog: snapshot.auditLog };
      }

      case 'SET_POWER_MODE': {
        const powerMode = message.powerMode === 'display' ? 'display' : 'system';
        const snapshot = await enqueue(() =>
          syncWithTabs((cfg) => ({
            ...cfg,
            powerMode,
            sleepDriftDetected: powerMode === 'display' ? false : cfg.sleepDriftDetected
          }))
        );
        return { ok: true, config: snapshot.config, auditLog: snapshot.auditLog };
      }

      case 'SET_SCOPE': {
        const scope = message.scope === 'pinned' ? 'pinned' : 'auto';
        const snapshot = await enqueue(() =>
          syncWithTabs((cfg) => ({ ...cfg, scope }))
        );
        return { ok: true, config: snapshot.config, auditLog: snapshot.auditLog };
      }

      case 'TOGGLE_PIN_TAB': {
        const tabId = Number(message.tabId);
        const switchToPinned = Boolean(message.switchToPinned);
        const snapshot = await enqueue(() =>
          syncWithTabs((cfg) => {
            const updated = togglePinTab(cfg, tabId);
            return switchToPinned ? { ...updated, scope: 'pinned' } : updated;
          })
        );
        return { ok: true, config: snapshot.config, auditLog: snapshot.auditLog };
      }

      case 'SET_SAFETY_TIMER': {
        const minutes = message.minutes === null ? null : Number(message.minutes);
        const snapshot = await enqueue(() =>
          syncWithTabs((cfg, now) => updateSafetyTimer(cfg, minutes, now))
        );
        return { ok: true, config: snapshot.config, auditLog: snapshot.auditLog };
      }

      case 'DISMISS_DRIFT_WARNING': {
        const snapshot = await enqueue(() =>
          syncWithTabs((cfg) => ({ ...cfg, sleepDriftDetected: false }))
        );
        return { ok: true, config: snapshot.config };
      }

      case 'CLEAR_AUDIT_LOG': {
        await enqueue(async () => {
          await chrome.storage.local.set({ [STORAGE_KEYS.AUDIT_LOG]: [] });
        });
        return { ok: true, auditLog: [] };
      }

      default:
        return { ok: false, error: `Unknown message type: ${message.type}` };
    }
  };

  handle()
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));

  return true; // Keep message channel open for async response.
});
