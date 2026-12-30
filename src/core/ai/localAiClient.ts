export type LocalAiBackend = 'cuda' | 'vulkan' | 'cpu';

export interface LocalAiHardwareInfo {
  platform: string;
  arch: string;
  vendor: 'nvidia' | 'amd' | 'intel' | 'unknown';
  gpuName: string;
  vramMb: number;
  recommendedBackend: LocalAiBackend;
}

export interface LocalAiManifest {
  schemaVersion: number;
  installedAt: string;
  backend: LocalAiBackend;
  llamaReleaseTag: string;
  modelPresetId: string;
  modelDisplayName: string;
  modelRepo: string;
  serverExePath: string;
  modelPath: string;
  mmprojPath: string;
  modelFileName: string;
  mmprojFileName: string;
}

export interface LocalAiPresetInfo {
  id: string;
  displayName: string;
  primaryRepo: string;
  fallbackRepo: string;
  contextSize: number;
  parallelSlots: number;
  estimatedVramGb: number;
  estimatedDiskGb: number;
}

export interface LocalAiStatus {
  available: boolean;
  reason?: 'desktop-required';
  platform: string;
  aiRootDir: string;
  hardware: LocalAiHardwareInfo | null;
  installed: boolean;
  isInstalling: boolean;
  manifest: LocalAiManifest | null;
  diskUsageBytes: number;
  serverState: 'stopped' | 'starting' | 'running' | 'error';
  serverError: string | null;
  serverPort: number | null;
  idleUnloadAt: string | null;
  activeParallelSlots?: number;
  configuredParallelSlots?: number | null;
  recommendedParallelSlots?: number;
  preset: LocalAiPresetInfo;
  presets?: LocalAiPresetInfo[];
}

export interface LocalAiInstallProgress {
  stage:
    | 'resolving'
    | 'downloading-runtime'
    | 'extracting-runtime'
    | 'downloading-model'
    | 'downloading-mmproj'
    | 'complete';
  message: string;
  fileName?: string;
  bytesDownloaded?: number;
  totalBytes?: number;
  speedBytesPerSec?: number;
  stepIndex: number;
  totalSteps: number;
  percent: number;
}

export type LocalAiMessageContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface LocalAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | LocalAiMessageContentPart[];
}

export interface LocalAiChatRequest {
  messages: LocalAiChatMessage[];
  responseFormat?: {
    type: 'json_schema';
    json_schema: {
      name: string;
      strict?: boolean;
      schema: Record<string, unknown>;
    };
  };
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

export interface LocalAiChatResponse {
  content: string;
  usage: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  } | null;
  model: string;
}

export interface LocalAiTestResult {
  ok: boolean;
  latencyMs: number;
  response: string;
}

export interface LocalAiBridge {
  getStatus: () => Promise<LocalAiStatus>;
  updateSettings: (settings: { parallelSlots: number | null }) => Promise<LocalAiStatus>;
  install: (options?: {
    backendOverride?: LocalAiBackend;
    modelPresetId?: string;
  }) => Promise<LocalAiStatus>;
  cancelInstall: () => Promise<boolean>;
  start: () => Promise<LocalAiStatus>;
  stop: () => Promise<LocalAiStatus>;
  testModel: () => Promise<LocalAiTestResult>;
  uninstall: () => Promise<LocalAiStatus>;
  chatCompletion: (req: LocalAiChatRequest) => Promise<LocalAiChatResponse>;
  onProgress: (cb: (progress: LocalAiInstallProgress) => void) => () => void;
  onStateChange: (cb: (status: LocalAiStatus) => void) => () => void;
}

// Window.vaultElectron is declared once in src/core/storage/googleDrive.ts (VaultElectronBridge).

const DEFAULT_WEB_STATUS: LocalAiStatus = {
  available: false,
  reason: 'desktop-required',
  platform: 'web',
  aiRootDir: '',
  hardware: null,
  installed: false,
  isInstalling: false,
  manifest: null,
  diskUsageBytes: 0,
  serverState: 'stopped',
  serverError: null,
  serverPort: null,
  idleUnloadAt: null,
  activeParallelSlots: 1,
  configuredParallelSlots: null,
  recommendedParallelSlots: 1,
  preset: {
    id: 'qwen3-vl-8b-q4km',
    displayName: 'Qwen3-VL-8B-Instruct (Q4_K_M · Highest Accuracy)',
    primaryRepo: 'Qwen/Qwen3-VL-8B-Instruct-GGUF',
    fallbackRepo: 'unsloth/Qwen3-VL-8B-Instruct-GGUF',
    contextSize: 8192,
    parallelSlots: 1,
    estimatedVramGb: 8.2,
    estimatedDiskGb: 6.4,
  },
  presets: [
    {
      id: 'qwen3-vl-8b-q4km',
      displayName: 'Qwen3-VL-8B-Instruct (Q4_K_M · Highest Accuracy)',
      primaryRepo: 'Qwen/Qwen3-VL-8B-Instruct-GGUF',
      fallbackRepo: 'unsloth/Qwen3-VL-8B-Instruct-GGUF',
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
      contextSize: 16384,
      parallelSlots: 2,
      estimatedVramGb: 5.6,
      estimatedDiskGb: 3.3,
    },
  ],
};

export function isLocalAiBridgeAvailable(): boolean {
  return Boolean(typeof window !== 'undefined' && window.vaultElectron?.localAi);
}

export async function getLocalAiStatus(): Promise<LocalAiStatus> {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) return DEFAULT_WEB_STATUS;
  return bridge.getStatus();
}

export async function updateLocalAiSettings(settings: {
  parallelSlots: number | null;
}): Promise<LocalAiStatus> {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) {
    throw new Error('Local AI settings require the VaultLedger Desktop (Electron) app.');
  }
  return bridge.updateSettings(settings);
}

export async function installLocalAi(options?: {
  backendOverride?: LocalAiBackend;
  modelPresetId?: string;
}): Promise<LocalAiStatus> {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) {
    throw new Error('One-click Local AI setup requires the VaultLedger Desktop (Electron) app.');
  }
  return bridge.install(options);
}

export async function cancelLocalAiInstall(): Promise<boolean> {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) return false;
  return bridge.cancelInstall();
}

export async function startLocalAiServer(): Promise<LocalAiStatus> {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) {
    throw new Error('Local AI server requires the VaultLedger Desktop app.');
  }
  return bridge.start();
}

export async function stopLocalAiServer(): Promise<LocalAiStatus> {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) return DEFAULT_WEB_STATUS;
  return bridge.stop();
}

export async function testLocalAiModel(): Promise<LocalAiTestResult> {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) {
    throw new Error('Local AI testing requires the VaultLedger Desktop app.');
  }
  return bridge.testModel();
}

export async function uninstallLocalAi(): Promise<LocalAiStatus> {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) return DEFAULT_WEB_STATUS;
  return bridge.uninstall();
}

export async function runLocalAiChat(req: LocalAiChatRequest): Promise<LocalAiChatResponse> {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) {
    throw new Error('Local AI inference requires the VaultLedger Desktop app.');
  }
  return bridge.chatCompletion(req);
}

export function subscribeLocalAiProgress(
  cb: (progress: LocalAiInstallProgress) => void,
): () => void {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) return () => {};
  return bridge.onProgress(cb);
}

export function subscribeLocalAiState(cb: (status: LocalAiStatus) => void): () => void {
  const bridge = typeof window !== 'undefined' ? window.vaultElectron?.localAi : undefined;
  if (!bridge) return () => {};
  return bridge.onStateChange(cb);
}
