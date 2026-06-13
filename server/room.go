package main

import (
	"log"
	"strings"
	"sync"

	"github.com/notnil/chess"
)

const maxRooms = 2

type Room struct {
	id   int
	mu   sync.Mutex
	game *chess.Game

	white   *Client
	black   *Client
	spectators map[*Client]bool
	solo    bool

	seq int64
}

func newRoom(id int) *Room {
	return &Room{
		id:         id,
		game:       chess.NewGame(),
		spectators: make(map[*Client]bool),
	}
}

func (r *Room) assignMatch(white, black *Client) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.solo = false
	r.white = white
	r.black = black
	r.spectators = make(map[*Client]bool)
	r.game = chess.NewGame()
	r.seq = 0
}

func (r *Room) join(c *Client) (role, color string) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.solo {
		r.spectators[c] = true
		return "spectator", ""
	}
	if r.white == nil {
		r.white = c
		return "player", "w"
	}
	if r.black == nil {
		r.black = c
		return "player", "b"
	}
	r.spectators[c] = true
	return "spectator", ""
}

func (r *Room) joinSolo(c *Client) (role, color string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.solo && r.white == nil {
		r.solo = false
		r.game = chess.NewGame()
		r.seq = 0
	}
	if r.playerCountLocked() > 0 || r.solo {
		return "", ""
	}
	r.solo = true
	r.white = c
	return "player", "w"
}

func (r *Room) leave(c *Client) {
	r.mu.Lock()
	defer r.mu.Unlock()

	departedPlayer := c == r.white || c == r.black
	inProgress := !r.solo && r.seq > 0
	var winner string
	hadOpponent := false

	if r.white == c {
		if r.black != nil {
			hadOpponent = true
			winner = "b"
		}
		r.white = nil
	}
	if r.black == c {
		if r.white != nil {
			hadOpponent = true
			winner = "w"
		}
		r.black = nil
	}
	delete(r.spectators, c)

	if r.solo && r.white == nil {
		r.solo = false
		r.game = chess.NewGame()
		r.seq = 0
	}

	if departedPlayer && inProgress && hadOpponent {
		r.game = chess.NewGame()
		r.seq = 0
		r.broadcastLocked(ServerMsg{Type: "game_over", Winner: winner, Reason: "disconnect"})
	}
}

func (r *Room) playerCountLocked() int {
	n := 0
	if r.white != nil {
		n++
	}
	if r.black != nil {
		n++
	}
	return n
}

// availableForMatchLocked reports whether assignMatch can take this room.
// Caller must hold r.mu.
func (r *Room) availableForMatchLocked() bool {
	if r.white != nil && r.black != nil && !r.solo {
		return r.game.Outcome() != chess.NoOutcome
	}
	return true
}

// availableForSoloLocked reports whether a new solo player can join.
// Caller must hold r.mu.
func (r *Room) availableForSoloLocked() bool {
	if r.white != nil && r.black != nil {
		return false
	}
	if r.solo {
		return r.white == nil
	}
	return r.playerCountLocked() == 0
}

func (r *Room) playerCount() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.playerCountLocked()
}

func (r *Room) snapshot() ServerMsg {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.snapshotLocked()
}

// snapshotLocked builds room_state. Caller must hold r.mu.
func (r *Room) snapshotLocked() ServerMsg {
	players := make([]PlayerInfo, 0, 2)
	if r.white != nil {
		players = append(players, PlayerInfo{Username: r.white.username, Color: "w"})
	}
	if r.black != nil {
		players = append(players, PlayerInfo{Username: r.black.username, Color: "b"})
	}
	specs := make([]string, 0, len(r.spectators))
	for cl := range r.spectators {
		specs = append(specs, cl.username)
	}

	turn := "w"
	if r.game.Position().Turn() == chess.Black {
		turn = "b"
	}

	return ServerMsg{
		Type:       "room_state",
		Room:       r.id,
		FEN:        r.game.FEN(),
		Turn:       turn,
		Players:    players,
		Spectators: specs,
		Solo:       r.solo,
	}
}

// sendRoomStateLocked sends per-client room_state (role/color). Caller must hold r.mu.
func (r *Room) sendRoomStateLocked() {
	snap := r.snapshotLocked()
	snap.Type = "room_state"
	for _, cl := range r.allClients() {
		msg := snap
		if cl.role != "" {
			msg.Role = cl.role
		}
		if cl.color != "" {
			msg.Color = cl.color
		}
		cl.send(msg)
	}
}

