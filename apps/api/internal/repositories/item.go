package repositories

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/google/uuid"

	"montara-pass/api/internal/lib"
	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/lib/constant"
	"montara-pass/api/internal/models"
)

// ItemRepository manages vault items and who they are shared with. Reads go
// through item_members, so a user only ever sees items they are a member of;
// handlers check the member's role before calling a write.
type ItemRepository struct {
	BaseRepository
}

// itemSource joins an item to one member's row. A trashed item stays visible
// to its owner only.
const itemSource = `item_members m JOIN items i ON i.id = m.item_id`

const itemColumns = `
	i.id, i.created_at, i.updated_at, i.deleted_at, i.owner_id, i.type, i.cipher_version,
	i.encrypted_data, i.revision, m.role, m.encrypted_item_key, m.folder_id, m.favorite,
	m.last_used_at`

var (
	errFolderNotFound = apperr.New(apperr.KindNotFound, "folder not found")
	// errStaleItem answers a write that named an old revision, or an item
	// that was trashed or taken away in the meantime.
	errStaleItem = apperr.New(apperr.KindConflict, "item has changed, reload it and try again")
)

func scanItem(row rowScanner) (models.Item, error) {
	var it models.Item
	err := row.Scan(&it.ID, &it.CreatedAt, &it.UpdatedAt, &it.DeletedAt, &it.OwnerID, &it.Type, &it.CipherVersion,
		&it.EncryptedData, &it.Revision, &it.Role, &it.EncryptedItemKey, &it.FolderID, &it.Favorite,
		&it.LastUsedAt)
	return it, translateNotFound("items", err)
}

// ItemListParams filters one user's vault.
type ItemListParams struct {
	UserID   uuid.UUID
	Offset   int
	Limit    int
	FolderID *uuid.UUID
	Type     string
	// Trashed lists the user's own trash instead of the live items.
	Trashed bool
	// Favorite keeps only the items the user starred.
	Favorite bool
}

func itemFilters(p ItemListParams) *whereBuilder {
	base := `i.deleted_at IS NULL`
	if p.Trashed {
		base = `i.deleted_at IS NOT NULL AND i.owner_id = m.user_id`
	}
	w := newWhere(base)
	w.add("m.user_id = $%d", p.UserID)
	if p.FolderID != nil {
		w.add("m.folder_id = $%d", *p.FolderID)
	}
	if p.Type != "" {
		w.add("i.type = $%d", p.Type)
	}
	if p.Favorite {
		w.add("m.favorite = $%d", true)
	}
	return w
}

