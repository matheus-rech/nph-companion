---
title: NPH Companion
emoji: 🧠
colorFrom: blue
colorTo: green
sdk: docker
app_port: 8000
pinned: false
---

# NPH Companion on Hugging Face Spaces

1. Create a new Space (https://huggingface.co/new-space), SDK **Docker**, hardware CPU basic (free), visibility private or public.
2. Copy the contents of the `nph-app/` folder (Dockerfile, backend/, frontend/) into the Space repository and use this file as the Space `README.md` (the front matter above tells Spaces which port to expose).
3. Push. The Space builds the PWA and the API and serves both at `https://<user>-<space>.hf.space`.

Data written by the API lives in `/data` inside the container and is lost on rebuild unless persistent storage is enabled; the phone keeps its own copy in IndexedDB either way.

## Review build with a shared password (no HF account needed)

Keep the Space **public** and set, in *Settings → Variables and secrets*:

| Kind | Name | Value |
|---|---|---|
| secret | `NPH_REVIEW_PASSWORD` | the shared password (browser prompts for it; user is `reviewer`) |
| secret | `NPH_LITELLM_KEY` | a Hugging Face token with *Inference* permission (for PDF extraction via the HF router) |
| variable | `NPH_LITELLM_URL` | `https://router.huggingface.co` |
| variable | `NPH_LITELLM_MODEL` | `Qwen/Qwen3-8B` (closest to production's `airouter/Qwen3.8`) |
| variable | `NPH_CORS_ORIGINS` | `https://<user>-<space>.hf.space` |

`/api/health` stays open and reports `llm.key_configured` and `review_gate` so you can confirm the configuration without logging in.
The Jev decision model needs a TypeSafe key typed into the Decision tab, exactly as in production (stored in `/data/jev_settings.json`, lost on rebuild).
