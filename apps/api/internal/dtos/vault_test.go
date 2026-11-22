package dtos

import (
	"encoding/base64"
	"strings"
	"testing"

	"montara-pass/api/internal/lib/validator"
)

func TestItemImportBodyCheckItems(t *testing.T) {
	ok := ItemCreateBody{Type: "login", EncryptedData: []byte("data"), EncryptedItemKey: []byte("key")}
	many := make([]ItemCreateBody, maxImportItems+1)
	for i := range many {
		many[i] = ok
	}

	cases := []struct {
		name  string
		items []ItemCreateBody
		want  string
	}{
		{"valid", []ItemCreateBody{ok, ok}, ""},
		{"empty", nil, "1 to"},
		{"too many", many, "1 to"},
		{"unknown type", []ItemCreateBody{ok, {Type: "bank", EncryptedData: []byte("d"), EncryptedItemKey: []byte("k")}}, "items[1]"},
		{"no data", []ItemCreateBody{{Type: "card", EncryptedItemKey: []byte("k")}}, "items[0]"},
		{"no key", []ItemCreateBody{{Type: "card", EncryptedData: []byte("d")}}, "items[0]"},
		{"key too large", []ItemCreateBody{{Type: "card", EncryptedData: []byte("d"), EncryptedItemKey: make([]byte, maxWrappedKeyLen+1)}}, "items[0]"},
		{"negative cipher version", []ItemCreateBody{{Type: "card", CipherVersion: -1, EncryptedData: []byte("d"), EncryptedItemKey: []byte("k")}}, "items[0]"},
		{"data too large", []ItemCreateBody{{Type: "card", EncryptedData: make([]byte, maxItemDataLen+1), EncryptedItemKey: []byte("k")}}, "items[0]"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ItemImportBody{Items: tc.items}.CheckItems()
			if tc.want == "" {
				if err != nil {
					t.Fatalf("want no error, got %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("want an error naming %q, got %v", tc.want, err)
			}
		})
	}
}

// SEC-16: Argon2id KDF parameters must respect bounded memory, iterations,
// parallelism, and combined work-factor (memory_kib * iterations <= 262144 * 10).
func TestKDFValidationBounds(t *testing.T) {
	b64 := base64.StdEncoding.EncodeToString([]byte("0123456789abcdef"))

	base := func(mem, iter, par float64) map[string]interface{} {
		return map[string]interface{}{
			"kdf_salt":              b64,
			"kdf_memory_kib":        mem,
			"kdf_iterations":        iter,
			"kdf_parallelism":       par,
			"encrypted_vault_key":   b64,
			"public_key":            b64,
			"encrypted_private_key": b64,
		}
	}

	cases := []struct {
		name  string
		data  map[string]interface{}
		valid bool
		field string
	}{
		{"default params", base(65536, 3, 4), true, ""},
		{"min bounds", base(minKDFMemoryKiB, minKDFIterations, minKDFParallelism), true, ""},
		{"max memory at work-factor limit", base(262144, 10, 16), true, ""},
		{"max iterations at work-factor limit", base(131072, 20, 1), true, ""},
		{"memory below min", base(minKDFMemoryKiB-1, 3, 1), false, "kdf_memory_kib"},
		{"memory above max 256 MiB", base(262145, 2, 1), false, "kdf_memory_kib"},
		{"iterations below min", base(65536, 1, 1), false, "kdf_iterations"},
		{"iterations above max 20", base(19456, 21, 1), false, "kdf_iterations"},
		{"parallelism below min", base(65536, 3, 0), false, "kdf_parallelism"},
		{"parallelism above max 16", base(65536, 3, 17), false, "kdf_parallelism"},
		{"combined work factor exceeded at max memory", base(262144, 11, 1), false, "kdf_memory_kib"},
		{"combined work factor exceeded at max iterations", base(131073, 20, 1), false, "kdf_memory_kib"},
		{"combined work factor exceeded mid range", base(200000, 14, 4), false, "kdf_memory_kib"},
	}

	for _, tc := range cases {
		for _, target := range []struct {
			label string
			fn    func(*validator.MapValidator)
		}{
			{"UserKeysBody", UserKeysBody{}.Validate},
			{"KDFUpdateBody", KDFUpdateBody{}.Validate},
		} {
			t.Run(target.label+"/"+tc.name, func(t *testing.T) {
				v := validator.NewMapValidator()
				target.fn(v)
				mr, ok := v.Validate(tc.data)
				if ok != tc.valid {
					t.Fatalf("valid=%v (errors=%v), want %v", ok, mr, tc.valid)
				}
				if !tc.valid && mr[tc.field] == "" {
					t.Fatalf("expected error on field %q, got %v", tc.field, mr)
				}
			})
		}
	}
}
