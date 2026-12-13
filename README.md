# Nirghum

**Nirghum** (নির্ঘুম — *"sleepless"*) is a transparent, zero-data-collection Chrome Extension (Manifest V3) for academic researchers, students, and data scientists who run overnight training jobs or simulations on **Google Colab**.

It lets you turn off your monitor overnight while keeping your computer awake and your Colab tab unfrozen—without faking mouse clicks, injecting scripts into Colab, reading notebook code, or collecting any user data.

---

## Promo Video

[![Watch the Nirghum Promo Video](./assets/promo-thumb.png)](https://github.com/emon4075/nirghum/blob/main/nirghum-promo.mp4)

> Click the preview above (or open [`nirghum-promo.mp4`](./nirghum-promo.mp4)) to watch the full 1080p walkthrough with voiceover.

---

## Features

- **System & Display Wake-Lock Modes:**
  - **System Mode (Default):** Uses `chrome.power.requestKeepAwake("system")` so your monitor can turn off normally while your CPU and network stay awake.
  - **Display Mode (Fallback):** Uses `chrome.power.requestKeepAwake("display")` for Windows Modern Standby laptops that ignore `"system"`-only wake locks.
- **Tab Freeze Protection:** Automatically sets `autoDiscardable: false` on protected `https://colab.research.google.com/*` tabs so Chrome's Memory Saver will not discard them, and restores `autoDiscardable: true` when paused or unpinned.
- **Sleep-Drift Detection:** Runs a 1-minute `chrome.alarms` heartbeat. If more than 3 minutes pass between ticks, Nirghum logs `SLEEP_DRIFT_DETECTED` and alerts you in the popup to switch to **Display Mode**.
- **Safety Shutoff Timer:** Automatically releases the wake lock after a configurable duration (default `6 hours`, `12 hours`, `2 minutes` quick test, custom minutes, or `No Limit`).
- **Auto & Per-Tab Pinning Modes:** Protect all open Colab tabs automatically, or pin only specific training tabs so daytime reference notebooks don't keep your machine awake.
- **Local Session Audit Log:** Bounded 100-event ring buffer stored strictly in `chrome.storage.local` with one-click JSON export (`WAKE_LOCK_ON`, `WAKE_LOCK_OFF`, `SAFETY_TIMER_EXPIRED`, `SLEEP_DRIFT_DETECTED`, `TAB_RELOADED`, `TAB_CLOSED`).
- **Compute-Unit Stewardship Helper:** One-click **"Insert"** (optional `scripting` + `https://colab.research.google.com/*` permission requested on click) or **"Copy"** (zero-permission) to add the Safe-Finish cell at the end of your notebook:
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

Nirghum follows a strict least-privilege boundary. Its required permissions include **zero** `host_permissions`, **zero** `scripting` permissions, and **zero** `activeTab` permissions (`scripting` and `https://colab.research.google.com/*` are listed strictly under `optional_permissions` / `optional_host_permissions` and requested only if you click **Insert**).

| Permission | Why It Is Needed | What Nirghum Can Do | What Nirghum Explicitly CANNOT Access |
| :--- | :--- | :--- | :--- |
| `power` | Calls `chrome.power.requestKeepAwake("system" \| "display")` and `releaseKeepAwake()`. | Keep the OS (or display) awake while Colab runs. | Cannot alter OS power settings permanently or bypass a closed laptop lid. |
| `tabs` | Detects open `https://colab.research.google.com/*` tabs and toggles `autoDiscardable`. | See whether a tab URL is Colab, read its tab ID/title for the popup list, and prevent Chrome tab discarding. | **Cannot** read or modify notebook cells, code, outputs, DOM content, Google Drive files, or cookies. |
| `storage` | Saves preferences, pinned tab IDs, and the 100-event local audit log in `chrome.storage.local`. | Persist settings and local diagnostics across service worker restarts. | **Cannot** sync to external servers; zero telemetry or analytics. |
| `alarms` | Runs the 1-minute sleep-drift heartbeat and the safety shutoff timer reliably in MV3. | Wake the service worker on schedule to check timer drift and shutoff deadlines. | Cannot run arbitrary code outside the extension's own background worker. |

### What Nirghum Does NOT Do
- **No Auto-Clicking or UI Spoofing:** Never injects JavaScript into Colab, simulates clicks, or attempts to bypass CAPTCHAs.
- **No Bypassing Colab Server Limits:** Cannot extend Colab's ~12-hour interactive runtime cap, survive a Wi-Fi outage, or run when a laptop lid is physically closed.
- **No Data Collection:** Zero external network requests. See [PRIVACY.md](PRIVACY.md).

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

Because operating systems handle `"system"` wake locks differently (especially Windows Modern Standby), real-world results are tracked below. Want to add your machine? Submit a [Compatibility Report](.github/ISSUE_TEMPLATE/compatibility-report.md).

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

If Nirghum supported your experiments, you can cite it using the metadata in [CITATION.cff](CITATION.cff).

## License

MIT License — see [LICENSE](LICENSE).
