package lib

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"reflect"
	"strings"

	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/lib/validator"

	"github.com/gofiber/fiber/v3"
)

type ErrValidationFailed struct {
	MessageRecord validator.MessageRecord
}

func (e ErrValidationFailed) Error() string {
	return fmt.Sprintf("%v", e.MessageRecord)
}

var (
	errInvalidBody  = apperr.New(apperr.KindBadRequest, "invalid JSON body")
	errInvalidQuery = apperr.New(apperr.KindBadRequest, "invalid query string")
	rawMessageType  = reflect.TypeOf(json.RawMessage(nil))
)

type Validatable interface {
	Validate(v *validator.MapValidator)
}

// ValidateRequestQuery validates the raw query map before binding it into
// obj, so optional parameters that are absent stay absent. Rejects uppercase
// or duplicate/case-colliding keys so case-insensitive struct binding cannot
// bypass MapValidator.
func ValidateRequestQuery(c fiber.Ctx, obj Validatable) error {
	args := c.Request().URI().QueryArgs()
	data := make(map[string]interface{}, args.Len())
	seen := make(map[string]struct{}, args.Len())
	bad := false
	for k, v := range args.All() {
		key := string(k)
		lower := strings.ToLower(key)
		if key != lower {
			bad = true
			break
		}
		if _, dup := seen[lower]; dup {
			bad = true
			break
		}
		seen[lower] = struct{}{}
		data[key] = string(v)
	}
	if bad {
		return errInvalidQuery
	}
	dropEmpty(data)

	if err := validateDict(obj, data); err != nil {
		return err
	}

	if err := c.Bind().Query(obj); err != nil {
		return errInvalidQuery
	}
	return nil
}

// ValidateRequestBody validates the raw JSON object before binding it into
// obj, so optional fields that are absent stay absent (an empty struct field
// would otherwise fail rules like Email/WithinS). An empty body is treated
// as an empty object. Rejects uppercase and duplicate/case-colliding JSON keys
// on DTO structs (while keeping json.RawMessage fields opaque).
func ValidateRequestBody(c fiber.Ctx, obj Validatable) error {
	body := c.Body()

	data := make(map[string]interface{})
	if len(body) > 0 {
		if err := checkJSONKeys(body, obj); err != nil {
			return errInvalidBody
		}
		if err := json.Unmarshal(body, &data); err != nil {
			return errInvalidBody
		}
	}
	dropEmpty(data)

	if err := validateDict(obj, data); err != nil {
		return err
	}

	if len(body) == 0 {
		return nil
	}
	// The rules passed but a value still does not fit its field (e.g. 1.5
	// into an integer): that is the client's mistake, not a server error.
	if err := c.Bind().Body(obj); err != nil {
		return errInvalidBody
	}
	return nil
}

// checkJSONKeys walks the JSON body matching obj's struct schema and rejects
// any uppercase or case-colliding keys so Go's case-insensitive json.Unmarshal
// cannot bind fields that bypassed MapValidator. Fields typed as json.RawMessage
// are skipped opaquely (e.g. WebAuthn camelCase credentials).
func checkJSONKeys(body []byte, obj any) error {
	dec := json.NewDecoder(bytes.NewReader(body))
	tok, err := dec.Token()
	if err != nil {
		return err
	}
	delim, ok := tok.(json.Delim)
	if !ok || delim != '{' {
		return errInvalidBody
	}
	if err := checkObjectKeys(dec, reflect.TypeOf(obj)); err != nil {
		return err
	}
	if _, err := dec.Token(); err != io.EOF {
		return errInvalidBody
	}
	return nil
}

