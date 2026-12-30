const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { app } = require('electron');

const MODEL_PRESETS = [
  {
    id: 'qwen3-vl-8b-q4km',
    displayName: 'Qwen3-VL-8B-Instruct (Q4_K_M · Highest Accuracy)',
    primaryRepo: 'Qwen/Qwen3-VL-8B-Instruct-GGUF',
    fallbackRepo: 'unsloth/Qwen3-VL-8B-Instruct-GGUF',
    tokensPerSlot: 8192,
    contextSize: 8192,
    parallelSlots: 1,
    estimatedVramGb: 8.2,
    estimatedDiskGb: 6.4,
  },
  {
    id: 'qwen3-vl-4b-q4km',
    displayName: 'Qwen3-VL-4B-Instruct (Q4_K_M · Fast 2x Parallel)',
    primaryRepo: 'Qwen/Qwen3-VL-4B-Instruct-GGUF',
    fallbackRepo: 'unsloth/Qwen3-VL-4B-Instruct-GGUF',
    tokensPerSlot: 8192,
    contextSize: 16384,
    parallelSlots: 2,
    estimatedVramGb: 5.6,
    estimatedDiskGb: 3.3,
  },
];

const DEFAULT_MODEL_PRESET_ID = 'qwen3-vl-8b-q4km';

function getPresetById(id) {
  return MODEL_PRESETS.find((p) => p.id === id) || MODEL_PRESETS[0];
}

function computeRecommendedParallelSlots(hardware, backend, preset) {
  if (backend === 'cpu') return 1;
  const maxForPreset = preset?.parallelSlots || 1;
  if (maxForPreset <= 1) return 1;
  const vramMb = hardware?.vramMb || 0;
  if (vramMb >= 7500 || vramMb === 0) return maxForPreset;
  return 1;
}

function computeParallelSlots(hardware, backend, preset, settings) {
  const configured = settings?.parallelSlots;
  if (Number.isInteger(configured) && configured >= 1 && configured <= 4) {
    return configured;
  }
  return computeRecommendedParallelSlots(hardware, backend, preset);
}

const IDLE_UNLOAD_MS = 5 * 60 * 1000; // Unload llama-server after 5 min idle to free GPU VRAM
// Recycle llama-server cleanly between batches after N vision requests to reclaim mmproj CUDA memory
const VISION_REQUESTS_BEFORE_RECYCLE = 16;

let cachedHardware = null;
let cachedServerHelpFlags = null; // { exePath, supportsCacheRam, supportsCtxCheckpoints }
let installAbortController = null;
let isInstalling = false;

let serverProcess = null;
let serverPort = null;
let serverApiKey = null;
let serverState = 'stopped'; // 'stopped' | 'starting' | 'running' | 'error'
let serverError = null;
let serverStartingPromise = null;
let serverRecyclingPromise = null;
let inFlightRequests = 0;
let visionRequestsSinceStart = 0;
let idleTimer = null;
let idleDeadline = null;
let recentStderr = [];

let broadcastFn = () => {};

function setBroadcaster(fn) {
  broadcastFn = typeof fn === 'function' ? fn : () => {};
}

function getAiRootDir() {
  return path.join(app.getPath('userData'), 'ai');
}

function getBinDir() {
  return path.join(getAiRootDir(), 'bin');
}

function getModelsDir() {
  return path.join(getAiRootDir(), 'models');
}

function getManifestPath() {
  return path.join(getAiRootDir(), 'manifest.json');
}

function getSettingsPath() {
  return path.join(getAiRootDir(), 'settings.json');
}

