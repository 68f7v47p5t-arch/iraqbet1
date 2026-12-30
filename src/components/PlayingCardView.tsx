import type { PlayingCard } from '../types';
import { isRedSuit } from '../lib/cards';

interface PlayingCardViewProps {
  card?: PlayingCard;
  hidden?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export function PlayingCardView({ card, hidden = false, size = 'md' }: PlayingCardViewProps) {
  const sizeClass =
    size === 'sm'
      ? 'w-12 h-[68px] p-1 text-xs'
      : size === 'lg'
        ? 'w-20 h-28 p-2 text-base'
        : 'w-[60px] h-[86px] p-1.5 text-sm';

  if (hidden || !card) {
    return (
      <div
        className={`playing-card-back ${sizeClass} inline-flex items-center justify-center shrink-0 select-none`}
        aria-label="ورقة مقلوبة"
      >
        <div className="w-5 h-5 rounded-full border border-amber-300/60 flex items-center justify-center text-[10px] text-amber-300 font-black">
          IB
        </div>
      </div>
    );
  }

  const red = isRedSuit(card.suit);
  return (
    <div
      className={`playing-card ${sizeClass} inline-flex flex-col justify-between shrink-0 select-none font-black ${
        red ? 'text-rose-600' : 'text-slate-900'
      }`}
      dir="ltr"
    >
      <div className="flex items-center justify-between leading-none">
        <span>{card.rank}</span>
        <span>{card.suit}</span>
      </div>
      <div className="text-center text-xl leading-none opacity-90">{card.suit}</div>
      <div className="flex items-center justify-between leading-none rotate-180">
        <span>{card.rank}</span>
        <span>{card.suit}</span>
      </div>
    </div>
  );
}
