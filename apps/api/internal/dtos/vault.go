package dtos

import (
	"fmt"
	"math"
	"regexp"

	"github.com/google/uuid"

	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/lib/constant"
	"montara-pass/api/internal/lib/validator"
)

// Size limits in bytes, matching the CHECK constraints of migration 000004.
const (
	maxKDFSaltLen    = 64
	maxVaultKeyLen   = 512
	maxWrappedKeyLen = 1024
	maxPrivateKeyLen = 8192
	maxFolderNameLen = 1024
	maxItemDataLen   = 65536
)

// Bounds of the Argon2id parameters a client may store. The lower ones match
// the CHECK constraints; the upper ones and combined work factor cap client
// CPU/memory cost (aligned with packages/shared).
const (
	minKDFMemoryKiB   = 19456
	maxKDFMemoryKiB   = 262144
	minKDFIterations  = 2
	maxKDFIterations  = 20
	minKDFParallelism = 1
	maxKDFParallelism = 16
	maxKDFWorkFactor  = maxKDFMemoryKiB * 10
)

const (
	itemTypePattern  = `^(login|passkey|authenticator|secure_note|card|identity|contact)$`
	shareRolePattern = `^(editor|viewer)$`

	maxEmailLen = 254
	// maxItemMembers bounds the member list of one key rotation.
	maxItemMembers = 100
	// maxImportItems bounds the items of one import request.
	maxImportItems = 100

	defaultCipherVersion = constant.DefaultCipherVersion
	maxCipherVersion     = constant.MaxCipherVersion
	maxRevision          = math.MaxInt32
	// The account password's limit (see authula.go).
	maxAccountPasswordLen = 128
)

// kdfRules declares the fields that describe how the master key is derived
// and the vault key it wraps; they always change together.
func kdfRules(v *validator.MapValidator) {
	v.Field("kdf_salt").Required().Base64(maxKDFSaltLen)
	v.Field("kdf_memory_kib").Required().Int(minKDFMemoryKiB, maxKDFMemoryKiB)
	v.Field("kdf_iterations").Required().Int(minKDFIterations, maxKDFIterations)
	v.Field("kdf_parallelism").Required().Int(minKDFParallelism, maxKDFParallelism)
	v.Field("encrypted_vault_key").Required().Base64(maxVaultKeyLen)
	v.Check("kdf_memory_kib", func(dict map[string]interface{}) (string, bool) {
		mem, ok1 := dict["kdf_memory_kib"].(float64)
		iter, ok2 := dict["kdf_iterations"].(float64)
		if !ok1 || !ok2 ||
			mem < minKDFMemoryKiB || mem > maxKDFMemoryKiB ||
			iter < minKDFIterations || iter > maxKDFIterations {
			return "", true
		}
		if mem*iter > float64(maxKDFWorkFactor) {
			return fmt.Sprintf("kdf_memory_kib * kdf_iterations must be at most %d", maxKDFWorkFactor), false
		}
		return "", true
	})
}

// KDFBody is the part of a key set that changes with the master password.
type KDFBody struct {
	KDFSalt           []byte `json:"kdf_salt"`
	KDFMemoryKiB      int    `json:"kdf_memory_kib"`
	KDFIterations     int    `json:"kdf_iterations"`
	KDFParallelism    int    `json:"kdf_parallelism"`
	EncryptedVaultKey []byte `json:"encrypted_vault_key"`
}

// KDFUpdateBody changes the master password: the new KDF parameters and the
// vault key wrapped under them, with the account password. The server keeps
// one copy of the wrapped vault key, so an access token alone must not be
// enough to replace it and lose the vault for good.
type KDFUpdateBody struct {
	KDFBody
	Password string `json:"password"`
}

func (dto KDFUpdateBody) Validate(v *validator.MapValidator) {
	kdfRules(v)
	// Empty for an account without a password: see handlers.ReverifyAccount.
	v.Field("password").String().MaxLen(maxAccountPasswordLen)
}

// UserKeysBody creates a user's key set, once.
type UserKeysBody struct {
	KDFBody
	PublicKey           []byte `json:"public_key"`
	EncryptedPrivateKey []byte `json:"encrypted_private_key"`
}

func (dto UserKeysBody) Validate(v *validator.MapValidator) {
	kdfRules(v)
	v.Field("public_key").Required().Base64(maxWrappedKeyLen)
	v.Field("encrypted_private_key").Required().Base64(maxPrivateKeyLen)
}

// PublicKeyQuery looks up the user to share with.
type PublicKeyQuery struct {
	Email string `query:"email"`
}