func (r *Room) broadcast(msg ServerMsg) {
	r.mu.Lock()
	clients := r.allClients()
	r.mu.Unlock()
	for _, c := range clients {
		c.send(msg)
	}
}

func (r *Room) broadcastExcept(skip *Client, msg ServerMsg) {
	r.mu.Lock()
	clients := r.allClients()
	r.mu.Unlock()
	for _, c := range clients {
		if c != skip {
			c.send(msg)
		}
	}
}

func (r *Room) allClients() []*Client {
	out := make([]*Client, 0, 2+len(r.spectators))
	if r.white != nil {
		out = append(out, r.white)
	}
	if r.black != nil {
		out = append(out, r.black)
	}
	for c := range r.spectators {
		out = append(out, c)
	}
	return out
}

func (r *Room) emit(event GameEvent) {
	r.mu.Lock()
	r.seq++
	seq := r.seq
	r.mu.Unlock()
	r.broadcast(ServerMsg{Type: "game_event", Seq: seq, Event: &event})
}

func (r *Room) resetGame() {
	r.mu.Lock()
	r.game = chess.NewGame()
	r.seq = 0
	r.mu.Unlock()
	r.emitBoardSetup()
}

func (r *Room) emitBoardSetupTo(c *Client) {
	r.mu.Lock()
	b := r.game.Position().Board()
	pieces := r.boardSpawnEvents(b)
	r.seq++
	seq := r.seq
	r.mu.Unlock()
	c.send(ServerMsg{Type: "board_setup", Seq: seq, Pieces: pieces})
}

func (r *Room) boardSpawnEvents(b *chess.Board) []GameEvent {
	squares := []string{"a1", "b1", "c1", "d1", "e1", "f1", "g1", "h1",
		"a2", "b2", "c2", "d2", "e2", "f2", "g2", "h2",
		"a3", "b3", "c3", "d3", "e3", "f3", "g3", "h3",
		"a4", "b4", "c4", "d4", "e4", "f4", "g4", "h4",
		"a5", "b5", "c5", "d5", "e5", "f5", "g5", "h5",
		"a6", "b6", "c6", "d6", "e6", "f6", "g6", "h6",
		"a7", "b7", "c7", "d7", "e7", "f7", "g7", "h7",
		"a8", "b8", "c8", "d8", "e8", "f8", "g8", "h8"}

	var out []GameEvent
	for _, sq := range squares {
		file := sq[0] - 'a'
		rank := sq[1] - '1'
		p := b.Piece(chess.Square(int(rank)*8 + int(file)))
		if p == chess.NoPiece {
			continue
		}
		color := "w"
		if p.Color() == chess.Black {
			color = "b"
		}
		pt := pieceTypeChar(p)
		out = append(out, GameEvent{
			Kind:   "piece_spawn",
			Square: sq,
			Piece:  pt,
			Color:  color,
			NpcID:  npcID(color, pt),
		})
	}
	return out
}

func (r *Room) emitBoardSetup() {
	r.mu.Lock()
	b := r.game.Position().Board()
	pieces := r.boardSpawnEvents(b)
	r.seq++
	seq := r.seq
	r.mu.Unlock()
	r.broadcast(ServerMsg{Type: "board_setup", Seq: seq, Pieces: pieces})
}

func pieceTypeChar(p chess.Piece) string {
	switch p.Type() {
	case chess.King:
		return "K"
	case chess.Queen:
		return "Q"
	case chess.Rook:
		return "R"
	case chess.Bishop:
		return "B"
	case chess.Knight:
		return "N"
	case chess.Pawn:
		return "P"
	default:
		return "P"
	}
}

func (r *Room) handleMove(c *Client, from, to, promote string) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	turn := "w"
	if r.game.Position().Turn() == chess.Black {
		turn = "b"
	}

	if r.solo {
		if c != r.white {
			return errSpectator
		}
	} else {
		if c != r.white && c != r.black {
			return errSpectator
		}
		moverColor := "w"
		if c == r.black {
			moverColor = "b"
		}
		if moverColor != turn {
			return errNotYourTurn
		}
	}
	moverColor := turn

	fromSq := parseSquare(from)
	toSq := parseSquare(to)
	if fromSq == chess.NoSquare || toSq == chess.NoSquare {
		return errBadSquare
	}

	var m *chess.Move
	moves := r.game.ValidMoves()
	for _, cand := range moves {
		if cand.S1() == fromSq && cand.S2() == toSq {
			if cand.Promo() != chess.NoPieceType {
				if promote == "" {
					promote = "q"
				}
				want := promoType(promote)
				if cand.Promo() != want {
					continue
				}
			}
			m = cand
			break
		}
	}
	if m == nil {
		return errIllegalMove
	}

	attackerPiece := r.game.Position().Board().Piece(fromSq)
	attackerType := pieceTypeChar(attackerPiece)

	capPiece := r.game.Position().Board().Piece(toSq)
	capType := ""
	capColor := ""
	if capPiece != chess.NoPiece {
		capType = pieceTypeChar(capPiece)
		if capPiece.Color() == chess.Black {
			capColor = "b"
		} else {
			capColor = "w"
		}
	}

	san := chess.AlgebraicNotation{}.Encode(r.game.Position(), m)
	if err := r.game.Move(m); err != nil {
		return errIllegalMove
	}
	r.seq++
	r.emitAppliedMoveLocked(from, to, san, moverColor, m, capType, capColor, attackerType)
	return nil
}