// List returns one page of a user's items, newest first, along with the total
// count matching the filters.
func (r *ItemRepository) List(ctx context.Context, p ItemListParams) ([]models.Item, int64, error) {
	where, args, limit, offset := itemFilters(p).page(ListParams{Limit: p.Limit, Offset: p.Offset})

	query := fmt.Sprintf(`
		SELECT %s, COUNT(*) OVER() FROM %s
		WHERE %s
		ORDER BY m.item_id DESC
		LIMIT $%d OFFSET $%d`,
		itemColumns, itemSource, where, limit, offset)

	rows, err := r.queryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	items := []models.Item{}
	var total int64
	for rows.Next() {
		var it models.Item
		if err := rows.Scan(&it.ID, &it.CreatedAt, &it.UpdatedAt, &it.DeletedAt, &it.OwnerID, &it.Type, &it.CipherVersion,
			&it.EncryptedData, &it.Revision, &it.Role, &it.EncryptedItemKey, &it.FolderID, &it.Favorite,
			&it.LastUsedAt, &total); err != nil {
			return nil, 0, translateNotFound("items", err)
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	if len(items) == 0 && p.Offset > 0 {
		total, err = r.Count(ctx, p)
		if err != nil {
			return nil, 0, err
		}
	}
	return items, total, nil
}

// Count returns how many items match the List filters.
func (r *ItemRepository) Count(ctx context.Context, p ItemListParams) (int64, error) {
	return r.countRows(ctx, itemSource, itemFilters(p))
}

// Counts returns all sidebar and folder counts for userID in one query.
func (r *ItemRepository) Counts(ctx context.Context, userID uuid.UUID) (models.ItemCounts, error) {
	out := models.ItemCounts{
		ByType:   map[string]int64{},
		ByFolder: map[string]int64{},
	}
	rows, err := r.queryContext(ctx, `
		WITH mine AS (
			SELECT i.type, i.deleted_at, m.folder_id, m.favorite
			FROM item_members m
			JOIN items i ON i.id = m.item_id
			WHERE m.user_id = $1 AND (i.deleted_at IS NULL OR i.owner_id = m.user_id)
		)
		SELECT 'all', '', count(*) FROM mine WHERE deleted_at IS NULL
		UNION ALL
		SELECT 'favorites', '', count(*) FROM mine WHERE deleted_at IS NULL AND favorite
		UNION ALL
		SELECT 'trashed', '', count(*) FROM mine WHERE deleted_at IS NOT NULL
		UNION ALL
		SELECT 'type', type, count(*) FROM mine WHERE deleted_at IS NULL GROUP BY type
		UNION ALL
		SELECT 'folder', folder_id::text, count(*) FROM mine WHERE deleted_at IS NULL AND folder_id IS NOT NULL GROUP BY folder_id`,
		userID,
	)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, key string
		var cnt int64
		if err := rows.Scan(&kind, &key, &cnt); err != nil {
			return out, err
		}
		switch kind {
		case "all":
			out.All = cnt
		case "favorites":
			out.Favorites = cnt
		case "trashed":
			out.Trashed = cnt
		case "type":
			out.ByType[key] = cnt
		case "folder":
			out.ByFolder[key] = cnt
		}
	}
	return out, rows.Err()
}

// Get returns an item as userID sees it, or not found when they are not a
// member of it.
func (r *ItemRepository) Get(ctx context.Context, id, userID uuid.UUID) (models.Item, error) {
	query := fmt.Sprintf(`
		SELECT %s FROM %s
		WHERE m.item_id = $1 AND m.user_id = $2
			AND (i.deleted_at IS NULL OR i.owner_id = m.user_id)`,
		itemColumns, itemSource)
	return scanItem(r.queryRowContext(ctx, query, id, userID))
}

// Insert creates items, each together with its owner's membership, which
// carries the item key wrapped for the owner. Each ID is set by the caller.
func (r *ItemRepository) Insert(ctx context.Context, items ...models.Item) error {
	if len(items) == 0 {
		return nil
	}
	// One transaction for them all: an import lands whole or not at all.
	return lib.WithTransaction(ctx, r.DB, func(tx *sql.Tx) error {
		var itemPlaceholders strings.Builder
		itemArgs := make([]any, 0, len(items)*5)
		for i, it := range items {
			if i > 0 {
				itemPlaceholders.WriteString(", ")
			}
			base := i*5 + 1
			fmt.Fprintf(&itemPlaceholders, "($%d, $%d, $%d, $%d, $%d)", base, base+1, base+2, base+3, base+4)
			itemArgs = append(itemArgs, it.ID, it.OwnerID, it.Type, it.CipherVersion, it.EncryptedData)
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO items (id, owner_id, type, cipher_version, encrypted_data) VALUES `+itemPlaceholders.String(),
			itemArgs...,
		); err != nil {
			if hasPgCode(err, pgUniqueViolation) {
				return apperr.New(apperr.KindConflict, "item already exists")
			}
			return err
		}

		var memberPlaceholders strings.Builder
		memberArgs := make([]any, 0, len(items)*6)
		for i, it := range items {
			if i > 0 {
				memberPlaceholders.WriteString(", ")
			}
			base := i*6 + 1
			fmt.Fprintf(&memberPlaceholders, "($%d, $%d, $%d, $%d, $%d, $%d)", base, base+1, base+2, base+3, base+4, base+5)
			memberArgs = append(memberArgs, it.ID, it.OwnerID, constant.ItemRoleOwner, it.EncryptedItemKey, it.FolderID, it.Favorite)
		}
		_, err := tx.ExecContext(ctx,
			`INSERT INTO item_members (item_id, user_id, role, encrypted_item_key, folder_id, favorite) VALUES `+memberPlaceholders.String(),
			memberArgs...,
		)
		// The composite foreign key refuses a folder that is not the owner's.
		if hasPgCode(err, pgForeignKeyViolation) {
			return errFolderNotFound
		}
		return err
	})
}

// Update rewrites an item's content on behalf of userID, who must still be
// its owner or an editor. revision is the one the client read; an empty type
// or a zero cipher version keeps the stored value. Type changes other than
// login <-> passkey and cipher_version downgrades are rejected.
func (r *ItemRepository) Update(ctx context.Context, it models.Item, userID uuid.UUID) error {
	var (
		matched          bool
		didUpdate        bool
		curType          string
		curCipherVersion int
	)
	err := r.queryRowContext(ctx, `
		WITH existing AS (
			SELECT type, cipher_version
			FROM items
			WHERE id = $1 AND revision = $2 AND deleted_at IS NULL
				AND EXISTS (
					SELECT 1 FROM item_members
					WHERE item_id = $1 AND user_id = $6 AND role IN ('owner', 'editor'))
		),
		updated AS (
			UPDATE items
			SET type = COALESCE(NULLIF($3, ''), type),
				cipher_version = COALESCE(NULLIF($4, 0), cipher_version),
				encrypted_data = $5, revision = revision + 1, updated_at = now()
			WHERE id = $1 AND revision = $2 AND deleted_at IS NULL
				AND ($3 = '' OR type = $3 OR (type IN ('login', 'passkey') AND $3 IN ('login', 'passkey')))
				AND ($4 = 0 OR ($4 >= cipher_version AND $4 <= $7))
				AND EXISTS (
					SELECT 1 FROM item_members
					WHERE item_id = $1 AND user_id = $6 AND role IN ('owner', 'editor'))
			RETURNING 1
		)
		SELECT
			EXISTS(SELECT 1 FROM existing),
			EXISTS(SELECT 1 FROM updated),
			COALESCE((SELECT type FROM existing), ''),
			COALESCE((SELECT cipher_version FROM existing), 0)`,
		it.ID, it.Revision, it.Type, it.CipherVersion, it.EncryptedData, userID, constant.MaxCipherVersion,
	).Scan(&matched, &didUpdate, &curType, &curCipherVersion)
	if err != nil {
		return err
	}
	if !matched {
		return errStaleItem
	}
	if !didUpdate {
		if !constant.CanChangeItemType(curType, it.Type) {
			return apperr.New(apperr.KindBadRequest, "item type cannot be changed from %s to %s", curType, it.Type)
		}
		if it.CipherVersion != 0 && it.CipherVersion < curCipherVersion {
			return apperr.New(apperr.KindBadRequest, "cipher_version cannot be downgraded from %d to %d", curCipherVersion, it.CipherVersion)
		}
		if it.CipherVersion > constant.MaxCipherVersion {
			return apperr.New(apperr.KindBadRequest, "cipher_version must be between 1 and %d", constant.MaxCipherVersion)
		}
		return errStaleItem
	}
	return nil
}

// RotateKey re-encrypts an item under a new item key: the new content, and
// the new key wrapped for every current member. keys must name exactly the
// current members, so nobody is left holding a key that no longer opens it.
func (r *ItemRepository) RotateKey(ctx context.Context, it models.Item, keys map[uuid.UUID][]byte) error {
	return lib.WithTransaction(ctx, r.DB, func(tx *sql.Tx) error {
		var (
			matched          bool
			didUpdate        bool
			curCipherVersion int
		)
		err := tx.QueryRowContext(ctx, `
			WITH existing AS (
				SELECT cipher_version
				FROM items
				WHERE id = $1 AND owner_id = $2 AND revision = $3 AND deleted_at IS NULL
			),
			updated AS (
				UPDATE items
				SET cipher_version = COALESCE(NULLIF($4, 0), cipher_version),
					encrypted_data = $5, revision = revision + 1, updated_at = now()
				WHERE id = $1 AND owner_id = $2 AND revision = $3 AND deleted_at IS NULL
					AND ($4 = 0 OR ($4 >= cipher_version AND $4 <= $6))
				RETURNING 1
			)
			SELECT
				EXISTS(SELECT 1 FROM existing),
				EXISTS(SELECT 1 FROM updated),
				COALESCE((SELECT cipher_version FROM existing), 0)`,
			it.ID, it.OwnerID, it.Revision, it.CipherVersion, it.EncryptedData, constant.MaxCipherVersion,
		).Scan(&matched, &didUpdate, &curCipherVersion)
		if err != nil {
			return err
		}
		if !matched {
			return errStaleItem
		}
		if !didUpdate {
			if it.CipherVersion != 0 && it.CipherVersion < curCipherVersion {
				return apperr.New(apperr.KindBadRequest, "cipher_version cannot be downgraded from %d to %d", curCipherVersion, it.CipherVersion)
			}
			if it.CipherVersion > constant.MaxCipherVersion {
				return apperr.New(apperr.KindBadRequest, "cipher_version must be between 1 and %d", constant.MaxCipherVersion)
			}
			return errStaleItem
		}

		// Locks the member rows until the new keys are written.
		rows, err := tx.QueryContext(ctx, `SELECT user_id FROM item_members WHERE item_id = $1 FOR UPDATE`, it.ID)
		if err != nil {
			return err
		}
		members, err := collectRows(rows, func(row rowScanner) (uuid.UUID, error) {
			var id uuid.UUID
			return id, row.Scan(&id)
		})
		if err != nil {
			return err
		}

		if len(members) != len(keys) {
			return errMemberKeys
		}
		for _, member := range members {
			key, ok := keys[member]
			if !ok {
				return errMemberKeys
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE item_members SET encrypted_item_key = $3, updated_at = now()
				WHERE item_id = $1 AND user_id = $2`,
				it.ID, member, key,
			); err != nil {
				return err
			}
		}
		return nil
	})
}

