# Privacy Policy — Nirghum

**Effective Date:** December 13, 2026

Nirghum is built with a **zero-data-collection** architecture.

1. **No Personal Data Collected:** Nirghum does not collect, store, transmit, or sell any personal information, browsing history, notebook contents, Google account details, or telemetry.
2. **100% Local Storage:** Your preferences (wake-lock mode, protection scope, safety timer duration, pinned tab IDs) and your **Session Audit Log** (a ring buffer of up to 100 local timestamps and event types) are stored exclusively on your device using `chrome.storage.local`.
3. **Zero Network Requests:** Nirghum makes no outbound network requests and communicates with no external servers, analytics services, or third-party APIs.
4. **Minimal Permissions:** Nirghum requires only `power`, `tabs`, `storage`, and `alarms`. It requests no default `host_permissions`. Optional `scripting` and `https://colab.research.google.com/*` host permissions are requested only if you explicitly click **Insert** to append the Safe-Finish cell to the active notebook.
5. **User Control:** You can inspect, export as JSON, or clear your local Session Audit Log at any time from the extension popup, or remove all stored data by uninstalling the extension.
