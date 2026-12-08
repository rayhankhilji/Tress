# Tress

Chess for three players on a hexagonal board: **Ivory**, **Onyx** and **Ember**.
Play hot-seat with friends, against bots, or a mix of both, in the browser.

```bash
npm install
npm run dev     # http://localhost:5173
npm test        # rules and geometry tests
npm run build   # static site in dist/
```

## The board

The board has 96 cells: six 4×4 quadrants that meet at the centre. Each
player owns two neighbouring quadrants, which form their usual 8-file × 4-rank
home segment. The back rank is the normal R N B Q K B N R.

- Within a segment, files and ranks behave like ordinary chess, including
  across the line between the d and e files.
- Past your rank 4, your **e–h files run into your right neighbour's d–a
  files**, and your **a–d files run into your left neighbour's h–e files**.
  A rook on your e-file therefore heads down your right neighbour's d-file.
- Six quadrants meet at the centre point, so a diagonal that passes **exactly
  through the centre** has two natural continuations. Bishops, queens, kings
  and pawn captures may use either one.

## Rules

- Turn order: Ivory → Onyx → Ember.
- Pawns advance toward the centre, cross into a neighbour's segment, then
  carry on toward that player's first rank. They promote on **any opponent's
  first rank**. A pawn's first move may be a double step.
- En passant: a pawn's double step can be taken en passant by **either
  opponent** until its owner moves again.
- Castling works as usual on your own first rank. The king may not castle
  out of, through or into an attack from either opponent.
- You may never leave your own king attacked.
- When your turn comes and you have **no legal move**, you are out
  (checkmate if you are in check, otherwise stalemate).
- If a player's king is left open by someone else's move, the next player
  may **capture the king**, which knocks that player out.
- An eliminated player's pieces leave the board. The last player standing
  wins.
- The game is drawn if only kings remain, or after 50 rounds with no capture
  and no pawn move.

## Code layout

| Path | What it is |
| --- | --- |
| `src/engine/geometry.ts` | Cell coordinates, the seams between quadrants, and precomputed move tables (rays, knight and king targets, pawn steps). |
| `src/engine/game.ts` | Game state, move generation, check and legality, elimination and results. Pure functions with no DOM. |
| `src/engine/ai.ts` | A light one-ply bot: grabs material, avoids hanging pieces, adds a little randomness. |
| `src/ui/board.ts` | SVG board renderer: hexagon layout, highlights, animated pieces. |
| `src/ui/pieces.ts` | Original piece artwork. |
| `src/main.ts` | App shell: turns, bots, undo, promotion picker, sidebar. |
| `tests/` | Vitest suites for the geometry and the rules. |

### How the geometry works

Each quadrant has local coordinates `(x, y)` in `0..3`, measured from its two
inner edges, so `(0, 0)` touches the centre. Crossing an inner edge maps the
cell into the neighbouring quadrant and turns the direction of travel a
quarter turn (`step` in `geometry.ts`). A diagonal step is made of two
orthogonal steps taken in either order. The two orders agree everywhere
except at the centre point, which is where the two-way diagonal comes from.
A knight move is every 2+1 path of orthogonal steps.

## Ideas for next steps

- Online play (shared game rooms) and spectating
- A stronger bot (search with a paranoid or max-n evaluation)
- Move-by-move replay, PGN-style export, and clocks
