package main

import (
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"strings"
)

// Chromium uses the first 128 bits of the public key digest as the ID.
// This pins routing for the unpacked preview. Pairing still needs approval.
//
//go:embed preview-public.b64
var previewKey string

func previewID() string {
	der, err := base64.StdEncoding.DecodeString(strings.TrimSpace(previewKey))
	if err != nil || len(der) == 0 {
		return ""
	}
	sum := sha256.Sum256(der)
	var id strings.Builder
	for _, v := range sum[:16] {
		id.WriteByte('a' + v/16)
		id.WriteByte('a' + v%16)
	}
	return id.String()
}
