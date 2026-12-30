package main

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"strings"

	"golang.org/x/image/draw"
)

// Icons are encrypted with the item. Never contact a site or send vault
// domains to a lookup service. Normalize before passing data to native views.
func thumbnail(value string) string {
	encoded, ok := strings.CutPrefix(value, "data:image/png;base64,")
	if !ok || len(encoded) > 128<<10 {
		return ""
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return ""
	}
	config, err := png.DecodeConfig(bytes.NewReader(raw))
	if err != nil || config.Width > 512 || config.Height > 512 {
		return ""
	}
	src, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return ""
	}
	dest := image.NewRGBA(image.Rect(0, 0, 32, 32))
	draw.ApproxBiLinear.Scale(dest, dest.Bounds(), src, src.Bounds(), draw.Src, nil)
	var out bytes.Buffer
	if png.Encode(&out, dest) != nil {
		return ""
	}
	return base64.StdEncoding.EncodeToString(out.Bytes())
}
