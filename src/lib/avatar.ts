const AVATAR_CACHE_PREFIX = 'IraqBet_Avatar_';
const MAX_AVATAR_LEN = 160_000;

export function getCachedAvatar(phone: string): string {
  if (!phone || typeof window === 'undefined') return '';
  try {
    const val = window.localStorage.getItem(`${AVATAR_CACHE_PREFIX}${phone}`) || '';
    return val.startsWith('data:image/') ? val : '';
  } catch {
    return '';
  }
}

export function setCachedAvatar(phone: string, avatar: string): void {
  if (!phone || typeof window === 'undefined') return;
  try {
    if (!avatar) {
      window.localStorage.removeItem(`${AVATAR_CACHE_PREFIX}${phone}`);
    } else {
      window.localStorage.setItem(`${AVATAR_CACHE_PREFIX}${phone}`, avatar);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export async function compressAvatarFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('الرجاء اختيار ملف صورة صالح');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('تعذر تحميل الصورة'));
    el.src = dataUrl;
  });

  const size = 192;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('المتصفح لا يدعم معالجة الصور');
  }

  // Center-crop to square
  const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const sx = Math.max(0, Math.floor(((img.naturalWidth || img.width) - side) / 2));
  const sy = Math.max(0, Math.floor(((img.naturalHeight || img.height) - side) / 2));
  ctx.fillStyle = '#0d2440';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

  let compressed = canvas.toDataURL('image/jpeg', 0.82);
  if (compressed.length > MAX_AVATAR_LEN) {
    compressed = canvas.toDataURL('image/jpeg', 0.62);
  }
  if (compressed.length > MAX_AVATAR_LEN) {
    throw new Error('حجم الصورة كبير جداً، اختر صورة أصغر');
  }
  return compressed;
}

export async function fetchProfileAvatar(phone: string): Promise<string> {
  if (!phone) return '';
  try {
    const res = await fetch(`/api/profile/avatar?phone=${encodeURIComponent(phone)}&t=${Date.now()}`, {
      cache: 'no-store',
    });
    if (!res.ok) return getCachedAvatar(phone);
    const data = (await res.json()) as { ok?: boolean; avatar?: string };
    const clean = typeof data.avatar === 'string' && data.avatar.startsWith('data:image/')
      ? data.avatar
      : '';
    setCachedAvatar(phone, clean);
    return clean;
  } catch {
    return getCachedAvatar(phone);
  }
}

export async function saveProfileAvatar(
  phone: string,
  avatar: string
): Promise<{ ok: boolean; avatar: string }> {
  setCachedAvatar(phone, avatar);
  try {
    const res = await fetch('/api/profile/avatar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, avatar }),
    });
    if (!res.ok) {
      return { ok: false, avatar: getCachedAvatar(phone) };
    }
    const data = (await res.json()) as { ok?: boolean; avatar?: string };
    const saved = typeof data.avatar === 'string' ? data.avatar : '';
    setCachedAvatar(phone, saved);
    return { ok: Boolean(data.ok), avatar: saved };
  } catch {
    return { ok: false, avatar };
  }
}
