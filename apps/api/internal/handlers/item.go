package handlers

import (
	"context"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"

	"montara-pass/api/internal/app"
	"montara-pass/api/internal/dtos"
	"montara-pass/api/internal/lib"
	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/lib/constant"
	"montara-pass/api/internal/models"
	"montara-pass/api/internal/repositories"
)

// itemHandler serves vault items and their sharing. An item the caller is
// not a member of answers 404, as if it did not exist.
type itemHandler struct {
	app *app.Application
}

func (h *itemHandler) repo() *repositories.ItemRepository {
	return &h.app.Repositories.Item
}

// member loads the :id item as the caller sees it, which proves membership.
func (h *itemHandler) member(c fiber.Ctx) (models.Item, uuid.UUID, error) {
	uid, err := currentUser(c)
	if err != nil {
		return models.Item{}, uuid.Nil, err
	}
	id, err := pathID(c, "item")
	if err != nil {
		return models.Item{}, uuid.Nil, err
	}

	item, err := h.repo().Get(c.Context(), id, uid)
	return item, uid, err
}

// owner is member for the routes only the item's owner may call.
func (h *itemHandler) owner(c fiber.Ctx) (models.Item, uuid.UUID, error) {
	item, uid, err := h.member(c)
	if err != nil {
		return item, uid, err
	}
	if item.Role != constant.ItemRoleOwner {
		return item, uid, apperr.New(apperr.KindForbidden, "only the owner of the item can do this")
	}
	return item, uid, nil
}

func (h *itemHandler) List(c fiber.Ctx) error {
	uid, err := currentUser(c)
	if err != nil {
		return err
	}

	var q dtos.ItemListQuery
	if err := lib.ValidateRequestQuery(c, &q); err != nil {
		return err
	}
	q.Clamp()

	params := repositories.ItemListParams{UserID: uid, Offset: q.Offset, Limit: q.Limit, Type: q.Type, Trashed: q.Trashed, Favorite: q.Favorite}
	if q.FolderID != "" {
		folderID, err := uuid.Parse(q.FolderID)
		if err != nil {
			return apperr.New(apperr.KindBadRequest, "invalid folder_id")
		}
		params.FolderID = &folderID
	}

	items, total, err := h.repo().List(c.Context(), params)
	if err != nil {
		return err
	}
	return dtos.List(c, items, dtos.ListMeta(int(total), q.Offset, q.Limit))
}

// Counts answers all sidebar filter and folder counts for the signed-in user.
func (h *itemHandler) Counts(c fiber.Ctx) error {
	uid, err := currentUser(c)
	if err != nil {
		return err
	}
	counts, err := h.repo().Counts(c.Context(), uid)
	if err != nil {
		return err
	}
	return dtos.OK(c, counts)
}

func (h *itemHandler) Get(c fiber.Ctx) error {
	item, _, err := h.member(c)
	if err != nil {
		return err
	}
	return dtos.OK(c, item)
}

func (h *itemHandler) Create(c fiber.Ctx) error {
	uid, err := currentUser(c)
	if err != nil {
		return err
	}

	var body dtos.ItemCreateBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}

	cipherVersion := dtos.CipherVersionOrDefault(body.CipherVersion)
	if cipherVersion < 1 || cipherVersion > constant.MaxCipherVersion {
		return apperr.New(apperr.KindBadRequest, "cipher_version must be between 1 and %d", constant.MaxCipherVersion)
	}

	item := models.Item{
		OwnerID:          uid,
		Type:             body.Type,
		CipherVersion:    cipherVersion,
		EncryptedData:    body.EncryptedData,
		EncryptedItemKey: body.EncryptedItemKey,
		FolderID:         body.FolderID,
		Favorite:         body.Favorite,
	}
	if body.ID != nil {
		if *body.ID == uuid.Nil {
			return apperr.New(apperr.KindBadRequest, "id must not be nil")
		}
		item.ID = *body.ID
	} else if item.ID, err = uuid.NewV7(); err != nil {
		return err
	}

	if err := h.repo().Insert(c.Context(), item); err != nil {
		return err
	}

	h.record(c, models.ActivityItemCreated, item, nil, "")

	// Re-read so the response carries the DB-set timestamps.
	item, err = h.repo().Get(c.Context(), item.ID, uid)
	if err != nil {
		return err
	}
	return dtos.Created(c, item, "item created")
}

