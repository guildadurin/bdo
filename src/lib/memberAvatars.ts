import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  compressImageFile,
  deleteSiteMedia,
  getMediaIdFromRef,
  isMediaRef,
  UPLOAD_PROFILES,
} from './mediaUpload';

export const MEMBER_AVATAR_REF_PREFIX = 'avatar://';
export const MAX_MEMBER_AVATAR_BYTES = 160_000;
export const MAX_MEMBER_AVATAR_DATAURL_LEN = 220_000;

export function isMemberAvatarRef(value: string | undefined | null): boolean {
  return Boolean(value && value.trim().startsWith(MEMBER_AVATAR_REF_PREFIX));
}

export function getMemberAvatarIdFromRef(value: string): string {
  return value.trim().slice(MEMBER_AVATAR_REF_PREFIX.length).replace(/[^a-zA-Z0-9_-]/g, '');
}

export function makeMemberAvatarRef(avatarId: string): string {
  return `${MEMBER_AVATAR_REF_PREFIX}${avatarId}`;
}

export function resolveMemberAvatarUrl(
  rawUrl: string | undefined | null,
  avatarMap: Record<string, string>,
  siteResolveUrl: (url: string | undefined, fallback: string) => string
): string {
  const clean = (rawUrl ?? '').trim();
  if (!clean) return '';
  if (isMemberAvatarRef(clean)) {
    const id = getMemberAvatarIdFromRef(clean);
    return id && avatarMap[id] ? avatarMap[id] : '';
  }
  return siteResolveUrl(clean, '');
}

export async function fetchMemberAvatarMap(): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  const snap = await getDocs(
    query(collection(db, 'memberAvatars'), where('isPublic', '==', true), limit(100))
  );
  snap.docs.forEach((docSnap) => {
    const d = docSnap.data();
    const dataUrl = String(d.dataUrl ?? '');
    if (dataUrl.startsWith('data:image/')) {
      map[docSnap.id] = dataUrl;
    }
  });
  return map;
}

export async function uploadMemberAvatar(params: {
  ownerUid: string;
  file: File;
  avatarId?: string;
}): Promise<{ id: string; refUrl: string; dataUrl: string }> {
  const cleanOwnerUid = params.ownerUid.trim().slice(0, 128);
  if (!cleanOwnerUid) {
    throw new Error('Não foi possível identificar o proprietário desta ficha.');
  }

  const profile = {
    ...UPLOAD_PROFILES.avatar,
    maxWidth: 384,
    maxHeight: 384,
    targetBytes: 110_000,
  };
  const compressed = await compressImageFile(params.file, profile);
  if (
    compressed.sizeBytes > MAX_MEMBER_AVATAR_BYTES ||
    compressed.dataUrl.length > MAX_MEMBER_AVATAR_DATAURL_LEN ||
    compressed.width > 512 ||
    compressed.height > 512
  ) {
    throw new Error('A imagem ficou grande demais após otimização. Escolha uma foto menor.');
  }

  const rawId =
    params.avatarId ??
    `mav_${cleanOwnerUid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}_${Date.now()}`;
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `mav_${Date.now()}`;

  try {
    await setDoc(doc(db, 'memberAvatars', safeId), {
      ownerUid: cleanOwnerUid,
      dataUrl: compressed.dataUrl,
      mimeType: compressed.mimeType,
      width: compressed.width,
      height: compressed.height,
      sizeBytes: compressed.sizeBytes,
      isPublic: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `memberAvatars/${safeId}`);
  }

  return {
    id: safeId,
    refUrl: makeMemberAvatarRef(safeId),
    dataUrl: compressed.dataUrl,
  };
}

export async function cleanupOldMemberAvatar(
  oldUrl: string | undefined | null,
  options?: { isAdmin?: boolean; onRemoveSiteMedia?: (id: string) => void; onRemoveMemberAvatar?: (id: string) => void }
): Promise<void> {
  const clean = (oldUrl ?? '').trim();
  if (!clean) return;

  if (isMemberAvatarRef(clean)) {
    const id = getMemberAvatarIdFromRef(clean);
    if (!id) return;
    try {
      await deleteDoc(doc(db, 'memberAvatars', id));
      options?.onRemoveMemberAvatar?.(id);
    } catch {
      // Ignore cleanup errors (e.g., already removed).
    }
    return;
  }

  if (options?.isAdmin && isMediaRef(clean)) {
    const id = getMediaIdFromRef(clean);
    if (!id) return;
    try {
      await deleteSiteMedia(id);
      options.onRemoveSiteMedia?.(id);
    } catch {
      // Ignore cleanup errors (e.g., shared or already removed).
    }
  }
}