func (dto PublicKeyQuery) Validate(v *validator.MapValidator) {
	v.Field("email").Required().String().MaxLen(maxEmailLen)
}

type FolderBody struct {
	EncryptedName []byte `json:"encrypted_name"`
}

func (dto FolderBody) Validate(v *validator.MapValidator) {
	v.Field("encrypted_name").Required().Base64(maxFolderNameLen)
}

// ItemListQuery filters a user's vault. Search and sort are not offered: the
// server cannot read what it stores.
type ItemListQuery struct {
	Offset   int    `query:"offset"`
	Limit    int    `query:"limit"`
	FolderID string `query:"folder_id"`
	Type     string `query:"type"`
	Trashed  bool   `query:"trashed"`
	// Favorite lists only the items the user starred.
	Favorite bool `query:"favorite"`
}

func (dto ItemListQuery) Validate(v *validator.MapValidator) {
	v.Field("offset").Regex(`^\d+$`)
	v.Field("limit").Regex(`^\d+$`)
	v.Field("folder_id").UUID()
	v.Field("type").Regex(itemTypePattern)
	v.Field("trashed").Regex(`^(true|false)$`)
	v.Field("favorite").Regex(`^(true|false)$`)
}

// Clamp applies the shared pagination bounds.
func (dto *ItemListQuery) Clamp() {
	dto.Offset, dto.Limit = clampPage(dto.Offset, dto.Limit)
}

// ItemCreateBody creates an item; encrypted_item_key is the item key wrapped
// for the creator, who becomes the owner. ID is optional so clients using
// cipher_version 3 can bind item.id into the AEAD AAD before upload.
type ItemCreateBody struct {
	ID               *uuid.UUID `json:"id"`
	Type             string     `json:"type"`
	CipherVersion    int        `json:"cipher_version"`
	EncryptedData    []byte     `json:"encrypted_data"`
	EncryptedItemKey []byte     `json:"encrypted_item_key"`
	FolderID         *uuid.UUID `json:"folder_id"`
	Favorite         bool       `json:"favorite"`
}

func (dto ItemCreateBody) Validate(v *validator.MapValidator) {
	v.Field("id").UUID()
	v.Field("type").Required().Regex(itemTypePattern)
	v.Field("cipher_version").Int(1, maxCipherVersion)
	v.Field("encrypted_data").Required().Base64(maxItemDataLen)
	v.Field("encrypted_item_key").Required().Base64(maxWrappedKeyLen)
	v.Field("folder_id").UUID()
	v.Field("favorite").Bool()
}

var itemTypeRe = regexp.MustCompile(itemTypePattern)

// ItemImportBody creates many items at once, from an export the client
// decrypted and encrypted again: one request rather than one an item, which
// the API's rate limit would stop. Each entry follows ItemCreateBody's rules.
type ItemImportBody struct {
	Items []ItemCreateBody `json:"items"`
}

func (dto ItemImportBody) Validate(v *validator.MapValidator) {
	v.Field("items").Required()
	v.Check("items", func(dict map[string]interface{}) (string, bool) {
		items, ok := dict["items"].([]interface{})
		if !ok {
			return "", true
		}
		for i, raw := range items {
			item, ok := raw.(map[string]interface{})
			if !ok {
				continue
			}
			if rawID, hasID := item["id"]; hasID && rawID != nil {
				s, ok := rawID.(string)
				if !ok || uuid.Validate(s) != nil {
					return fmt.Sprintf("items[%d].id must be a UUID", i), false
				}
			}
			cv, exists := item["cipher_version"]
			if !exists || cv == nil {
				continue
			}
			n, ok := cv.(float64)
			if !ok || n != math.Trunc(n) || n < 1 || n > float64(maxCipherVersion) {
				return fmt.Sprintf("items[%d].cipher_version must be an integer between 1 and %d", i, maxCipherVersion), false
			}
		}
		return "", true
	})
}

