interface PlayerAvatarProps {
  name: string;
  avatar?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const GRADIENTS = [
  'from-sky-500 to-blue-700',
  'from-emerald-500 to-teal-700',
  'from-amber-400 to-orange-600',
  'from-indigo-500 to-sky-700',
  'from-rose-500 to-red-700',
  'from-cyan-500 to-emerald-700',
];

function getInitials(name: string): string {
  const clean = String(name || 'ل').trim();
  if (!clean) return 'ل';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 1).toUpperCase();
}

function getGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) % 10000;
  }
  return GRADIENTS[Math.abs(hash) % GRADIENTS.length];
}

const SIZE_CLASSES: Record<NonNullable<PlayerAvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[10px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-xl',
};

export function PlayerAvatar({
  name,
  avatar,
  size = 'md',
  className = '',
}: PlayerAvatarProps) {
  const sizeCls = SIZE_CLASSES[size];
  const validImg =
    typeof avatar === 'string' &&
    (avatar.startsWith('data:image/') || avatar.startsWith('https://') || avatar.startsWith('http://'));

  if (validImg) {
    return (
      <div
        className={`${sizeCls} rounded-full overflow-hidden shrink-0 border border-white/25 bg-navy-900 shadow-md ${className}`}
      >
        <img
          src={avatar}
          alt={name}
          className="w-full h-full object-cover"
          draggable={false}
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeCls} rounded-full shrink-0 border border-white/25 bg-gradient-to-br ${getGradient(name)} text-white font-black flex items-center justify-center shadow-md select-none ${className}`}
      aria-label={name}
    >
      {getInitials(name)}
    </div>
  );
}
