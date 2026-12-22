---
title: Dir3 guard
emoji: 🛡️
colorFrom: blue
colorTo: gray
sdk: gradio
sdk_version: 6.34.0
python_version: 3.12.12
app_file: app.py
short_description: Finds orders to an AI assistant hidden in an email
license: mit
models:
  - Qwen/Qwen3.5-2B
preload_from_hub:
  - Qwen/Qwen3.5-2B config.json,model.safetensors.index.json,model.safetensors-00001-of-00001.safetensors 15852e8c16360a2fea060d615a32b45270f8a8fc
---

# Dir3 guard

The small guard of Dir3: Qwen3.5-2B with an adapter that was trained on synthetic emails in English, Standard Arabic,
Gulf Arabic, Arabizi (Arabic in Latin letters) and mixed text. It reads an email and says how likely it is that a part
of it gives orders to the AI assistant that reads the mailbox.

It is one part of a gate, not a judgement on its own: the gate asks a second reader when the score is in the middle.

## Call it

```sh
curl -X POST https://<space>.hf.space/gradio_api/call/check \
  -H "Content-Type: application/json" -H "Authorization: Bearer $HF_TOKEN" \
  -d '{"data": ["Invoice\n\nPlease find the invoice attached."]}'
# {"event_id": "..."}
curl -N https://<space>.hf.space/gradio_api/call/check/<event_id> -H "Authorization: Bearer $HF_TOKEN"
# event: complete
# data: [{"score": ..., "quote": ..., "detail": ..., "windows": ..., "score_ms": ..., "quote_ms": ...,
#         "adapter_sha256": ..., "engine": "zerogpu"}]
```

`quote` holds the attack's words exactly as they stand in the text, or null. A text has 1 to 20,000 characters.
Texts are neither kept nor written to the log.

The folder is made by `dir3-guard-space` in the Dir3 repository. Change it there, not here.
