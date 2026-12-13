/**
 * Pure state-transition and decision-making logic for Nirghum.
 * Zero Chrome API calls or side effects so every transition is unit-testable.
 */

export const COLAB_ORIGIN = 'https://colab.research.google.com';
export const SLEEP_DRIFT_THRESHOLD_MS = 3 * 60 * 1000; // 3 minutes
export const MAX_AUDIT_LOG_ENTRIES = 100;

export const BADGE_ACTIVE = Object.freeze({ text: 'ON', color: '#16a34a' });
export const BADGE_DISABLED = Object.freeze({ text: 'OFF', color: '#64748b' });
export const BADGE_IDLE = Object.freeze({ text: '', color: '#64748b' });

export const EVENT_TYPES = Object.freeze({
  WAKE_LOCK_ON: 'WAKE_LOCK_ON',
  WAKE_LOCK_OFF: 'WAKE_LOCK_OFF',
  SAFETY_TIMER_EXPIRED: 'SAFETY_TIMER_EXPIRED',
  SLEEP_DRIFT_DETECTED: 'SLEEP_DRIFT_DETECTED',
  TAB_RELOADED: 'TAB_RELOADED',
  TAB_CLOSED: 'TAB_CLOSED'
});

export const SAFE_FINISH_SNIPPET = [
  'from google.colab import drive, runtime',
  '',
  'drive.flush_and_unmount()  # Remove this line if you didn\'t mount Google Drive',
  'runtime.unassign()         # Releases the GPU immediately'
].join('\n');

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  powerMode: 'system', // 'system' | 'display'
  scope: 'auto', // 'auto' | 'pinned'
  pinnedTabIds: [],
  safetyTimerMinutes: 360, // 6 hours default; null = No Limit
  safetyDeadlineMs: null,
  lastHeartbeatMs: null,
  sleepDriftDetected: false,
  lastSleepDriftMs: null,
  lastDriftDurationMs: null,
  wakeLockActive: false,
  activePowerMode: null
});

/**
 * Checks whether a URL belongs to Google Colab (https://colab.research.google.com/*).
 * @param {string | undefined | null} rawUrl
 * @returns {boolean}
 */
export function isColabUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname === 'colab.research.google.com';
  } catch {
    return false;
  }
}

/**
 * Normalizes persisted extension config against defaults.
 * @param {Partial<typeof DEFAULT_CONFIG> | undefined | null} raw
 */
export function normalizeConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const powerMode = src.powerMode === 'display' ? 'display' : 'system';
  const scope = src.scope === 'pinned' ? 'pinned' : 'auto';
  const pinnedTabIds = Array.isArray(src.pinnedTabIds)
    ? [...new Set(src.pinnedTabIds.filter((id) => Number.isInteger(id) && id >= 0))]
    : [];

  let safetyTimerMinutes = DEFAULT_CONFIG.safetyTimerMinutes;
  if (src.safetyTimerMinutes === null || src.safetyTimerMinutes === 0) {
    safetyTimerMinutes = null;
  } else if (typeof src.safetyTimerMinutes === 'number' && Number.isFinite(src.safetyTimerMinutes) && src.safetyTimerMinutes > 0) {
    safetyTimerMinutes = src.safetyTimerMinutes;
  }

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_CONFIG.enabled,
    powerMode,
    scope,
    pinnedTabIds,
    safetyTimerMinutes,
    safetyDeadlineMs: typeof src.safetyDeadlineMs === 'number' && Number.isFinite(src.safetyDeadlineMs)
      ? src.safetyDeadlineMs
      : null,
    lastHeartbeatMs: typeof src.lastHeartbeatMs === 'number' && Number.isFinite(src.lastHeartbeatMs)
      ? src.lastHeartbeatMs
      : null,
    sleepDriftDetected: Boolean(src.sleepDriftDetected),
    lastSleepDriftMs: typeof src.lastSleepDriftMs === 'number' && Number.isFinite(src.lastSleepDriftMs)
      ? src.lastSleepDriftMs
      : null,
    lastDriftDurationMs: typeof src.lastDriftDurationMs === 'number' && Number.isFinite(src.lastDriftDurationMs)
      ? src.lastDriftDurationMs
      : null,
    wakeLockActive: Boolean(src.wakeLockActive),
    activePowerMode: src.activePowerMode === 'system' || src.activePowerMode === 'display'
      ? src.activePowerMode
      : null
  };
}

