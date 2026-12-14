import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { Chess, type Square, type Color, type PieceSymbol } from "chess.js";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const app = express();
app.use(cors({ origin: true }));
const http = createServer(app);
const io = new Server(http, { cors: { origin: "*", methods: ["GET", "POST"] } });

type Side = "w" | "b";
type Player = { id: string; nickname: string; color: Side };
type Invisible = { color: Side; square: Square; remaining: number } | null;
type Room = {
  id: string; game: Chess; players: Player[]; energy: Record<Side, number>;
  used: string[]; status: string; lastMove?: string;
  capturedPawns: Record<Side, number>; turnsPlayed: Record<Side, number>;
  shielded: Side | null; invisible: Invisible; blockedPower: Side | null;
};

const rooms = new Map<string, Room>();
const costs: Record<string, number> = { shield: 3, teleport: 3, cannon: 2, heal: 2, double: 2, blast: 1, time: 0, quake: 0, invisible: 0 };
const once = ["time", "quake", "invisible"];
const files = "abcdefgh";
const pieceChar = (p: { color: Color; type: PieceSymbol } | null) => p ? (p.color === "w" ? p.type.toUpperCase() : p.type) : ".";
const other = (s: Side): Side => s === "w" ? "b" : "w";
const validSquare = (s: unknown): s is Square => typeof s === "string" && /^[a-h][1-8]$/.test(s);
function coords(s: Square) { return { r: 8 - Number(s[1]), c: files.indexOf(s[0]) }; }
function squareAt(r: number, c: number): Square | null { return r >= 0 && r < 8 && c >= 0 && c < 8 ? `${files[c]}${8-r}` as Square : null; }
function boardChars(game: Chess): string[][] { return game.board().map(row => row.map(pieceChar)); }
function placement(board: string[][]): string {
  return board.map(row => { let out = "", empty = 0; for (const p of row) { if (p === ".") empty++; else { if (empty) out += empty; empty = 0; out += p; } } if (empty) out += empty; return out; }).join("/");
}
function fenWith(game: Chess, board: string[][], turn: Side, castling?: string, halfmove?: number, fullmove?: number) {
  const old = game.fen().split(" ");
  return `${placement(board)} ${turn} ${castling ?? old[2] ?? "-"} - ${halfmove ?? Number(old[4] || 0)} ${fullmove ?? Number(old[5] || 1)}`;
}
function rightsAfterMove(rights: string, piece: string, from: Square, captured: string, to: Square): string {
  let r = rights === "-" ? "" : rights;
  const remove = (x: string) => { r = r.replace(x, ""); };
  if (piece === "K") { remove("K"); remove("Q"); }
  if (piece === "k") { remove("k"); remove("q"); }
  const rookRights: Record<string, string> = { h1: "K", a1: "Q", h8: "k", a8: "q" };
  if (piece.toLowerCase() === "r") remove(rookRights[from] || "");
  if (captured.toLowerCase() === "r") remove(rookRights[to] || "");
  return r || "-";
}
function isOwnKingSafe(game: Chess, board: string[][], side: Side, rights: string, half: number, full: number): boolean {
  try { const test = new Chess(fenWith(game, board, side, rights, half, full)); return !test.isCheck(); }
  catch { return false; }
}
function commitCustom(game: Chess, board: string[][], side: Side, from: Square, to: Square, moved: string, captured: string, extraCaptured: string[] = [], rightsOverride?: string) {
  const old = game.fen().split(" ");
  const rights = rightsOverride ?? rightsAfterMove(old[2], moved, from, captured, to);
  const isPawn = moved.toLowerCase() === "p";
  const half = isPawn || captured !== "." || extraCaptured.length ? 0 : Number(old[4] || 0) + 1;
  const full = Number(old[5] || 1) + (side === "b" ? 1 : 0);
  if (!isOwnKingSafe(game, board, side, rights, half, full)) throw new Error("Mossa non valida: lascerebbe il tuo Re sotto scacco.");
  game.load(fenWith(game, board, other(side), rights, half, full));
}
function roomState(r: Room) {
  return {
    fen: r.game.fen(), turn: r.game.turn(), energy: r.energy, powersUsed: r.used,
    status: r.status, lastMove: r.lastMove, players: r.players.length, room: r.id,
    capturedPawns: r.capturedPawns, shielded: r.shielded, invisible: r.invisible,
    blockedPower: r.blockedPower
  };
}
function emitState(r: Room) { io.to(r.id).emit("game:state", roomState(r)); }
function spend(r: Room, color: Side, power: string) {
  const cost = costs[power];
  if (cost === undefined) throw new Error("Potere sconosciuto.");
  if (r.energy[color] < cost) throw new Error("Energia insufficiente.");
  if (once.includes(power) && r.used.includes(`${power}:${color}`)) throw new Error("Hai già utilizzato questo potere.");
  r.energy[color] -= cost;
  if (once.includes(power)) r.used.push(`${power}:${color}`);
}
function moveInvisible(r: Room, side: Side, from: Square, to: Square) {
  if (r.invisible?.color === side && r.invisible.square === from) r.invisible.square = to;
}
function rewardCaptured(r: Room, owner: Side, piece: string) {
  const value = ({ q: 3, r: 2, b: 1, n: 1 } as Record<string, number>)[piece.toLowerCase()] || 0;
  if (value) r.energy[owner] = Math.min(5, r.energy[owner] + value);
  if (piece.toLowerCase() === "p") r.capturedPawns[other(owner)]++;
}
function finishTurn(r: Room, mover: Side, notation: string) {
  r.turnsPlayed[mover]++;
  if (r.turnsPlayed[mover] % 3 === 0) r.energy[mover] = Math.min(5, r.energy[mover] + 1);
  if (r.shielded === other(mover)) r.shielded = null;
  if (r.blockedPower === mover) r.blockedPower = null;
  if (r.invisible && r.invisible.color === other(mover)) {
    r.invisible.remaining--;
    if (r.invisible.remaining <= 0) r.invisible = null;
  }
  r.lastMove = notation;
  r.status = r.game.isCheckmate() ? `Scacco matto! ${mover === "w" ? "Bianco" : "Nero"} vince.` : r.game.isDraw() ? "Patta." : r.game.isCheck() ? "Scacco!" : "Mossa completata.";
  emitState(r);
}
function requireTurn(r: Room, socketId: string): { player: Player; side: Side } {
  const player = r.players.find(p => p.id === socketId);
  if (!player) throw new Error("Non fai parte di questa partita.");
  if (r.players.length !== 2) throw new Error("In attesa del secondo giocatore.");
  if (r.game.turn() !== player.color) throw new Error("Non è il tuo turno.");
  if (r.game.isGameOver()) throw new Error("La partita è terminata.");
  return { player, side: player.color };
}
function blocked(r: Room, side: Side, power: string | null) {
  if (r.blockedPower === side && power) { r.blockedPower = null; throw new Error("Fermatempo! Il tuo potere è stato bloccato. Puoi ancora effettuare una mossa normale."); }
}
function passTurn(r: Room, side: Side) {
  if (r.game.isCheck()) throw new Error("Non puoi saltare il turno mentre sei sotto scacco.");
  const old = r.game.fen().split(" ");
  const full = Number(old[5] || 1) + (side === "b" ? 1 : 0);
  r.game.load(`${old[0]} ${other(side)} ${old[2]} - ${old[4]} ${full}`);
}
function parseTargets(input: unknown, count: number): Square[] {
  if (typeof input !== "string") throw new Error("Inserisci le caselle richieste, separate da virgole.");
  const parts = input.split(/[\s,;>]+/).filter(Boolean).map(s => s.toLowerCase());
  if (parts.length !== count || !parts.every(validSquare)) throw new Error(`Formato non valido: servono ${count} caselle, ad esempio e2,e4.`);
  return parts as Square[];
}
function checkShield(r: Room, mover: Side, candidate: Chess) {
  if (r.shielded === other(mover)) {
    const test = new Chess(candidate.fen());
    const fen = test.fen().split(" ");
    test.load(`${fen[0]} ${other(mover)} ${fen[2]} - ${fen[4]} ${fen[5]}`);
    if (test.isCheck()) throw new Error("Scudo divino: il Re avversario è protetto da questo turno di scacco.");
  }
}

