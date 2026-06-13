# RuneChess

Multiplayer RuneScape-themed chess. The **Go server** is authoritative — clients are a thin skeleton that render what the server tells them (piece spawns, moves, capture FX).

Forked from [RuneBox](https://github.com/KyleSau/RuneBox) — chess combat visuals only; no world editor or creator.

![Chess sandbox](https://raw.githubusercontent.com/KyleSau/RuneBox/main/showcase.png)

## Architecture

| Layer | Tech | Role |
|-------|------|------|
| **Server** | Go + [notnil/chess](https://github.com/notnil/chess) + WebSocket JSON | Validates moves, runs rooms, emits game events |
| **Client** | Three.js + GLB NPC pieces | Renders board, plays server choreography |
| **Assets** | RuneBox `serve_viewer` on `:8848` | Serves `/api/npc/{id}.glb` from your cache |

Inspired by Elvarg's session → opcode → handler flow, but using **WebSocket + JSON** instead of TCP binary:

```json
{"type":"move","from":"e2","to":"e4"}
{"type":"game_event","event":{"kind":"capture","style":"bishop_spell",...}}
```

## Quick start

### 1. Cache + asset server (RuneBox)

You still need a 377 cache and the RuneBox GLB/title API:

```bash
cd RS317/rs-sandbox-world
python -m src.cli.serve_viewer --cache "../cache-runescape-live-en-b377-2006-05-02-00-00-00-openrs2#657/cache"
```

Point `--cache` at your OpenRS2 folder containing `main_file_cache.dat`.

### 2. RuneChess server

```bash
cd RuneChess
go run ./server -addr :8080
```

### 3. Play

Open **http://localhost:8080**

1. 317-style title screen → enter username → **Play Chess**
2. When a second player joins, pieces spawn and the game starts (solo = waiting screen)
3. Click your piece, then destination (castling: king then rook)

The Go server proxies `/api/*` to serve_viewer on `:8848` (change with `-assets`).

## Rooms

- **2 rooms** (id 1 and 2)
- **2 players** per room (white / black)
- **Unlimited spectators** — see moves but cannot send `move`

## Server messages (summary)

**Client → server:** `hello`, `join_room`, `move`, `resign`

**Server → client:** `room_state`, `game_event` (`piece_spawn`, `capture`, `move`), `game_over`, `error`

## Project layout

```text
server/     Go WebSocket game server
client/     Browser client (317-style loader, Three.js board)
bin/        Built server binary (optional)
```

## License

Game assets belong to Jagex Ltd. Fan project — not affiliated with Jagex.
