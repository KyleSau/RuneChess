package main

import (
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
)

func mountAssetProxy(assetBase string) {
	if assetBase == "" {
		return
	}
	target, err := url.Parse(assetBase)
	if err != nil {
		log.Fatalf("invalid -assets URL: %v", err)
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	orig := proxy.Director
	proxy.Director = func(r *http.Request) {
		orig(r)
		r.Host = target.Host
	}
	http.Handle("/api/", proxy)
	log.Printf("Proxying /api/* → %s", assetBase)
}
