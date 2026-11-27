package dtos

import (
	"encoding/base64"
	"strings"
	"testing"

	"github.com/google/uuid"

	"montara-pass/api/internal/lib/constant"
	"montara-pass/api/internal/lib/validator"
)

func TestItemImportBodyCheckItems(t *testing.T) {
	ok := ItemCreateBody{Type: "login", EncryptedData: []byte("data"), EncryptedItemKey: []byte("key")}
	auth := ItemCreateBody{Type: "authenticator", CipherVersion: 2, EncryptedData: []byte("data"), EncryptedItemKey: []byte("key")}
	id1 := uuid.MustParse("01900000-0000-7000-8000-000000000001")
	nilID := uuid.Nil
	v3 := ItemCreateBody{ID: &id1, Type: "login", CipherVersion: 3, EncryptedData: []byte("data"), EncryptedItemKey: []byte("key")}
	many := make([]ItemCreateBody, maxImportItems+1)
	for i := range many {
		many[i] = ok
	}

	cases := []struct {
		name  string
		items []ItemCreateBody
		want  string
	}{
		{"valid", []ItemCreateBody{ok, auth, v3}, ""},
		{"empty", nil, "1 to"},
		{"too many", many, "1 to"},
		{"unknown type", []ItemCreateBody{ok, {Type: "bank", EncryptedData: []byte("d"), EncryptedItemKey: []byte("k")}}, "items[1]"},
		{"no data", []ItemCreateBody{{Type: "card", EncryptedItemKey: []byte("k")}}, "items[0]"},
		{"no key", []ItemCreateBody{{Type: "card", EncryptedData: []byte("d")}}, "items[0]"},
		{"key too large", []ItemCreateBody{{Type: "card", EncryptedData: []byte("d"), EncryptedItemKey: make([]byte, maxWrappedKeyLen+1)}}, "items[0]"},
		{"negative cipher version", []ItemCreateBody{{Type: "card", CipherVersion: -1, EncryptedData: []byte("d"), EncryptedItemKey: []byte("k")}}, "items[0]"},
		{"unsupported cipher version 4", []ItemCreateBody{{Type: "card", CipherVersion: 4, EncryptedData: []byte("d"), EncryptedItemKey: []byte("k")}}, "items[0]"},
		{"nil id", []ItemCreateBody{{ID: &nilID, Type: "login", EncryptedData: []byte("d"), EncryptedItemKey: []byte("k")}}, "items[0].id"},
		{"duplicate id", []ItemCreateBody{v3, v3}, "items[1].id"},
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

func TestItemDTOValidation(t *testing.T) {
	b64 := base64.StdEncoding.EncodeToString([]byte("ciphertext"))

	validate := func(fn func(*validator.MapValidator), data map[string]interface{}) (validator.MessageRecord, bool) {
		v := validator.NewMapValidator()
		fn(v)
		return v.Validate(data)
	}

	t.Run("ItemCreateBody", func(t *testing.T) {
		base := func(typ string, version any) map[string]interface{} {
			m := map[string]interface{}{
				"type":               typ,
				"encrypted_data":     b64,
				"encrypted_item_key": b64,
			}
			if version != nil {
				m["cipher_version"] = version
			}
			return m
		}

		if mr, ok := validate(ItemCreateBody{}.Validate, base("authenticator", float64(3))); !ok {
			t.Fatalf("authenticator v3 should pass, got %v", mr)
		}
		if mr, ok := validate(ItemCreateBody{}.Validate, base("login", nil)); !ok {
			t.Fatalf("omitted cipher_version should pass, got %v", mr)
		}
		if CipherVersionOrDefault(0) != defaultCipherVersion || CipherVersionOrDefault(2) != 2 {
			t.Fatalf("CipherVersionOrDefault unexpected: 0->%d 2->%d", CipherVersionOrDefault(0), CipherVersionOrDefault(2))
		}
		for _, bad := range []float64{0, 4, -1} {
			if mr, ok := validate(ItemCreateBody{}.Validate, base("authenticator", bad)); ok || mr["cipher_version"] == "" {
				t.Fatalf("cipher_version=%v should fail, got ok=%v mr=%v", bad, ok, mr)
			}
		}
	})

	t.Run("ItemImportBody", func(t *testing.T) {
		importPayload := func(item map[string]interface{}) map[string]interface{} {
			return map[string]interface{}{"items": []interface{}{item}}
		}
		validItem := map[string]interface{}{
			"type":               "authenticator",
			"cipher_version":     float64(2),
			"encrypted_data":     b64,
			"encrypted_item_key": b64,
		}
		if mr, ok := validate(ItemImportBody{}.Validate, importPayload(validItem)); !ok {
			t.Fatalf("import authenticator v2 should pass, got %v", mr)
		}

		omitted := map[string]interface{}{
			"type":               "login",
			"encrypted_data":     b64,
			"encrypted_item_key": b64,
		}
		if mr, ok := validate(ItemImportBody{}.Validate, importPayload(omitted)); !ok {
			t.Fatalf("import omitted cipher_version should pass, got %v", mr)
		}

		for _, bad := range []float64{0, 4, -1} {
			item := map[string]interface{}{
				"type":               "authenticator",
				"cipher_version":     bad,
				"encrypted_data":     b64,
				"encrypted_item_key": b64,
			}
			if mr, ok := validate(ItemImportBody{}.Validate, importPayload(item)); ok || mr["items"] == "" {
				t.Fatalf("import explicit cipher_version=%v should fail, got ok=%v mr=%v", bad, ok, mr)
			}
		}
	})

	t.Run("ItemUpdateBody and ItemRotateKeyBody", func(t *testing.T) {
		for _, bad := range []float64{0, 4} {
			mr, ok := validate(ItemUpdateBody{}.Validate, map[string]interface{}{
				"type":           "authenticator",
				"cipher_version": bad,
				"encrypted_data": b64,
				"revision":       float64(1),
			})
			if ok || mr["cipher_version"] == "" {
				t.Fatalf("update cipher_version=%v should fail, got ok=%v mr=%v", bad, ok, mr)
			}

			mr, ok = validate(ItemRotateKeyBody{}.Validate, map[string]interface{}{
				"cipher_version": bad,
				"encrypted_data": b64,
				"revision":       float64(1),
				"member_keys":    []interface{}{map[string]interface{}{}},
			})
			if ok || mr["cipher_version"] == "" {
				t.Fatalf("rotate cipher_version=%v should fail, got ok=%v mr=%v", bad, ok, mr)
			}
		}
	})

	t.Run("ItemListQuery", func(t *testing.T) {
		if mr, ok := validate(ItemListQuery{}.Validate, map[string]interface{}{"type": "authenticator"}); !ok {
			t.Fatalf("ItemListQuery type=authenticator should pass, got %v", mr)
		}
		if mr, ok := validate(ItemListQuery{}.Validate, map[string]interface{}{"type": "bank"}); ok || mr["type"] == "" {
			t.Fatalf("ItemListQuery type=bank should fail, got ok=%v mr=%v", ok, mr)
		}
		q := ItemListQuery{Offset: -5, Limit: 9999}
		q.Clamp()
		if q.Offset != 0 || q.Limit != maxListLimit {
			t.Fatalf("Clamp() = (%d, %d), want (0, %d)", q.Offset, q.Limit, maxListLimit)
		}
	})

	t.Run("CanChangeItemType", func(t *testing.T) {
		if !constant.CanChangeItemType("login", "passkey") || !constant.CanChangeItemType("passkey", "login") {
			t.Fatal("login <-> passkey should be allowed")
		}
		if !constant.CanChangeItemType("authenticator", "") || !constant.CanChangeItemType("authenticator", "authenticator") {
			t.Fatal("same type or omitted type should be allowed")
		}
		for _, to := range []string{"login", "passkey", "card", "secure_note"} {
			if constant.CanChangeItemType("authenticator", to) {
				t.Fatalf("authenticator -> %s must be refused", to)
			}
		}
		if constant.CanChangeItemType("login", "authenticator") {
			t.Fatal("login -> authenticator must be refused")
		}
	})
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
