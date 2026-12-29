package main

import (
	"crypto/hmac"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/base32"
	"encoding/binary"
	"errors"
	"fmt"
	"hash"
	"net/url"
	"strconv"
	"strings"
	"unicode"
)

// Match the algorithms and periods supported by packages/shared/src/totp.ts.
func authenticator(input string, now int64) (uri, code string, seconds int, err error) {
	invalid := errors.New("use a valid TOTP URI or Base32 key")
	input = strings.TrimSpace(input)
	u := &url.URL{Scheme: "otpauth", Host: "totp", Path: "/:"}
	q := url.Values{"secret": {input}}
	if strings.Contains(input, ":") {
		parsed, e := url.Parse(input)
		if e != nil || parsed.Scheme != "otpauth" || !strings.EqualFold(parsed.Host, "totp") || parsed.User != nil || strings.Contains(parsed.RawQuery, "+") {
			return "", "", 0, invalid
		}
		u = parsed
		q = u.Query()
		if q.Get("encoder") != "" || len(q["secret"]) != 1 {
			return "", "", 0, invalid
		}
	}
	algorithm := strings.ToUpper(strings.ReplaceAll(q.Get("algorithm"), "-", ""))
	var digest func() hash.Hash
	switch algorithm {
	case "SHA1", "":
		digest = sha1.New
	case "SHA256":
		digest = sha256.New
	case "SHA512":
		digest = sha512.New
	default:
		return "", "", 0, invalid
	}
	digits, period := 6, 30
	if q.Get("digits") != "" {
		digits, _ = strconv.Atoi(q.Get("digits"))
	}
	if q.Get("period") != "" {
		period, _ = strconv.Atoi(q.Get("period"))
	}
	clean := strings.ToUpper(strings.TrimRight(strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '-' {
			return -1
		}
		return r
	}, q.Get("secret")), "="))
	key, e := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(clean)
	if e != nil || len(key) < 10 || digits < 6 || digits > 8 || period < 1 || period > 3600 {
		return "", "", 0, invalid
	}
	defer clear(key)
	q.Set("secret", clean)
	u.RawQuery = strings.ReplaceAll(q.Encode(), "+", "%20")
	mac := hmac.New(digest, key)
	mac.Write(binary.BigEndian.AppendUint64(nil, uint64(now)/uint64(period)))
	sum := mac.Sum(nil)
	n := binary.BigEndian.Uint32(sum[sum[len(sum)-1]&15:]) & 0x7fffffff
	padded := fmt.Sprintf("%010d", n)
	return u.String(), padded[len(padded)-digits:], period - int(now%int64(period)), nil
}
