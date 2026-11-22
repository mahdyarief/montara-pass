package middlewares

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"montara-pass/api/internal/lib"
	"montara-pass/api/internal/lib/apperr"
)

func TestIdempotency(t *testing.T) {
	testIdempotency(t, NewStore(nil))
}

// redisReplicas gives each of n replicas its own connection to the Redis in
// TEST_REDIS_URL, or skips the test without one:
//
//	TEST_REDIS_URL=redis://localhost:6379/15 go test ./internal/middlewares
func redisReplicas(t *testing.T, n int) []Store {
	t.Helper()
	url := os.Getenv("TEST_REDIS_URL")
	if url == "" {
		t.Skip("TEST_REDIS_URL not set")
	}
	options, err := redis.ParseURL(url)
	if err != nil {
		t.Fatal(err)
	}

	var stores []Store
	for range n {
		client := redis.NewClient(options)
		t.Cleanup(func() { _ = client.Close() })
		if err := client.Ping(t.Context()).Err(); err != nil {
			t.Fatalf("redis: %v", err)
		}
		stores = append(stores, NewStore(client))
	}
	return stores
}

// TestIdempotencyRedis runs the same checks against two replicas that share a
// Redis: what one has answered, the other repeats.
func TestIdempotencyRedis(t *testing.T) {
	testIdempotency(t, redisReplicas(t, 2)...)
}

// TestRedisLockTokens checks that a holder whose lock ran out does not release
// the lock of whoever took the key after it.
func TestRedisLockTokens(t *testing.T) {
	lock := redisReplicas(t, 1)[0].lock.(*redisLock)
	key := "test-" + uuid.NewString()
	held := func() bool {
		n, err := lock.client.Exists(t.Context(), lockPrefix+key).Result()
		if err != nil {
			t.Fatal(err)
		}
		return n == 1
	}

	if err := lock.Lock(key); err != nil {
		t.Fatal(err)
	}
	// The first holder's lock runs out, and a second takes the key.
	if err := lock.client.Del(t.Context(), lockPrefix+key).Err(); err != nil {
		t.Fatal(err)
	}
	if err := lock.Lock(key); err != nil {
		t.Fatal(err)
	}

	if err := lock.Unlock(key); err != nil || !held() {
		t.Fatalf("the first holder's unlock released the second's lock (err %v)", err)
	}
	if err := lock.Unlock(key); err != nil || held() {
		t.Fatalf("the second holder's unlock left the lock in place (err %v)", err)
	}
}

// TestRateLimitRedis checks that two replicas count against one budget, and
// that two limiters do not count against each other's.
func TestRateLimitRedis(t *testing.T) {
	name := "test-" + uuid.NewString()
	ok := func(c fiber.Ctx) error { return c.SendString("ok") }

	var replicas []*fiber.App
	for _, store := range redisReplicas(t, 2) {
		replica := fiber.New(fiber.Config{ErrorHandler: func(c fiber.Ctx, err error) error {
			return c.SendStatus(http.StatusTooManyRequests)
		}})
		replica.Get("/a", RateLimit(name+"-a", 3, false, nil, store), ok)
		replica.Get("/b", RateLimit(name+"-b", 3, false, nil, store), ok)
		replicas = append(replicas, replica)
	}

	get := func(i int, path string) int {
		t.Helper()
		res, err := replicas[i%2].Test(httptest.NewRequest(http.MethodGet, path, nil))
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		return res.StatusCode
	}
	for i := range 3 {
		if status := get(i, "/a"); status != http.StatusOK {
			t.Fatalf("request %d: %d, want 200", i+1, status)
		}
	}
	if status := get(3, "/a"); status != http.StatusTooManyRequests {
		t.Fatalf("fourth request, on the other replica: %d, want 429", status)
	}
	if status := get(0, "/b"); status != http.StatusOK {
		t.Fatalf("another limiter shares the budget: %d, want 200", status)
	}
}

// newIdempotencyApp is one replica: a stand-in for Authorization, the
// middleware, and handlers that count how often they run.
func newIdempotencyApp(store Store, runs *atomic.Int64) *fiber.App {
	app := fiber.New(fiber.Config{
		ErrorHandler: func(c fiber.Ctx, err error) error {
			status := http.StatusInternalServerError
			if e, ok := err.(*apperr.Error); ok {
				status = int(e.Kind)
			}
			return c.Status(status).SendString(err.Error())
		},
	})
	// Stands in for Authorization: the test names the user in a header.
	app.Use(func(c fiber.Ctx) error {
		if uid, err := uuid.Parse(c.Get("X-User")); err == nil {
			lib.ContextSetUID(c, uid)
		}
		return c.Next()
	})
	app.Use(Idempotency(store))

	// Answers with how many times it has run, so a repeat can be told apart.
	count := func(c fiber.Ctx) error {
		c.Set("X-Request-Id", "first")
		return c.Status(http.StatusCreated).JSON(fiber.Map{"run": runs.Add(1), "body": string(c.Body())})
	}
	app.Post("/things", count)
	app.Put("/things/:id", count)
	app.Get("/things", count)
	app.Post("/fails", func(c fiber.Ctx) error {
		runs.Add(1)
		return apperr.New(apperr.KindConflict, "no")
	})

	return app
}

