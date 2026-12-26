---
name: headline
description: Manage Headline automatic Codex titles. Use for preview, pause, enable, single or multiple model selection and thread title locks.
---

For visual configuration, direct the user to the installed Headline plugin's Settings section. It shares the CLI configuration. Selecting an existing model swaps its position and per-model settings. Only change routes when the user requests it.

Run `node <plugin-root>/cli.mjs status` first. Resolve the root two directories above this file. Use the current CODEX_THREAD_ID or a user-specified thread UUID. Never guess a thread from recency. Run `preview ID` only when the user wants a model-generated preview. Use `lock ID`, `unlock ID`, `disable`, `enable` or `select MODEL [EFFORT]` as requested. Unlock allows the next Stop to replace the current title. For multiple models, run `models` and use `configure <JSON file>` with the requested list of unique model IDs, effort, timeoutMs and strategy (fallback, round-robin or random). See README.md and models.example.json. Only use routes the user has approved for conversation text. Inspect `status` to confirm the plan and latest attempts. Use `select default` to restore inherited model settings. Do not change unrelated threads.
