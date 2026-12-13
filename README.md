# Nirghum

**Nirghum** (নির্ঘুম, meaning *"sleepless"*) is a Manifest V3 Chrome extension for people running overnight training jobs or simulations on **Google Colab**.

It lets you turn off your monitor overnight while keeping your computer awake and your Colab tab unfrozen, without faking mouse clicks, injecting scripts into Colab, reading notebook code, or collecting any data.

---

## Promo Video

https://github.com/user-attachments/assets/186b056f-3da1-408a-b958-cb2abcea5dcc

> Direct file: [`nirghum-promo.mp4`](./nirghum-promo.mp4)

---

## Features

- **System and Display wake-lock modes:**
  - **System Mode (Default):** Uses `chrome.power.requestKeepAwake("system")` so your monitor can turn off normally while your CPU and network stay awake.
  - **Display Mode (Fallback):** Uses `chrome.power.requestKeepAwake("display")` for Windows Modern Standby laptops that ignore `"system"`-only wake locks.
- **Tab freeze protection:** Sets `autoDiscardable: false` on protected `https://colab.research.google.com/*` tabs so Chrome's Memory Saver will not discard them, and restores `autoDiscardable: true` when paused or unpinned.
- **Sleep-drift detection:** Runs a 1-minute `chrome.alarms` heartbeat. If more than 3 minutes pass between ticks, Nirghum logs `SLEEP_DRIFT_DETECTED` and prompts you in the popup to switch to **Display Mode**.
- **Safety shutoff timer:** Releases the wake lock after a set duration (default `6 hours`, `12 hours`, `2 minutes` quick test, custom minutes, or `No limit`).
- **Auto and per-tab pinning:** Protects all open Colab tabs, or only the training tabs you pin so daytime reference notebooks do not keep your machine awake.
- **Local session log:** Stores up to 100 events in `chrome.storage.local` with one-click JSON export (`WAKE_LOCK_ON`, `WAKE_LOCK_OFF`, `SAFETY_TIMER_EXPIRED`, `SLEEP_DRIFT_DETECTED`, `TAB_RELOADED`, `TAB_CLOSED`).
- **Safe-Finish cell helper:** Click **Insert** (requests optional `scripting` and `https://colab.research.google.com/*` permission on click) or **Copy** (no extra permission) to add the cleanup cell at the end of your notebook:
  ```python
  from google.colab import drive, runtime

  drive.flush_and_unmount()  # Remove this line if you didn't mount Google Drive
  runtime.unassign()         # Releases the GPU immediately
  ```

---

## User Flow

```mermaid
flowchart TD
    A["Open Google Colab tab"] --> B{"Nirghum Enabled?"}
    B -- "No (OFF)" --> Z["Badge: OFF | Wake lock released"]
    B -- "Yes" --> C{"Scope"}
    C -- "All Colab (Default)" --> D["Protect all open Colab tabs"]
    C -- "Pinned Only" --> E{"Any pinned Colab tab?"}
    E -- "No" --> F["Badge: Idle | Waiting for pin"]
    E -- "Yes" --> D

    D --> G["Engage Wake Lock (System Mode) + autoDiscardable: false"]
    G --> H["Badge: ON | Log WAKE_LOCK_ON"]
    H --> I["1-min Heartbeat Alarm"]

    I --> J{"Elapsed > 3 min?"}
    J -- "Yes (OS Slept)" --> K["Log SLEEP_DRIFT_DETECTED"]
    K --> L["Popup Banner: Switch to Display Mode"]
    J -- "No" --> M{"Safety Timer Expired or Tabs Closed?"}

    M -- "No" --> I
    M -- "Yes" --> N["Release Wake Lock + Restore autoDiscardable: true"]
    N --> O["Log SAFETY_TIMER_EXPIRED / WAKE_LOCK_OFF"]

    H -. "Optional at end of run" .-> P["Click Insert or Copy for Safe-Finish Cell"]
```

---

## Permissions & Threat Model

Nirghum requests only the permissions it needs. By default it has no `host_permissions`, no `scripting` permission, and no `activeTab` permission (`scripting` and `https://colab.research.google.com/*` are under `optional_permissions` and `optional_host_permissions`, and Chrome only prompts for them if you click **Insert**).