// testIdempotency sends its requests to one replica per store in turn, so with
// more than one store a repeat reaches another replica than the first.
func testIdempotency(t *testing.T, stores ...Store) {
	alice, bob := uuid.NewString(), uuid.NewString()
	var runs, sent atomic.Int64

	var replicas []*fiber.App
	for _, store := range stores {
		replicas = append(replicas, newIdempotencyApp(store, &runs))
	}

	send := func(method, path, user, key, body string) (int, string, http.Header) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("X-User", user)
		if key != "" {
			req.Header.Set(IdempotencyKeyHeader, key)
		}
		res, err := replicas[int(sent.Add(1))%len(replicas)].Test(req)
		if err != nil {
			t.Fatalf("%s %s: %v", method, path, err)
		}
		defer res.Body.Close()
		raw, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(raw), res.Header
	}
	key := func() string { return uuid.NewString() }

	// The same request with the same key runs once and is answered alike.
	k := key()
	status, first, header := send(http.MethodPost, "/things", alice, k, `{"a":1}`)
	if status != http.StatusCreated || header.Get(IdempotencyReplayedHeader) != "" {
		t.Fatalf("first: %d %q %v", status, first, header)
	}
	status, again, header := send(http.MethodPost, "/things", alice, k, `{"a":1}`)
	if status != http.StatusCreated || again != first {
		t.Fatalf("repeat: %d %q, want 201 %q", status, again, first)
	}
	if header.Get(IdempotencyReplayedHeader) != "true" || header.Get("Content-Type") == "" || header.Get("X-Request-Id") != "" {
		t.Fatalf("headers of a repeat: %v", header)
	}
	if got := runs.Load(); got != 1 {
		t.Fatalf("ran %d times, want 1", got)
	}

	// A key repeats only the request it came with: not another user's, not
	// another address, method or body, and not without the header.
	for name, other := range map[string][5]string{
		"another user":    {http.MethodPost, "/things", bob, k, `{"a":1}`},
		"another body":    {http.MethodPost, "/things", alice, k, `{"a":2}`},
		"another address": {http.MethodPut, "/things/7", alice, k, `{"a":1}`},
		"another key":     {http.MethodPost, "/things", alice, key(), `{"a":1}`},
		"no key":          {http.MethodPost, "/things", alice, "", `{"a":1}`},
	} {
		before := runs.Load()
		_, body, header := send(other[0], other[1], other[2], other[3], other[4])
		if runs.Load() != before+1 || body == first || header.Get(IdempotencyReplayedHeader) != "" {
			t.Errorf("%s was answered from the first request: %q", name, body)
		}
	}

	// A safe method is never kept, key or not.
	before := runs.Load()
	send(http.MethodGet, "/things", alice, k, "")
	send(http.MethodGet, "/things", alice, k, "")
	if runs.Load() != before+2 {
		t.Errorf("GET was answered from the store")
	}

	// A request that failed is run again when it is sent again.
	k, before = key(), runs.Load()
	for range 2 {
		if status, _, header := send(http.MethodPost, "/fails", alice, k, ""); status != http.StatusConflict || header.Get(IdempotencyReplayedHeader) != "" {
			t.Fatalf("failing request: %d %v", status, header)
		}
	}
	if runs.Load() != before+2 {
		t.Errorf("a failed request was not run again")
	}

	// A key that is not one is refused, and a key needs a user.
	for _, bad := range []string{"short", strings.Repeat("a", 129), "has spaces in it, sixteen"} {
		if status, body, _ := send(http.MethodPost, "/things", alice, bad, ""); status != http.StatusBadRequest {
			t.Errorf("key %q: %d %q, want 400", bad, status, body)
		}
	}
	if status, _, _ := send(http.MethodPost, "/things", "", key(), ""); status != http.StatusUnauthorized {
		t.Errorf("key without a user: %d, want 401", status)
	}

	// Sent at the same moment, the request still runs once.
	k, before = key(), runs.Load()
	var wg sync.WaitGroup
	answers := make([]string, 8)
	for i := range answers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, answers[i], _ = send(http.MethodPost, "/things", alice, k, strconv.Itoa(1))
		}()
	}
	wg.Wait()
	if runs.Load() != before+1 {
		t.Errorf("ran %d times at once, want 1", runs.Load()-before)
	}
	for _, answer := range answers {
		if answer != answers[0] {
			t.Errorf("answers differ: %q and %q", answer, answers[0])
		}
	}
}

// TestRateLimitEmail checks that the budget follows the address in the body,
// however it is spelled, and that a body without one is not counted.
func TestRateLimitEmail(t *testing.T) {
	app := fiber.New(fiber.Config{ErrorHandler: func(c fiber.Ctx, err error) error {
		return c.SendStatus(http.StatusTooManyRequests)
	}})
	app.Post("/", RateLimitEmail("test-"+uuid.NewString(), 2, NewStore(nil)), func(c fiber.Ctx) error {
		return c.SendString("ok")
	})

	post := func(body string) int {
		t.Helper()
		res, err := app.Test(httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)))
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		return res.StatusCode
	}
	for _, body := range []string{`{"email":"a@example.com"}`, `{"email":" A@Example.com "}`} {
		if status := post(body); status != http.StatusOK {
			t.Fatalf("%s: %d, want 200", body, status)
		}
	}
	if status := post(`{"email":"a@example.com","password":"x"}`); status != http.StatusTooManyRequests {
		t.Fatalf("third request for one address: %d, want 429", status)
	}
	for _, body := range []string{`{"email":"b@example.com"}`, `{}`, `{}`, `{}`, "not json"} {
		if status := post(body); status != http.StatusOK {
			t.Fatalf("%s: %d, want 200", body, status)
		}
	}
}