// Import creates the items of an export for the caller, who owns them all.
// They land in one transaction: a refused entry leaves the vault as it was.
func (h *itemHandler) Import(c fiber.Ctx) error {
	uid, err := currentUser(c)
	if err != nil {
		return err
	}

	var body dtos.ItemImportBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}
	if err := body.CheckItems(); err != nil {
		return err
	}

	items := make([]models.Item, len(body.Items))
	for i, b := range body.Items {
		items[i] = models.Item{
			OwnerID:          uid,
			Type:             b.Type,
			CipherVersion:    dtos.CipherVersionOrDefault(b.CipherVersion),
			EncryptedData:    b.EncryptedData,
			EncryptedItemKey: b.EncryptedItemKey,
			FolderID:         b.FolderID,
			Favorite:         b.Favorite,
		}
		if b.ID != nil {
			items[i].ID = *b.ID
		} else if items[i].ID, err = uuid.NewV7(); err != nil {
			return err
		}
	}

	if err := h.repo().Insert(c.Context(), items...); err != nil {
		return err
	}
	entries := make([]repositories.ActivityEntry, len(items))
	for i, item := range items {
		itemID := item.ID
		entries[i] = repositories.ActivityEntry{
			ActorID:  uid,
			Action:   models.ActivityItemCreated,
			ItemID:   &itemID,
			ItemType: item.Type,
		}
	}
	if err := h.app.Repositories.Activity.RecordBatch(c.Context(), entries); err != nil {
		h.app.Logger.Warn("record activity batch", "action", models.ActivityItemCreated, "count", len(entries), "error", err)
	}

	return dtos.Created(c, fiber.Map{"count": len(items)}, "items imported")
}

// Update rewrites the content of an item; the owner and editors may.
func (h *itemHandler) Update(c fiber.Ctx) error {
	item, uid, err := h.member(c)
	if err != nil {
		return err
	}
	if item.Role == constant.ItemRoleViewer {
		return apperr.New(apperr.KindForbidden, "viewers cannot change the item")
	}

	var body dtos.ItemUpdateBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}
	if !constant.CanChangeItemType(item.Type, body.Type) {
		return apperr.New(apperr.KindBadRequest, "item type cannot be changed from %s to %s", item.Type, body.Type)
	}
	if body.CipherVersion < 0 || body.CipherVersion > constant.MaxCipherVersion {
		return apperr.New(apperr.KindBadRequest, "cipher_version must be between 1 and %d", constant.MaxCipherVersion)
	}
	if body.CipherVersion != 0 && body.CipherVersion < item.CipherVersion {
		return apperr.New(apperr.KindBadRequest, "cipher_version cannot be downgraded from %d to %d", item.CipherVersion, body.CipherVersion)
	}

	update := models.Item{
		Type:          body.Type,
		CipherVersion: body.CipherVersion,
		EncryptedData: body.EncryptedData,
		Revision:      body.Revision,
	}
	update.ID = item.ID
	if err := h.repo().Update(c.Context(), update, uid); err != nil {
		return err
	}
	// The row names the type the item has now.
	if body.Type != "" {
		item.Type = body.Type
	}
	h.record(c, models.ActivityItemUpdated, item, nil, "")

	item, err = h.repo().Get(c.Context(), item.ID, uid)
	if err != nil {
		return err
	}
	return dtos.OK(c, item)
}

// RotateKey re-encrypts the item under a new key for the members that are
// left. Clients call it after removing a member.
func (h *itemHandler) RotateKey(c fiber.Ctx) error {
	item, uid, err := h.owner(c)
	if err != nil {
		return err
	}

	var body dtos.ItemRotateKeyBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}
	if body.CipherVersion < 0 || body.CipherVersion > constant.MaxCipherVersion {
		return apperr.New(apperr.KindBadRequest, "cipher_version must be between 1 and %d", constant.MaxCipherVersion)
	}
	if body.CipherVersion != 0 && body.CipherVersion < item.CipherVersion {
		return apperr.New(apperr.KindBadRequest, "cipher_version cannot be downgraded from %d to %d", item.CipherVersion, body.CipherVersion)
	}
	if err := body.CheckMemberKeys(); err != nil {
		return err
	}

	keys := make(map[uuid.UUID][]byte, len(body.MemberKeys))
	for _, k := range body.MemberKeys {
		keys[k.UserID] = k.EncryptedItemKey
	}

	update := models.Item{
		OwnerID:       uid,
		CipherVersion: body.CipherVersion,
		EncryptedData: body.EncryptedData,
		Revision:      body.Revision,
	}
	update.ID = item.ID
	if err := h.repo().RotateKey(c.Context(), update, keys); err != nil {
		return err
	}

	item, err = h.repo().Get(c.Context(), item.ID, uid)
	if err != nil {
		return err
	}
	return dtos.OK(c, item)
}

