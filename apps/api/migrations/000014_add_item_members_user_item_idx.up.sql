-- Serves GET /v1/items (WHERE m.user_id = $1 ORDER BY m.item_id DESC) without
-- sorting the user's whole vault on every page.
CREATE INDEX IF NOT EXISTS idx_item_members_user_item ON item_members (user_id, item_id DESC);
