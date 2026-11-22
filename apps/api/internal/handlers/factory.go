package handlers

import "montara-pass/api/internal/app"

type Handlers struct {
	Activity *activityHandler
	Billing  *billingHandler
	Health   *healthHandler
	Folder   *folderHandler
	IPBlock  *ipBlockHandler
	Item     *itemHandler
	Key      *keyHandler
	Me       *meHandler
	Passkey  *passkeyHandler
	Session  *sessionHandler
}

func New(app *app.Application) *Handlers {
	return &Handlers{
		Activity: &activityHandler{app: app},
		Billing:  &billingHandler{app: app},
		Health:   &healthHandler{app: app},
		Folder:   &folderHandler{app: app},
		IPBlock:  &ipBlockHandler{app: app},
		Item:     &itemHandler{app: app},
		Key:      &keyHandler{app: app},
		Me:       &meHandler{app: app},
		Passkey:  &passkeyHandler{app: app},
		Session:  &sessionHandler{app: app},
	}
}