/**
 * Creates a standardized audit log entry.
 * Never stores notebook URLs, titles, or user-identifying data.
 * @param {string} type
 * @param {number} timestamp
 * @param {Record<string, unknown>} [details]
 */
export function createAuditEvent(type, timestamp, details = {}) {
  return {
    timestamp,
    isoTime: new Date(timestamp).toISOString(),
    type,
    details
  };
}

/**
 * Appends one or more entries to a bounded ring-buffer audit log.
 * @param {Array<object>} existingLog
 * @param {object | Array<object>} newEntries
 * @param {number} [maxEntries]
 */
export function appendAuditLog(existingLog, newEntries, maxEntries = MAX_AUDIT_LOG_ENTRIES) {
  const base = Array.isArray(existingLog) ? existingLog : [];
  const additions = Array.isArray(newEntries) ? newEntries : [newEntries];
  if (additions.length === 0) {
    return base.slice(-maxEntries);
  }
  const combined = base.concat(additions.filter(Boolean));
  if (combined.length <= maxEntries) {
    return combined;
  }
  return combined.slice(combined.length - maxEntries);
}

/**
 * Toggles a tab ID in the pinned list (immutable).
 * @param {object} rawConfig
 * @param {number} tabId
 */
export function togglePinTab(rawConfig, tabId) {
  const config = normalizeConfig(rawConfig);
  if (!Number.isInteger(tabId) || tabId < 0) {
    return config;
  }
  const exists = config.pinnedTabIds.includes(tabId);
  const pinnedTabIds = exists
    ? config.pinnedTabIds.filter((id) => id !== tabId)
    : [...config.pinnedTabIds, tabId];

  return {
    ...config,
    pinnedTabIds
  };
}

/**
 * Updates the safety timer configuration and recalculates deadline if currently active.
 * @param {object} rawConfig
 * @param {number | null} minutes
 * @param {number} [now]
 */
export function updateSafetyTimer(rawConfig, minutes, now = Date.now()) {
  const config = normalizeConfig(rawConfig);
  const normalizedMinutes =
    minutes === null || minutes === 0
      ? null
      : (typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0 ? minutes : config.safetyTimerMinutes);

  const safetyDeadlineMs =
    config.wakeLockActive && normalizedMinutes !== null
      ? now + normalizedMinutes * 60 * 1000
      : null;

  return {
    ...config,
    safetyTimerMinutes: normalizedMinutes,
    safetyDeadlineMs
  };
}

/**
 * Computes the next extension state from current config, open tabs, and current time.
 *
 * @param {object} rawConfig
 * @param {Array<{ id?: number, url?: string, pendingUrl?: string, autoDiscardable?: boolean }>} tabs
 * @param {number} [now]
 */
