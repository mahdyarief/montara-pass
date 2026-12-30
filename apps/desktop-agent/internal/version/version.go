// Package version defines the desktop release independently of the web app.
package version

import "golang.org/x/mod/semver"

const Current = "v0.1.0"

// Valid requires full, canonical versions so each release has one signed tag.
func Valid(v string) bool {
	return v != "" && semver.Canonical(v) == v
}
