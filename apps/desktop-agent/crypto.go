package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"

	"golang.org/x/crypto/argon2"
	"golang.org/x/text/unicode/norm"
)

// Wire formats mirror packages/shared/src/crypto. Byte slices use standard base64.
type keySet struct {
	User       string `json:"user_id"`
	KDF        string `json:"kdf"`
	Salt       []byte `json:"kdf_salt"`
	Memory     uint32 `json:"kdf_memory_kib"`
	Iterations uint32 `json:"kdf_iterations"`
	Threads    uint8  `json:"kdf_parallelism"`
	Vault      []byte `json:"encrypted_vault_key"`
	Private    []byte `json:"encrypted_private_key"`
	Public     []byte `json:"public_key"`
}

type material struct {
	Vault   []byte `json:"vaultKey"`
	Private []byte `json:"privateKey"`
	Public  []byte `json:"publicKey"`
}

func gcm(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, errors.New("invalid AES key")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func unseal(key, data []byte, aad string) ([]byte, error) {
	a, err := gcm(key)
	if err != nil {
		return nil, err
	}
	if len(data) < a.NonceSize()+a.Overhead() {
		return nil, errors.New("invalid sealed value")
	}
	return a.Open(nil, data[:a.NonceSize()], data[a.NonceSize():], []byte(aad))
}

func (k keySet) unlock(password []byte) (material, error) {
	if k.KDF != "argon2id" || len(k.Salt) < 16 || len(k.Salt) > 64 || k.Memory < 19456 || k.Memory > 262144 || k.Iterations < 2 || k.Iterations > 20 || k.Threads < 1 || k.Threads > 16 || k.Memory*k.Iterations > 2621440 {
		return material{}, errors.New("unsupported vault KDF parameters")
	}
	normalized := norm.NFKC.Bytes(password)
	defer clear(normalized)
	master := argon2.IDKey(normalized, k.Salt, k.Iterations, k.Memory, k.Threads, 32)
	defer clear(master)
	vault, err := unseal(master, k.Vault, "")
	if err != nil {
		return material{}, errors.New("incorrect master password or invalid vault")
	}
	return k.openWithVault(vault)
}
func (k keySet) openWithVault(vault []byte) (material, error) {
	private, err := unseal(vault, k.Private, "montara-pass:private-key:v2")
	if err != nil {
		private, err = unseal(vault, k.Private, "")
	}
	if err != nil {
		return material{}, errors.New("cannot open vault keys")
	}
	m := material{vault, private, k.Public}
	_, err = m.validate()
	return m, err
}

func (m material) validate() (*rsa.PrivateKey, error) {
	raw, err := x509.ParsePKCS8PrivateKey(m.Private)
	key, ok := raw.(*rsa.PrivateKey)
	if err != nil || !ok || len(m.Vault) != 32 {
		return nil, errors.New("invalid vault material")
	}
	pub, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil || !bytes.Equal(pub, m.Public) {
		return nil, errors.New("vault public key mismatch")
	}
	return key, nil
}

type vaultItem struct {
	Favorite bool    `json:"favorite"`
	ID       string  `json:"id"`
	Type     string  `json:"type"`
	Revision int     `json:"revision"`
	Version  int     `json:"cipher_version"`
	Data     []byte  `json:"encrypted_data"`
	Wrapped  []byte  `json:"encrypted_item_key"`
	Deleted  *string `json:"deleted_at"`
	Role     string  `json:"role"`
}

type secret map[string]json.RawMessage

func (s secret) field(name string) string {
	var v string
	_ = json.Unmarshal(s[name], &v)
	return v
}

func (i vaultItem) open(key *rsa.PrivateKey) (secret, []byte, error) {
	var aad string
	switch i.Version {
	case 1:
	case 2:
		aad = "item:v2:" + i.Type
	case 3:
		aad = "item:v3:" + i.ID + ":" + i.Type
	default:
		return nil, nil, errors.New("unknown item cipher version")
	}
	raw, err := rsa.DecryptOAEP(sha256.New(), nil, key, i.Wrapped, nil)
	if err != nil {
		return nil, nil, err
	}
	data, err := unseal(raw, i.Data, aad)
	if err != nil {
		return nil, nil, err
	}
	defer clear(data)
	var s secret
	if json.Unmarshal(data, &s) != nil || s.field("name") == "" {
		return nil, nil, errors.New("invalid vault item")
	}
	return s, raw, nil
}

func sealItem(id, kind string, s secret, key []byte) ([]byte, error) {
	a, err := gcm(key)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, a.NonceSize())
	rand.Read(nonce)
	data, err := json.Marshal(s)
	if err != nil {
		return nil, err
	}
	defer clear(data)
	return a.Seal(nonce, nonce, data, []byte("item:v3:"+id+":"+kind)), nil
}

func newID() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = b[6]&15 | 64
	b[8] = b[8]&63 | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}