// CheckItems validates the list the map validator cannot reach into.
func (dto ItemImportBody) CheckItems() error {
	if len(dto.Items) == 0 || len(dto.Items) > maxImportItems {
		return apperr.New(apperr.KindBadRequest, "items must hold 1 to %d entries", maxImportItems)
	}
	seenIDs := make(map[uuid.UUID]struct{}, len(dto.Items))
	for i, it := range dto.Items {
		if it.ID != nil {
			if *it.ID == uuid.Nil {
				return apperr.New(apperr.KindBadRequest, "items[%d].id must not be nil", i)
			}
			if _, dup := seenIDs[*it.ID]; dup {
				return apperr.New(apperr.KindBadRequest, "items[%d].id duplicates an earlier entry", i)
			}
			seenIDs[*it.ID] = struct{}{}
		}
		if !itemTypeRe.MatchString(it.Type) ||
			it.CipherVersion < 0 || it.CipherVersion > maxCipherVersion ||
			len(it.EncryptedData) == 0 || len(it.EncryptedData) > maxItemDataLen ||
			len(it.EncryptedItemKey) == 0 || len(it.EncryptedItemKey) > maxWrappedKeyLen {
			return apperr.New(apperr.KindBadRequest, "items[%d] needs a known type, an encrypted_data of at most %d bytes and an encrypted_item_key of at most %d bytes", i, maxItemDataLen, maxWrappedKeyLen)
		}
	}
	return nil
}

// ItemUpdateBody rewrites an item's content. Revision is the one the client
// read; a stale one is refused. Type and cipher_version keep their value when
// omitted.
type ItemUpdateBody struct {
	Type          string `json:"type"`
	CipherVersion int    `json:"cipher_version"`
	EncryptedData []byte `json:"encrypted_data"`
	Revision      int    `json:"revision"`
}

func (dto ItemUpdateBody) Validate(v *validator.MapValidator) {
	v.Field("type").Regex(itemTypePattern)
	v.Field("cipher_version").Int(1, maxCipherVersion)
	v.Field("encrypted_data").Required().Base64(maxItemDataLen)
	v.Field("revision").Required().Int(1, maxRevision)
}

// ItemPlacementBody is a member's own filing of an item; a null or absent
// folder_id unfiles it.
type ItemPlacementBody struct {
	FolderID *uuid.UUID `json:"folder_id"`
	Favorite bool       `json:"favorite"`
}

func (dto ItemPlacementBody) Validate(v *validator.MapValidator) {
	v.Field("folder_id").UUID()
	v.Field("favorite").Bool()
}

// ItemShareBody shares an item: the item key wrapped with the recipient's
// public key.
type ItemShareBody struct {
	UserID           uuid.UUID `json:"user_id"`
	Role             string    `json:"role"`
	EncryptedItemKey []byte    `json:"encrypted_item_key"`
}

func (dto ItemShareBody) Validate(v *validator.MapValidator) {
	v.Field("user_id").Required().UUID()
	v.Field("role").Required().Regex(shareRolePattern)
	v.Field("encrypted_item_key").Required().Base64(maxWrappedKeyLen)
}

type ItemMemberRoleBody struct {
	Role string `json:"role"`
}

func (dto ItemMemberRoleBody) Validate(v *validator.MapValidator) {
	v.Field("role").Required().Regex(shareRolePattern)
}

// ItemMemberKey is the new item key wrapped for one member.
type ItemMemberKey struct {
	UserID           uuid.UUID `json:"user_id"`
	EncryptedItemKey []byte    `json:"encrypted_item_key"`
}

// ItemRotateKeyBody re-encrypts an item under a new item key, after a member
// was removed: the new content and the new key wrapped for every member left.
type ItemRotateKeyBody struct {
	CipherVersion int             `json:"cipher_version"`
	EncryptedData []byte          `json:"encrypted_data"`
	Revision      int             `json:"revision"`
	MemberKeys    []ItemMemberKey `json:"member_keys"`
}

func (dto ItemRotateKeyBody) Validate(v *validator.MapValidator) {
	v.Field("cipher_version").Int(1, maxCipherVersion)
	v.Field("encrypted_data").Required().Base64(maxItemDataLen)
	v.Field("revision").Required().Int(1, maxRevision)
	v.Field("member_keys").Required()
}

// CheckMemberKeys validates the list the map validator cannot reach into.
func (dto ItemRotateKeyBody) CheckMemberKeys() error {
	if len(dto.MemberKeys) == 0 || len(dto.MemberKeys) > maxItemMembers {
		return apperr.New(apperr.KindBadRequest, "member_keys must hold 1 to %d entries", maxItemMembers)
	}
	for _, k := range dto.MemberKeys {
		if k.UserID == uuid.Nil || len(k.EncryptedItemKey) == 0 || len(k.EncryptedItemKey) > maxWrappedKeyLen {
			return apperr.New(apperr.KindBadRequest, "member_keys entries need a user_id and an encrypted_item_key of at most %d bytes", maxWrappedKeyLen)
		}
	}
	return nil
}

// CipherVersionOrDefault is the cipher version of a new item.
func CipherVersionOrDefault(version int) int {
	if version == 0 {
		return defaultCipherVersion
	}
	return version
}
