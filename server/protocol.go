package main

// Client → server messages.
type ClientMsg struct {
	Type     string `json:"type"`
	Username string `json:"username,omitempty"`
	Mode     string `json:"mode,omitempty"` // multi (default) | solo
	Room     int    `json:"room,omitempty"`
	From     string `json:"from,omitempty"`
	To       string `json:"to,omitempty"`
	Promote  string `json:"promote,omitempty"`
}

// Server → client messages.
type ServerMsg struct {
	Type    string      `json:"type"`
	Message string      `json:"message,omitempty"`
	PlayerID string     `json:"playerId,omitempty"`
	Room    int         `json:"room,omitempty"`
	Role    string      `json:"role,omitempty"`   // player | spectator
	Color   string      `json:"color,omitempty"`  // w | b
	FEN     string      `json:"fen,omitempty"`
	Turn    string      `json:"turn,omitempty"`
	Players []PlayerInfo `json:"players,omitempty"`
	Spectators []string `json:"spectators,omitempty"`
	Event   *GameEvent  `json:"event,omitempty"`
	Pieces  []GameEvent `json:"pieces,omitempty"` // board_setup batch
	Seq     int64       `json:"seq,omitempty"`
	Solo    bool        `json:"solo"`
	Winner   string `json:"winner,omitempty"`
	Reason   string `json:"reason,omitempty"`
	Opponent string `json:"opponent,omitempty"`
	QueueSize int   `json:"queueSize,omitempty"`
}

type PlayerInfo struct {
	Username string `json:"username"`
	Color    string `json:"color"`
}

type GameEvent struct {
	Kind     string `json:"kind"`
	From     string `json:"from,omitempty"`
	To       string `json:"to,omitempty"`
	SAN      string `json:"san,omitempty"`
	Piece    string `json:"piece,omitempty"`    // K,Q,R,B,N,P
	Color    string `json:"color,omitempty"`    // w,b
	Captured string `json:"captured,omitempty"` // piece type
	CapColor string `json:"capColor,omitempty"`
	Style    string `json:"style,omitempty"`    // capture choreography
	Damage   int    `json:"damage,omitempty"`
	Square   string `json:"square,omitempty"`
	NpcID    int    `json:"npcId,omitempty"`
	Promote  string `json:"promote,omitempty"`
	Castle   string `json:"castle,omitempty"` // kingside | queenside
	Turn     string `json:"turn,omitempty"`   // w | b — side to move after this event
}

// NPC ids per piece (377 cache) — must match client chess_combat.js.
var chessNPCs = map[string]map[string]int{
	"w": {"K": 212, "Q": 2578, "R": 3027, "B": 2712, "N": 19, "P": 160},
	"b": {"K": 2590, "Q": 1359, "R": 3026, "B": 172, "N": 178, "P": 1531},
}

func npcID(color, piece string) int {
	if m, ok := chessNPCs[color]; ok {
		return m[piece]
	}
	return 0
}

func pieceDamage(piece string) int {
	switch piece {
	case "P":
		return 1
	case "N", "B":
		return 3
	case "R":
		return 5
	case "Q":
		return 9
	default:
		return 1
	}
}

func captureStyle(piece, color string) string {
	switch piece {
	case "B":
		return "bishop_spell"
	case "N":
		return "knight_teleport_melee"
	case "R":
		return "rook_teleport_melee"
	case "Q":
		return "queen_spell"
	case "P":
		if color == "b" {
			return "imp_melee"
		}
		return "melee"
	default:
		return "melee"
	}
}