func checkObjectKeys(dec *json.Decoder, t reflect.Type) error {
	fields := structJSONFields(t)
	seen := make(map[string]struct{})
	for dec.More() {
		tok, err := dec.Token()
		if err != nil {
			return err
		}
		key, ok := tok.(string)
		if !ok {
			return errInvalidBody
		}
		lower := strings.ToLower(key)
		if key != lower {
			return errInvalidBody
		}
		if _, dup := seen[lower]; dup {
			return errInvalidBody
		}
		seen[lower] = struct{}{}

		fieldType, known := fields[key]
		if !known {
			var skip json.RawMessage
			if err := dec.Decode(&skip); err != nil {
				return err
			}
			continue
		}
		if err := checkValueKeys(dec, fieldType); err != nil {
			return err
		}
	}
	// Consume closing '}'.
	tok, err := dec.Token()
	if err != nil {
		return err
	}
	if delim, ok := tok.(json.Delim); !ok || delim != '}' {
		return errInvalidBody
	}
	return nil
}

func checkValueKeys(dec *json.Decoder, t reflect.Type) error {
	for t != nil && t.Kind() == reflect.Ptr {
		t = t.Elem()
	}
	if t == nil || t == rawMessageType {
		var skip json.RawMessage
		return dec.Decode(&skip)
	}

	switch t.Kind() {
	case reflect.Struct:
		tok, err := dec.Token()
		if err != nil {
			return err
		}
		if tok == nil {
			return nil
		}
		delim, ok := tok.(json.Delim)
		if !ok || delim != '{' {
			return errInvalidBody
		}
		return checkObjectKeys(dec, t)

	case reflect.Slice, reflect.Array:
		// []byte binds from a base64 string, not a JSON array of objects.
		if t.Elem().Kind() == reflect.Uint8 {
			var skip json.RawMessage
			return dec.Decode(&skip)
		}
		tok, err := dec.Token()
		if err != nil {
			return err
		}
		if tok == nil {
			return nil
		}
		delim, ok := tok.(json.Delim)
		if !ok || delim != '[' {
			return errInvalidBody
		}
		elemType := t.Elem()
		for dec.More() {
			if err := checkValueKeys(dec, elemType); err != nil {
				return err
			}
		}
		end, err := dec.Token()
		if err != nil {
			return err
		}
		if d, ok := end.(json.Delim); !ok || d != ']' {
			return errInvalidBody
		}
		return nil

	default:
		var skip json.RawMessage
		return dec.Decode(&skip)
	}
}

func structJSONFields(t reflect.Type) map[string]reflect.Type {
	out := make(map[string]reflect.Type)
	collectStructJSONFields(t, out)
	return out
}

func collectStructJSONFields(t reflect.Type, out map[string]reflect.Type) {
	for t != nil && t.Kind() == reflect.Ptr {
		t = t.Elem()
	}
	if t == nil || t.Kind() != reflect.Struct {
		return
	}
	for i := range t.NumField() {
		f := t.Field(i)
		if !f.IsExported() {
			continue
		}
		tag := f.Tag.Get("json")
		if tag == "-" {
			continue
		}
		name, _, _ := strings.Cut(tag, ",")
		if f.Anonymous && name == "" {
			collectStructJSONFields(f.Type, out)
			continue
		}
		if name == "" {
			name = strings.ToLower(f.Name)
		}
		out[name] = f.Type
	}
}

// dropEmpty removes empty-string values so an explicit "" is validated like
// an absent key: optional format/enum rules skip it and Required still
// rejects it. The struct binding still sees the original value.
func dropEmpty(data map[string]interface{}) {
	for key, val := range data {
		if s, ok := val.(string); ok && s == "" {
			delete(data, key)
		}
	}
}

func validateDict(obj Validatable, data map[string]interface{}) error {
	v := validator.NewMapValidator()
	obj.Validate(v)

	mr, passed := v.Validate(data)
	if !passed {
		return &ErrValidationFailed{MessageRecord: mr}
	}

	return nil
}

// FieldError mirrors the validation error item shape the web UI expects:
// an array of {code, field, message, param} in the response body.
type FieldError struct {
	Code    string `json:"code"`
	Field   string `json:"field"`
	Message string `json:"message"`
	Param   string `json:"param"`
}

// Fields flattens the record into the array shape the web UI consumes.
func (e ErrValidationFailed) Fields() []FieldError {
	out := make([]FieldError, 0, len(e.MessageRecord))
	for field, message := range e.MessageRecord {
		out = append(out, FieldError{Code: "validation", Field: field, Message: message, Param: field})
	}
	return out
}
