# Retired n8n workflows — do not import

`bolagio-guest-message.json` and `bolagio-staging-guest-message.json` are **retired**: guest
e-mail (confirmation, pre-arrival, check-in, check-out, review request) is sent by the
application itself where `BOLAGIO_GUEST_MAIL=app`, and by nobody where it is not
(docs/guest-messaging.md). The ops pump (W1) no longer claims guest-message events. They are kept for reference only.

They sign requests with HMAC v1, which the application refuses outside a dated transition
(`N8N_SIGNATURE_V1_UNTIL`). **Do not import them.** If an older copy is still on an n8n
instance, deactivate and delete it.
