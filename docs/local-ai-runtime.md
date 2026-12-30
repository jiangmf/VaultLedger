# Local AI Runtime Guide

VaultLedger's desktop app includes a **self-contained, one-click local AI runtime** powered by [`llama.cpp`](https://github.com/ggml-org/llama.cpp) (`llama-server.exe`) and **Qwen3-VL** vision-language models. Everything runs locally on your own hardware — no Ollama install required, no API keys, and zero financial data ever leaves your machine.

> **Web Browser Note**: Local AI runtime management requires the Electron desktop app (`VaultLedger-*-portable.exe` or `npm run electron:dev`). In a standard web browser, CSV and PDF ingestion still work using deterministic parsing, user rules, and Canadian keyword classification.

---

## 1. Supported Hardware & Model Presets

Open **System → Local AI Runtime** inside the Electron app. VaultLedger automatically probes your GPU and VRAM and selects the recommended compute backend (`CUDA` for NVIDIA, `Vulkan` for AMD/Intel GPUs, or `CPU` fallback).

| Model Preset | Quantization | Est. Disk Size | Context / Slots | Est. Peak VRAM | Best For |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Qwen3-VL-8B-Instruct** *(Default)* | `Q4_K_M` + vision projector | ~6.1 GB | 8K ctx · 1 slot | ~8.2 GB | Maximum accuracy on 12 GB+ GPUs (e.g., RTX 4070) |
| **Qwen3-VL-4B-Instruct** | `Q4_K_M` + vision projector | ~3.3 GB | 16K ctx · 2 slots | ~5.6 GB | Faster throughput or 6–8 GB VRAM GPUs |

All runtime binaries and GGUF model weights are stored privately in:
```text
%APPDATA%\financial-tracker\ai\
```
They are **never** included inside `vault.enc.json` or synced to Google Drive.

---

## 2. One-Click Setup

1. Navigate to **System → Local AI Runtime**.
2. Choose your preferred **Model Preset** (`Qwen3-VL-8B` or `Qwen3-VL-4B`) and **Compute Backend** (`Auto`, `CUDA`, `Vulkan`, or `CPU`).
3. Click **Set Up Local AI (One-Click)**.
   - Downloads the newest compatible `llama.cpp` Windows x64 release binary (selecting a release containing the required Windows CUDA/Vulkan/CPU assets plus `cudart` libraries for CUDA).
   - Downloads the GGUF model weights and vision `mmproj` projector with automatic HTTP resume support and SHA-256 verification.
4. Once installed, VaultLedger automatically starts `llama-server.exe` on demand when you import a statement, and automatically unloads it after **5 minutes of inactivity** to free GPU VRAM.

---

## 3. Performance & Multi-PDF VRAM Stability (`electron/localAi.cjs`)

Large multi-PDF statement batches (12–48 statements in a single queue) can cause naive local LLM servers to slow down over time due to KV-cache / prompt-cache fragmentation. VaultLedger prevents this automatically:

- **Stateless Prompting**: Probes `llama-server --help` at startup and passes `--cache-ram 0` and `--ctx-checkpoints 0` (when supported), and sends `cache_prompt: false` on every request so old pages never bloat RAM/VRAM.
- **Right-Sized Context**: Allocates `8192` tokens per slot (`Qwen3-VL-8B`) to keep peak VRAM comfortably under 12 GB with room for desktop graphics.
- **Automatic Worker Recycling**: After **16 vision requests**, once `inFlightRequests === 0`, the sidecar cleanly recycles `llama-server.exe` to reset GPU memory allocator fragmentation.
- **Cross-File Session Caching**: Merchant text classifications and `20×20` PDF icon templates are cached in memory across all files in an import queue, dramatically cutting total LLM calls after the first statement.

---

## 4. Security Architecture

- **Strict Loopback Binding**: `llama-server.exe` listens only on `127.0.0.1:<ephemeralPort>`.
- **Per-Launch Random API Key**: A freshly generated 256-bit random `--api-key` is passed on launch and attached only by `electron/localAi.cjs` in the Electron main process.
- **Clean Shutdown**: Closing VaultLedger automatically terminates the child `llama-server.exe` process so no zombie GPU process remains running.

---

## 5. Troubleshooting

| Symptom | Fix |
| :--- | :--- |
| **CUDA asset download fails or driver too old** | Switch Backend to **Vulkan** (works on almost all modern NVIDIA/AMD/Intel GPUs without CUDA toolkit dependencies) or update NVIDIA drivers. |
| **Out of VRAM on an 8 GB GPU** | Switch Model Preset to **Qwen3-VL-4B-Instruct** (~5.6 GB VRAM) and click **Install / Switch Model**. |
| **Slow PDF parsing on CPU-only machine** | Native-text PDFs still parse rows deterministically in milliseconds; you can also disable "Use Local AI" inside the Import Modal to run instant Rules + Keyword classification. |
| **Want to reclaim disk space** | Open **Local AI Runtime** and click **Uninstall Local AI** to delete `%APPDATA%\financial-tracker\ai\` completely. |
