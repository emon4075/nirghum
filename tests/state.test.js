import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BADGE_ACTIVE,
  BADGE_DISABLED,
  BADGE_IDLE,
  DEFAULT_CONFIG,
  EVENT_TYPES,
  MAX_AUDIT_LOG_ENTRIES,
  SLEEP_DRIFT_THRESHOLD_MS,
  appendAuditLog,
  computeNextState,
  createAuditEvent,
  evaluateHeartbeat,
  isColabUrl,
  normalizeConfig,
  togglePinTab,
  updateSafetyTimer
} from '../state.js';

const T0 = 1_700_000_000_000;

test('isColabUrl matches only https://colab.research.google.com/*', () => {
  assert.equal(isColabUrl('https://colab.research.google.com/drive/123'), true);
  assert.equal(isColabUrl('https://colab.research.google.com/'), true);
  assert.equal(isColabUrl('https://colab.research.google.com'), true);
  assert.equal(isColabUrl('http://colab.research.google.com/drive/123'), false);
  assert.equal(isColabUrl('https://colab.research.google.com.evil.com/'), false);
  assert.equal(isColabUrl('https://github.com/'), false);
  assert.equal(isColabUrl(''), false);
  assert.equal(isColabUrl(null), false);
});

test('auto mode activates wake lock when Colab tab is open and sets green ON badge', () => {
  const tabs = [
    { id: 1, url: 'https://arxiv.org/abs/1234.5678', autoDiscardable: true },
    { id: 2, url: 'https://colab.research.google.com/drive/abc', autoDiscardable: true }
  ];

  const result = computeNextState(DEFAULT_CONFIG, tabs, T0);

  assert.equal(result.wakeLockActive, true);
  assert.equal(result.powerMode, 'system');
  assert.deepEqual(result.badge, BADGE_ACTIVE);
  assert.deepEqual(result.tabsToProtect, [2]);
  assert.deepEqual(result.tabsToUnprotect, []);
  assert.equal(result.nextConfig.safetyDeadlineMs, T0 + 360 * 60 * 1000);
  assert.equal(result.nextConfig.lastHeartbeatMs, T0);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].type, EVENT_TYPES.WAKE_LOCK_ON);
});

test('idle state clears badge when enabled but no Colab tabs are open', () => {
  const result = computeNextState(
    DEFAULT_CONFIG,
    [{ id: 1, url: 'https://scholar.google.com', autoDiscardable: true }],
    T0
  );

  assert.equal(result.wakeLockActive, false);
  assert.equal(result.powerMode, null);
  assert.deepEqual(result.badge, BADGE_IDLE);
  assert.equal(result.events.length, 0);
});

test('closing all Colab tabs releases wake lock and logs WAKE_LOCK_OFF', () => {
  const activeState = computeNextState(
    DEFAULT_CONFIG,
    [{ id: 10, url: 'https://colab.research.google.com/drive/xyz', autoDiscardable: true }],
    T0
  ).nextConfig;

  const afterClose = computeNextState(activeState, [], T0 + 5000);

  assert.equal(afterClose.wakeLockActive, false);
  assert.equal(afterClose.powerMode, null);
  assert.deepEqual(afterClose.badge, BADGE_IDLE);
  assert.equal(afterClose.nextConfig.safetyDeadlineMs, null);
  assert.equal(afterClose.nextConfig.lastHeartbeatMs, null);
  assert.equal(afterClose.events.length, 1);
  assert.equal(afterClose.events[0].type, EVENT_TYPES.WAKE_LOCK_OFF);
  assert.equal(afterClose.events[0].details.reason, 'no_colab_tabs');
});

test('manual OFF disables wake lock, restores autoDiscardable, and shows gray OFF badge', () => {
  const activeState = computeNextState(
    DEFAULT_CONFIG,
    [{ id: 10, url: 'https://colab.research.google.com/drive/xyz', autoDiscardable: false }],
    T0
  ).nextConfig;

  const disabledResult = computeNextState(
    { ...activeState, enabled: false },
    [{ id: 10, url: 'https://colab.research.google.com/drive/xyz', autoDiscardable: false }],
    T0 + 1000
  );

  assert.equal(disabledResult.wakeLockActive, false);
  assert.deepEqual(disabledResult.badge, BADGE_DISABLED);
  assert.deepEqual(disabledResult.tabsToUnprotect, [10]);
  assert.equal(disabledResult.events[0].type, EVENT_TYPES.WAKE_LOCK_OFF);
  assert.equal(disabledResult.events[0].details.reason, 'manual_off');
});

test('pinned mode protects only pinned Colab tabs and releases when pinned tabs close', () => {
  const tabs = [
    { id: 1, url: 'https://colab.research.google.com/drive/reference', autoDiscardable: false },
    { id: 2, url: 'https://colab.research.google.com/drive/training', autoDiscardable: true }
  ];

  const pinnedConfig = {
    ...DEFAULT_CONFIG,
    scope: 'pinned',
    pinnedTabIds: [2]
  };

  const res1 = computeNextState(pinnedConfig, tabs, T0);
  assert.equal(res1.wakeLockActive, true);
  assert.deepEqual(res1.tabsToProtect, [2]);
  assert.deepEqual(res1.tabsToUnprotect, [1]);

  // Close the pinned training tab (tab 2), leaving only reference tab 1
  const res2 = computeNextState(res1.nextConfig, [tabs[0]], T0 + 10_000);
  assert.equal(res2.wakeLockActive, false);
  assert.deepEqual(res2.nextConfig.pinnedTabIds, []);
  assert.deepEqual(res2.badge, BADGE_IDLE);
  assert.equal(res2.events[0].type, EVENT_TYPES.WAKE_LOCK_OFF);
  assert.equal(res2.events[0].details.reason, 'no_pinned_tabs');
});

