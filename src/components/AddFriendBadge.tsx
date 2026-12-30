import { Check, Clock, Loader2, UserCheck, UserPlus } from 'lucide-react';
import type { FriendRelation } from '../lib/onlineApi';

interface AddFriendBadgeProps {
  relation: FriendRelation;
  busy?: boolean;
  compact?: boolean;
  onAdd: () => void;
  onAccept?: () => void;
}

/**
 * Reusable in-game opponent friend control designed to sit next to the
 * opponent's avatar and name in Backgammon, XO, and all future online games.
 */
export function AddFriendBadge({
  relation,
  busy = false,
  compact = false,
  onAdd,
  onAccept,
}: AddFriendBadgeProps) {
  if (relation === 'self') return null;

  if (relation === 'friend') {
    return (
      <span
        className={`inline-flex items-center justify-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/18 text-emerald-300 shrink-0 ${
          compact ? 'w-6 h-6' : 'px-2 py-0.5 text-[10px] font-black'
        }`}
        title="صديقك"
      >
        <UserCheck className={compact ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
        {!compact && <span>صديق</span>}
      </span>
    );
  }

  if (relation === 'outgoing') {
    return (
      <span
        className={`inline-flex items-center justify-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 text-amber-200 shrink-0 ${
          compact ? 'w-6 h-6' : 'px-2 py-0.5 text-[10px] font-black'
        }`}
        title="تم إرسال طلب الصداقة"
      >
        <Clock className={compact ? 'w-3 h-3' : 'w-3 h-3'} />
        {!compact && <span>بانتظار</span>}
      </span>
    );
  }

  if (relation === 'incoming') {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={onAccept ?? onAdd}
        className={`inline-flex items-center justify-center gap-1 rounded-full bg-emerald-500 hover:bg-emerald-400 text-navy-950 font-black shadow-md transition-colors shrink-0 disabled:opacity-60 ${
          compact ? 'h-6 px-2 text-[10px]' : 'h-6 px-2.5 text-[10px]'
        }`}
        title="قبول طلب الصداقة"
      >
        {busy ? (
          <Loader2 className="w-3 h-3 animate-spin" />
        ) : (
          <Check className="w-3 h-3 stroke-[3]" />
        )}
        <span>قبول</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={onAdd}
      className={`inline-flex items-center justify-center gap-0.5 rounded-full bg-sky-500 hover:bg-sky-400 text-white font-black shadow-md ring-1 ring-white/25 transition-all shrink-0 disabled:opacity-60 ${
        compact ? 'w-6 h-6 text-sm leading-none' : 'h-6 px-2 text-[10px]'
      }`}
      title="إضافة صديق"
      aria-label="إضافة صديق"
    >
      {busy ? (
        <Loader2 className="w-3 h-3 animate-spin" />
      ) : compact ? (
        <span className="font-black text-[15px] leading-none -mt-0.5">+</span>
      ) : (
        <>
          <UserPlus className="w-3 h-3" />
          <span>+</span>
        </>
      )}
    </button>
  );
}
