DELETE FROM items WHERE type = 'authenticator';
ALTER TABLE items DROP CONSTRAINT IF EXISTS items_type_check;
ALTER TABLE items ADD CONSTRAINT items_type_check
  CHECK (type IN ('login', 'passkey', 'secure_note', 'card', 'identity', 'contact'));
