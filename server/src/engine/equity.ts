import { evaluate, getCardCodes } from "@pokertools/evaluator";
import type { Card } from "@holdem/shared";

const RANKS = "23456789TJQKA";
const SUITS = "shdc";
const FULL_DECK: Card[] = [...RANKS].flatMap((r) => [...SUITS].map((s) => `${r}${s}` as Card));

/**
 * Each hand's chance of winning from here, from what the whole table can see: the hands still in
 * (face up during an all-in) and the board. Folded cards are unknown to the players, so they are not
 * left out of the deck; neither is what the server knows about the real deck. Exact: every possible
 * rest of the board is dealt (on the flop at most C(45,2) = 990 boards, a few thousand evaluations).
 *
 * Returns whole percents keyed like `hands`; a tie counts as a share of the pot. Only for the flop
 * and the turn (3 or 4 board cards): before the flop exact enumeration is too slow, and on the river
 * there is nothing left to come.
 */
export function boardEquity(hands: Record<string, Card[]>, board: Card[]): Record<string, number> | null {
  const ids = Object.keys(hands).filter((id) => hands[id]?.length === 2);
  if (ids.length < 2 || (board.length !== 3 && board.length !== 4)) return null;

  const known = new Set<Card>([...board, ...ids.flatMap((id) => hands[id])]);
  const rest = getCardCodes(FULL_DECK.filter((c) => !known.has(c)));
  const boardCodes = getCardCodes(board);
  const holeCodes = ids.map((id) => getCardCodes(hands[id]));
  const shares = new Array<number>(ids.length).fill(0);
  let deals = 0;
  const scores = new Array<number>(ids.length);

  const settle = (runout: number[]) => {
    let best = Infinity;
    for (let i = 0; i < ids.length; i++) {
      const s = evaluate([...holeCodes[i], ...boardCodes, ...runout]);
      scores[i] = s;
      if (s < best) best = s;
    }
    let winners = 0;
    for (const s of scores) if (s === best) winners++;
    for (let i = 0; i < ids.length; i++) if (scores[i] === best) shares[i] += 1 / winners;
    deals++;
  };

  if (board.length === 4) {
    for (const c of rest) settle([c]);
  } else {
    for (let a = 0; a < rest.length; a++) {
      for (let b = a + 1; b < rest.length; b++) settle([rest[a], rest[b]]);
    }
  }

  const out: Record<string, number> = {};
  ids.forEach((id, i) => {
    out[id] = Math.round((shares[i] / deals) * 100);
  });
  return out;
}