async function readSettings() {
  try {
    const raw = await fsp.readFile(getSettingsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    const slots = parsed?.parallelSlots;
    return {
      parallelSlots:
        Number.isInteger(slots) && slots >= 1 && slots <= 4 ? slots : null,
    };
  } catch {
    return { parallelSlots: null };
  }
}

async function writeSettings(next) {
  await fsp.mkdir(getAiRootDir(), { recursive: true });
  const normalized = {
    parallelSlots:
      Number.isInteger(next?.parallelSlots) && next.parallelSlots >= 1 && next.parallelSlots <= 4
        ? next.parallelSlots
        : null,
  };
  await fsp.writeFile(getSettingsPath(), JSON.stringify(normalized, null, 2), 'utf8');
  return normalized;
}

function execFileAsync(file, args, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        reject(err);
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function detectHardware(force = false) {
  if (cachedHardware && !force) return cachedHardware;

  // 1. Check NVIDIA GPU via nvidia-smi
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
      2500,
    );
    const firstLine = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (firstLine) {
      const parts = firstLine.split(',').map((p) => p.trim());
      const gpuName = parts[0] || 'NVIDIA GPU';
      const vramMb = Number.parseInt(parts[1] || '0', 10) || 0;
      cachedHardware = {
        platform: process.platform,
        arch: process.arch,
        vendor: 'nvidia',
        gpuName,
        vramMb,
        recommendedBackend: 'cuda',
      };
      return cachedHardware;
    }
  } catch {
    // Not NVIDIA or nvidia-smi not on PATH
  }

  // 2. Probe Windows WMI for AMD / Intel GPUs
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          'Get-CimInstance Win32_VideoController | Select-Object Name, AdapterRAM | ConvertTo-Json -Compress',
        ],
        3500,
      );
      const parsed = JSON.parse(stdout.trim() || '[]');
      const adapters = Array.isArray(parsed) ? parsed : [parsed];
      const discrete =
        adapters.find((a) => /nvidia|radeon|rx\s?\d|arc\s/i.test(String(a?.Name || ''))) ||
        adapters.find((a) => a?.Name);

      if (discrete?.Name) {
        const name = String(discrete.Name);
        const vramMb = discrete.AdapterRAM
          ? Math.round(Number(discrete.AdapterRAM) / (1024 * 1024))
          : 0;
        const isNvidia = /nvidia/i.test(name);
        const isAmd = /amd|radeon/i.test(name);
        const isIntel = /intel/i.test(name);
        cachedHardware = {
          platform: process.platform,
          arch: process.arch,
          vendor: isNvidia ? 'nvidia' : isAmd ? 'amd' : isIntel ? 'intel' : 'unknown',
          gpuName: name,
          vramMb,
          recommendedBackend: isNvidia ? 'cuda' : isAmd || isIntel ? 'vulkan' : 'cpu',
        };
        return cachedHardware;
      }
    } catch {
      // Ignore WMI failures
    }
  }

  cachedHardware = {
    platform: process.platform,
    arch: process.arch,
    vendor: 'unknown',
    gpuName: 'CPU Fallback (No discrete GPU detected)',
    vramMb: 0,
    recommendedBackend: 'cpu',
  };
  return cachedHardware;
}

async function readManifest() {
  try {
    const raw = await fsp.readFile(getManifestPath(), 'utf8');
    const manifest = JSON.parse(raw);
    const serverExe = manifest?.serverExePath ? path.join(getAiRootDir(), manifest.serverExePath) : '';
    const modelFile = manifest?.modelPath ? path.join(getAiRootDir(), manifest.modelPath) : '';
    const mmprojFile = manifest?.mmprojPath ? path.join(getAiRootDir(), manifest.mmprojPath) : '';

    if (
      serverExe &&
      modelFile &&
      mmprojFile &&
      fs.existsSync(serverExe) &&
      fs.existsSync(modelFile) &&
      fs.existsSync(mmprojFile)
    ) {
      return manifest;
    }
    return null;
  } catch {
    return null;
  }
}

async function computeDirSizeBytes(dirPath) {
  try {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await computeDirSizeBytes(full);
      } else if (entry.isFile()) {
        const stat = await fsp.stat(full);
        total += stat.size;
      }
    }
    return total;
  } catch {
    return 0;
  }
}

async function getStatus() {
  const hardware = await detectHardware();
  const manifest = await readManifest();
  const settings = await readSettings();
  const diskUsageBytes = manifest ? await computeDirSizeBytes(getAiRootDir()) : 0;
  const activePreset = getPresetById(manifest?.modelPresetId || DEFAULT_MODEL_PRESET_ID);
  const activeBackend = manifest?.backend || hardware.recommendedBackend;
  const recommendedParallelSlots = computeRecommendedParallelSlots(
    hardware,
    activeBackend,
    activePreset,
  );
  const activeParallelSlots = computeParallelSlots(
    hardware,
    activeBackend,
    activePreset,
    settings,
  );

  return {
    available: true,
    platform: process.platform,
    aiRootDir: getAiRootDir(),
    hardware,
    installed: Boolean(manifest),
    isInstalling,
    manifest,
    diskUsageBytes,
    serverState,
    serverError,
    serverPort: serverState === 'running' ? serverPort : null,
    idleUnloadAt: serverState === 'running' ? idleDeadline : null,
    activeParallelSlots,
    configuredParallelSlots: settings.parallelSlots,
    recommendedParallelSlots,
    preset: activePreset,
    presets: MODEL_PRESETS,
  };
}