| Permission | Why It Is Needed | What Nirghum Can Do | What Nirghum Explicitly CANNOT Access |
| :--- | :--- | :--- | :--- |
| `power` | Calls `chrome.power.requestKeepAwake("system" \| "display")` and `releaseKeepAwake()`. | Keep the OS (or display) awake while Colab runs. | Cannot alter OS power settings permanently or bypass a closed laptop lid. |
| `tabs` | Detects open `https://colab.research.google.com/*` tabs and toggles `autoDiscardable`. | See whether a tab URL is Colab, read its tab ID/title for the popup list, and prevent Chrome tab discarding. | **Cannot** read or modify notebook cells, code, outputs, DOM content, Google Drive files, or cookies. |
| `storage` | Saves preferences, pinned tab IDs, and the 100-event local audit log in `chrome.storage.local`. | Persist settings and local diagnostics across service worker restarts. | **Cannot** sync to external servers; zero telemetry or analytics. |
| `alarms` | Runs the 1-minute sleep-drift heartbeat and the safety shutoff timer reliably in MV3. | Wake the service worker on schedule to check timer drift and shutoff deadlines. | Cannot run arbitrary code outside the extension's own background worker. |

### What Nirghum Does NOT Do
- **No auto-clicking or UI spoofing:** Nirghum does not inject JavaScript into Colab, simulate clicks, or try to bypass CAPTCHAs.
- **No bypassing Colab server limits:** It cannot extend Colab's ~12-hour interactive runtime cap, survive a Wi-Fi outage, or run when a laptop lid is closed.
- **No data collection:** It makes no external network requests. See [PRIVACY.md](PRIVACY.md).

---

## Installation (Developer / Unpacked)

1. Clone or download this repository.
2. Open Chrome and navigate to `chrome://extensions/`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `Nirghum` repository folder.
5. Pin **Nirghum** to your Chrome toolbar to monitor the status badge:
   - Green **`ON`**: Actively holding wake lock for protected Colab tab(s).
   - Gray **`OFF`**: Manually paused or safety timer expired.
   - Blank (**idle**): Enabled, waiting for a Colab tab (or pinned tab) to open.

---

## OS & Hardware Compatibility Matrix

Because operating systems handle `"system"` wake locks differently (especially Windows Modern Standby), test results vary by machine. If you test Nirghum on your setup, you can add a [Compatibility Report](.github/ISSUE_TEMPLATE/compatibility-report.md).

| OS / Platform | Sleep Architecture | `system` Mode (Screen Off) | `display` Mode (Fallback) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Windows 11 Desktop | S3 / Standard | Expected Pass | Expected Pass | Monitor sleeps via OS display timeout; PC stays awake. |
| Windows 11 Laptop | Modern Standby (S0ix) | Hardware-dependent | Expected Pass | Some OEMs force S0ix sleep in `system` mode; Sleep-Drift Detector will prompt for `display` mode. |
| macOS (Apple Silicon / Intel) | `IOPMAssertion` | Expected Pass | Expected Pass | Keep lid open; closing lid triggers clamshell sleep unless connected to external display + power. |
| Linux (X11 / Wayland) | systemd-logind / D-Bus | Expected Pass | Expected Pass | Requires Chrome/Chromium running with desktop session inhibitor support. |

---

## Verification & Testing

Run the automated unit and mocked integration tests (requires Node.js 20+):

```bash
npm test
```

### Manual Chrome Verification Checklist
1. **Activation & Auto-Release:** Open a `colab.research.google.com` tab and confirm the badge turns green (`ON`). Close all Colab tabs and confirm the badge clears.
2. **Tab Discard Protection:** Open `chrome://discards/` while Nirghum is `ON` and verify the Colab tab shows **Auto Discardable = `✗`**. Toggle Nirghum `OFF` and confirm it returns to **`✓`**.
3. **Safety Timer:** Select **2 minutes (Quick Test)** in the popup and confirm the wake lock releases after 2 minutes and logs `SAFETY_TIMER_EXPIRED`.
4. **Sleep-Drift Detection:** Put the computer to sleep for >3 minutes while Nirghum is `ON`. After waking, confirm `SLEEP_DRIFT_DETECTED` appears in the audit log and the popup displays the Display-Mode recommendation banner.

---

## Citation

If you use Nirghum in your research, you can cite it with [CITATION.cff](CITATION.cff).

## License

MIT License. See [LICENSE](LICENSE).
