package main

import (
	"crypto/rand"
	"encoding/hex"
	"log"
	"net/http"
	"strings"
	"sync"

	"github.com/gorilla/websocket"
)

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

type Hub struct {
	mu         sync.Mutex
	rooms      [maxRooms + 1]*Room // 1-indexed
	byID       map[string]*Client
	matchQueue []*Client
}

func newHub() *Hub {
	h := &Hub{byID: make(map[string]*Client)}
	for i := 1; i <= maxRooms; i++ {
		h.rooms[i] = newRoom(i)
	}
	return h
}

func (h *Hub) newClientID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (h *Hub) serveWS(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Println("ws upgrade:", err)
		return
	}

	c := &Client{
		id:     h.newClientID(),
		conn:   conn,
		hub:    h,
		outbox: make(chan ServerMsg, 64),
	}

	h.mu.Lock()
	h.byID[c.id] = c
	h.mu.Unlock()

	go c.writePump()
	go c.readPump()
}

func (h *Hub) removeFromMatchQueueLocked(c *Client) {
	out := h.matchQueue[:0]
	for _, q := range h.matchQueue {
		if q != c {
			out = append(out, q)
		}
	}
	h.matchQueue = out
}

func (h *Hub) leaveCurrentRoom(c *Client) {
	if c.room == nil {
		return
	}
	room := c.room
	c.room = nil
	c.role = ""
	c.color = ""
	room.leave(c)
}

func (h *Hub) findOpenRoomLocked() int {
	for i := 1; i <= maxRooms; i++ {
		r := h.rooms[i]
		r.mu.Lock()
		ok := r.availableForMatchLocked()
		r.mu.Unlock()
		if ok {
			return i
		}
	}
	return 0
}

type matchPair struct {
	p1, p2 *Client
	roomID int
}

func (h *Hub) notifyMatch(p matchPair) {
	log.Printf("match: %s vs %s in room %d", p.p1.username, p.p2.username, p.roomID)
	room := h.rooms[p.roomID]

	p.p1.send(ServerMsg{Type: "match_found", Opponent: p.p2.username, Message: "match found"})
	p.p2.send(ServerMsg{Type: "match_found", Opponent: p.p1.username, Message: "match found"})

	snap := room.snapshot()
	for _, cl := range []*Client{p.p1, p.p2} {
		msg := snap
		msg.Role = cl.role
		msg.Color = cl.color
		cl.send(msg)
	}
	go room.tryStart()
}

func (h *Hub) enqueueMulti(c *Client) {
	var pairs []matchPair
	var queueSize int

	h.mu.Lock()
	h.removeFromMatchQueueLocked(c)
	h.leaveCurrentRoom(c)
	h.matchQueue = append(h.matchQueue, c)
	queueSize = len(h.matchQueue)

	for len(h.matchQueue) >= 2 {
		roomID := h.findOpenRoomLocked()
		if roomID == 0 {
			break
		}
		p1 := h.matchQueue[0]
		p2 := h.matchQueue[1]
		h.matchQueue = h.matchQueue[2:]

		room := h.rooms[roomID]
		room.assignMatch(p1, p2)
		p1.room = room
		p2.room = room
		p1.role = "player"
		p2.role = "player"
		p1.color = "w"
		p2.color = "b"
		pairs = append(pairs, matchPair{p1: p1, p2: p2, roomID: roomID})
	}
	h.mu.Unlock()

	c.send(ServerMsg{
		Type:      "queue_state",
		Message:   "searching",
		QueueSize: queueSize,
	})

	for _, pair := range pairs {
		h.notifyMatch(pair)
	}
}

func (h *Hub) unregister(c *Client) {
	h.mu.Lock()
	h.removeFromMatchQueueLocked(c)
	delete(h.byID, c.id)
	if c.room != nil {
		c.room.leave(c)
		room := c.room
		c.room = nil
		h.mu.Unlock()
		room.broadcast(room.snapshot())
		return
	}
	h.mu.Unlock()
}

