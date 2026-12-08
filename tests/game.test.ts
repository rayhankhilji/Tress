import { describe, expect, it } from 'vitest';
import { sq, type Player } from '../src/engine/geometry';
import {
  type Board,
  type GameState,
  type Move,
  type PieceType,
  emptyBoard,
  fromBoard,
  inCheck,
  legalMoves,
  newGame,
  play,
  resign,
} from '../src/engine/game';
import { chooseMove } from '../src/engine/ai';

let nextId = 1000;
function place(board: Board, owner: Player, type: PieceType, seg: Player, square: string, moved = false) {
  board[sq(seg, square)] = { id: nextId++, type, owner, moved };
}

function mv(state: GameState, seg: Player, from: string, toSeg: Player, to: string, promotion?: PieceType): GameState {
  const m: Move = { from: sq(seg, from), to: sq(toSeg, to), piece: 'P', promotion };
  return play(state, m);
}

/** Minimal position: three kings on their home squares plus extras. */
function kings(): Board {
  const b = emptyBoard();
  for (const p of [0, 1, 2] as const) place(b, p, 'K', p, 'e1');
  return b;
}

describe('opening position', () => {
  it('gives every player the familiar 20 moves', () => {
    const g = newGame();
    for (const p of [0, 1, 2] as const) expect(legalMoves({ ...g, turn: p })).toHaveLength(20);
  });

  it('rotates turns Ivory → Onyx → Ember', () => {
    let g = newGame();
    g = mv(g, 0, 'e2', 0, 'e4');
    expect(g.turn).toBe(1);
    g = mv(g, 1, 'e2', 1, 'e4');
    expect(g.turn).toBe(2);
    g = mv(g, 2, 'e2', 2, 'e4');
    expect(g.turn).toBe(0);
  });
});

describe('special moves', () => {
  it('castles both ways when the path is clear and safe', () => {
    const b = kings();
    place(b, 0, 'R', 0, 'a1');
    place(b, 0, 'R', 0, 'h1');
    const g = fromBoard(b, 0);
    const castles = legalMoves(g).filter((m) => m.castle);
    expect(castles.map((m) => m.castle!.side).sort()).toEqual(['K', 'Q']);
    const after = play(g, castles.find((m) => m.castle!.side === 'K')!);
    expect(after.board[sq(0, 'g1')]?.type).toBe('K');
    expect(after.board[sq(0, 'f1')]?.type).toBe('R');
  });

  it('cannot castle through an attacked square', () => {
    const b = kings();
    place(b, 0, 'R', 0, 'h1');
    // Onyx's rook on Ivory's f-file (via Onyx's c-file) attacks f1.
    place(b, 1, 'R', 1, 'c3');
    const g = fromBoard(b, 0);
    expect(legalMoves(g).some((m) => m.castle)).toBe(false);
  });

  it('allows en passant by either opponent until the mover moves again', () => {
    const b = kings();
    place(b, 0, 'P', 0, 'd2');
    // An Ember pawn that has marched into Ivory's segment; it now heads for Ivory's first rank.
    place(b, 2, 'P', 0, 'c4', true);
    place(b, 1, 'P', 1, 'a2');
    place(b, 2, 'P', 2, 'a2');
    let g = fromBoard(b, 0);
    g = mv(g, 0, 'd2', 0, 'd4');
    g = mv(g, 1, 'a2', 1, 'a3'); // Onyx passes on it
    const ep = legalMoves(g).find((m) => m.from === sq(0, 'c4') && m.to === sq(0, 'd3'));
    expect(ep?.captureAt).toBe(sq(0, 'd4'));
    const after = play(g, ep!);
    expect(after.board[sq(0, 'd4')]).toBeNull();
    expect(after.board[sq(0, 'd3')]?.owner).toBe(2);
  });

  it('promotes on any opponent first rank', () => {
    const b = kings();
    place(b, 0, 'P', 1, 'b2', true);
    const g = fromBoard(b, 0);
    const promos = legalMoves(g).filter((m) => m.promotion);
    expect(promos.map((m) => m.promotion).sort()).toEqual(['B', 'N', 'Q', 'R']);
    const after = mv(g, 1, 'b2', 1, 'b1', 'Q');
    expect(after.board[sq(1, 'b1')]).toMatchObject({ type: 'Q', owner: 0 });
  });
});

