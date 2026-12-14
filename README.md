# SUPER CHESS — MVP web multiplayer

Starter project for a fantasy online chess game.

## Requisiti
- Node.js 20+
- npm 10+

## Avvio in locale
```bash
npm install
npm run dev
```
- Client: http://localhost:5173
- Server: http://localhost:3001/health

Apri due finestre/browser diversi per provare la lobby online:
1. Nella prima finestra inserisci un nickname e crea una partita.
2. Copia il codice stanza.
3. Nella seconda finestra inserisci un altro nickname e usa il codice.

## Architettura
- `client/`: React + TypeScript + Vite + chess.js + Socket.IO client.
- `server/`: Express + Socket.IO; il server mantiene lo stato della partita e convalida le mosse standard e speciali.

## Regole implementate nella build attuale
- Ogni giocatore inizia con 5 energia (massimo 5).
- Si recupera 1 energia ogni 3 turni effettuati dal proprio colore.
- Quando un pezzo viene catturato, il giocatore che lo ha perso recupera energia: Regina +3, Torre +2, Alfiere/Cavallo +1. I bonus non superano il tetto di 5.
- Un pedone catturato viene conteggiato tra quelli recuperabili dal giocatore che lo ha catturato.
- Scudo divino (3): salta il turno e impedisce all'avversario di dare scacco al Re protetto nella sua prossima mossa.
- Teletrasporto (3): la Regina si sposta su una casella libera qualsiasi.
- Cannone (2): la Torre cattura un pezzo nemico sulla stessa riga/colonna ignorando i pezzi intermedi.
- Guarigione (2): un Alfiere fa tornare un pedone catturato su una casella libera della traversa iniziale dei pedoni (2 per il Bianco, 7 per il Nero).
- Doppio salto (2): il Cavallo compie due salti a L; la casella intermedia deve essere libera e può catturare solo alla destinazione finale.
- Esplosione (1): una cattura di pedone elimina anche i pezzi nemici non-Re adiacenti alla casella di arrivo.
- Fermatempo (una volta): salta il turno e blocca il prossimo tentativo di potere dell'avversario; l'avversario può comunque fare una mossa normale.
- Terremoto (una volta): sposta un proprio pezzo di una casella in una casella vuota adiacente.
- Invisibilità (una volta): protegge un proprio pezzo diverso dal Re dalle catture per due mosse avversarie.
- Le mosse speciali non possono catturare il Re o lasciare il proprio Re sotto scacco. L'attivazione dei poteri che saltano il turno non è consentita quando si è sotto scacco.

## Stato attuale e limiti importanti
Questa è una base MVP, non ancora una release pubblicabile:
- Le mosse standard vengono validate dal server tramite chess.js.
- La lobby online crea stanze private con codice e assegna Bianco/Nero.
- Le abilità sopra elencate sono implementate sul server e sincronizzate via Socket.IO.
- Le stanze sono conservate in memoria: se il server si riavvia, le partite si perdono.
- L’installazione delle dipendenze e la compilazione vanno eseguite in un ambiente con accesso al registry npm.
- Mancano account persistenti, matchmaking pubblico, chat, timer, riconnessione, gestione completa dell'abbandono, test automatici, moderazione e deployment.
- Prima della pubblicazione servono test approfonditi del motore, soprattutto per interazioni tra poteri, scacco, arrocco, en passant e promozioni.

## Prossime tappe consigliate
1. Installare le dipendenze ed eseguire la compilazione in un ambiente npm.
2. Aggiungere test automatici per tutte le abilità e le interazioni con scacco, arrocco, en passant e promozioni.
3. Aggiungere matchmaking pubblico, riconnessione e gestione affidabile dell'abbandono.
4. Aggiungere account, profili, cronologia e classifiche.
5. Pubblicare client e server su hosting HTTPS/WSS.
