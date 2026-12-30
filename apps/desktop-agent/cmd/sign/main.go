// Command sign manages the offline desktop release key and signs checksums.
package main

import (
	"crypto/ed25519"
	"fmt"
	"log"
	"os"
	"strconv"

	"montara-pass/desktop-agent/internal/version"
)

func main() {
	log.SetFlags(0)
	args := os.Args[1:]
	switch {
	case len(args) == 2 && args[0] == "generate":
		pub, priv, err := ed25519.GenerateKey(nil)
		if err != nil {
			log.Fatal(err)
		}
		file, err := os.OpenFile(args[1], os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			log.Fatal(err)
		}
		if _, err = file.Write(priv.Seed()); err != nil {
			log.Fatal(err)
		}
		if err = file.Close(); err != nil {
			log.Fatal(err)
		}
		fmt.Printf("%x\n", pub)
	case len(args) == 4 && args[0] == "sign":
		v, err := strconv.ParseUint(args[2], 10, 64)
		if args[2] != version.Current && (err != nil || v == 0 || strconv.FormatUint(v, 10) != args[2]) {
			log.Fatal("invalid version")
		}
		seed, err := os.ReadFile(args[1])
		if err != nil {
			log.Fatal(err)
		}
		if len(seed) != ed25519.SeedSize {
			log.Fatal("invalid private key")
		}
		sums, err := os.ReadFile(args[3])
		if err != nil {
			log.Fatal(err)
		}
		msg := append([]byte("desktop-agent-"+args[2]+"\n"), sums...)
		signature := ed25519.Sign(ed25519.NewKeyFromSeed(seed), msg)
		if err = os.WriteFile(args[3]+".sig", signature, 0644); err != nil {
			log.Fatal(err)
		}
	default:
		log.Fatal("usage: sign generate KEY | sign sign KEY VERSION SHA256SUMS")
	}
}
