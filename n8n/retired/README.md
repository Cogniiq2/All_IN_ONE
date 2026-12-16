# Retired n8n workflows — do not import

`bolagio-guest-message.json` and `bolagio-staging-guest-message.json` are **retired**: guest
e-mail (confirmation, pre-arrival, check-in, check-out, review request) is sent by the
application itself (architecture C, docs/platform-audit/04-target-architecture.md §4.4.2), and
the ops pump (W1) no longer claims guest-message events. They are kept for reference only.

They sign requests with HMAC v1, which the application refuses outside a dated transition
(`N8N_SIGNATURE_V1_UNTIL`). **Do not import them.** If an older copy is still on an n8n
instance, deactivate and delete it.