func (r *Room) emitAppliedMoveLocked(from, to, san, moverColor string, m *chess.Move, capType, capColor, attackerType string) {
	if capType != "" {
		style := captureStyle(attackerType, moverColor)
		dmg := pieceDamage(capType)
		ev := GameEvent{
			Kind:     "capture",
			From:     from,
			To:       to,
			SAN:      san,
			Piece:    pieceTypeChar(r.game.Position().Board().Piece(parseSquare(to))),
			Color:    moverColor,
			Captured: capType,
			CapColor: capColor,
			Style:    style,
			Damage:   dmg,
		}
		r.broadcastLocked(ServerMsg{Type: "game_event", Seq: r.seq, Event: &ev})
	}

	nextTurn := "w"
	if r.game.Position().Turn() == chess.Black {
		nextTurn = "b"
	}
	moveEv := GameEvent{Kind: "move", From: from, To: to, SAN: san, Color: moverColor, Turn: nextTurn}
	if m.HasTag(chess.KingSideCastle) {
		moveEv.Castle = "kingside"
	} else if m.HasTag(chess.QueenSideCastle) {
		moveEv.Castle = "queenside"
	}
	if m.Promo() != chess.NoPieceType {
		moveEv.Promote = strings.ToUpper(string(promoTypeChar(m.Promo())))
	}
	r.broadcastLocked(ServerMsg{Type: "game_event", Seq: r.seq, Event: &moveEv})
	r.sendRoomStateLocked()
	r.checkGameOverLocked()
}

func (r *Room) broadcastLocked(msg ServerMsg) {
	for _, cl := range r.allClients() {
		cl.send(msg)
	}
}

func (r *Room) checkGameOverLocked() {
	outcome := r.game.Outcome()
	if outcome == chess.NoOutcome {
		return
	}
	msg := ServerMsg{Type: "game_over", Reason: string(outcome)}
	if outcome == chess.WhiteWon {
		msg.Winner = "w"
	} else if outcome == chess.BlackWon {
		msg.Winner = "b"
	} else {
		msg.Reason = "draw"
	}
	r.broadcastLocked(msg)
}

func parseSquare(s string) chess.Square {
	if len(s) != 2 {
		return chess.NoSquare
	}
	f := int(s[0] - 'a')
	rk := int(s[1] - '1')
	if f < 0 || f > 7 || rk < 0 || rk > 7 {
		return chess.NoSquare
	}
	return chess.Square(rk*8 + f)
}

func promoType(s string) chess.PieceType {
	switch strings.ToLower(s) {
	case "r":
		return chess.Rook
	case "b":
		return chess.Bishop
	case "n":
		return chess.Knight
	default:
		return chess.Queen
	}
}

func promoTypeChar(t chess.PieceType) byte {
	switch t {
	case chess.Rook:
		return 'R'
	case chess.Bishop:
		return 'B'
	case chess.Knight:
		return 'N'
	default:
		return 'Q'
	}
}

var (
	errSpectator   = &gameError{"spectators cannot move"}
	errNotYourTurn = &gameError{"not your turn"}
	errBadSquare   = &gameError{"invalid square"}
	errIllegalMove = &gameError{"illegal move"}
)

type gameError struct{ msg string }

func (e *gameError) Error() string { return e.msg }

func (r *Room) tryStart() {
	r.mu.Lock()
	full := !r.solo && r.white != nil && r.black != nil
	r.mu.Unlock()
	if full {
		log.Printf("room %d: game start", r.id)
		r.resetGame()
	}
}

func (r *Room) tryStartSolo() {
	r.mu.Lock()
	ok := r.solo && r.white != nil
	r.mu.Unlock()
	if ok {
		log.Printf("room %d: solo game start", r.id)
		r.resetGame()
	}
}
