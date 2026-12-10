---
name: gflow-cli
description: >-
  Drive Google Flow (Veo 3.1 / Omni video, Nano Banana / Imagen image generation, reusable Characters,
  credit balance, and local media catalog) through the `agy-gflow` MCP server or `gflow` CLI.
  Use when the user asks to generate/edit/upscale videos or images via their Google Flow account,
  check Flow auth/credits, or troubleshoot `gflow-cli` setup.
---

# Google Flow (`agy-gflow` MCP & `gflow-cli`)

This skill bridges `ffroliva/gflow-cli` into Antigravity 2.0 via the `agy-gflow` MCP server and the **Google Flow** sidecar panel.

## 1. Mandatory Pre-flight Checks

1. **Check installation & guardrails first**:
   - If only `gflow_setup_status` is exposed on `agy-gflow`, `gflow-cli` is not yet installed on the machine. Call `gflow_setup_status` and present the exact installation steps to the user (`uv tool install gflow-cli`, `uv tool run --from gflow-cli playwright install chromium`, `gflow auth login --browser chrome`).
   - Remember that **`--no-spend` is ON by default** in `agy-powertools-mods-gflow`. Under `--no-spend`, credit-spending video tools (`gflow_generate_video`, `gflow_extend_video`, `gflow_edit_video`, `gflow_upscale_video`, etc.) are intentionally omitted.
   - **Never ask the user to unlock `--no-spend` silently** — explain which operation spends Veo credits and ask them to toggle `--no-spend` off in the **Google Flow** plugin panel (and reload MCP) if they want to proceed.
2. **Verify auth before generation**:
   - Always call `gflow_auth_status` before starting a long generation job so dead sessions fail fast (`auth renew` or `gflow auth login --browser chrome`).
   - **Never launch two Flow jobs in parallel on the same `--profile`** (concurrent runs contend for the Chromium profile lock).

## 2. Core MCP Tool Guidance

- **Images (credit-free, uses per-model daily quota)**:
  - Use `gflow_generate_image` (`t2i` when no `reference_images`, `i2i` when `reference_images` are passed).
  - Valid image model aliases: `nano2` (Nano Banana 2.1), `nano2-lite`, `nano-pro`, `nano3`, `image4` (`labs.google` only). Do NOT invent `--model imagen` or `--model quality`.
  - Reuse existing Flow image UUIDs in the same `project` instead of re-uploading files.
- **Videos (spends Veo credits; requires `--no-spend` unlocked)**:
  - Use `gflow_generate_video` (`mode`: `t2v` | `i2v` | `r2v`), `gflow_extend_video`, `gflow_edit_video`.
  - **Retired Flow models**: `omni-flash`, `veo-fast`, and `veo-quality` retire on `2026-12-07`; default to `veo-lite` (up to 8s) or `omni-1.2` / `omni_1_2_flash` (3–15s; capped at 10s with `end_frame`).
  - Pass `max_credits` whenever possible so Flow's pre-submit quote prevents unexpected credit overruns.
  - For long video generations, prefer `wait=false` and poll via `tasks/get` (remember: in SEP-2663 `tasks/get`, a failed generation still reports `completed` with `result.isError: true`).
- **Project Hygiene**:
  - Pass `project` (or configure `GFLOW_CLI_PROJECT` in the Google Flow panel) when iterating so generations stay grouped instead of creating a new Flow project per call.
- **Account & Cost Transparency**:
  - Every error envelope reports `charged` (`yes` | `no` | `maybe`) and `next_action` (`retry` | `reauth` | `reconcile`). If `charged` is `maybe` or `next_action` is `reconcile`, inspect `gflow_list_projects` / Flow before retrying so you do not double-charge.
  - Keep `GFLOW_CLI_BROWSER_PROXY` and `HTTPS_PROXY` aligned on one credential-free local proxy exit (handled automatically by the `agy-gflow` launcher when Powertools no-TUN proxy is active).

## 3. When NOT to Use This Skill

- Do not use `gflow-cli` if the user wants an official SLA-backed pay-as-you-go API (`google-genai` / Vertex AI).
- Do not use it for music generation (`gflow_voice_tts` is speech narration; `gflow_generate_audio` uses ElevenLabs SFX).