var errMemberKeys = apperr.New(apperr.KindConflict, "member_keys must name every current member of the item, and nobody else")

// requireChanged turns a revision-checked write that touched no row into the
// stale-item conflict.
func requireChanged(res sql.Result) error {
	if ok, err := affected(res, nil); err != nil || ok {
		return err
	}
	return errStaleItem
}

// Trash soft-deletes an item for every member. Owner only.
func (r *ItemRepository) Trash(ctx context.Context, id, ownerID uuid.UUID) error {
	return r.ownerWrite(ctx, `
		UPDATE items SET deleted_at = now(), updated_at = now()
		WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL`, id, ownerID)
}

// Restore brings an item back from the trash. Owner only.
func (r *ItemRepository) Restore(ctx context.Context, id, ownerID uuid.UUID) error {
	return r.ownerWrite(ctx, `
		UPDATE items SET deleted_at = NULL, updated_at = now()
		WHERE id = $1 AND owner_id = $2 AND deleted_at IS NOT NULL`, id, ownerID)
}

// ForceDelete permanently removes an item and its memberships. Owner only.
func (r *ItemRepository) ForceDelete(ctx context.Context, id, ownerID uuid.UUID) error {
	return r.ownerWrite(ctx, `DELETE FROM items WHERE id = $1 AND owner_id = $2`, id, ownerID)
}

