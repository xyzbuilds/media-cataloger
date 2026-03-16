export interface AssetInput {
  path: string;
  filename: string;
  mediaType: 'photo' | 'video';
  fileSize: number;
  partialHash: string;
  mimeType?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  createdAt?: string;
  latitude?: number;
  longitude?: number;
  locationName?: string;
  cameraMake?: string;
  cameraModel?: string;
  exifJson?: string;
}

export interface Asset {
  id: number;
  path: string;
  filename: string;
  mediaType: 'photo' | 'video';
  fileSize: number;
  partialHash: string;
  mimeType?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  createdAt?: string;
  latitude?: number;
  longitude?: number;
  locationName?: string;
  cameraMake?: string;
  cameraModel?: string;
  exifJson?: string;
  tagStatus: 'pending' | 'processing' | 'done' | 'error';
  tagError?: string;
  tagsJson?: string;
  description?: string;
  ingestedAt: string;
  taggedAt?: string;
}

export interface TagResult {
  tags: {
    scene?: string;
    activity?: string;
    objects?: string[];
    mood?: string;
    lighting?: string;
    timeOfDay?: string;
  };
  description: string;
  peopleCount?: number;
}

export interface SegmentInput {
  assetId: number;
  startTime: number;
  endTime: number;
  duration: number;
  keyframePath?: string;
}

export interface Segment {
  id: number;
  assetId: number;
  startTime: number;
  endTime: number;
  duration: number;
  keyframePath?: string;
  tagStatus: 'pending' | 'processing' | 'done' | 'error';
  tagError?: string;
  tagsJson?: string;
  description?: string;
  createdAt: string;
}

export interface SearchFilter {
  query?: string;
  tags?: string[];
  dateFrom?: string;
  dateTo?: string;
  location?: string;
  mediaType?: 'photo' | 'video';
  limit?: number;
}

export interface SearchResult {
  asset: Asset;
  score?: number;
  matchReason?: string;
}

export interface VisionProvider {
  name: string;
  tagAsset(imagePath: string, prompt: string): Promise<TagResult>;
  isAvailable(): Promise<boolean>;
}

export interface AppConfig {
  defaultModel: string;
  geminiApiKey?: string;
  openaiApiKey?: string;
  ollamaUrl: string;
  ollamaModel: string;
  dbPath: string;
}

export interface ScanResult {
  total: number;
  added: number;
  skipped: number;
  errors: Array<{ path: string; error: string }>;
}

export interface ScanOptions {
  concurrency: number;
  onProgress?: (current: number, total: number) => void;
}

export interface TagOptions {
  model: string;
  batchSize: number;
  retryErrors?: boolean;
  onProgress?: (current: number, total: number) => void;
}

export interface SegmentOptions {
  minDuration: number;
  maxDuration: number;
  threshold: number;
  extract: boolean;
  outputDir?: string;
  onProgress?: (current: number, total: number) => void;
}

// ── Face Recognition Types ─────────────────────────────────────────────────

export interface FaceEmbedding {
  id: number;
  personName: string;
  embedding: Float32Array;
  sourcePath: string;
  createdAt: string;
}

export interface FaceEmbeddingInput {
  personName: string;
  embedding: Float32Array;
  sourcePath: string;
}

export interface FaceMatch {
  personName: string;
  distance: number;
  confidence: number;
}

export interface FaceDetectionResult {
  embedding: Float32Array;
  box: { x: number; y: number; width: number; height: number };
}

export interface BootstrapResult {
  totalImages: number;
  totalFaces: number;
  people: Array<{ name: string; faceCount: number }>;
  errors: Array<{ path: string; error: string }>;
}

export interface ClusterResult {
  clusters: Array<{ id: number; faceCount: number; name?: string }>;
  noise: number;
}

// ── Export Types ────────────────────────────────────────────────────────────

export interface RemotionManifest {
  version: string;
  generatedAt: string;
  query: string;
  totalAssets: number;
  assets: RemotionAssetEntry[];
}

export interface RemotionAssetEntry {
  id: number;
  filePath: string;
  filename: string;
  mediaType: 'photo' | 'video';
  description?: string;
  tags?: Record<string, unknown>;
  people?: string[];
  location?: string;
  gps?: { latitude: number; longitude: number };
  createdAt?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  segments?: RemotionSegmentEntry[];
}

export interface RemotionSegmentEntry {
  id: number;
  startTime: number;
  endTime: number;
  duration: number;
  keyframePath?: string;
  description?: string;
  tags?: Record<string, unknown>;
}
