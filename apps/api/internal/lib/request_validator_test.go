package lib

import (
	"errors"
	"net/http/httptest"
	"strings"
	"testing"

	"montara-pass/api/internal/dtos"
	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/lib/validator"

	"github.com/gofiber/fiber/v3"
)

func validationErr(t *testing.T, err error) *ErrValidationFailed {
	t.Helper()
	var ve *ErrValidationFailed
	if !errors.As(err, &ve) {
		t.Fatalf("expected ErrValidationFailed, got %v", err)
	}
	return ve
}

func runBody(t *testing.T, body string, obj Validatable) error {
	t.Helper()
	app := fiber.New()
	var out error
	app.Post("/t", func(c fiber.Ctx) error {
		out = ValidateRequestBody(c, obj)
		if out != nil {
			return c.Status(fiber.StatusUnprocessableEntity).JSON(fiber.Map{"err": out.Error()})
		}
		return c.SendStatus(fiber.StatusOK)
	})

	req := httptest.NewRequest("POST", "/t", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	resp, err := app.Test(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	resp.Body.Close()
	return out
}

func runQuery(t *testing.T, target string, obj Validatable) error {
	t.Helper()
	app := fiber.New()
	var out error
	app.Get("/t", func(c fiber.Ctx) error {
		out = ValidateRequestQuery(c, obj)
		if out != nil {
			return c.Status(fiber.StatusUnprocessableEntity).JSON(fiber.Map{"err": out.Error()})
		}
		return c.SendStatus(fiber.StatusOK)
	})

	req := httptest.NewRequest("GET", target, nil)
	resp, err := app.Test(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	resp.Body.Close()
	return out
}

func TestValidateRequestQuery_OptionalDefaultsPass(t *testing.T) {
	q := &dtos.BillingListQuery{}
	if err := runQuery(t, "/t", q); err != nil {
		t.Fatalf("empty query should pass, got %v", err)
	}
}

func TestValidateRequestQuery_InvalidOffsetFails(t *testing.T) {
	err := runQuery(t, "/t?offset=sideways", &dtos.BillingListQuery{})
	validationErr(t, err)
}

func TestValidateRequestQuery_ValidParamsPass(t *testing.T) {
	q := &dtos.BillingListQuery{}
	if err := runQuery(t, "/t?offset=20&limit=10", q); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if q.Offset != 20 || q.Limit != 10 {
		t.Fatalf("query not bound: %+v", q)
	}
}

func TestValidateRequestQuery_BillingMode(t *testing.T) {
	q := &dtos.BillingListQuery{}
	if err := runQuery(t, "/t?mode=test", q); err != nil || q.Mode != "test" {
		t.Fatalf("mode=test should bind, got %v (%+v)", err, q)
	}
	validationErr(t, runQuery(t, "/t?mode=sandbox", &dtos.BillingListQuery{}))
}

func TestValidateRequestQuery_EmptyParamTreatedAsAbsent(t *testing.T) {
	q := &dtos.BillingListQuery{}
	if err := runQuery(t, "/t?offset=", q); err != nil {
		t.Fatalf("empty offset should pass like an absent param, got %v", err)
	}
}

func TestValidateRequestBodyRejectsMalformedInput(t *testing.T) {
	for name, body := range map[string]string{
		"broken json":   `{"name":`,
		"not an object": `[1,2,3]`,
		"wrong type":    `{"name":"x","offset":1.5}`,
	} {
		err := runBody(t, body, &intBody{})
		var ae *apperr.Error
		if !errors.As(err, &ae) || ae.Status() != fiber.StatusBadRequest {
			t.Errorf("%s: expected a 400 apperr, got %v", name, err)
		}
	}
}

type intBody struct {
	Name   string `json:"name"`
	Offset int    `json:"offset"`
}

func (intBody) Validate(*validator.MapValidator) {}

// SEC-23: uppercase or colliding JSON/query keys must be rejected so
// case-insensitive struct binding cannot bypass MapValidator; json.RawMessage
// payloads (such as WebAuthn Credential) remain opaque.
func TestValidateRequestRejectsCaseInsensitiveAndDuplicateKeys(t *testing.T) {
	assertBadRequest := func(t *testing.T, err error) {
		t.Helper()
		var ae *apperr.Error
		if !errors.As(err, &ae) || ae.Status() != fiber.StatusBadRequest {
			t.Fatalf("expected 400 apperr, got %v", err)
		}
	}

	t.Run("uppercase cipher_version on item update rejected", func(t *testing.T) {
		body := `{"Cipher_Version":32767,"encrypted_data":"Y2lwaGVy","revision":1}`
		assertBadRequest(t, runBody(t, body, &dtos.ItemUpdateBody{}))
	})

	t.Run("colliding KDF keys rejected", func(t *testing.T) {
		body := `{"kdf_salt":"MDEyMzQ1Njc4OWFiY2RlZg==","kdf_memory_kib":65536,"KDF_Memory_KiB":9999999,"kdf_iterations":3,"kdf_parallelism":4,"encrypted_vault_key":"dmF1bHQ="}`
		assertBadRequest(t, runBody(t, body, &dtos.KDFUpdateBody{}))
	})

	t.Run("duplicate exact JSON keys rejected", func(t *testing.T) {
		body := `{"cipher_version":2,"cipher_version":32767,"encrypted_data":"Y2lwaGVy","revision":1}`
		assertBadRequest(t, runBody(t, body, &dtos.ItemUpdateBody{}))
	})

	t.Run("nested uppercase key in ItemImportBody.Items rejected", func(t *testing.T) {
		body := `{"items":[{"type":"login","Cipher_Version":32767,"encrypted_data":"Y2lwaGVy","encrypted_item_key":"a2V5"}]}`
		assertBadRequest(t, runBody(t, body, &dtos.ItemImportBody{}))
	})

	t.Run("nested uppercase key in ItemRotateKeyBody.MemberKeys rejected", func(t *testing.T) {
		body := `{"cipher_version":2,"encrypted_data":"Y2lwaGVy","revision":1,"member_keys":[{"User_ID":"01900000-0000-7000-8000-000000000001","encrypted_item_key":"a2V5"}]}`
		assertBadRequest(t, runBody(t, body, &dtos.ItemRotateKeyBody{}))
	})

	t.Run("PasskeyRegisterFinishBody keeps camelCase WebAuthn credential opaque", func(t *testing.T) {
		body := `{"ceremony":"c1","name":"YubiKey","credential":{"id":"abc","rawId":"abc","type":"public-key","authenticatorAttachment":"platform","response":{"clientDataJSON":"e30","attestationObject":"oQ"}}}`
		var dto dtos.PasskeyRegisterFinishBody
		if err := runBody(t, body, &dto); err != nil {
			t.Fatalf("expected valid passkey body, got %v", err)
		}
		if len(dto.Credential) == 0 {
			t.Fatal("credential was not bound")
		}
	})

	t.Run("uppercase and duplicate query params rejected", func(t *testing.T) {
		assertBadRequest(t, runQuery(t, "/t?FOLDER_ID=not-a-uuid", &dtos.ItemListQuery{}))
		assertBadRequest(t, runQuery(t, "/t?folder_id=01900000-0000-7000-8000-000000000001&folder_id=bad", &dtos.ItemListQuery{}))
		assertBadRequest(t, runQuery(t, "/t?folder_id=01900000-0000-7000-8000-000000000001&FOLDER_ID=bad", &dtos.ItemListQuery{}))
	})
}