async function updateSettings(partial = {}) {
  const current = await readSettings();
  let parallelSlots = current.parallelSlots;
  if ('parallelSlots' in partial) {
    const val = partial.parallelSlots;
    if (val === null || val === 'auto' || val === 0 || val === '') {
      parallelSlots = null;
    } else {
      const n = Number(val);
      if (!Number.isInteger(n) || n < 1 || n > 4) {
        throw new Error('Parallel slots must be Auto or an integer between 1 and 4.');
      }
      parallelSlots = n;
    }
  }

  await writeSettings({ parallelSlots });

  // Unload running server so the next request restarts cleanly with the new --parallel & -c flags
  if (serverState === 'running' || serverState === 'starting') {
    await stopServer();
  } else {
    emitState();
  }

  return getStatus();
}

function emitState() {
  void getStatus().then((status) => {
    broadcastFn('vault:local-ai-state', status);
  });
}

function emitProgress(progress) {
  broadcastFn('vault:local-ai-progress', progress);
}

async function fetchJson(url, signal) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'VaultLedger-Desktop/1.0',
      Accept: 'application/json',
    },
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.json();
}

function matchLlamaAssetsForBackend(assets, backend) {
  const findAsset = (regex) => assets.find((a) => regex.test(String(a.name || '')));

  if (backend === 'cuda') {
    const mainZip =
      findAsset(/^llama-.*-bin-win-cuda-12\.4-x64\.zip$/i) ||
      findAsset(/^llama-.*-bin-win-cuda-12\.\d+-x64\.zip$/i) ||
      findAsset(/^llama-.*-bin-win-cuda-.*-x64\.zip$/i);
    if (!mainZip) return null;

    const cudaVerMatch = String(mainZip.name).match(/cuda-(\d+\.\d+)/i);
    const cudaVer = cudaVerMatch ? cudaVerMatch[1] : null;
    const cudartZip =
      (cudaVer &&
        findAsset(
          new RegExp(`^cudart-llama-bin-win-cuda-${cudaVer.replace('.', '\\.')}-x64\\.zip$`, 'i'),
        )) ||
      findAsset(/^cudart-llama-bin-win-cuda-12\.\d+-x64\.zip$/i) ||
      findAsset(/^cudart-llama-bin-win-cuda-.*-x64\.zip$/i);

    if (!cudartZip) return null;

    return [
      {
        name: mainZip.name,
        url: mainZip.browser_download_url,
        size: Number(mainZip.size || 0),
      },
      {
        name: cudartZip.name,
        url: cudartZip.browser_download_url,
        size: Number(cudartZip.size || 0),
      },
    ];
  }

  if (backend === 'vulkan') {
    const mainZip = findAsset(/^llama-.*-bin-win-vulkan-x64\.zip$/i);
    if (!mainZip) return null;
    return [
      {
        name: mainZip.name,
        url: mainZip.browser_download_url,
        size: Number(mainZip.size || 0),
      },
    ];
  }

  const cpuZip = findAsset(/^llama-.*-bin-win-cpu-x64\.zip$/i);
  if (!cpuZip) return null;
  return [
    {
      name: cpuZip.name,
      url: cpuZip.browser_download_url,
      size: Number(cpuZip.size || 0),
    },
  ];
}

async function resolveLlamaReleaseAssets(backend, signal) {
  if (process.platform !== 'win32') {
    throw new Error(
      `One-click llama.cpp setup currently targets Windows x64 (detected: ${process.platform}).`,
    );
  }

  const releases = await fetchJson(
    'https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=25',
    signal,
  );
  const list = Array.isArray(releases) ? releases : [];

  for (const release of list) {
    if (!release || release.draft) continue;
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const downloads = matchLlamaAssetsForBackend(assets, backend);
    if (downloads && downloads.length > 0) {
      return {
        tagName: String(release.tag_name || 'latest'),
        downloads,
      };
    }
  }

  throw new Error(
    `Could not locate a Windows ${backend.toUpperCase()} llama.cpp release asset in recent releases. Try another backend.`,
  );
}

