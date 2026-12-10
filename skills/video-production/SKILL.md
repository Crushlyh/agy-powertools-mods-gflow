---
name: video-production
description: >-
  Plan and produce multi-shot videos with Google Flow (`agy-gflow` MCP) using reusable Characters,
  image-to-video UUID chaining, credit caps (`max_credits`), and credit-free local TTS/assembly/captions.
---

# Video Production Workflow (`agy-gflow`)

Use this workflow when the user wants a multi-shot narrative, storyboard-to-video pipeline, or consistent character video built on `gflow-cli`.

## Step 1: Safety & Budget Alignment

1. Check `gflow_auth_status` and `gflow_get_credits` (both spend 0 credits).
2. Confirm `--no-spend` status with the user before any Veo video generation, and establish a per-shot `max_credits` ceiling.
3. Recommend locking a single `project` ID (`GFLOW_CLI_PROJECT` or explicit `project` argument) across all shots so Character references and image-to-video UUID chaining stay inside one Flow project.

## Step 2: Asset & Character Preparation (Zero Veo Credits)

1. Generate still keyframes first using `gflow_generate_image` (images do not spend Veo credits).
2. For recurring subjects, inspect existing characters with `gflow_character_list` or create one with `gflow_character_create`, then pass paired `reference_entities` + `reference_entity_names` (or `@Name` in prompts).
3. Verify generated stills look right before chaining them into video.

## Step 3: Shot Generation & Chaining

1. Animate approved keyframes with `gflow_generate_video(mode="i2v", initial_frame=<image_uuid>, ...)`, passing `model="veo-lite"` or `model="omni_1_2_flash"`.
2. Use `wait=false` for long clips and poll `tasks/get`; never run parallel jobs on the same `--profile`.
3. To extend an existing clip cleanly, use `gflow_extend_video` (`3–10` seconds per segment) with `max_credits`.
4. If an error returns `charged: "maybe"` or `next_action: "reconcile"`, check the project catalog before retrying.

## Step 4: Credit-Free Post-Production (Local)

- Generate voiceover narration without Flow credits via `gflow_voice_tts`.
- Concatenate clips and mix background music + voiceover with audio ducking via `gflow_video_assemble`.
- Burn in subtitles locally via `gflow_video_captions`.