func (h *Hub) findSoloRoom() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	for i := 1; i <= maxRooms; i++ {
		r := h.rooms[i]
		r.mu.Lock()
		ok := r.availableForSoloLocked()
		r.mu.Unlock()
		if ok {
			return i
		}
	}
	return 0
}

func (h *Hub) joinSolo(c *Client) {
	h.mu.Lock()
	h.removeFromMatchQueueLocked(c)
	if c.room != nil && c.room.solo && c.room.white == c {
		room := c.room
		h.mu.Unlock()
		h.deliverSoloStart(c, room, "player", "w")
		return
	}
	h.mu.Unlock()

	h.mu.Lock()
	h.leaveCurrentRoom(c)
	h.mu.Unlock()

	for attempt := 0; attempt < maxRooms; attempt++ {
		roomID := h.findSoloRoom()
		if roomID == 0 {
			break
		}
		room := h.rooms[roomID]
		role, color := room.joinSolo(c)
		if role == "" {
			continue
		}
		h.mu.Lock()
		c.room = room
		c.role = role
		c.color = color
		h.mu.Unlock()
		h.deliverSoloStart(c, room, role, color)
		return
	}
	c.send(ServerMsg{Type: "error", Message: "no solo room available"})
}

func (h *Hub) deliverSoloStart(c *Client, room *Room, role, color string) {
	snap := room.snapshot()
	snap.Role = role
	snap.Color = color
	c.send(snap)
	go room.tryStartSolo()
}

func (h *Hub) joinRoom(c *Client, roomID int) {
	h.mu.Lock()
	h.removeFromMatchQueueLocked(c)
	h.leaveCurrentRoom(c)
	room := h.rooms[roomID]
	role, color := room.join(c)
	c.room = room
	c.role = role
	c.color = color
	h.mu.Unlock()

	snap := room.snapshot()
	snap.Role = role
	snap.Color = color
	c.send(snap)

	if role == "player" && room.playerCount() == 2 {
		room.tryStart()
	} else {
		room.broadcastExcept(c, snap)
		if role == "spectator" && room.playerCount() == 2 {
			room.emitBoardSetupTo(c)
		}
	}
}

func (h *Hub) handleClientMsg(c *Client, msg ClientMsg) {
	switch msg.Type {
	case "hello":
		name := strings.TrimSpace(msg.Username)
		if name == "" || len(name) > 24 {
			c.send(ServerMsg{Type: "error", Message: "invalid username"})
			return
		}
		c.username = name
		c.send(ServerMsg{Type: "hello_ok", PlayerID: c.id, Message: "welcome " + name})

	case "play":
		if c.username == "" {
			c.send(ServerMsg{Type: "error", Message: "send hello first"})
			return
		}
		mode := strings.ToLower(strings.TrimSpace(msg.Mode))
		if mode == "solo" {
			h.joinSolo(c)
			return
		}
		h.enqueueMulti(c)

	case "join_room":
		if c.username == "" {
			c.send(ServerMsg{Type: "error", Message: "send hello first"})
			return
		}
		roomID := msg.Room
		if roomID < 1 || roomID > maxRooms {
			c.send(ServerMsg{Type: "error", Message: "room must be 1 or 2"})
			return
		}
		h.joinRoom(c, roomID)

	case "move":
		if c.room == nil {
			c.send(ServerMsg{Type: "error", Message: "not in a room"})
			return
		}
		promote := msg.Promote
		if promote == "" {
			promote = "q"
		}
		if err := c.room.handleMove(c, strings.ToLower(msg.From), strings.ToLower(msg.To), promote); err != nil {
			c.send(ServerMsg{Type: "error", Message: err.Error()})
		}

	case "resign":
		if c.room == nil || c.role != "player" {
			c.send(ServerMsg{Type: "error", Message: "cannot resign"})
			return
		}
		winner := "b"
		if c.color == "b" {
			winner = "w"
		}
		c.room.broadcast(ServerMsg{Type: "game_over", Winner: winner, Reason: "resign"})

	default:
		c.send(ServerMsg{Type: "error", Message: "unknown type: " + msg.Type})
	}
}