test('togglePinTab adds and removes tab IDs cleanly', () => {
  const s1 = togglePinTab(DEFAULT_CONFIG, 42);
  assert.deepEqual(s1.pinnedTabIds, [42]);
  const s2 = togglePinTab(s1, 42);
  assert.deepEqual(s2.pinnedTabIds, []);
});

test('safety timer expiry disables extension, releases wake lock, and logs SAFETY_TIMER_EXPIRED', () => {
  const shortTimerConfig = {
    ...DEFAULT_CONFIG,
    safetyTimerMinutes: 2
  };
  const tabs = [{ id: 5, url: 'https://colab.research.google.com/drive/run', autoDiscardable: false }];

  const started = computeNextState(shortTimerConfig, tabs, T0);
  assert.equal(started.wakeLockActive, true);
  assert.equal(started.nextConfig.safetyDeadlineMs, T0 + 120_000);

  // Just before deadline: still active
  const before = computeNextState(started.nextConfig, tabs, T0 + 119_999);
  assert.equal(before.wakeLockActive, true);
  assert.equal(before.safetyTimerExpired, false);

  // At deadline: expires
  const expired = computeNextState(started.nextConfig, tabs, T0 + 120_000);
  assert.equal(expired.safetyTimerExpired, true);
  assert.equal(expired.wakeLockActive, false);
  assert.equal(expired.nextConfig.enabled, false);
  assert.deepEqual(expired.badge, BADGE_DISABLED);
  assert.deepEqual(expired.tabsToUnprotect, [5]);
  assert.deepEqual(
    expired.events.map((e) => e.type),
    [EVENT_TYPES.SAFETY_TIMER_EXPIRED, EVENT_TYPES.WAKE_LOCK_OFF]
  );
});

test('updateSafetyTimer sets No Limit (null) or recalculates deadline while active', () => {
  const active = { ...DEFAULT_CONFIG, wakeLockActive: true, safetyDeadlineMs: T0 + 60_000 };
  const noLimit = updateSafetyTimer(active, null, T0);
  assert.equal(noLimit.safetyTimerMinutes, null);
  assert.equal(noLimit.safetyDeadlineMs, null);

  const twelveHours = updateSafetyTimer(noLimit, 720, T0 + 1000);
  assert.equal(twelveHours.safetyTimerMinutes, 720);
  assert.equal(twelveHours.safetyDeadlineMs, T0 + 1000 + 720 * 60_000);
});

test('sleep-drift detection ignores normal 1-minute ticks and triggers above 3 minutes', () => {
  const active = {
    ...DEFAULT_CONFIG,
    wakeLockActive: true,
    lastHeartbeatMs: T0
  };

  // Normal 60s tick
  const normal = evaluateHeartbeat(active, T0 + 60_000);
  assert.equal(normal.driftDetected, false);
  assert.equal(normal.event, null);
  assert.equal(normal.nextConfig.sleepDriftDetected, false);

  // Exactly 3 minutes: not strictly greater than 3 minutes
  const boundary = evaluateHeartbeat(normal.nextConfig, T0 + 60_000 + SLEEP_DRIFT_THRESHOLD_MS);
  assert.equal(boundary.driftDetected, false);

  // 5 minutes elapsed since last tick -> sleep drift detected
  const driftedAt = boundary.nextConfig.lastHeartbeatMs + 5 * 60 * 1000;
  const drift = evaluateHeartbeat(boundary.nextConfig, driftedAt);
  assert.equal(drift.driftDetected, true);
  assert.equal(drift.nextConfig.sleepDriftDetected, true);
  assert.equal(drift.nextConfig.lastDriftDurationMs, 5 * 60 * 1000);
  assert.equal(drift.event.type, EVENT_TYPES.SLEEP_DRIFT_DETECTED);
  assert.equal(drift.event.details.recommendedPowerMode, 'display');
});

test('appendAuditLog caps ring buffer at MAX_AUDIT_LOG_ENTRIES (100)', () => {
  let log = [];
  for (let i = 0; i < 120; i++) {
    log = appendAuditLog(log, createAuditEvent(EVENT_TYPES.TAB_RELOADED, T0 + i, { index: i }));
  }
  assert.equal(log.length, MAX_AUDIT_LOG_ENTRIES);
  assert.equal(log[0].details.index, 20);
  assert.equal(log[99].details.index, 119);
});

test('normalizeConfig handles missing or malformed persisted storage safely', () => {
  const normalized = normalizeConfig({
    enabled: 'yes',
    powerMode: 'invalid',
    scope: 'pinned',
    pinnedTabIds: [1, -5, 'bad', 1, 3],
    safetyTimerMinutes: -10
  });

  assert.equal(normalized.enabled, true);
  assert.equal(normalized.powerMode, 'system');
  assert.equal(normalized.scope, 'pinned');
  assert.deepEqual(normalized.pinnedTabIds, [1, 3]);
  assert.equal(normalized.safetyTimerMinutes, 360);
});
