ALTER TABLE items DROP CONSTRAINT IF EXISTS items_type_check;
ALTER TABLE items ADD CONSTRAINT items_type_check
  CHECK (type IN ('login', 'passkey', 'authenticator', 'secure_note', 'card', 'identity', 'contact'));