// SetPlacement files the item in one of the caller's folders and sets their
// favorite flag; other members' views are not affected.
func (h *itemHandler) SetPlacement(c fiber.Ctx) error {
	item, uid, err := h.member(c)
	if err != nil {
		return err
	}

	var body dtos.ItemPlacementBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}

	if err := h.repo().SetPlacement(c.Context(), item.ID, uid, body.FolderID, body.Favorite); err != nil {
		return err
	}

	item, err = h.repo().Get(c.Context(), item.ID, uid)
	if err != nil {
		return err
	}
	return dtos.OK(c, item)
}

// MarkUsed records that the caller filled the item into a page just now;
// other members' views are not affected.
func (h *itemHandler) MarkUsed(c fiber.Ctx) error {
	item, uid, err := h.member(c)
	if err != nil {
		return err
	}

	if err := h.repo().MarkUsed(c.Context(), item.ID, uid); err != nil {
		return err
	}

	item, err = h.repo().Get(c.Context(), item.ID, uid)
	if err != nil {
		return err
	}
	return dtos.OK(c, item)
}

// Delete moves the item to the owner's trash, hiding it from every member.
func (h *itemHandler) Delete(c fiber.Ctx) error {
	return h.ownerWrite(c, h.repo().Trash, models.ActivityItemTrashed, "item moved to trash")
}

func (h *itemHandler) Restore(c fiber.Ctx) error {
	return h.ownerWrite(c, h.repo().Restore, models.ActivityItemRestored, "item restored")
}

func (h *itemHandler) DeletePermanently(c fiber.Ctx) error {
	return h.ownerWrite(c, h.repo().ForceDelete, models.ActivityItemDeleted, "item permanently deleted")
}

func (h *itemHandler) ownerWrite(c fiber.Ctx, fn func(context.Context, uuid.UUID, uuid.UUID) error, action, message string) error {
	item, uid, err := h.owner(c)
	if err != nil {
		return err
	}
	if err := fn(c.Context(), item.ID, uid); err != nil {
		return err
	}
	h.record(c, action, item, nil, "")
	return dtos.Message(c, fiber.StatusOK, message)
}

// record notes in the activity log what the caller did to item, and to which
// member when it was about one. A row that cannot be written is logged, and
// the request still succeeds: the change itself is made.
func (h *itemHandler) record(c fiber.Ctx, action string, item models.Item, subject *uuid.UUID, role string) {
	uid, err := currentUser(c)
	if err != nil {
		return
	}
	err = h.app.Repositories.Activity.Record(c.Context(), repositories.ActivityEntry{
		ActorID:   uid,
		Action:    action,
		ItemID:    &item.ID,
		ItemType:  item.Type,
		SubjectID: subject,
		Role:      role,
	})
	if err != nil {
		h.app.Logger.Warn("record activity", "action", action, "item", item.ID, "error", err)
	}
}

// Members lists who the item is shared with; any member may look.
func (h *itemHandler) Members(c fiber.Ctx) error {
	item, _, err := h.member(c)
	if err != nil {
		return err
	}

	members, err := h.repo().ListMembers(c.Context(), item.ID)
	if err != nil {
		return err
	}
	return dtos.List(c, members, dtos.Metadata{"total": len(members)})
}

// SharedItem is an item with everyone who can open it.
type SharedItem struct {
	models.Item
	Members []models.ItemMember `json:"members"`
}

// Shared lists the caller's items that are shared, either way, each with its
// members: the Manage sharing page in one request.
func (h *itemHandler) Shared(c fiber.Ctx) error {
	uid, err := currentUser(c)
	if err != nil {
		return err
	}
	items, err := h.repo().ListShared(c.Context(), uid)
	if err != nil {
		return err
	}
	members, err := h.repo().ListSharedMembers(c.Context(), uid)
	if err != nil {
		return err
	}
	shared := make([]SharedItem, len(items))
	for i, item := range items {
		itemMembers := members[item.ID]
		if itemMembers == nil {
			itemMembers = make([]models.ItemMember, 0)
		}
		shared[i] = SharedItem{Item: item, Members: itemMembers}
	}
	return dtos.List(c, shared, dtos.Metadata{"total": len(shared)})
}