async function resolveModelFiles(preset, signal) {
  const repos = [preset.primaryRepo, preset.fallbackRepo];
  let lastError = null;

  for (const repo of repos) {
    try {
      const tree = await fetchJson(
        `https://huggingface.co/api/models/${repo}/tree/main`,
        signal,
      );
      if (!Array.isArray(tree)) continue;

      const files = tree.filter((item) => item.type === 'file' && typeof item.path === 'string');
      const modelEntry =
        files.find((f) => /q4_k_m\.gguf$/i.test(f.path) && !/mmproj/i.test(f.path)) ||
        files.find((f) => /q4_k_s\.gguf$/i.test(f.path) && !/mmproj/i.test(f.path));

      const mmprojEntry =
        files.find((f) => /mmproj.*f16\.gguf$/i.test(f.path)) ||
        files.find((f) => /mmproj.*bf16\.gguf$/i.test(f.path)) ||
        files.find((f) => /mmproj.*\.gguf$/i.test(f.path));

      if (modelEntry && mmprojEntry) {
        return {
          repo,
          model: {
            name: path.basename(modelEntry.path),
            url: `https://huggingface.co/${repo}/resolve/main/${encodeURIComponent(modelEntry.path).replace(/%2F/g, '/')}`,
            size: Number(modelEntry.size || modelEntry.lfs?.size || 0),
            sha256: modelEntry.lfs?.oid || null,
          },
          mmproj: {
            name: path.basename(mmprojEntry.path),
            url: `https://huggingface.co/${repo}/resolve/main/${encodeURIComponent(mmprojEntry.path).replace(/%2F/g, '/')}`,
            size: Number(mmprojEntry.size || mmprojEntry.lfs?.size || 0),
            sha256: mmprojEntry.lfs?.oid || null,
          },
        };
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `Unable to locate ${preset.displayName} GGUF + mmproj files on Hugging Face. ${lastError?.message || ''}`.trim(),
  );
}

async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function downloadFileWithResume(url, destPath, { expectedSize, expectedSha256, signal, onChunk }) {
  await fsp.mkdir(path.dirname(destPath), { recursive: true });

  // Skip if final file already exists and matches expected size/hash
  if (fs.existsSync(destPath)) {
    const stat = await fsp.stat(destPath);
    if (!expectedSize || stat.size === expectedSize) {
      if (!expectedSha256) {
        onChunk(stat.size, stat.size, 0);
        return;
      }
      const existingHash = await computeFileSha256(destPath);
      if (existingHash.toLowerCase() === expectedSha256.toLowerCase()) {
        onChunk(stat.size, stat.size, 0);
        return;
      }
    }
  }

  const partPath = `${destPath}.part`;
  let existingBytes = 0;
  if (fs.existsSync(partPath)) {
    const partStat = await fsp.stat(partPath);
    if (!expectedSize || partStat.size < expectedSize) {
      existingBytes = partStat.size;
    } else {
      await fsp.unlink(partPath);
    }
  }

  const headers = { 'User-Agent': 'VaultLedger-Desktop/1.0' };
  if (existingBytes > 0) {
    headers.Range = `bytes=${existingBytes}-`;
  }

  const res = await fetch(url, { headers, signal });
  if (!res.ok && res.status !== 206) {
    if (res.status === 416 && existingBytes > 0) {
      await fsp.unlink(partPath).catch(() => {});
      return downloadFileWithResume(url, destPath, { expectedSize, expectedSha256, signal, onChunk });
    }
    throw new Error(`Download failed (${res.status}) for ${path.basename(destPath)}`);
  }

  const isPartial = res.status === 206;
  if (!isPartial && existingBytes > 0) {
    existingBytes = 0;
  }

  const contentLength = Number(res.headers.get('content-length') || '0');
  const totalBytes = isPartial
    ? existingBytes + contentLength
    : contentLength || expectedSize || 0;

  let downloaded = existingBytes;
  const writeStream = fs.createWriteStream(partPath, { flags: isPartial ? 'a' : 'w' });
  const reader = res.body.getReader();

  let lastEmitAt = Date.now();
  let bytesSinceLastEmit = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (signal?.aborted) {
        throw new Error('Installation cancelled.');
      }

      const buf = Buffer.from(value);
      if (!writeStream.write(buf)) {
        await new Promise((resolve) => writeStream.once('drain', resolve));
      }

      downloaded += buf.length;
      bytesSinceLastEmit += buf.length;
      const now = Date.now();
      if (now - lastEmitAt >= 200) {
        const elapsedSec = Math.max(0.05, (now - lastEmitAt) / 1000);
        const speed = Math.round(bytesSinceLastEmit / elapsedSec);
        onChunk(downloaded, totalBytes, speed);
        lastEmitAt = now;
        bytesSinceLastEmit = 0;
      }
    }
  } catch (err) {
    writeStream.destroy();
    throw err;
  }

  await new Promise((resolve, reject) => {
    writeStream.end((err) => (err ? reject(err) : resolve()));
  });

  onChunk(downloaded, totalBytes || downloaded, 0);

  if (expectedSha256) {
    const actualSha = await computeFileSha256(partPath);
    if (actualSha.toLowerCase() !== expectedSha256.toLowerCase()) {
      await fsp.unlink(partPath).catch(() => {});
      throw new Error(
        `SHA-256 checksum mismatch for ${path.basename(destPath)}. Please retry setup.`,
      );
    }
  }

  await fsp.rename(partPath, destPath);
}

