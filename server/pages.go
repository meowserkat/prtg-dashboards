package main

import (
	"bytes"
	"compress/gzip"
	"embed"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
)

// The web pages, built from ../src into dist.
//
//go:embed all:dist
var dist embed.FS

// The bare address shows this instead of a dashboard. It stands on its own, so it
// doesn't tell visitors what runs here, which version, or where the dashboards are.
//
//go:embed blank.html
var blankHTML []byte

type asset struct {
	kind        string
	plain, zip  []byte
	longLasting bool
}

func loadAssets() map[string]asset {
	out := map[string]asset{}
	root, _ := fs.Sub(dist, "dist")
	fs.WalkDir(root, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := fs.ReadFile(root, p)
		if err != nil {
			return err
		}
		a := asset{kind: mime.TypeByExtension(path.Ext(p)), plain: b, longLasting: strings.HasPrefix(p, "assets/")}
		switch path.Ext(p) { // fixed here, because Windows takes these from the registry
		case ".js":
			a.kind = "text/javascript; charset=utf-8"
		case ".css":
			a.kind = "text/css; charset=utf-8"
		case ".html":
			a.kind = "text/html; charset=utf-8"
		case ".woff2":
			a.kind = "font/woff2"
		}
		if path.Ext(p) != ".woff2" {
			var z bytes.Buffer
			w := gzip.NewWriter(&z)
			w.Write(b)
			w.Close()
			a.zip = z.Bytes()
		}
		out[p] = a
		return nil
	})
	return out
}

func (a *App) pages() http.HandlerFunc {
	files := loadAssets()
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		name, code := strings.TrimPrefix(r.URL.Path, "/"), http.StatusOK
		f, ok := files[name]
		if name == "" {
			f = asset{kind: "text/html; charset=utf-8", plain: blankHTML}
		} else if !ok || name == "index.html" {
			if strings.HasPrefix(name, "assets/") {
				http.NotFound(w, r)
				return
			}
			page := strings.TrimSuffix(strings.TrimSuffix(name, "/"), ".html")
			if _, err := a.find(page); err != nil && page != "admin" {
				code = http.StatusNotFound // the page itself explains
			}
			f = files["index.html"]
		}
		h := w.Header()
		h.Set("Content-Type", f.kind)
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'")
		if f.longLasting {
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			h.Set("Cache-Control", "no-cache")
		}
		b := f.plain
		h.Set("Vary", "Accept-Encoding")
		if f.zip != nil && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			h.Set("Content-Encoding", "gzip")
			b = f.zip
		}
		w.WriteHeader(code)
		if r.Method == http.MethodGet {
			w.Write(b)
		}
	}
}
