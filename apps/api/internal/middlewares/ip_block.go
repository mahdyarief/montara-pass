package middlewares

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"sync"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/redis/go-redis/v9"

	"montara-pass/api/internal/lib"
	"montara-pass/api/internal/lib/apperr"
)

// The keys an IP's failure count and block live under. IPBlock reads and
// writes them, and so do the super user's manual block and the boot sync,
// through BlockIP and UnblockIP: one write there is the same block this
// middleware answers 403 on.
const (
	ipBlockKeyPrefix = "ipblock:"
	ipFailKeyPrefix  = "ipfail:"
)

// permanentFor is how long a block without an end is held in the key-value
// store, and what its key reads as until: ten years, in practice forever.
const permanentFor = 10 * 365 * 24 * time.Hour

// IPKV is the key-value store an IP block lives in: Redis when there is one,
// so replicas share it, and memory otherwise. It is lib.IPKV — the
// application holds one, so the middleware, the handlers and the boot sync
// reach the same keys.
type IPKV = lib.IPKV

// NewIPKV builds the store IPBlock and the billing of IP blocks share. A nil
// store is an in-memory one, right for a single instance.
func NewIPKV(store Store) IPKV {
	if store.storage == nil {
		return &memoryKV{entries: map[string]memoryEntry{}}
	}
	return &redisKV{Storage: store.storage, client: store.client}
}

// redisKV is Fiber's Redis storage, which names keys as given, with the
// get-and-delete it lacks.
type redisKV struct {
	fiber.Storage
	client redis.UniversalClient
}

// Take is Redis's GETDEL: one command, so it cannot be split by another.
func (k *redisKV) Take(key string) ([]byte, error) {
	val, err := k.client.GetDel(context.Background(), key).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	}
	return val, err
}

// BlockIP shuts ip out of the API until until — for good at a zero time — by
// writing the key IPBlock answers 403 on. The auto-block writes it itself;
// the super user's manual block and the boot sync from the database come
// here. It answers the store's error: a block the store refused is not
// enforced.
func BlockIP(kv IPKV, ip string, until time.Time) error {
	if until.IsZero() {
		until = time.Now().Add(permanentFor)
	}
	// One clock read: a second could find the deadline passed after the check
	// and hand the store an expiry of zero or less.
	exp := until.Sub(time.Now())
	if exp <= 0 {
		return nil
	}
	return kv.Set(ipBlockKeyPrefix+ip, []byte(strconv.FormatInt(until.Unix(), 10)), exp)
}

// UnblockIP lifts every block of ip, the automatic and the manual alike, and
// forgets its failure count, so it does not run into a block again at once.
// It answers the error of deleting the block: the IP is still shut out then.
func UnblockIP(kv IPKV, ip string) error {
	if err := kv.Delete(ipBlockKeyPrefix + ip); err != nil {
		return err
	}
	_ = kv.Delete(ipFailKeyPrefix + ip)
	return nil
}

// IPBlockConfig says when IPBlock shuts a client IP out.
type IPBlockConfig struct {
	// MaxFailures failed requests, each less than Window after the one before,
	// block the IP for BlockFor.
	MaxFailures int
	Window      time.Duration
	BlockFor    time.Duration
	// Failed reports whether a request that answered status counts against its IP.
	Failed func(c fiber.Ctx, status int) bool
	// Exempt IPs are never counted nor blocked.
	Exempt func(ip string) bool
	// OnBlock runs once a block is written, with how many failures earned it.
	// It records the block; it must not serve the request.
	OnBlock func(ip string, until time.Time, failures int)
}

// IPBlock shuts out a client IP that keeps failing: guessing passwords and
// codes, or running into the rate limiter as a bot does. A blocked IP is
// answered 403 with Retry-After on every request until the block runs out,
// before anything else is done for it. The rate limiter slows one client
// down; this stops the one that does not slow down.
//
// ponytail: the count is read and written back, not incremented atomically,
// so failures that arrive together in Redis may be counted as one; a burst
// that size still meets the rate limiter, and its 429s count too.
func IPBlock(cfg IPBlockConfig, kv IPKV, logger *slog.Logger) fiber.Handler {
	return func(c fiber.Ctx) error {
		ip := c.IP()
		if cfg.Exempt(ip) {
			return c.Next()
		}

		blockKey, failKey := ipBlockKeyPrefix+ip, ipFailKeyPrefix+ip
		if until, _ := kv.Get(blockKey); until != nil {
			if unix, err := strconv.ParseInt(string(until), 10, 64); err == nil {
				c.Set(fiber.HeaderRetryAfter, strconv.FormatInt(max(unix-time.Now().Unix(), 1), 10))
			}
			return apperr.New(apperr.KindForbidden, "this address is blocked after too many failed requests, try again later")
		}

		err := c.Next()
		if cfg.Failed == nil || !cfg.Failed(c, statusOf(c, err)) {
			return err
		}

		raw, _ := kv.Get(failKey)
		failures, _ := strconv.Atoi(string(raw))
		failures++
		if failures < cfg.MaxFailures {
			_ = kv.Set(failKey, []byte(strconv.Itoa(failures)), cfg.Window)
			return err
		}

		until := time.Now().Add(cfg.BlockFor)
		// A block the store did not take is not one: nothing is recorded.
		if serr := kv.Set(blockKey, []byte(strconv.FormatInt(until.Unix(), 10)), cfg.BlockFor); serr != nil {
			logger.Error("store client ip block", "ip", ip, "error", serr)
			return err
		}
		_ = kv.Delete(failKey)
		if cfg.OnBlock != nil {
			cfg.OnBlock(ip, until, failures)
		}
		logger.Warn("blocked client ip", "ip", ip, "failures", failures, "for", cfg.BlockFor, "path", c.Path())
		return err
	}
}

// statusOf is the status a request answers with: the one already written, or
// the one ErrorHandler will give the error the handler returned.
func statusOf(c fiber.Ctx, err error) int {
	if err == nil {
		return c.Response().StatusCode()
	}
	var fe *fiber.Error
	if errors.As(err, &fe) {
		return fe.Code
	}
	status, _ := apperr.From(err)
	return status
}

// memoryKV keeps IPBlock's counts and blocks where there is no Redis, for a
// single instance.
type memoryKV struct {
	mu      sync.Mutex
	entries map[string]memoryEntry
}

type memoryEntry struct {
	val     []byte
	expires time.Time
}

// memorySweepAt is the size at which expired entries are dropped, so IPs
// that fail once and never return do not pile up.
const memorySweepAt = 10_000

// Get answers key's value, or nil once it has expired or was never set.
func (m *memoryKV) Get(key string) ([]byte, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e, ok := m.entries[key]
	if !ok || time.Now().After(e.expires) {
		return nil, nil
	}
	return e.val, nil
}

// Set keeps val under key for exp, first dropping expired entries once the
// map has grown to memorySweepAt.
func (m *memoryKV) Set(key string, val []byte, exp time.Duration) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.entries) >= memorySweepAt {
		now := time.Now()
		for k, e := range m.entries {
			if now.After(e.expires) {
				delete(m.entries, k)
			}
		}
	}
	m.entries[key] = memoryEntry{val: val, expires: time.Now().Add(exp)}
	return nil
}

// Take answers key's value and deletes it under one lock, so only one caller
// gets it.
func (m *memoryKV) Take(key string) ([]byte, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e, ok := m.entries[key]
	delete(m.entries, key)
	if !ok || time.Now().After(e.expires) {
		return nil, nil
	}
	return e.val, nil
}

// Delete forgets key; a missing key is not an error.
func (m *memoryKV) Delete(key string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.entries, key)
	return nil
}