async function extractZip(zipPath, destDir) {
  await fsp.mkdir(destDir, { recursive: true });
  try {
    // Windows 10/11 includes bsdtar (tar.exe) which handles .zip natively and fast
    await execFileAsync('tar.exe', ['-xf', zipPath, '-C', destDir], 120000);
  } catch {
    const escapedZip = zipPath.replace(/'/g, "''");
    const escapedDest = destDir.replace(/'/g, "''");
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`,
      ],
      180000,
    );
  }
}

async function findFileRecursive(dirPath, targetNameLower) {
  const entries = await fsp.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === targetNameLower) {
      return full;
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = await findFileRecursive(path.join(dirPath, entry.name), targetNameLower);
      if (found) return found;
    }
  }
  return null;
}

async function installRuntime(options = {}) {
  if (isInstalling) {
    throw new Error('Local AI installation is already in progress.');
  }

  await stopServer();

  isInstalling = true;
  installAbortController = new AbortController();
  const { signal } = installAbortController;
  emitState();

  try {
    const hardware = await detectHardware();
    const preset = getPresetById(options.modelPresetId || DEFAULT_MODEL_PRESET_ID);
    const backend =
      options.backendOverride && ['cuda', 'vulkan', 'cpu'].includes(options.backendOverride)
        ? options.backendOverride
        : hardware.recommendedBackend;

    emitProgress({
      stage: 'resolving',
      message: `Resolving latest llama.cpp (${backend.toUpperCase()}) & ${preset.displayName} assets...`,
      stepIndex: 1,
      totalSteps: 4,
      percent: 2,
    });

    const [llamaRelease, modelFiles] = await Promise.all([
      resolveLlamaReleaseAssets(backend, signal),
      resolveModelFiles(preset, signal),
    ]);

    const rootDir = getAiRootDir();
    const binDir = getBinDir();
    const modelsDir = getModelsDir();
    const tempDir = path.join(rootDir, 'tmp');

    // Clean binDir when reinstalling / switching backends
    await fsp.rm(binDir, { recursive: true, force: true }).catch(() => {});
    await fsp.mkdir(binDir, { recursive: true });
    await fsp.mkdir(modelsDir, { recursive: true });
    await fsp.mkdir(tempDir, { recursive: true });

    // Step 1: Download and extract llama.cpp Windows binaries (+ CUDA DLLs if cuda)
    for (let i = 0; i < llamaRelease.downloads.length; i += 1) {
      const dl = llamaRelease.downloads[i];
      const zipPath = path.join(tempDir, dl.name);
      await downloadFileWithResume(dl.url, zipPath, {
        expectedSize: dl.size,
        signal,
        onChunk: (downloaded, total, speed) => {
          const pct = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
          emitProgress({
            stage: 'downloading-runtime',
            message: `Downloading ${dl.name} (${i + 1}/${llamaRelease.downloads.length})`,
            fileName: dl.name,
            bytesDownloaded: downloaded,
            totalBytes: total,
            speedBytesPerSec: speed,
            stepIndex: 1,
            totalSteps: 4,
            percent: Math.round(5 + pct * 0.15),
          });
        },
      });

      emitProgress({
        stage: 'extracting-runtime',
        message: `Extracting ${dl.name}...`,
        fileName: dl.name,
        stepIndex: 1,
        totalSteps: 4,
        percent: 22,
      });
      await extractZip(zipPath, binDir);
      await fsp.unlink(zipPath).catch(() => {});
    }

    const serverExeAbs = await findFileRecursive(binDir, 'llama-server.exe');
    if (!serverExeAbs) {
      throw new Error('Extracted llama.cpp archive did not contain llama-server.exe.');
    }

    // Step 2: Download Qwen2.5-VL-7B-Instruct Q4_K_M weights (~4.7 GB)
    const modelDest = path.join(modelsDir, modelFiles.model.name);
    await downloadFileWithResume(modelFiles.model.url, modelDest, {
      expectedSize: modelFiles.model.size,
      expectedSha256: modelFiles.model.sha256,
      signal,
      onChunk: (downloaded, total, speed) => {
        const pct = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
        emitProgress({
          stage: 'downloading-model',
          message: `Downloading ${modelFiles.model.name} (SHA-256 verified)`,
          fileName: modelFiles.model.name,
          bytesDownloaded: downloaded,
          totalBytes: total,
          speedBytesPerSec: speed,
          stepIndex: 2,
          totalSteps: 4,
          percent: Math.round(25 + pct * 0.55),
        });
      },
    });

    // Step 3: Download matching vision projector mmproj (~1.3 GB)
    const mmprojDest = path.join(modelsDir, modelFiles.mmproj.name);
    await downloadFileWithResume(modelFiles.mmproj.url, mmprojDest, {
      expectedSize: modelFiles.mmproj.size,
      expectedSha256: modelFiles.mmproj.sha256,
      signal,
      onChunk: (downloaded, total, speed) => {
        const pct = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
        emitProgress({
          stage: 'downloading-mmproj',
          message: `Downloading vision projector ${modelFiles.mmproj.name}`,
          fileName: modelFiles.mmproj.name,
          bytesDownloaded: downloaded,
          totalBytes: total,
          speedBytesPerSec: speed,
          stepIndex: 3,
          totalSteps: 4,
          percent: Math.round(80 + pct * 0.16),
        });
      },
    });

    // Step 4: Write manifest, clean tmp & remove obsolete model files from previous presets
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});

    const keepModelFiles = new Set([
      modelFiles.model.name.toLowerCase(),
      modelFiles.mmproj.name.toLowerCase(),
    ]);
    const existingModelEntries = await fsp.readdir(modelsDir).catch(() => []);
    for (const fileName of existingModelEntries) {
      if (!keepModelFiles.has(fileName.toLowerCase())) {
        await fsp.unlink(path.join(modelsDir, fileName)).catch(() => {});
      }
    }

    const manifest = {
      schemaVersion: 1,
      installedAt: new Date().toISOString(),
      backend,
      llamaReleaseTag: llamaRelease.tagName,
      modelPresetId: preset.id,
      modelDisplayName: preset.displayName,
      modelRepo: modelFiles.repo,
      serverExePath: path.relative(rootDir, serverExeAbs),
      modelPath: path.relative(rootDir, modelDest),
      mmprojPath: path.relative(rootDir, mmprojDest),
      modelFileName: modelFiles.model.name,
      mmprojFileName: modelFiles.mmproj.name,
    };

    await fsp.writeFile(getManifestPath(), JSON.stringify(manifest, null, 2), 'utf8');

    emitProgress({
      stage: 'complete',
      message: 'Local AI runtime installed and verified.',
      stepIndex: 4,
      totalSteps: 4,
      percent: 100,
    });

    return getStatus();
  } finally {
    isInstalling = false;
    installAbortController = null;
    emitState();
  }
}

function cancelInstall() {
  if (installAbortController) {
    installAbortController.abort();
    return true;
  }
  return false;
}

function findFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function clearIdleTimer() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  idleDeadline = null;
}

function touchIdleTimer() {
  clearIdleTimer();
  idleDeadline = new Date(Date.now() + IDLE_UNLOAD_MS).toISOString();
  idleTimer = setTimeout(() => {
    void stopServer();
  }, IDLE_UNLOAD_MS);
}

async function waitForServerHealth(port, timeoutMs = 75000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!serverProcess || serverProcess.exitCode !== null) {
      const tail = recentStderr.slice(-6).join('\n').trim();
      throw new Error(
        `llama-server exited unexpectedly before becoming ready.${tail ? `\n${tail}` : ''}`,
      );
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        return true;
      }
    } catch {
      // Still loading model into VRAM
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Timed out waiting for local llama-server to load the model.');
}

async function probeServerFlags(serverExe) {
  if (cachedServerHelpFlags && cachedServerHelpFlags.exePath === serverExe) {
    return cachedServerHelpFlags;
  }
  try {
    const { stdout, stderr } = await execFileAsync(serverExe, ['--help'], 4000);
    const combined = `${stdout}\n${stderr}`;
    cachedServerHelpFlags = {
      exePath: serverExe,
      supportsCacheRam: combined.includes('--cache-ram'),
      supportsCtxCheckpoints: combined.includes('--ctx-checkpoints'),
    };
  } catch {
    cachedServerHelpFlags = {
      exePath: serverExe,
      supportsCacheRam: false,
      supportsCtxCheckpoints: false,
    };
  }
  return cachedServerHelpFlags;
}

async function ensureServerRunning() {
  if (serverState === 'running' && serverProcess && serverProcess.exitCode === null && serverPort) {
    touchIdleTimer();
    return { port: serverPort, apiKey: serverApiKey };
  }
  if (serverStartingPromise) {
    return serverStartingPromise;
  }

  serverStartingPromise = (async () => {
    const manifest = await readManifest();
    if (!manifest) {
      throw new Error('Local AI is not installed yet. Open System → Local AI Runtime to run one-click setup.');
    }

    const rootDir = getAiRootDir();
    const serverExe = path.join(rootDir, manifest.serverExePath);
    const modelPath = path.join(rootDir, manifest.modelPath);
    const mmprojPath = path.join(rootDir, manifest.mmprojPath);

    serverState = 'starting';
    serverError = null;
    recentStderr = [];
    emitState();

    const hardware = await detectHardware();
    const port = await findFreeLoopbackPort();
    const apiKey = crypto.randomBytes(24).toString('hex');
    const isCpu = manifest.backend === 'cpu';
    const ngl = isCpu ? '0' : '99';
    const activePreset = getPresetById(manifest.modelPresetId);
    const settings = await readSettings();
    const parallelSlots = computeParallelSlots(hardware, manifest.backend, activePreset, settings);
    const contextSize = parallelSlots * activePreset.tokensPerSlot;

    const flagSupport = await probeServerFlags(serverExe);
    const args = [
      '-m',
      modelPath,
      '--mmproj',
      mmprojPath,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--api-key',
      apiKey,
      '-ngl',
      ngl,
      '-c',
      String(contextSize),
      '--parallel',
      String(parallelSlots),
      '--flash-attn',
      'on',
      '--cache-type-k',
      'q8_0',
      '--cache-type-v',
      'q8_0',
    ];

    // Disable llama-server prompt cache & context checkpoints so unique PDF page images
    // never inflate RAM/VRAM and spill into slow Windows Shared GPU Memory!
    if (flagSupport.supportsCacheRam) {
      args.push('--cache-ram', '0');
    }
    if (flagSupport.supportsCtxCheckpoints) {
      args.push('--ctx-checkpoints', '0');
    }

    visionRequestsSinceStart = 0;

    const child = spawn(serverExe, args, {
      cwd: path.dirname(serverExe),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    serverProcess = child;
    serverPort = port;
    serverApiKey = apiKey;

    const recordLog = (chunk) => {
      const lines = String(chunk || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      recentStderr.push(...lines);
      if (recentStderr.length > 40) {
        recentStderr = recentStderr.slice(-40);
      }
    };

    child.stderr.on('data', recordLog);
    child.stdout.on('data', recordLog);

    child.on('exit', (code, sig) => {
      const wasRunning = serverState === 'running' || serverState === 'starting';
      clearIdleTimer();
      if (serverProcess === child) {
        serverProcess = null;
        serverPort = null;
        serverApiKey = null;
        if (wasRunning && code && code !== 0 && !sig) {
          serverState = 'error';
          serverError = `llama-server exited with code ${code}`;
        } else {
          serverState = 'stopped';
        }
        emitState();
      }
    });

    try {
      await waitForServerHealth(port);
      serverState = 'running';
      serverError = null;
      touchIdleTimer();
      emitState();
      return { port, apiKey };
    } catch (err) {
      serverError = err instanceof Error ? err.message : String(err);
      await stopServer();
      serverState = 'error';
      emitState();
      throw err;
    }
  })();

  try {
    return await serverStartingPromise;
  } finally {
    serverStartingPromise = null;
  }
}

async function stopServer() {
  clearIdleTimer();
  const child = serverProcess;
  serverProcess = null;
  serverPort = null;
  serverApiKey = null;
  serverState = 'stopped';

  if (child && child.exitCode === null) {
    try {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // Ignore
          }
          resolve();
        }, 3000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    } catch {
      // Ignore termination errors
    }
  }
  emitState();
}

function requestContainsImage(messages) {
  if (!Array.isArray(messages)) return false;
  return messages.some(
    (m) => Array.isArray(m?.content) && m.content.some((part) => part?.type === 'image_url'),
  );
}

async function maybeRecycleServerForVram() {
  if (serverRecyclingPromise) {
    await serverRecyclingPromise;
    return;
  }
  if (
    serverState === 'running' &&
    visionRequestsSinceStart >= VISION_REQUESTS_BEFORE_RECYCLE &&
    inFlightRequests === 0
  ) {
    serverRecyclingPromise = (async () => {
      await stopServer();
      visionRequestsSinceStart = 0;
    })();
    try {
      await serverRecyclingPromise;
    } finally {
      serverRecyclingPromise = null;
    }
  }
}

async function chatCompletion(request, isRetry = false) {
  const hasImage = requestContainsImage(request?.messages);
  if (hasImage) {
    await maybeRecycleServerForVram();
  }

  const { port, apiKey } = await ensureServerRunning();
  touchIdleTimer();

  const manifest = await readManifest();
  const activePresetId = manifest?.modelPresetId || DEFAULT_MODEL_PRESET_ID;

  const body = {
    model: activePresetId,
    messages: request.messages,
    temperature: request.temperature ?? 0.05,
    max_tokens: request.maxTokens ?? 4096,
    stream: false,
    // Never retain per-slot KV prompt state across distinct PDF pages/statements
    cache_prompt: false,
  };

  if (request.responseFormat) {
    body.response_format = request.responseFormat;
  }

  const timeoutMs = request.timeoutMs ?? 180000;
  let res;
  let releaseSlot = true;
  inFlightRequests += 1;
  try {
    try {
      res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // If llama-server crashed mid-batch, restart cleanly once and retry
      if (!isRetry && (!serverProcess || serverProcess.exitCode !== null)) {
        if (inFlightRequests > 0) inFlightRequests -= 1;
        releaseSlot = false;
        await stopServer();
        return chatCompletion(request, true);
      }
      throw err;
    }

    touchIdleTimer();

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (!isRetry && res.status >= 500) {
        if (inFlightRequests > 0) inFlightRequests -= 1;
        releaseSlot = false;
        await stopServer();
        return chatCompletion(request, true);
      }
      throw new Error(`Local AI inference error (${res.status}): ${text.slice(0, 300)}`);
    }

    if (hasImage) {
      visionRequestsSinceStart += 1;
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content ?? '';
    return {
      content: typeof content === 'string' ? content : JSON.stringify(content),
      usage: data?.usage ?? null,
      model: data?.model ?? activePresetId,
    };
  } finally {
    if (releaseSlot && inFlightRequests > 0) inFlightRequests -= 1;
  }
}

async function testModel() {
  const start = Date.now();
  const result = await chatCompletion({
    messages: [
      {
        role: 'system',
        content: 'Respond strictly with valid JSON matching {"ok": true, "greeting": string}.',
      },
      {
        role: 'user',
        content: 'Confirm you are ready to parse financial statements.',
      },
    ],
    responseFormat: {
      type: 'json_schema',
      json_schema: {
        name: 'health_check',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            greeting: { type: 'string' },
          },
          required: ['ok', 'greeting'],
          additionalProperties: false,
        },
      },
    },
    maxTokens: 120,
    temperature: 0,
    timeoutMs: 90000,
  });

  return {
    ok: true,
    latencyMs: Date.now() - start,
    response: result.content,
  };
}

async function uninstallRuntime() {
  cancelInstall();
  await stopServer();
  await fsp.rm(getAiRootDir(), { recursive: true, force: true });
  serverError = null;
  emitState();
  return getStatus();
}

function shutdownLocalAi() {
  cancelInstall();
  clearIdleTimer();
  if (serverProcess && serverProcess.exitCode === null) {
    try {
      serverProcess.kill('SIGKILL');
    } catch {
      // Ignore
    }
  }
  serverProcess = null;
}

module.exports = {
  setBroadcaster,
  getStatus,
  updateSettings,
  installRuntime,
  cancelInstall,
  ensureServerRunning,
  stopServer,
  chatCompletion,
  testModel,
  uninstallRuntime,
  shutdownLocalAi,
};
