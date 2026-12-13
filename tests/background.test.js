import test from 'node:test';
import assert from 'node:assert/strict';

function createChromeMock() {
  const storage = {};
  const alarms = new Map();
  let tabs = [];
  const listeners = {
    onInstalled: [],
    onStartup: [],
    onTabCreated: [],
    onTabUpdated: [],
    onTabRemoved: [],
    onTabReplaced: [],
    onAlarm: [],
    onMessage: []
  };

  const calls = {
    requestKeepAwake: [],
    releaseKeepAwake: 0,
    tabUpdates: [],
    badgeText: [],
    badgeColor: []
  };

  const chromeMock = {
    storage: {
      local: {
        async get(keys) {
          const out = {};
          for (const k of keys) {
            if (k in storage) out[k] = structuredClone(storage[k]);
          }
          return out;
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) {
            storage[k] = structuredClone(v);
          }
        }
      }
    },
    power: {
      requestKeepAwake(level) {
        calls.requestKeepAwake.push(level);
      },
      releaseKeepAwake() {
        calls.releaseKeepAwake += 1;
      }
    },
    tabs: {
      async query(queryInfo = {}) {
        if (queryInfo.active) {
          return tabs.filter((t) => t.active);
        }
        return structuredClone(tabs);
      },
      async update(tabId, props) {
        calls.tabUpdates.push({ tabId, props });
        tabs = tabs.map((t) => (t.id === tabId ? { ...t, ...props } : t));
        return tabs.find((t) => t.id === tabId);
      },
      onCreated: { addListener: (fn) => listeners.onTabCreated.push(fn) },
      onUpdated: { addListener: (fn) => listeners.onTabUpdated.push(fn) },
      onRemoved: { addListener: (fn) => listeners.onTabRemoved.push(fn) },
      onReplaced: { addListener: (fn) => listeners.onTabReplaced.push(fn) }
    },
    action: {
      async setBadgeText({ text }) {
        calls.badgeText.push(text);
      },
      async setBadgeBackgroundColor({ color }) {
        calls.badgeColor.push(color);
      }
    },
    alarms: {
      async get(name) {
        return alarms.get(name) || undefined;
      },
      create(name, info) {
        alarms.set(name, {
          name,
          scheduledTime: info.when ?? Date.now() + (info.periodInMinutes || 1) * 60_000,
          periodInMinutes: info.periodInMinutes
        });
      },
      async clear(name) {
        return alarms.delete(name);
      },
      onAlarm: { addListener: (fn) => listeners.onAlarm.push(fn) }
    },
    runtime: {
      onInstalled: { addListener: (fn) => listeners.onInstalled.push(fn) },
      onStartup: { addListener: (fn) => listeners.onStartup.push(fn) },
      onMessage: { addListener: (fn) => listeners.onMessage.push(fn) }
    }
  };

  return {
    chromeMock,
    storage,
    alarms,
    calls,
    listeners,
    setTabs(nextTabs) {
      tabs = nextTabs;
    },
    async sendMessage(msg) {
      return new Promise((resolve) => {
        for (const fn of listeners.onMessage) {
          fn(msg, {}, resolve);
        }
      });
    }
  };
}

test('background service worker integrates Chrome APIs end-to-end', async () => {
  const mock = createChromeMock();
  globalThis.chrome = mock.chromeMock;

  await import(`../background.js?t=${Date.now()}`);

  // 1. Open a Colab tab and query GET_STATE
  mock.setTabs([
    { id: 101, url: 'https://colab.research.google.com/drive/test', title: 'Train.ipynb', autoDiscardable: true, active: true }
  ]);
  const stateRes = await mock.sendMessage({ type: 'GET_STATE' });
  assert.equal(stateRes.ok, true);
  assert.equal(stateRes.config.wakeLockActive, true);
  assert.equal(mock.calls.requestKeepAwake.at(-1), 'system');
  assert.equal(mock.calls.badgeText.at(-1), 'ON');
  assert.equal(mock.calls.badgeColor.at(-1), '#16a34a');
  assert.deepEqual(mock.calls.tabUpdates.at(-1), { tabId: 101, props: { autoDiscardable: false } });
  assert.ok(mock.alarms.has('nirghum-heartbeat'));
  assert.ok(mock.alarms.has('nirghum-safety-shutoff'));

  // 2. Switch to Display Mode via message
  const modeRes = await mock.sendMessage({ type: 'SET_POWER_MODE', powerMode: 'display' });
  assert.equal(modeRes.ok, true);
  assert.equal(modeRes.config.powerMode, 'display');
  assert.equal(mock.calls.requestKeepAwake.at(-1), 'display');

  // 3. Simulate sleep-drift (> 3 min gap)
  mock.storage.nirghumConfig.lastHeartbeatMs = Date.now() - 5 * 60 * 1000;
  for (const fn of mock.listeners.onAlarm) {
    fn({ name: 'nirghum-heartbeat' });
  }
  const afterDrift = await mock.sendMessage({ type: 'GET_STATE' });
  assert.equal(afterDrift.config.sleepDriftDetected, true);
  assert.ok(afterDrift.auditLog.some((e) => e.type === 'SLEEP_DRIFT_DETECTED'));

  // 4. Close the Colab tab -> releases wake lock and logs TAB_CLOSED + WAKE_LOCK_OFF
  mock.setTabs([]);
  for (const fn of mock.listeners.onTabRemoved) {
    fn(101);
  }
  const afterClose = await mock.sendMessage({ type: 'GET_STATE' });
  assert.equal(afterClose.config.wakeLockActive, false);
  assert.ok(mock.calls.releaseKeepAwake >= 1);
  assert.equal(mock.calls.badgeText.at(-1), '');
  assert.equal(mock.alarms.has('nirghum-heartbeat'), false);
  assert.equal(mock.alarms.has('nirghum-safety-shutoff'), false);
  assert.ok(afterClose.auditLog.some((e) => e.type === 'TAB_CLOSED'));
  assert.ok(afterClose.auditLog.some((e) => e.type === 'WAKE_LOCK_OFF'));
});
