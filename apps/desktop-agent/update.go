package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"golang.org/x/mod/semver"
	"montara-pass/desktop-agent/internal/version"
)

const (
	updatePublicKey = "d4f178b1d092c375c2c3f0bd34edf67a5823c4e406d16353c8a8061d44a58e57"
	updatePrefix    = "desktop-agent-"
	updateLimit     = 20_000_000
)

// Injected with -ldflags for releases. Local builds never self-update.
var buildVersion, previewChannel string

// Keep the initial file identity so a process left running after an upgrade
// cannot overwrite a newer installation with an older signed release.
var runningAgent = func() os.FileInfo {
	path, err := os.Executable()
	if err != nil {
		return nil
	}
	info, _ := os.Stat(path)
	return info
}()

func releaseNumber(s string) uint64 {
	v, err := strconv.ParseUint(s, 10, 64)
	if err != nil || strconv.FormatUint(v, 10) != s {
		return 0
	}
	return v
}

func newestRelease(tags []string, current string, previews bool) string {
	var latest string
	for _, tag := range tags {
		v, ok := strings.CutPrefix(tag, updatePrefix)
		if !ok || !version.Valid(v) || (!previews && semver.Prerelease(v) != "") {
			continue
		}
		if semver.Compare(v, current) > 0 {
			latest, current = tag, v
		}
	}
	return latest
}

const releaseAPI = "https://api.github.com/repos/mahdyarief/montara-pass/releases?per_page=100"
const releaseURL = "https://github.com/mahdyarief/montara-pass/releases/download/"

var releaseClient = &http.Client{CheckRedirect: func(r *http.Request, via []*http.Request) error {
	if r.URL.Scheme != "https" || len(via) > 5 {
		return errors.New("invalid release redirect")
	}
	return nil
}}

func releaseData(ctx context.Context, limit int, url string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	res, err := releaseClient.Do(req)
	if err != nil {
		return nil, errors.New("cannot reach GitHub releases")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GitHub release request failed (%d)", res.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, int64(limit)+1))
	if err != nil {
		return nil, err
	}
	if len(data) > limit {
		return nil, errors.New("release data exceeds size limit")
	}
	return data, nil
}

func checkUpdate() (string, error) {
	key, _ := hex.DecodeString(updatePublicKey)
	return checkSignedUpdate(key, nil)
}

func checkSignedUpdate(key ed25519.PublicKey, installed func()) (string, error) {
	return updateWithProgress(key, installed, func(string) {})
}
func updateWithProgress(key ed25519.PublicKey, installed func(), progress func(string)) (string, error) {
	if releaseNumber(buildVersion) == 0 || !version.Valid(version.Current) {
		return "", errors.New("updates require a versioned release build")
	}
	path, err := installedPath()
	if err != nil {
		return "", err
	}
	file, err := os.OpenFile(path+".update-lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return "", err
	}
	defer file.Close()
	if err = lockFile(file); err != nil {
		return "", errors.New("update already in progress")
	}
	if info, err := os.Stat(path); err != nil || runningAgent == nil || !os.SameFile(runningAgent, info) {
		return "", errors.New("start the installed agent before checking for updates")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	data, err := releaseData(ctx, 4<<20, releaseAPI)
	if err != nil {
		return "", err
	}
	var releases []struct {
		Tag        string `json:"tag_name"`
		Draft      bool
		Prerelease bool
	}
	if err = json.Unmarshal(data, &releases); err != nil {
		return "", err
	}
	var tags []string
	for _, r := range releases {
		if !r.Draft && (!r.Prerelease || previewChannel == "true") {
			tags = append(tags, r.Tag)
		}
	}
	tag := newestRelease(tags, version.Current, previewChannel == "true")
	if tag == "" {
		return "No newer desktop agent release found", nil
	}
	asset := func(name string, limit int) ([]byte, error) {
		return releaseData(ctx, limit, releaseURL+tag+"/"+name)
	}
	progress("Checking signature…")
	sums, err := asset("SHA256SUMS", 64<<10)
	if err != nil {
		return "", err
	}
	sig, err := asset("SHA256SUMS.sig", ed25519.SignatureSize)
	if err != nil {
		return "", err
	}
	name := releaseAsset()
	digest, err := signedDigest(key, tag, name, sums, sig)
	if err != nil {
		return "", err
	}
	progress("Downloading " + strings.TrimPrefix(tag, updatePrefix) + "…")
	archive, err := asset(name, updateLimit)
	if err != nil {
		return "", err
	}
	progress("Verifying and installing…")
	if err = replaceAgent(path, runningAgent, archive, digest); err != nil {
		return "", err
	}
	if installed != nil {
		installed()
		return "Installed " + strings.TrimPrefix(tag, updatePrefix) + ". Restart pending. Save any edits and close the vault window.", nil
	}
	return "Installed " + strings.TrimPrefix(tag, updatePrefix) + ". Restart the agent to use it.", nil
}

func signedDigest(key ed25519.PublicKey, tag, name string, sums, sig []byte) (string, error) {
	if len(key) != ed25519.PublicKeySize || !ed25519.Verify(key, append([]byte(tag+"\n"), sums...), sig) {
		return "", errors.New("invalid release signature")
	}
	var digest string
	for _, line := range strings.Split(string(sums), "\n") {
		hash, asset, ok := strings.Cut(line, "  ")
		if ok && asset == name {
			if digest != "" || len(hash) != sha256.Size*2 {
				return "", errors.New("invalid release checksum list")
			}
			digest = hash
		}
	}
	if digest == "" {
		return "", errors.New("no signed checksum for this platform")
	}
	return digest, nil
}

func releaseAsset() string {
	ext := ".tar.gz"
	if runtime.GOOS == "windows" {
		ext = ".exe"
	}
	return "montara-pass-" + runtime.GOOS + "-" + runtime.GOARCH + ext
}

func replaceAgent(path string, original os.FileInfo, archive []byte, digest string) error {
	if fmt.Sprintf("%x", sha256.Sum256(archive)) != digest {
		return errors.New("release checksum mismatch")
	}
	var payload io.Reader = bytes.NewReader(archive)
	size := int64(len(archive))
	if runtime.GOOS == "windows" {
		if !bytes.HasPrefix(archive, []byte("MZ")) || size >= updateLimit {
			return errors.New("invalid Windows agent")
		}
	} else {
		gz, err := gzip.NewReader(bytes.NewReader(archive))
		if err != nil {
			return err
		}
		defer gz.Close()
		// The binary is the first member. Never extract installer wrappers or links.
		tr := tar.NewReader(io.LimitReader(gz, updateLimit+65536))
		header, err := tr.Next()
		if err != nil || header.Name != "montara-pass" || header.Typeflag != tar.TypeReg || header.Size <= 0 || header.Size >= updateLimit {
			return errors.New("invalid agent archive")
		}
		payload, size = tr, header.Size
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".montara-pass-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err = io.CopyN(tmp, payload, size); err == nil {
		err = tmp.Chmod(0700)
	}
	if err == nil {
		err = tmp.Sync()
	}
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	info, err := os.Lstat(path)
	if err != nil || !os.SameFile(original, info) {
		return errors.New("installed agent changed during update")
	}
	if runtime.GOOS == "windows" {
		// Windows allows moving a running image but may reject replacing it.
		backup := path + ".previous"
		if err = os.Rename(path, backup); err != nil {
			return err
		}
		if err = os.Rename(tmp.Name(), path); err != nil {
			return errors.Join(err, os.Rename(backup, path))
		}
		_ = os.Remove(backup)
		return nil
	}
	return os.Rename(tmp.Name(), path)
}