io.on("connection", socket => {
  socket.on("room:create", ({ nickname }) => {
    const clean = String(nickname || "").trim().slice(0, 18);
    if (!clean) return socket.emit("game:error", "Inserisci un nickname.");
    const id = randomBytes(3).toString("hex").toUpperCase();
    const r: Room = {
      id, game: new Chess(), players: [{ id: socket.id, nickname: clean, color: "w" }],
      energy: { w: 5, b: 5 }, used: [], status: "In attesa del secondo giocatore.",
      capturedPawns: { w: 0, b: 0 }, turnsPlayed: { w: 0, b: 0 },
      shielded: null, invisible: null, blockedPower: null
    };
    rooms.set(id, r); socket.join(id);
    socket.emit("room:joined", { room: id, color: "w", players: 1, nickname: clean }); emitState(r);
  });
  socket.on("room:join", ({ nickname, room }) => {
    const clean = String(nickname || "").trim().slice(0, 18);
    const r = rooms.get(String(room || "").toUpperCase());
    if (!clean) return socket.emit("game:error", "Inserisci un nickname.");
    if (!r) return socket.emit("game:error", "Partita non trovata.");
    if (r.players.length >= 2) return socket.emit("game:error", "Questa partita è già piena.");
    r.players.push({ id: socket.id, nickname: clean, color: "b" }); r.status = "Partita iniziata.";
    socket.join(r.id); socket.emit("room:joined", { room: r.id, color: "b", players: 2, nickname: clean });
    io.to(r.id).emit("room:update", { players: 2, names: r.players.map(p => p.nickname) }); emitState(r);
  });

  socket.on("game:move", ({ room, from, to, power }) => {
    const r = rooms.get(String(room || "")); if (!r) return socket.emit("game:error", "Partita non trovata.");
    try {
      const { side } = requireTurn(r, socket.id);
      blocked(r, side, power === "blast" ? "blast" : null);
      if (!validSquare(from) || !validSquare(to)) throw new Error("Caselle non valide.");
      const before = r.game.get(to);
      const moving = r.game.get(from);
      if (r.invisible?.color === other(side) && r.invisible.square === to) throw new Error("Questo pezzo è protetto dall'Invisibilità.");
      const epSquare = r.game.fen().split(" ")[3];
      if (moving?.type === "p" && epSquare === to && r.invisible?.color === other(side) && r.invisible.square === squareAt(coords(to).r + (side === "w" ? 1 : -1), coords(to).c)) throw new Error("Il pedone protetto dall'Invisibilità non può essere catturato en passant.");
      if (!moving || moving.color !== side) throw new Error("Seleziona un tuo pezzo.");
      if (power && power !== "blast") throw new Error("Per questo potere usa il comando Attiva potere.");
      if (power === "blast" && moving.type !== "p") throw new Error("Esplosione disponibile solo per il Pedone.");
      if (power === "blast" && !before) throw new Error("Esplosione richiede una cattura.");
      if (power === "blast" && before?.type === "k") throw new Error("Non puoi catturare il Re.");

      let candidate: Chess;
      let notation: string;
      const captured: string[] = [];
      if (power === "blast") {
        if (moving.type !== "p" || !before || before.color === side || before.type === "k") throw new Error("Esplosione richiede una cattura valida con un Pedone.");
        const a = coords(from), b = coords(to);
        const forward = side === "w" ? -1 : 1;
        if (b.r - a.r !== forward || Math.abs(b.c - a.c) !== 1) throw new Error("Il Pedone deve catturare in diagonale con il suo movimento normale.");
        const old = r.game.fen().split(" ");
        const board = boardChars(r.game);
        board[a.r][a.c] = ".";
        board[b.r][b.c] = (moving.type === "p" && (b.r === 0 || b.r === 7)) ? (side === "w" ? "Q" : "q") : pieceChar(moving);
        captured.push(before.type);
        let rights = old[2];
        const rookRights: Record<string,string> = {a1:"Q",h1:"K",a8:"q",h8:"k"};
        const removeRight = (sq: Square) => { const p = r.game.get(sq); if (p?.type === "r") rights = rights.replace(rookRights[sq] || "", ""); };
        removeRight(to);
        const { r: row, c: col } = b;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const sq = squareAt(row + dr, col + dc); if (!sq) continue;
          const piece = r.game.get(sq);
          if (piece && piece.color !== side && piece.type !== "k") {
            if (r.invisible?.color === other(side) && r.invisible.square === sq) continue;
            if (piece.type === "r") rights = rights.replace(rookRights[sq] || "", "");
            board[row + dr][col + dc] = "."; captured.push(piece.type);
          }
        }
        if (!rights) rights = "-";
        candidate = new Chess(r.game.fen());
        commitCustom(candidate, board, side, from, to, pieceChar(moving), pieceChar(before), captured.slice(1), rights);
        notation = `${from}×${to} ✹`;
      } else {
        candidate = new Chess(r.game.fen());
        const result = candidate.move({ from, to, promotion: "q" });
        if (result.captured) captured.push(result.captured);
        notation = result.san;
      }
      checkShield(r, side, candidate);
      if (power === "blast") spend(r, side, "blast");
      r.game = candidate;
      for (const piece of captured) rewardCaptured(r, other(side), piece);
      if (r.invisible?.color === side && r.invisible.square === from) r.invisible.square = to;
      finishTurn(r, side, notation);

    } catch (e) {
      if (e instanceof Error && e.message.startsWith("Fermatempo!")) emitState(r);
      socket.emit("game:error", e instanceof Error ? e.message : "Mossa non valida.");
    }
  });

  socket.on("power:activate", ({ room, power, target }) => {
    const r = rooms.get(String(room || "")); if (!r) return socket.emit("game:error", "Partita non trovata.");
    const gameBefore = new Chess(r.game.fen());
    const energyBefore = { ...r.energy };
    const usedBefore = [...r.used];
    const stateBefore = { capturedPawns: { ...r.capturedPawns }, shielded: r.shielded, invisible: r.invisible ? { ...r.invisible } : null, blockedPower: r.blockedPower };
    try {
      const { side } = requireTurn(r, socket.id);
      blocked(r, side, String(power || ""));
      if (!(power in costs) || power === "blast") throw new Error("Potere non valido: scegli un'abilità attivabile.");
      if (r.game.isCheck()) throw new Error("Non puoi attivare questo potere mentre sei sotto scacco.");
      spend(r, side, power);
      const board = boardChars(r.game);
      const old = r.game.fen().split(" ");
      let notation = "Potere: ";

      if (power === "shield") {
        r.shielded = side; passTurn(r, side); notation += "Scudo divino";
      } else if (power === "time") {
        r.blockedPower = other(side); passTurn(r, side); notation += "Fermatempo";
      } else if (power === "heal") {
        const [bishopSq, targetSq] = parseTargets(target, 2);
        const bishop = r.game.get(bishopSq);
        if (!bishop || bishop.color !== side || bishop.type !== "b") throw new Error("Indica la casella del tuo Alfiere.");
        if (r.capturedPawns[side] <= 0) throw new Error("Non hai pedoni da resuscitare.");
        const { r: tr, c: tc } = coords(targetSq);
        const homeRow = side === "w" ? 6 : 1;
        if (tr !== homeRow || board[tr][tc] !== ".") throw new Error(`Il pedone deve tornare su una casella libera della traversa ${side === "w" ? 2 : 7}.`);
        board[tr][tc] = side === "w" ? "P" : "p";
        if (!isOwnKingSafe(r.game, board, side, old[2], Number(old[4]), Number(old[5]))) throw new Error("La guarigione non può lasciare il tuo Re sotto scacco.");
        r.game.load(fenWith(r.game, board, other(side), old[2], Number(old[4]) + 1, Number(old[5]) + (side === "b" ? 1 : 0)));
        r.capturedPawns[side]--; notation += `Guarigione ${targetSq}`;
      } else if (power === "invisible") {
        const [sq] = parseTargets(target, 1); const piece = r.game.get(sq);
        if (!piece || piece.color !== side || piece.type === "k") throw new Error("Scegli un tuo pezzo diverso dal Re.");
        r.invisible = { color: side, square: sq, remaining: 2 }; passTurn(r, side); notation += `Invisibilità ${sq}`;
      } else if (power === "teleport") {
        const [from, to] = parseTargets(target, 2); const piece = r.game.get(from);
        if (!piece || piece.color !== side || piece.type !== "q") throw new Error("Il Teletrasporto richiede la tua Regina come partenza.");
        if (r.game.get(to)) throw new Error("La destinazione deve essere libera.");
        const { r: fr, c: fc } = coords(from), { r: tr, c: tc } = coords(to);
        board[fr][fc] = "."; board[tr][tc] = side === "w" ? "Q" : "q";
        commitCustom(r.game, board, side, from, to, pieceChar(piece), "."); moveInvisible(r, side, from, to); notation += `Teletrasporto ${from}–${to}`;
      } else if (power === "cannon") {
        const [from, to] = parseTargets(target, 2); const piece = r.game.get(from), targetPiece = r.game.get(to);
        if (!piece || piece.color !== side || piece.type !== "r") throw new Error("Il Cannone richiede una tua Torre.");
        if (!targetPiece || targetPiece.color === side || targetPiece.type === "k") throw new Error("Scegli un pezzo nemico diverso dal Re.");
        const a = coords(from), b = coords(to);
        if (a.r !== b.r && a.c !== b.c) throw new Error("Il bersaglio deve trovarsi sulla stessa riga o colonna.");
        if (r.invisible?.color === other(side) && r.invisible.square === to) throw new Error("Il bersaglio è protetto dall'Invisibilità.");
        board[a.r][a.c] = "."; board[b.r][b.c] = pieceChar(piece);
        commitCustom(r.game, board, side, from, to, pieceChar(piece), pieceChar(targetPiece));
        rewardCaptured(r, other(side), targetPiece.type); moveInvisible(r, side, from, to); notation += `Cannone ${from}×${to}`;
      } else if (power === "double") {
        const [from, via, to] = parseTargets(target, 3); const piece = r.game.get(from), a = coords(from), b = coords(via), c = coords(to);
        if (!piece || piece.color !== side || piece.type !== "n") throw new Error("Il Doppio salto richiede un tuo Cavallo.");
        const isL = (x: number,y: number) => Math.abs(x) === 1 && Math.abs(y) === 2 || Math.abs(x) === 2 && Math.abs(y) === 1;
        if (!isL(b.r-a.r,b.c-a.c) || !isL(c.r-b.r,c.c-b.c)) throw new Error("Entrambi i salti devono seguire il movimento a L del Cavallo.");
        if (r.game.get(via)) throw new Error("La casella intermedia deve essere libera.");
        const targetPiece = r.game.get(to);
        if (targetPiece?.color === side || targetPiece?.type === "k") throw new Error("Destinazione non valida.");
        if (r.invisible?.color === other(side) && r.invisible.square === to) throw new Error("Il bersaglio è protetto dall'Invisibilità.");
        board[a.r][a.c] = "."; board[c.r][c.c] = pieceChar(piece);
        commitCustom(r.game, board, side, from, to, pieceChar(piece), pieceChar(targetPiece));
        if (targetPiece) rewardCaptured(r, other(side), targetPiece.type); moveInvisible(r, side, from, to); notation += `Doppio salto ${from}–${via}–${to}`;
      } else if (power === "quake") {
        const [from, to] = parseTargets(target, 2); const piece = r.game.get(from);
        if (!piece || piece.color !== side) throw new Error("Scegli un tuo pezzo.");
        const a = coords(from), b = coords(to);
        if (Math.max(Math.abs(a.r-b.r),Math.abs(a.c-b.c)) !== 1 || r.game.get(to)) throw new Error("Il Terremoto sposta un pezzo di una sola casella in una casella vuota.");
        if (piece.type === "p" && (b.r === 0 || b.r === 7)) throw new Error("Il Terremoto non può portare un Pedone sull'ultima traversa.");
        board[a.r][a.c] = "."; board[b.r][b.c] = pieceChar(piece);
        commitCustom(r.game, board, side, from, to, pieceChar(piece), "."); moveInvisible(r, side, from, to); notation += `Terremoto ${from}–${to}`;
      }
      checkShield(r, side, r.game);
      finishTurn(r, side, notation);
    } catch (e) {
      r.game = gameBefore;
      r.energy = energyBefore; r.used = usedBefore; r.capturedPawns = stateBefore.capturedPawns;
      r.shielded = stateBefore.shielded; r.invisible = stateBefore.invisible;
      const wasTimeBlocked = e instanceof Error && e.message.startsWith("Fermatempo!");
      r.blockedPower = wasTimeBlocked ? null : stateBefore.blockedPower;
      if (wasTimeBlocked) emitState(r);
      socket.emit("game:error", e instanceof Error ? e.message : "Potere non valido.");
    }
  });

  socket.on("disconnect", () => {
    for (const r of rooms.values()) {
      const index = r.players.findIndex(p => p.id === socket.id);
      if (index >= 0) {
        r.players.splice(index, 1); r.status = "Un giocatore si è disconnesso.";
        io.to(r.id).emit("game:error", r.status);
        io.to(r.id).emit("room:update", { players: r.players.length, names: r.players.map(p => p.nickname) });
        break;
      }
    }
  });
});
app.get("/health", (_req, res) => res.json({ ok: true, service: "super-chess-server" }));

// In produzione il server Express serve anche il frontend Vite compilato.
const clientDist = fileURLToPath(new URL("../../client/dist/", import.meta.url));
app.use(express.static(clientDist));
app.get("*", (_req, res) => res.sendFile(path.join(clientDist, "index.html")));

const port = Number(process.env.PORT || 3001);
http.listen(port, () => console.log(`SUPER CHESS server listening on ${port}`));