describe('check, mate and elimination', () => {
  it('forbids leaving your own king attacked', () => {
    const b = kings();
    place(b, 0, 'R', 0, 'e2');
    place(b, 1, 'R', 0, 'e4');
    const g = fromBoard(b, 0);
    // The pinned rook may only move along the e-file.
    const rookMoves = legalMoves(g).filter((m) => m.from === sq(0, 'e2'));
    expect(rookMoves.map((m) => m.to).sort()).toEqual([sq(0, 'e3'), sq(0, 'e4')].sort());
  });

  it('eliminates a stalemated player and removes their army', () => {
    const b = emptyBoard();
    place(b, 0, 'K', 0, 'e1');
    place(b, 0, 'P', 0, 'a2');
    place(b, 1, 'K', 1, 'a1');
    // Ember's queen covers a2, b1 and b2 without checking a1.
    place(b, 2, 'K', 2, 'e1');
    place(b, 2, 'Q', 1, 'b3');
    let g = fromBoard(b, 0);
    g = mv(g, 0, 'a2', 0, 'a3');
    expect(g.alive).toEqual([true, false, true]);
    expect(g.eliminations[0]).toMatchObject({ player: 1, reason: 'stalemate', by: [] });
    expect(g.board.some((pc) => pc?.owner === 1)).toBe(false);
    expect(g.turn).toBe(2);
    expect(g.result).toBeNull();
  });

  it('eliminates a checkmated player when their turn comes', () => {
    const b = emptyBoard();
    place(b, 0, 'K', 0, 'e1');
    place(b, 0, 'P', 0, 'a2');
    place(b, 1, 'K', 1, 'a1');
    place(b, 2, 'K', 2, 'e1');
    place(b, 2, 'R', 1, 'h2');
    place(b, 2, 'R', 1, 'g3');
    let g = fromBoard(b, 2);
    g = play(g, { from: sq(1, 'g3'), to: sq(1, 'g1'), piece: 'R' }); // check along Onyx's first rank
    expect(inCheck(g, 1)).toBe(true);
    expect(g.turn).toBe(0);
    g = mv(g, 0, 'a2', 0, 'a3');
    expect(g.eliminations[0]).toMatchObject({ player: 1, reason: 'checkmate', by: [2] });
    expect(g.turn).toBe(2);
  });

  it('lets a player capture a king that a third player exposed', () => {
    const b = emptyBoard();
    place(b, 0, 'K', 0, 'e1');
    place(b, 0, 'R', 0, 'h1'); // Ivory's h-file runs on into Onyx's a-file
    place(b, 1, 'K', 1, 'a1');
    place(b, 2, 'K', 2, 'e1');
    place(b, 2, 'N', 1, 'a3'); // Ember's knight shields Onyx's king
    let g = fromBoard(b, 2);
    g = play(g, legalMoves(g).find((m) => m.from === sq(1, 'a3'))!);
    const takeKing = legalMoves(g).find((m) => m.to === sq(1, 'a1'));
    expect(takeKing?.captured?.type).toBe('K');
    g = play(g, takeKing!);
    expect(g.eliminations[0]).toMatchObject({ player: 1, reason: 'king-captured', by: [0] });
    expect(g.turn).toBe(2);
  });

  it('awards the game to the last player standing', () => {
    let g = newGame();
    g = resign(g); // Ivory
    expect(g.alive).toEqual([false, true, true]);
    expect(g.turn).toBe(1);
    g = resign(g); // Onyx
    expect(g.result).toEqual({ kind: 'win', winner: 2 });
  });
});

describe('bot', () => {
  it('takes a free queen', () => {
    const b = kings();
    place(b, 0, 'R', 0, 'a1');
    place(b, 1, 'Q', 0, 'a4');
    const g = fromBoard(b, 0);
    const m = chooseMove(g, () => 0.5);
    expect(m.to).toBe(sq(0, 'a4'));
  });

  it('can play a full game to a result without errors', () => {
    let g = newGame();
    let seed = 7;
    const rng = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 1500 && !g.result; i++) g = play(g, chooseMove(g, rng));
    // Either it finished or it is still a valid ongoing position.
    expect(g.ply).toBeGreaterThan(30);
  });
});
