---
name: token-speed
description: Query Codex throughput, token usage and cache hits with TokenPulse, inspect the activity board or launch the local dashboard.
---

Use token_speed for a summary, token_speed_detail for a breakdown, and token_speed_board only for a cross-session request. Pass the current CODEX_THREAD_ID explicitly as session_id when available. If absent, get the ID from the session environment or ask the user. Never substitute a different recent thread. Report request and whole-turn throughput separately. For a live dashboard run `node <plugin-root>/panel.mjs ID` and give the user the printed loopback URL. The plugin root is two directories above this file.
