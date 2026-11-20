package dtos

import (
	"strings"
	"testing"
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
