# Project Handover: Nirghum (Chrome Extension for Google Colab)

**Extension Name:** Nirghum  
**Target Audience:** Academic researchers, students, and data scientists  
**Handover To:** Antigravity (Implementation & Engineering)  
**License:** Open-Source (MIT License)  
**Core Values:** Transparency, Privacy-First, Minimal Permissions, Terms-of-Service Safe  

---

## 1. Plain-English Problem Statement

Many academic researchers and students use **Google Colab** (including plans like **Google AI Pro**, which gives 200 monthly Compute Units) to train AI models, run simulations, and process datasets. These jobs often take several hours and need to run overnight.

Unless a user pays for the highest-tier plans (Colab Pro+ or Google AI Ultra), Colab does **not** run in the background when the browser disconnects. This leads to three common frustrations:

1. **The Screen-Off Disconnect:** When you leave your computer overnight, the screen turns off to save power. Soon after, your operating system (Windows, macOS, or Linux) puts the whole computer to **sleep**. This cuts your internet connection and kills your Colab GPU session.
2. **Browser Tab Freezing:** Even if your computer stays awake, Chrome automatically freezes or "discards" tabs to save memory. If Chrome suspends your Colab tab, the connection drops.
3. **Risky Workarounds:** Older guides tell researchers to use "auto-clicker" scripts or extensions that fake mouse clicks. These scripts break easily, require risky permissions to read your Google session, cannot stop OS sleep, and can trigger CAPTCHAs or usage limits.

### The Goal of Nirghum
**Nirghum** is a simple, open-source, and completely transparent Chrome extension. It lets researchers turn off their monitor overnight while keeping their computer awake and their Colab tab active—without faking clicks, reading notebook code, or collecting any user data.

---

## 2. What Nirghum Does (and Does Not) Do

To build trust with university labs and IT admins, we must be completely honest about what Nirghum can and cannot do.

### What Nirghum DOES:
* **Prevents Computer Sleep:** Automatically tells your operating system to stay awake (`"system"` mode) so your monitor can still turn off normally.
* **Offers a Display-Mode Fallback:** Includes an optional `"display"` mode for Windows laptops (Modern Standby) that ignore `"system"`-only wake locks.
* **Stops Chrome from Freezing Colab Tabs:** Marks active Colab tabs so Chrome's Memory Saver will not unload them.
* **Detects Silent OS Sleep (Sleep-Drift Detection):** Checks a 1-minute timer in the background. If the computer secretly fell asleep anyway, Nirghum logs it and warns you to try `"display"` mode next time.
* **Protects Your Compute Units:** Includes a safety shutoff timer (e.g., 6h or 12h) and a one-click button to copy a "Safe-Finish" Python cell so you don't waste paid Compute Units after a job finishes.
* **Keeps a Local Audit Log:** Records a private, local timeline of wake locks, tab reloads, and sleep warnings so you know *why* an overnight run stopped.

### What Nirghum DOES NOT Do:
* **No Auto-Clicking or UI Spoofing:** Nirghum will *never* inject JavaScript into Colab, fake mouse clicks, or try to bypass CAPTCHAs.
* **No Bypassing Server Limits:** It cannot bypass Colab's ~12-hour interactive runtime cap, survive a Wi-Fi outage, or run when a laptop lid is physically closed.
* **No Data Collection:** Zero tracking, zero analytics, zero external servers. Everything stays 100% on your computer.

---

## 3. Architecture & Engineering Guidelines