func (r *ItemRepository) ownerWrite(ctx context.Context, query string, id, ownerID uuid.UUID) error {
	res, err := r.execContext(ctx, query, id, ownerID)
	if err != nil {
		return err
	}
	return requireAffected(res, "item")
}

// MarkUsed records that the member filled the item into a page just now. It
// touches nobody else's view, and not the item's revision or updated_at.
func (r *ItemRepository) MarkUsed(ctx context.Context, id, userID uuid.UUID) error {
	res, err := r.execContext(ctx, `
		UPDATE item_members SET last_used_at = now()
		WHERE item_id = $1 AND user_id = $2`,
		id, userID,
	)
	if err != nil {
		return err
	}
	return requireAffected(res, "item")
}

// SetPlacement files an item in one of the member's own folders (nil for
// none) and sets their favorite flag. It touches nobody else's view.
func (r *ItemRepository) SetPlacement(ctx context.Context, id, userID uuid.UUID, folderID *uuid.UUID, favorite bool) error {
	res, err := r.execContext(ctx, `
		UPDATE item_members SET folder_id = $3, favorite = $4, updated_at = now()
		WHERE item_id = $1 AND user_id = $2`,
		id, userID, folderID, favorite,
	)
	if hasPgCode(err, pgForeignKeyViolation) {
		return errFolderNotFound
	}
	if err != nil {
		return err
	}
	return requireAffected(res, "item")
}

// ListMembers returns everyone an item is shared with, the owner first.
func (r *ItemRepository) ListMembers(ctx context.Context, id uuid.UUID) ([]models.ItemMember, error) {
	rows, err := r.queryContext(ctx, `
		SELECT m.user_id, u.name, u.email, m.role, m.created_at
		FROM item_members m JOIN users u ON u.id = m.user_id
		WHERE m.item_id = $1
		ORDER BY (m.role = 'owner') DESC, m.created_at`, id)
	if err != nil {
		return nil, err
	}
	return collectRows(rows, func(row rowScanner) (models.ItemMember, error) {
		var m models.ItemMember
		return m, row.Scan(&m.UserID, &m.Name, &m.Email, &m.Role, &m.CreatedAt)
	})
}

