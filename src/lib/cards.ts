import type { PlayingCard, Suit } from '../types';

const SUITS: Suit[] = ['♠', '♥', '♦', '♣'];
const RANKS: { rank: string; value: number; numeric: number }[] = [
  { rank: 'A', value: 11, numeric: 14 },
  { rank: '2', value: 2, numeric: 2 },
  { rank: '3', value: 3, numeric: 3 },
  { rank: '4', value: 4, numeric: 4 },
  { rank: '5', value: 5, numeric: 5 },
  { rank: '6', value: 6, numeric: 6 },
  { rank: '7', value: 7, numeric: 7 },
  { rank: '8', value: 8, numeric: 8 },
  { rank: '9', value: 9, numeric: 9 },
  { rank: '10', value: 10, numeric: 10 },
  { rank: 'J', value: 10, numeric: 11 },
  { rank: 'Q', value: 10, numeric: 12 },
  { rank: 'K', value: 10, numeric: 13 },
];

export function createShuffledDeck(): PlayingCard[] {
  const deck: PlayingCard[] = [];
  for (const suit of SUITS) {
    for (const r of RANKS) {
      deck.push({ rank: r.rank, suit, value: r.value, numeric: r.numeric });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function drawRandomCard(): PlayingCard {
  const suit = SUITS[Math.floor(Math.random() * SUITS.length)];
  const r = RANKS[Math.floor(Math.random() * RANKS.length)];
  return { rank: r.rank, suit, value: r.value, numeric: r.numeric };
}

export function isRedSuit(suit: Suit): boolean {
  return suit === '♥' || suit === '♦';
}

export function calcBlackjackTotal(hand: PlayingCard[]): number {
  let total = hand.reduce((sum, c) => sum + c.value, 0);
  let aces = hand.filter((c) => c.rank === 'A').length;
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

export function calcBaccaratTotal(hand: PlayingCard[]): number {
  const sum = hand.reduce((acc, c) => {
    if (c.rank === 'A') return acc + 1;
    if (['10', 'J', 'Q', 'K'].includes(c.rank)) return acc;
    return acc + Number(c.rank);
  }, 0);
  return sum % 10;
}
