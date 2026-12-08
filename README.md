# Tress

Chess for three. Three players, three ordinary chessboards (one for each
pair), and you play two of them at once. Play against bots, or send a link
to two friends and play online.

Live: https://tress.rayhankhilji.workers.dev

```bash
npm install
npm run dev      # http://localhost:5173 (bots only; rooms need the server below)
npm run build && npx wrangler dev   # site plus the room server on :8787
npm test         # rules, rooms, bots
npm run tri-sim -- 8 600 600 600 10 5   # bot-vs-bot games: count, three ratings, minutes, increment
npm run deploy   # build and publish to Cloudflare Workers
```

## How Tress plays

| Board | White | Black |
| --- | --- | --- |
| 1 | Ivory | Onyx |
| 2 | Onyx | Ember |
| 3 | Ember | Ivory |

- **Two games at once, no waiting.** Every board is its own game with its own
  chess clock (time controls are per board: 3|2 up to 30 min). Move on
  whichever of your boards is waiting for you. If one opponent is slow, keep
  playing the other. Premoves work too.
- **Captures jump boards.** A piece you capture lands in your hand on your
  *other* board straight away (a promoted piece goes back as a pawn). On your
  move you may drop it on any empty square instead of moving. Pawns can't be
  dropped on the first or last rank.
- **First checkmate wins.** The first mate on any board ends the whole game:
  the mater wins, the mated player loses, and the third player comes second.
  Running out of time counts the same as being mated.
- **Resign** at any time; of the other two, whoever captured more wins.
  (Points: pawn 1, knight and bishop 3, rook 5, queen 9.) A stalemated board
  just stops; if all three do, it goes to points.
- When you're seated you only see your own two boards. The third game shows
  up as a one-line summary, and your opponents' hands (what they could drop
  on you) are shown next to their names.

### Online rooms

"With friends" creates a room with a shareable link (`/r/CODE`). The first
person in is the host: they pick the time control, can fill empty seats with
bots, and start the game. The server (a Cloudflare Durable Object per room)
owns the game and the clocks, checks every move, and lets flags fall on time
even if nobody moves. Bots in a room run in the host's browser.

### Bots

Each bot has a rating from 100 to 2000. Bots search with negamax alpha-beta
and a capture search; lower ratings search less deeply and sometimes play a
"looks good" move without checking the reply, like a beginner. They take a
human-ish amount of time per move based on their clock.

## Other variants

Older experiments are still reachable at `/#throne` (round board) and
`/#classic` (hex board).

### Throne (experimental)

A round board: 30 files around, 5 rings deep, with a gold **Throne** in the
middle. Each army starts on its own "petal"; empty no-man's-land separates
the petals near the edge.

- **Win:** move your king onto the Throne. If it's still there when your
  next turn starts, you win.
- Only a **king** can step onto the Throne, and only from the inner ring, so
  the only way to knock a king off is with your own king.
- No check or checkmate. Kings can be captured like any other piece. The
  capturer scores 15 points; the king reappears at home with a **shield**
  and can't be captured again until its owner has moved.
- **Points:** pawn 1, knight 3, bishop 3, rook 5, queen 9, king 15. If
  nobody takes the Throne within the round limit (20/30/40), the most points
  wins.
- Pieces move as in chess: "forward" is toward the middle, "sideways" is
  around the circle. Straight lines run right across the middle to the far
  side (the Throne isn't on any line).
- Pawns walk to the middle, cross to the far side, and promote on the far
  edge.

Balance notes (club-level bots, 30 rounds): about half of games end on the
Throne, games last about 28 rounds, and the three seats win at similar
rates. An earlier rule that let queens, rooks and bishops take the Throne too
made it almost impossible to hold (20% Throne wins) and let the last seat
win 60% of games.

**Bots** have a rating slider (100–2000). Low ratings search one move ahead
with blurred judgement and sometimes play a random move; high ratings
search a full round ahead and follow capture sequences. The numbers are
rough strength labels, not chess.com ratings.

### Classic

The traditional 96-cell hexagonal board, last player standing. The rules
are below.

## Classic: the board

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

## Classic: rules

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
| `src/triangle/chess.ts` | Compact chess engine with drops: move generation, check, legal moves, notation. |
| `src/triangle/game.ts` | Tress rules: board pairing, per-board clocks, captures jumping boards, mate/flag/resign results. Pure, shared with the server. |
| `src/triangle/room.ts` | Online room logic: seats, host, time control, move authorisation. Pure, shared with the server. |
| `worker/index.ts` | Cloudflare Worker and the `Room` Durable Object (WebSockets, alarms for flags). |
| `src/triangle/ai.ts`, `bots.ts`, `bot.worker.ts` | Bots: the search, the scheduler that paces them, and one Web Worker per board. |
| `src/triangle/controllers.ts` | Local (vs bots) and online game controllers behind one interface. |
| `src/triangle/boardview.ts` | The chessboard: drag and drop, click to move, premoves, drops from the pocket, promotion picker. |
| `src/triangle/view.ts`, `home.ts` | Game screen, home page and room lobby. |
| `src/triangle/sound.ts` | Synthesised move, capture, check and game sounds (Web Audio, no files). |
| `src/triangle/pieceset.ts` | Piece artwork: the cburnett set by Colin M.L. Burnett (BSD licence). |
| `scripts/tri-sim.ts` | Bot-vs-bot runner in virtual time. |
| `src/throne/geometry.ts` | Round board: cells, notches, lines across the middle, move tables. |
| `src/throne/game.ts` | Throne rules: moves, king capture and respawn, shields, scoring, results. |
| `src/throne/ai.ts` | Throne bots: paranoid alpha-beta search with rating-based depth and noise. |
| `src/throne/board.ts`, `app.ts` | Round board renderer and the Throne screen (bots run in a Web Worker). |
| `scripts/sim.ts` | Bot-vs-bot balance runner. |
| `src/engine/geometry.ts` | Cell coordinates, the seams between quadrants, and precomputed move tables (rays, knight and king targets, pawn steps). |
| `src/engine/game.ts` | Game state, move generation, check and legality, elimination and results. Pure functions with no DOM. |
| `src/engine/ai.ts` | A light one-ply bot: grabs material, avoids hanging pieces, adds a little randomness. |
| `src/ui/board.ts` | SVG board renderer: hexagon layout, highlights, animated pieces. |
| `src/ui/pieces.ts` | Original piece artwork. |
| `src/classic/app.ts` | Classic screen: turns, bots, undo, promotion picker, sidebar. |
| `src/main.ts` | Mode switcher. |
| `tests/` | Vitest suites for the geometry and the rules. |

### How the Classic geometry works

Each quadrant has local coordinates `(x, y)` in `0..3`, measured from its two
inner edges, so `(0, 0)` touches the centre. Crossing an inner edge maps the
cell into the neighbouring quadrant and turns the direction of travel a
quarter turn (`step` in `geometry.ts`). A diagonal step is made of two
orthogonal steps taken in either order. The two orders agree everywhere
except at the centre point, which is where the two-way diagonal comes from.
A knight move is every 2+1 path of orthogonal steps.

## Ideas for next steps

- Rated play and accounts; a "play again" queue that matches strangers
- Spectator links that show all three boards
- Game review: replay all three boards in sync, with the bot's suggestions
