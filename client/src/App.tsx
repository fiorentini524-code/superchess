import { useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { io, Socket } from "socket.io-client";

const API = import.meta.env.VITE_SERVER_URL || window.location.origin;
const glyph: Record<string,string> = {
  wk:"♔",wq:"♕",wr:"♖",wb:"♗",wn:"♘",wp:"♙",
  bk:"♚",bq:"♛",br:"♜",bb:"♝",bn:"♞",bp:"♟"
};
const powerInfo = [
  {id:"shield",name:"Scudo divino",piece:"Re",cost:3,desc:"Per il prossimo turno avversario impedisce le mosse che darebbero scacco al tuo Re.",format:"Si attiva senza bersaglio e consuma il turno."},
  {id:"teleport",name:"Teletrasporto",piece:"Regina",cost:3,desc:"Sposta la Regina su qualsiasi casella libera.",format:"Inserisci partenza e arrivo: d1,h5"},
  {id:"cannon",name:"Cannone",piece:"Torre",cost:2,desc:"Cattura un pezzo sulla stessa riga o colonna, ignorando i pezzi intermedi.",format:"Inserisci Torre e bersaglio: a1,a8"},
  {id:"heal",name:"Guarigione",piece:"Alfiere",cost:2,desc:"Un Alfiere resuscita un tuo pedone catturato sulla traversa iniziale dei pedoni.",format:"Inserisci Alfiere e casella libera: c1,a2"},
  {id:"double",name:"Doppio salto",piece:"Cavallo",cost:2,desc:"Il Cavallo compie due salti a L; la casella intermedia deve essere libera.",format:"Inserisci partenza, passaggio e arrivo: b1,c3,e4"},
  {id:"blast",name:"Esplosione",piece:"Pedone",cost:1,desc:"Quando un Pedone cattura, elimina anche i pezzi nemici adiacenti.",format:"Seleziona Esplosione e poi esegui una cattura con un Pedone."},
  {id:"time",name:"Fermatempo",piece:"Una tantum",cost:0,desc:"Blocca il prossimo tentativo di attivazione di un potere avversario.",format:"Si attiva senza bersaglio e consuma il turno."},
  {id:"quake",name:"Terremoto",piece:"Una tantum",cost:0,desc:"Sposta un tuo pezzo di una casella in una casella vuota adiacente.",format:"Inserisci partenza e arrivo: e2,e3"},
  {id:"invisible",name:"Invisibilità",piece:"Una tantum",cost:0,desc:"Protegge un tuo pezzo (non il Re) dalle catture per due mosse avversarie.",format:"Inserisci la casella del pezzo: g1"}
];

type Snapshot = {fen:string; turn:"w"|"b"; energy:{w:number;b:number}; room:string; color:"w"|"b"; players:number; powersUsed:string[]; status:string; lastMove?:string; capturedPawns?:{w:number;b:number}; shielded?:"w"|"b"|null; invisible?:{color:"w"|"b";square:Square;remaining:number}|null; blockedPower?:"w"|"b"|null};
export default function App() {
  const [socket,setSocket] = useState<Socket|null>(null);
  const [nickname,setNickname] = useState("");
  const [roomInput,setRoomInput] = useState("");
  const [room,setRoom] = useState("");
  const [color,setColor] = useState<"w"|"b"|null>(null);
  const [players,setPlayers] = useState(0);
  const [game,setGame] = useState(()=>new Chess());
  const [fen,setFen] = useState(game.fen());
  const [energy,setEnergy] = useState({w:5,b:5});
  const [selected,setSelected] = useState<Square|null>(null);
  const [targets,setTargets] = useState<Square[]>([]);
  const [message,setMessage] = useState("Crea una partita o entra con un codice.");
  const [power,setPower] = useState("none");
  const [powerTarget,setPowerTarget] = useState("");
  const [used,setUsed] = useState<string[]>([]);
  const [online,setOnline] = useState(false);
  const [history,setHistory] = useState<string[]>([]);
  const [opponentName,setOpponentName] = useState("In attesa…");
  const nicknameRef = useRef("");
  const [capturedPawns,setCapturedPawns] = useState({w:0,b:0});
  const [shielded,setShielded] = useState<"w"|"b"|null>(null);
  const [invisible,setInvisible] = useState<Snapshot["invisible"]>(null);
  const [blockedPower,setBlockedPower] = useState<"w"|"b"|null>(null);

  useEffect(()=>{
    const s=io(API,{autoConnect:true});
    setSocket(s);
    s.on("connect",()=>setOnline(true));
    s.on("disconnect",()=>setOnline(false));
    s.on("room:joined",(data:{room:string;color:"w"|"b";players:number;nickname:string})=>{
      setRoom(data.room);setColor(data.color);setPlayers(data.players);setMessage(`Sei ${data.color==="w"?"Bianco":"Nero"}. Condividi il codice ${data.room}.`);
    });
    s.on("room:update",(data:{players:number;names:string[]})=>{setPlayers(data.players);if(data.names.length>1)setOpponentName(data.names.find(n=>n!==nicknameRef.current) || "Avversario");});
    s.on("game:state",(state:Snapshot)=>{
      const next=new Chess(state.fen);setGame(next);setFen(state.fen);setEnergy(state.energy);setUsed(state.powersUsed||[]);
      setHistory(next.history());setSelected(null);setTargets([]);
      setCapturedPawns(state.capturedPawns || {w:0,b:0});setShielded(state.shielded || null);setInvisible(state.invisible || null);setBlockedPower(state.blockedPower || null);
      setPower("none");setPowerTarget("");
      setMessage(state.status || (state.turn==="w"?"Turno del Bianco":"Turno del Nero"));
    });
    s.on("game:error",(e:string)=>setMessage(e));
    return ()=>{s.disconnect();};
  },[]);

  const board = useMemo(()=>{const g=new Chess(fen);return g.board();},[fen]);
  const myTurn = !!color && game.turn()===color && players===2;
  const createRoom=()=>{if(!socket||!nickname.trim())return setMessage("Inserisci prima un nickname.");nicknameRef.current=nickname.trim();socket.emit("room:create",{nickname:nickname.trim()});};
  const joinRoom=()=>{if(!socket||!nickname.trim()||!roomInput.trim())return setMessage("Inserisci nickname e codice partita.");nicknameRef.current=nickname.trim();socket.emit("room:join",{nickname:nickname.trim(),room:roomInput.trim().toUpperCase()});};
  const squareClick=(sq:Square)=>{
    if(!myTurn)return;
    const piece=game.get(sq);
    if(selected && targets.includes(sq)){
      if(power!=="none" && power!=="blast"){setMessage("Per questo potere inserisci le caselle nel pannello e premi ATTIVA POTERE.");return;}
      socket?.emit("game:move",{room,from:selected,to:sq,power:power==="blast"?"blast":null});
      setSelected(null);setTargets([]);setPower("none");return;
    }
    if(piece && piece.color===color){
      setSelected(sq);setTargets(game.moves({square:sq,verbose:true}).map(m=>m.to));return;
    }
    setSelected(null);setTargets([]);
  };
  const usePower=()=>{
    if(!socket||!room||!color||power==="none")return;
    if(power==="blast")return;
    socket.emit("power:activate",{room,power,target:powerTarget});
  };
  const boardSquares = Array.from({length:64},(_,i)=>({r:Math.floor(i/8),c:i%8}));
  const ordered = color==="b" ? [...boardSquares].reverse() : boardSquares;

  return <main className="shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">✦</span><div><div className="brand-title">FIORENTINI ANDREA</div><div className="brand-sub">SUPER CHESS · MASTER THE BOARD · UNLEASH THE POWER</div></div></div><div className={`connection ${online?"online":""}`}><i/>{online?"SERVER ONLINE":"OFFLINE"}</div></header>
    {!room ? <section className="lobby">
      <div className="hero"><div className="eyebrow">A NEW KIND OF CHESS</div><h1>La strategia incontra<br/><em>la magia.</em></h1><p>Ogni pezzo nasconde un potere. Ogni mossa può cambiare il destino della partita.</p></div>
      <div className="lobby-card"><h2>Entra nell'arena</h2><label>Il tuo nickname</label><input value={nickname} onChange={e=>setNickname(e.target.value)} placeholder="Es. ShadowKing" maxLength={18}/><button className="primary" onClick={createRoom}>✦ CREA UNA PARTITA</button><div className="or">oppure entra in una partita</div><div className="join-row"><input value={roomInput} onChange={e=>setRoomInput(e.target.value)} placeholder="CODICE PARTITA" maxLength={6}/><button onClick={joinRoom}>ENTRA</button></div><p className="hint">{message}</p></div>
    </section> : <section className="game-layout">
      <aside className="side-panel">
        <div className="panel-title">ARENA ONLINE</div><div className="room-code">STANZA <strong>{room}</strong></div>
        <div className={`player-card ${color==="w"?"active":""}`}><div className="avatar gold">♔</div><div><b>{color==="w"?nickname:opponentName}</b><small>{color==="w"?"BIANCO · TU":"BIANCO · AVVERSARIO"}</small></div><span className="energy">{energy.w} ✦</span></div>
        <div className={`player-card ${color==="b"?"active":""}`}><div className="avatar violet">♚</div><div><b>{color==="b"?nickname:opponentName}</b><small>{color==="b"?"NERO · TU":"NERO · AVVERSARIO"}</small></div><span className="energy">{energy.b} ✦</span></div>
        <div className="status-box"><span className="pulse"/>{players===2?(myTurn?"È IL TUO TURNO":"TURNO AVVERSARIO"):"IN ATTESA DEL SECONDO GIOCATORE"}</div><div className="rule-status"><span>Pedoni recuperabili: <b>{capturedPawns[color||"w"]}</b></span>{shielded&&<span>Scudo attivo: {shielded===color?"tuo Re":"Re avversario"}</span>}{invisible&&<span>Invisibile: {invisible.square} · {invisible.remaining} turni</span>}{blockedPower&&<span>Fermatempo in attesa</span>}</div>
        <h3>SUPERPOTERI</h3><div className="power-list">{powerInfo.map(p=><button key={p.id} disabled={!myTurn||used.includes(`${p.id}:${color||"w"}`)||energy[color||"w"]<p.cost} className={`power-item ${power===p.id?"chosen":""}`} onClick={()=>setPower(p.id)}><span className="power-icon">✧</span><span><b>{p.name}</b><small>{p.piece} · {p.cost?`${p.cost} energia`:"una tantum"}</small></span><span className="power-cost">{used.includes(`${p.id}:${color||"w"}`)?"✓":p.cost?`${p.cost}✦`:"1×"}</span></button>)}</div>
        {power!=="none"&&<div className="power-detail"><b>{powerInfo.find(p=>p.id===power)?.name}</b><p>{powerInfo.find(p=>p.id===power)?.desc}</p><input value={powerTarget} onChange={e=>setPowerTarget(e.target.value)} placeholder={powerInfo.find(p=>p.id===power)?.format || "Casella / bersaglio"} disabled={power==="shield"||power==="time"||power==="blast"}/><button onClick={usePower} disabled={!myTurn||power==="blast"}>ATTIVA POTERE</button>{power==="blast"&&<small>Ora seleziona un tuo Pedone e una cattura sulla scacchiera.</small>}</div>}
      </aside>
      <div className="board-area"><div className="board-heading"><div><div className="eyebrow">THE ENCHANTED BATTLEFIELD</div><h2>La scacchiera</h2></div><div className="turn-pill">{game.turn()==="w"?"BIANCO":"NERO"} AL TRATTO</div></div>
        <div className="board-frame"><div className="board">
          {ordered.map(({r,c})=>{const square=`${"abcdefgh"[c]}${8-r}` as Square;const piece=board[r][c];const key=piece?`${piece.color}${piece.type}`:"";const legal=targets.includes(square);return <button key={square} onClick={()=>squareClick(square)} className={`square ${(r+c)%2===0?"light":"dark"} ${selected===square?"selected":""} ${legal?"target":""}`} aria-label={square}>{piece&&<span className={`piece ${piece.color==="w"?"white-piece":"black-piece"}`}>{glyph[key]}</span>}{legal&&!piece&&<i className="dot"/>}<span className="coord">{c===0?8-r:""}{r===7?"abcdefgh"[c]:""}</span></button>})}
        </div></div>
        <div className="game-message">{message}</div><div className="move-log"><b>CRONOLOGIA MOSSE</b><div>{history.length?history.map((m,i)=><span key={i}>{Math.floor(i/2)+1}{i%2?". ":"... "}{m} </span>):"La partita non è ancora iniziata."}</div></div>
      </div>
    </section>}
    <footer>FIORENTINI ANDREA · SUPER CHESS © 2026 <span>STRATEGY · MAGIC · HONOR</span></footer>
  </main>;
}