// errNoPaidPlan refuses handing an item on, naming the problem and the way
// out.
var errNoPaidPlan = apperr.New(apperr.KindForbidden, "sharing an item needs a paid plan: subscribe in Billing, or run Montara Pass yourself")

// requirePaidPlan refuses a share by a caller who holds no plan.
//
// It only bites where the operator asked for it (REQUIRE_PAID_SHARING), which
// boot allows only alongside Lemon Squeezy, so a missing payment key never
// turns the gate off unnoticed. A super user is skipped too: billing is kept to
// accounts with the 'user' role (see migrations/cloud/000001), so a plan is not
// theirs to hold, and a gate they could not satisfy would leave the operator
// of a deployment unable to share at all.
func (h *itemHandler) requirePaidPlan(c fiber.Ctx, uid uuid.UUID) error {
	if !h.app.Config.Billing.RequirePaidSharing {
		return nil
	}

	role, err := h.app.Repositories.User.Role(c.Context(), uid)
	if err != nil {
		return err
	}
	if role != constant.RoleUser {
		return nil
	}

	paid, err := h.app.Repositories.Billing.HasPaidPlan(c.Context(), uid)
	if err != nil {
		return err
	}
	if !paid {
		return errNoPaidPlan
	}
	return nil
}

// Share gives another user access. The body carries the item key wrapped
// with that user's public key (see keyHandler.PublicKey).
//
// Handing an item on is the one thing a plan pays for. Being a recipient of
// someone else's item is not, so only this route is gated: SetMemberRole and
// RemoveMember keep working for an owner and a member without one, who could
// otherwise not leave an item or tidy it. Nothing is gated unless the
// deployment asks for it (see h.requirePaidPlan).
func (h *itemHandler) Share(c fiber.Ctx) error {
	item, uid, err := h.owner(c)
	if err != nil {
		return err
	}

	var body dtos.ItemShareBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}

	if err := h.requirePaidPlan(c, uid); err != nil {
		return err
	}

	if err := h.repo().AddMember(c.Context(), item.ID, body.UserID, uid, body.Role, body.EncryptedItemKey); err != nil {
		return err
	}
	h.record(c, models.ActivityItemShared, item, &body.UserID, body.Role)
	return dtos.Message(c, fiber.StatusCreated, "item shared")
}

func (h *itemHandler) SetMemberRole(c fiber.Ctx) error {
	item, _, err := h.owner(c)
	if err != nil {
		return err
	}
	memberID, err := memberParam(c)
	if err != nil {
		return err
	}

	var body dtos.ItemMemberRoleBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}

	if err := h.repo().SetMemberRole(c.Context(), item.ID, memberID, body.Role); err != nil {
		return err
	}
	h.record(c, models.ActivityItemRoleChanged, item, &memberID, body.Role)
	return dtos.Message(c, fiber.StatusOK, "member role updated")
}

// RemoveMember stops sharing with a user: the owner may remove anyone but
// themselves, and a member may remove themselves to leave the item. The
// removed user may still hold the old item key, so the owner's client should
// follow up with RotateKey.
func (h *itemHandler) RemoveMember(c fiber.Ctx) error {
	item, uid, err := h.member(c)
	if err != nil {
		return err
	}
	memberID, err := memberParam(c)
	if err != nil {
		return err
	}
	if item.Role != constant.ItemRoleOwner && memberID != uid {
		return apperr.New(apperr.KindForbidden, "only the owner can remove other members")
	}
	if memberID == item.OwnerID {
		return apperr.New(apperr.KindBadRequest, "the owner cannot be removed; delete the item instead")
	}

	if err := h.repo().RemoveMember(c.Context(), item.ID, memberID); err != nil {
		return err
	}
	// A member who removed themselves left the item: actor and subject agree.
	h.record(c, models.ActivityItemMemberRemoved, item, &memberID, "")
	return dtos.Message(c, fiber.StatusOK, "member removed")
}

func memberParam(c fiber.Ctx) (uuid.UUID, error) {
	id, err := uuid.Parse(c.Params("userId"))
	if err != nil {
		return uuid.Nil, apperr.New(apperr.KindBadRequest, "invalid user id")
	}
	return id, nil
}
