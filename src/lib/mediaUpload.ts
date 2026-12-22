import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  RuleChapter,
  SiteGeneralSettings,
  SiteHomeContent,
  SitePagesContent,
} from './guildData';

export const MEDIA_REF_PREFIX = 'media://';
export const MAX_MEDIA_BYTES = 320_000;
export const MAX_MEDIA_DATAURL_LEN = 450_000;

export interface UploadProfile {
  maxWidth: number;
  maxHeight: number;
  targetBytes: number;
  keepTransparency?: boolean;
}

export const UPLOAD_PROFILES: Record<
  'crest' | 'banner' | 'event' | 'library' | 'avatar',
  UploadProfile
> = {
  crest: { maxWidth: 384, maxHeight: 384, targetBytes: 110_000, keepTransparency: true },
  banner: { maxWidth: 1280, maxHeight: 720, targetBytes: 240_000, keepTransparency: false },
  event: { maxWidth: 1024, maxHeight: 576, targetBytes: 200_000, keepTransparency: false },
  library: { maxWidth: 1280, maxHeight: 960, targetBytes: 220_000, keepTransparency: true },
  avatar: { maxWidth: 384, maxHeight: 384, targetBytes: 120_000, keepTransparency: true },
};

export interface SiteMediaRecord {
  id: string;
  dataUrl: string;
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  sizeBytes: number;
  fileName: string;
  updatedAt?: Date | null;
}

export function isMediaRef(value: string | undefined | null): boolean {
  return Boolean(value && value.trim().startsWith(MEDIA_REF_PREFIX));
}

export function getMediaIdFromRef(value: string): string {
  return value.trim().slice(MEDIA_REF_PREFIX.length).replace(/[^a-zA-Z0-9_-]/g, '');
}

export function makeMediaRef(mediaId: string): string {
  return `${MEDIA_REF_PREFIX}${mediaId}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const b64 = dataUrl.slice(commaIdx + 1);
  return Math.ceil((b64.length * 3) / 4);
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Não foi possível ler a imagem selecionada.'));
    };
    img.src = objectUrl;
  });
}

function computeTargetDimensions(
  srcW: number,
  srcH: number,
  maxW: number,
  maxH: number
): { width: number; height: number } {
  if (srcW <= 0 || srcH <= 0) return { width: maxW, height: maxH };
  const scale = Math.min(1, maxW / srcW, maxH / srcH);
  return {
    width: Math.max(1, Math.round(srcW * scale)),
    height: Math.max(1, Math.round(srcH * scale)),
  };
}

function drawResized(
  img: HTMLImageElement,
  width: number,
  height: number,
  fillDarkBg: boolean
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Navegador sem suporte a conversão de imagem.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (fillDarkBg) {
    ctx.fillStyle = '#090807';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

export async function compressImageFile(
  file: File,
  profile: UploadProfile
): Promise<{
  dataUrl: string;
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  sizeBytes: number;
}> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecione um arquivo de imagem válido (PNG, JPG, WebP ou GIF).');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('A imagem deve ter no máximo 15 MB antes da otimização.');
  }

  const img = await loadImageElement(file);
  const preserveAlpha =
    Boolean(profile.keepTransparency) &&
    (file.type === 'image/png' || file.type === 'image/webp' || file.type === 'image/svg+xml');

  const mimeCandidates: ('image/webp' | 'image/jpeg' | 'image/png')[] = preserveAlpha
    ? ['image/webp', 'image/png']
    : ['image/webp', 'image/jpeg'];

  const qualities = [0.86, 0.74, 0.62, 0.5, 0.4];
  const scaleSteps = [1, 0.82, 0.65, 0.5];

  let best: {
    dataUrl: string;
    mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
    width: number;
    height: number;
    sizeBytes: number;
  } | null = null;

  for (const scale of scaleSteps) {
    const { width, height } = computeTargetDimensions(
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      Math.max(128, Math.round(profile.maxWidth * scale)),
      Math.max(128, Math.round(profile.maxHeight * scale))
    );

    for (const mime of mimeCandidates) {
      const canvas = drawResized(img, width, height, mime === 'image/jpeg');
      const attempts = mime === 'image/png' ? [undefined] : qualities;
      for (const q of attempts) {
        const dataUrl = canvas.toDataURL(mime, q);
        if (!dataUrl.startsWith(`data:${mime};base64,`)) {
          continue;
        }
        const sizeBytes = estimateDataUrlBytes(dataUrl);
        const candidate = { dataUrl, mimeType: mime, width, height, sizeBytes };
        if (!best || sizeBytes < best.sizeBytes) {
          best = candidate;
        }
        if (sizeBytes <= profile.targetBytes && dataUrl.length <= MAX_MEDIA_DATAURL_LEN) {
          return candidate;
        }
      }
    }
  }

  if (best && best.sizeBytes <= MAX_MEDIA_BYTES && best.dataUrl.length <= MAX_MEDIA_DATAURL_LEN) {
    return best;
  }

  throw new Error('A imagem é muito complexa para otimização. Tente uma foto menor ou em JPG.');
}

export async function uploadSiteMedia(params: {
  slotId: string;
  file: File;
  uid: string;
  profile: UploadProfile;
}): Promise<SiteMediaRecord> {
  const safeId = params.slotId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `asset_${Date.now()}`;
  const compressed = await compressImageFile(params.file, params.profile);
  const safeName = (params.file.name || 'imagem').trim().slice(0, 120);

  try {
    await setDoc(doc(db, 'siteMedia', safeId), {
      dataUrl: compressed.dataUrl,
      mimeType: compressed.mimeType,
      width: compressed.width,
      height: compressed.height,
      sizeBytes: compressed.sizeBytes,
      fileName: safeName,
      isPublic: true,
      updatedBy: params.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `siteMedia/${safeId}`);
  }

  return {
    id: safeId,
    dataUrl: compressed.dataUrl,
    mimeType: compressed.mimeType,
    width: compressed.width,
    height: compressed.height,
    sizeBytes: compressed.sizeBytes,
    fileName: safeName,
    updatedAt: new Date(),
  };
}

export async function deleteSiteMedia(mediaId: string): Promise<void> {
  const safeId = mediaId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;
  try {
    await deleteDoc(doc(db, 'siteMedia', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `siteMedia/${safeId}`);
  }
}

export interface SiteConfigExportPayload {
  version: 1;
  exportedAt: string;
  general?: Partial<SiteGeneralSettings>;
  home?: Partial<SiteHomeContent>;
  pages?: Partial<SitePagesContent>;
  rules?: RuleChapter[];
}

export function downloadSiteConfigJson(payload: Omit<SiteConfigExportPayload, 'version' | 'exportedAt'>): void {
  const full: SiteConfigExportPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    ...payload,
  };
  const blob = new Blob([JSON.stringify(full, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `guilda-durin-config-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function readSiteConfigJsonFile(file: File): Promise<SiteConfigExportPayload> {
  if (file.size > 1024 * 1024) {
    throw new Error('O arquivo de configuração deve ter no máximo 1 MB.');
  }
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Arquivo JSON inválido. Verifique a formatação do arquivo.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Estrutura de configuração inválida.');
  }
  const obj = parsed as Record<string, unknown>;
  if (!obj.general && !obj.home && !obj.pages && !obj.rules) {
    throw new Error('O arquivo JSON não contém seções válidas (general, home, pages ou rules).');
  }
  return obj as unknown as SiteConfigExportPayload;
}
