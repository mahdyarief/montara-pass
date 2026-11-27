ALTER TABLE items DROP CONSTRAINT IF EXISTS items_cipher_version_check;
ALTER TABLE items ADD CONSTRAINT items_cipher_version_check
  CHECK (cipher_version BETWEEN 1 AND 3);