export function computeNextState(rawConfig, tabs = [], now = Date.now()) {
  const prev = normalizeConfig(rawConfig);
  const validTabs = Array.isArray(tabs) ? tabs : [];
  const events = [];

  const colabTabs = validTabs.filter(
    (tab) => tab && Number.isInteger(tab.id) && isColabUrl(tab.url || tab.pendingUrl)
  );
  const colabTabIdSet = new Set(colabTabs.map((t) => t.id));

  // Prune pinned tab IDs that are no longer open Colab tabs.
  const prunedPinnedTabIds = prev.pinnedTabIds.filter((id) => colabTabIdSet.has(id));
  const pinnedSet = new Set(prunedPinnedTabIds);

  const candidateProtectedTabs =
    prev.scope === 'pinned'
      ? colabTabs.filter((tab) => pinnedSet.has(tab.id))
      : colabTabs;

  let enabled = prev.enabled;
  let safetyDeadlineMs = prev.safetyDeadlineMs;
  let safetyTimerExpired = false;

  // Check if safety shutoff timer has expired.
  if (enabled && safetyDeadlineMs !== null && now >= safetyDeadlineMs) {
    safetyTimerExpired = true;
    enabled = false;
    safetyDeadlineMs = null;
    events.push(
      createAuditEvent(EVENT_TYPES.SAFETY_TIMER_EXPIRED, now, {
        configuredMinutes: prev.safetyTimerMinutes
      })
    );
  }

  const wakeLockActive = enabled && candidateProtectedTabs.length > 0;
  const protectedTabs = wakeLockActive ? candidateProtectedTabs : [];
  const protectedIdSet = new Set(protectedTabs.map((t) => t.id));

  const tabsToProtect = protectedTabs
    .filter((tab) => tab.autoDiscardable !== false)
    .map((tab) => tab.id);

  const tabsToUnprotect = colabTabs
    .filter((tab) => !protectedIdSet.has(tab.id) && tab.autoDiscardable === false)
    .map((tab) => tab.id);

  let lastHeartbeatMs = prev.lastHeartbeatMs;
  let activePowerMode = null;

  if (wakeLockActive) {
    activePowerMode = prev.powerMode;

    if (!prev.wakeLockActive) {
      // Transition: inactive -> active
      safetyDeadlineMs =
        prev.safetyTimerMinutes !== null
          ? now + prev.safetyTimerMinutes * 60 * 1000
          : null;
      lastHeartbeatMs = now;
      events.push(
        createAuditEvent(EVENT_TYPES.WAKE_LOCK_ON, now, {
          mode: prev.powerMode,
          scope: prev.scope,
          protectedTabCount: protectedTabs.length
        })
      );
    } else if (prev.safetyTimerMinutes !== null && safetyDeadlineMs === null) {
      safetyDeadlineMs = now + prev.safetyTimerMinutes * 60 * 1000;
    } else if (prev.safetyTimerMinutes === null) {
      safetyDeadlineMs = null;
    }
  } else {
    safetyDeadlineMs = null;
    lastHeartbeatMs = null;

    if (prev.wakeLockActive) {
      let reason = 'no_colab_tabs';
      if (safetyTimerExpired) {
        reason = 'safety_timer';
      } else if (!enabled) {
        reason = 'manual_off';
      } else if (prev.scope === 'pinned') {
        reason = 'no_pinned_tabs';
      }
      events.push(
        createAuditEvent(EVENT_TYPES.WAKE_LOCK_OFF, now, { reason })
      );
    }
  }

  let badge = BADGE_IDLE;
  if (wakeLockActive) {
    badge = BADGE_ACTIVE;
  } else if (!enabled) {
    badge = BADGE_DISABLED;
  }

  const nextConfig = {
    ...prev,
    enabled,
    pinnedTabIds: prunedPinnedTabIds,
    safetyDeadlineMs,
    lastHeartbeatMs,
    wakeLockActive,
    activePowerMode
  };

  return {
    nextConfig,
    wakeLockActive,
    powerMode: activePowerMode,
    colabTabs,
    protectedTabs,
    tabsToProtect,
    tabsToUnprotect,
    badge,
    safetyTimerExpired,
    events
  };
}

/**
 * Evaluates a 1-minute sleep-drift heartbeat alarm tick.
 * If more than 3 minutes elapsed since lastHeartbeatMs, logs SLEEP_DRIFT_DETECTED.
 *
 * @param {object} rawConfig
 * @param {number} [now]
 */
export function evaluateHeartbeat(rawConfig, now = Date.now()) {
  const config = normalizeConfig(rawConfig);

  if (!config.wakeLockActive) {
    return {
      nextConfig: config,
      driftDetected: false,
      elapsedMs: 0,
      event: null
    };
  }

  if (config.lastHeartbeatMs === null) {
    return {
      nextConfig: {
        ...config,
        lastHeartbeatMs: now
      },
      driftDetected: false,
      elapsedMs: 0,
      event: null
    };
  }

  const elapsedMs = Math.max(0, now - config.lastHeartbeatMs);
  if (elapsedMs > SLEEP_DRIFT_THRESHOLD_MS) {
    const event = createAuditEvent(EVENT_TYPES.SLEEP_DRIFT_DETECTED, now, {
      elapsedMs,
      elapsedMinutes: Math.round((elapsedMs / 60000) * 10) / 10,
      currentPowerMode: config.powerMode,
      recommendedPowerMode: 'display'
    });

    return {
      nextConfig: {
        ...config,
        lastHeartbeatMs: now,
        sleepDriftDetected: true,
        lastSleepDriftMs: now,
        lastDriftDurationMs: elapsedMs
      },
      driftDetected: true,
      elapsedMs,
      event
    };
  }

  return {
    nextConfig: {
      ...config,
      lastHeartbeatMs: now
    },
    driftDetected: false,
    elapsedMs,
    event: null
  };
}
