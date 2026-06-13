package main

import (
	"encoding/json"
	"flag"
	"log"
	"net/http"
	"path/filepath"
)

func main() {
	addr := flag.String("addr", ":8080", "HTTP listen address")
	clientDir := flag.String("client", "client", "static client directory")
	assetBase := flag.String("assets", "http://127.0.0.1:8848", "RuneBox serve_viewer base URL (proxied at /api/)")
	flag.Parse()

	hub := newHub()
	http.HandleFunc("/ws", hub.serveWS)

	http.HandleFunc("/api/rooms", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		type roomInfo struct {
			ID      int `json:"id"`
			Players int `json:"players"`
		}
		out := make([]roomInfo, maxRooms)
		for i := 1; i <= maxRooms; i++ {
			out[i-1] = roomInfo{ID: i, Players: hub.rooms[i].playerCount()}
		}
		_ = json.NewEncoder(w).Encode(out)
	})

	mountAssetProxy(*assetBase)

	root, _ := filepath.Abs(*clientDir)
	fs := http.FileServer(http.Dir(root))
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			http.ServeFile(w, r, filepath.Join(root, "index.html"))
			return
		}
		fs.ServeHTTP(w, r)
	})

	log.Printf("RuneChess server on http://localhost%s", *addr)
	log.Printf("Client root: %s", root)
	log.Printf("Asset proxy: /api/* → %s (run rs-sandbox-world serve_viewer)", *assetBase)
	if err := http.ListenAndServe(*addr, nil); err != nil {
		log.Fatal(err)
	}
}