### 3.1. Keep It Simple & Auditable (Zero-Build Vanilla JS)
* **Manifest V3:** Build using Chrome Manifest V3.
* **No Bundlers or Heavy Frameworks:** Write clean, unminified vanilla JavaScript, HTML, and CSS (no React, Webpack, or Vite). Any researcher should be able to read the exact code Chrome runs in under two minutes.
* **Testable Pure Logic:** Put the core decision-making logic (e.g., `computeNextState(config, tabs, now)`) into a separate ES module (`state.js`). This lets Antigravity write fast, reliable unit tests (using Vitest or Node's built-in test runner with mocked `chrome.*` APIs) and run them automatically via GitHub Actions.

**Recommended Folder Structure:**
```text
nirghum/
├── manifest.json          # Extension config & minimal permissions
├── background.js          # Service worker (event listeners & Chrome APIs)
├── state.js               # Pure state-transition logic (unit-testable)
├── popup.html             # Clean, minimal popup UI
├── popup.js               # Popup controls & local log export
├── popup.css              # Simple styling
├── icons/                 # Clean icons (16x16, 48x48, 128x128)
├── tests/                 # Unit tests for state.js
├── README.md              # Plain-English guide, Threat Model, & Compatibility Matrix
├── PRIVACY.md             # Zero-data-collection policy
├── CITATION.cff           # Academic citation file
└── LICENSE                # MIT License
```

### 3.2. Strict Permissions Boundary
Only request the bare minimum permissions. **Do not** request `host_permissions`, `scripting`, or `activeTab`.

| Permission | Why It Is Needed |
| :--- | :--- |
| `power` | Calls `chrome.power.requestKeepAwake("system" | "display")` and `releaseKeepAwake()`. |
| `tabs` | Detects open `https://colab.research.google.com/*` tabs and sets `autoDiscardable: false`. |
| `storage` | Saves user settings, pinned tabs, and the local Session Audit Log in `chrome.storage.local`. |
| `alarms` | Runs the safety shutoff timer and the 1-minute sleep-drift heartbeat reliably (since MV3 service workers sleep after ~30 seconds, `setTimeout` cannot be trusted). |

*Future Optional Permissions:* If desktop notifications are added in v1.2, put `notifications` under `"optional_permissions"` and only ask for it if the user turns notifications on.

---

## 4. Detailed Feature Specifications

### 4.1. Wake-Lock & Tab Protection (`background.js`)
* **Modes:**
  * **System Mode (Default):** Uses `chrome.power.requestKeepAwake("system")`. The screen turns off, but the PC stays awake.
  * **Display Mode (Fallback):** Uses `chrome.power.requestKeepAwake("display")`. Keeps the screen dim/awake for Windows Modern Standby laptops that ignore System mode.
* **Tab Protection:** For every active/protected Colab tab, call `chrome.tabs.update(tab.id, { autoDiscardable: false })`. Restore `autoDiscardable: true` when Nirghum turns off or the tab is unpinned.
* **Toolbar Badge:**
  * Green `ON` (`#16a34a`) when actively holding a wake lock.
  * Neutral Gray `OFF` (`#64748b`) when manually disabled.
  * Empty `""` when enabled, but no protected Colab tabs are open (idle).

### 4.2. Reliable Timers & Sleep-Drift Detection (`chrome.alarms`)
* **Safety Shutoff Timer:** Let the user pick a max duration (e.g., `6 hours`, `12 hours`, or `No Limit`). Schedule a `chrome.alarms` alarm to automatically turn Nirghum off when the timer expires so a lab machine doesn't stay awake forever.
* **Sleep-Drift Heartbeat:** While Nirghum is `ON`, run a repeating 1-minute `chrome.alarms` heartbeat. Compare `Date.now()` to the last recorded timestamp.
  * If more than **3 minutes** have passed during a 1-minute alarm, the OS likely forced the computer to sleep anyway.
  * Log a `SLEEP_DRIFT_DETECTED` event and show a clear warning banner in the popup recommending **Display Mode**.

### 4.3. Per-Tab Pinning vs. Auto Mode
Researchers often keep reference Colab notebooks open while reading papers. Support two scopes:
1. **Auto Mode (Default):** Protects the system whenever *any* `colab.research.google.com` tab is open.
2. **Pinned Tabs Only:** Lets the user click **"Pin This Tab"** in the popup to protect *only* specific training tabs (`tabId`s). Once all pinned tabs are closed, the wake lock releases automatically.

### 4.4. Local-Only Session Audit Log
* Store a bounded ring buffer (last **100 events**) in `chrome.storage.local`.
* Record timestamps and simple event types: `WAKE_LOCK_ON`, `WAKE_LOCK_OFF`, `SAFETY_TIMER_EXPIRED`, `SLEEP_DRIFT_DETECTED`, `TAB_RELOADED`, `TAB_CLOSED`.
* Include a **"Export Log (JSON)"** button in the popup so researchers can inspect what happened during a failed 3:00 AM run or attach it to a bug report.

### 4.5. Compute-Unit Stewardship Helper
In the popup UI, include a small, helpful **"Copy Safe-Finish Cell"** button. Clicking it copies this Python snippet to the clipboard so researchers can paste it at the end of their notebook and avoid wasting Compute Units after training finishes:
```python
from google.colab import drive, runtime

drive.flush_and_unmount()  # Remove this line if you didn't mount Google Drive
runtime.unassign()         # Releases the GPU immediately
```

---

## 5. Phased Rollout Plan (Milestones)

To keep the first release rock-solid and bug-free, Antigravity should build Nirghum in three small milestones:

| Milestone | Scope | Goal |
| :--- | :--- | :--- |
| **v1.0 (Core Release)** | Manifest V3 setup, `system` + `display` modes, `autoDiscardable: false`, `chrome.alarms` safety shutoff timer, sleep-drift detector, clean popup UI, unit tests for `state.js`, and Threat-Model `README.md`. | Solves 95% of overnight Colab disconnects with zero host permissions and verifiable code. |
| **v1.1 (Researcher QoL)** | Per-tab pinning mode, Local Session Audit Log + JSON export, and the one-click "Copy Safe-Finish Cell" button. | Prevents daytime annoyance, explains 3 AM crashes, and protects Compute Units. |
| **v1.2 (Polish & Store)** | Optional `notifications` permission (for timer/sleep-drift alerts), crowdsourced OS/Hardware Compatibility Matrix, and Chrome Web Store submission. | Adds optional polish without increasing default permissions. |

---

## 6. Open-Source & Academic Trust Artifacts

To make Nirghum easy for university labs to approve and cite, include these in the GitHub repository:

1. **Permissions & Threat Model (in `README.md`):** A plain-English table listing what Nirghum *can* do and what it explicitly *cannot* access (no notebook code, no Google Drive files, no cookies, no outputs).
2. **OS & Hardware Compatibility Matrix (in `README.md`):** A simple table tracking real-world test results across Windows (Modern Standby vs. S3), macOS (Apple Silicon / Intel), and Linux (X11 / Wayland), paired with a GitHub Issue template so researchers can contribute their test results.
3. **Verifiable Releases:** Publish GitHub Releases with attached `.zip` files and **SHA-256 checksums** so users can verify the code matches the repository.
4. **Academic Citation (`CITATION.cff`):** Include a standard `CITATION.cff` file so students and researchers can easily cite Nirghum if they document their experimental setup.
5. **Privacy Policy (`PRIVACY.md`):** A short, clear statement confirming zero data collection (also required for the Chrome Web Store).

---

## 7. Testing & Verification Checklist

Before marking v1.0/v1.1 complete, Antigravity should verify:

- [ ] **Unit Tests Pass:** All state transitions in `state.js` (auto mode, pinned mode, safety timer expiry, sleep-drift detection) pass automated unit tests.
- [ ] **Activation & Auto-Release:** Opening Colab turns the badge green (`ON`). Closing all Colab tabs clears the badge and releases the wake lock.
- [ ] **Tab Discard Protection:** Open `chrome://discards/` while Nirghum is `ON`. Verify the Colab tab shows **Auto Discardable = `✗` (false)**. Toggle `OFF` and confirm it returns to `✓` (true).
- [ ] **Safety Timer Test:** Set a short test timer (e.g., 2 minutes) and confirm `chrome.alarms` cleanly releases the wake lock and logs `SAFETY_TIMER_EXPIRED`.
- [ ] **Sleep-Drift Test:** Manually put the computer to sleep for 5 minutes while Nirghum is `ON`. Upon waking, confirm Nirghum logs `SLEEP_DRIFT_DETECTED` and displays the Display-Mode warning in the popup.
- [ ] **Overnight Screen-Off Test:** Plug in a laptop (lid open), set display timeout to 2 minutes and system sleep to 5 minutes, and run a Colab notebook. Confirm the screen turns off, the PC stays awake past 5 minutes, and Colab stays connected.
- [ ] **Browser Restart Test:** Restart Chrome with a Colab tab restored from the previous session. Confirm Nirghum re-engages automatically.