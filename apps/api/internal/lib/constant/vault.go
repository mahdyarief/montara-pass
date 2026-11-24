package constant

// Roles a user can hold on a vault item (see migration 000004).
const (
	ItemRoleOwner  = "owner"
	ItemRoleEditor = "editor"
	ItemRoleViewer = "viewer"
)

// CanChangeItemType reports whether an item of type from may be updated to to.
// Types stay fixed except for login <-> passkey upgrades and conversions.
func CanChangeItemType(from, to string) bool {
	if to == "" || from == to {
		return true
	}
	return (from == "login" && to == "passkey") || (from == "passkey" && to == "login")
}
