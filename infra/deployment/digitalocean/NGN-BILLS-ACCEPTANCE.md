# Citizenvoice NGN bills provider acceptance

The existing data qualification command is not evidence of airtime or utility qualification. This separate read-only probe consumes the same approved product JSON as the Gateway. It compares exact provider biller/item IDs, NGN currency, unexpired approvals and fixed prices against reviewed bounds. A variable price is not customer validation.

## Safe execution
After the exact release is built and deployed with new bill services still disabled, run on the existing allowlisted Droplet, using the existing Gateway container and its private configuration:

```sh
docker exec masanawa-gateway-1 node --conditions=production infra/deployment/digitalocean/qualify-ngn-bills.mjs
```

Do not paste private environment values. Exit zero means **catalogue match only**. A failed or partial match must keep new bill services disabled. The command neither changes approvals nor enables feature flags. An administrator must review actual product IDs and bounds from the live provider, not invent codes or extend expiry automatically.

## Required live acceptance before activation

Record release SHA, product kind, anonymized test case ID, result and UTC timestamp. Keep account numbers, phone numbers, customer names, credentials and recharge tokens private.

| Case | Evidence required |
| --- | --- |
| Airtime / electricity customer validation | Exact provider product and verified customer, applicable amount bounds |
| Successful authorized purchase | Explicit customer review, one wallet debit, provider confirmation and receipt; prepaid utility token verified privately |
| Interrupted confirmation | Original operation recovered after restart; no replacement debit |
| Duplicate submission | Same operation reference, at most one provider dispatch and one settlement |
| Unknown outcome | Original hold retained; reconcile against provider status |
| Definitive rejection | Verified failure and released hold |
| Reversal/refund | Matching original provider reversal, immutable credit and reconciled ledger; keep refund flag off until qualified |
| Cross-account access | Another authenticated account cannot read, reconcile or cancel original order |
| WhatsApp checkout | Real QR-linked dedicated channel, correct account handoff, English/Hausa response, correct receipt status |
| Operational recovery | Worker reconnect, operator pause, no ambiguous replay, resource and release readback |

No automatic real transaction is initiated by this probe. Provider/handset acceptance remains an independent operator-controlled test. Use the existing canonical wallet and transaction routes; preserve payment gates and do not alter News or Knowledge.