// AddMember shares an item with userID: encryptedItemKey is the item key
// wrapped with their public key, so they must have set up a vault. Locks the
// parent item row so a concurrent RotateKey cannot re-encrypt the item under
// a new key while this insert commits with the old one.
func (r *ItemRepository) AddMember(ctx context.Context, id, userID, sharedBy uuid.UUID, role string, encryptedItemKey []byte) error {
	return lib.WithTransaction(ctx, r.DB, func(tx *sql.Tx) error {
		var locked int
		if err := tx.QueryRowContext(ctx,
			`SELECT 1 FROM items WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, id,
		).Scan(&locked); err != nil {
			return translateNotFound("items", err)
		}

		res, err := tx.ExecContext(ctx, `
			INSERT INTO item_members (item_id, user_id, role, encrypted_item_key, shared_by)
			SELECT $1::uuid, $2::uuid, $3::text, $4::bytea, $5::uuid
			WHERE EXISTS (SELECT 1 FROM user_keys WHERE user_id = $2)`,
			id, userID, role, encryptedItemKey, sharedBy,
		)
		if hasPgCode(err, pgUniqueViolation) {
			return apperr.New(apperr.KindConflict, "item is already shared with this user")
		}
		ok, err := affected(res, err)
		if err != nil {
			return err
		}
		if !ok {
			return apperr.New(apperr.KindNotFound, "user not found or has not set up a vault")
		}
		return nil
	})
}

// SetMemberRole changes what a member the item was shared with may do. The
// owner's own row is never touched.
func (r *ItemRepository) SetMemberRole(ctx context.Context, id, userID uuid.UUID, role string) error {
	res, err := r.execContext(ctx, `
		UPDATE item_members SET role = $3, updated_at = now()
		WHERE item_id = $1 AND user_id = $2 AND role <> 'owner'`,
		id, userID, role,
	)
	if err != nil {
		return err
	}
	return requireAffected(res, "member")
}

// RemoveMember stops sharing an item with userID. The owner cannot be removed.
func (r *ItemRepository) RemoveMember(ctx context.Context, id, userID uuid.UUID) error {
	res, err := r.execContext(ctx, `
		DELETE FROM item_members
		WHERE item_id = $1 AND user_id = $2 AND role <> 'owner'`,
		id, userID,
	)
	if err != nil {
		return err
	}
	return requireAffected(res, "member")
}

// sharedFilter keeps a user's live items that someone else can open too.
const sharedFilter = `m.user_id = $1 AND i.deleted_at IS NULL
	AND EXISTS (SELECT 1 FROM item_members o WHERE o.item_id = i.id AND o.user_id <> $1)`

// ListShared returns the user's live items that are shared, either way:
// theirs that others can open, and others' that they can. Newest first.
func (r *ItemRepository) ListShared(ctx context.Context, userID uuid.UUID) ([]models.Item, error) {
	query := fmt.Sprintf(`SELECT %s FROM %s WHERE %s ORDER BY i.id DESC`, itemColumns, itemSource, sharedFilter)
	rows, err := r.queryContext(ctx, query, userID)
	if err != nil {
		return nil, err
	}
	return collectRows(rows, scanItem)
}

// ListSharedMembers returns everyone who can open the user's shared items, by
// item, the owner first. One query for the whole list, not one per item.
func (r *ItemRepository) ListSharedMembers(ctx context.Context, userID uuid.UUID) (map[uuid.UUID][]models.ItemMember, error) {
	rows, err := r.queryContext(ctx, fmt.Sprintf(`
		SELECT m2.item_id, m2.user_id, u.name, u.email, m2.role, m2.created_at
		FROM %s
		JOIN item_members m2 ON m2.item_id = i.id
		JOIN users u ON u.id = m2.user_id
		WHERE %s
		ORDER BY (m2.role = 'owner') DESC, m2.created_at`, itemSource, sharedFilter), userID)
	if err != nil {
		return nil, err
	}
	type row struct {
		itemID uuid.UUID
		member models.ItemMember
	}
	list, err := collectRows(rows, func(s rowScanner) (row, error) {
		var x row
		return x, s.Scan(&x.itemID, &x.member.UserID, &x.member.Name, &x.member.Email, &x.member.Role, &x.member.CreatedAt)
	})
	if err != nil {
		return nil, err
	}
	byItem := make(map[uuid.UUID][]models.ItemMember, len(list))
	for _, x := range list {
		byItem[x.itemID] = append(byItem[x.itemID], x.member)
	}
	return byItem, nil
}
