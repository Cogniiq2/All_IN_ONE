# Airbnb earnings — what exists, what is needed, and the manual procedure

Status 2026-12-16. Nothing automated imports Airbnb money yet. This does not block publication.

## What the system knows today

| Fact | Source | Settled? |
|---|---|---|
| The stay (dates, apartment, status) | Beds24 reservation import (`bolagio_reservations`, `source = 'airbnb'`) | — not money |
| Price the guest saw | not imported; reservations are deliberately not revenue | — |
| Airbnb host fee (~15.5 %, software-connected), VAT on it | only on Airbnb's earnings report / VAT invoice | — |
| Payout amount and date | only on Airbnb's earnings report and the bank statement | bank line only |

`bolagio_finance_ota_payouts.provider` accepts only `booking_com`; the only OTA adapter
is `booking_com_finance_statement` (`lib/finance/import/adapters.ts`). Airbnb offers no
API for payouts to software-connected hosts that this codebase uses; none is invented here.
An **estimated** payout (Beds24 "expected payout") is never recorded as settled.

## Sample needed to build the importer

From Airbnb → Menu → Earnings → (filter: paid, one month) → **Download CSV**
("Transaction history"), for a month with at least one reservation **and** one payout,
ideally also one adjustment or refund. Send it as a file, not pasted. The importer will be
built against its real headers (expected columns include Date, Type, Confirmation Code,
Start Date, Nights, Listing, Amount, Paid Out, Service Fee, Gross Earnings, Currency —
to be confirmed against the file, not assumed). It will be idempotent on
(Confirmation Code, Type, Date, Amount) and will:

- record **gross** booking earnings per reservation (linked by confirmation code ↔
  Beds24 `channel_reference`),
- record the **host service fee** as an expense and its **VAT** separately
  (reverse charge if a VIES-verified VAT ID is on the Airbnb account),
- record **adjustments/resolution payouts/refunds** as their own rows,
- record **payouts** only from rows of type Payout, and match them to the bank line;
  a payout that is not yet on the bank statement stays *pending*.

## Manual procedure until then (monthly)

1. Download the Transaction history CSV for the month; keep it in the finance documents.
2. For each payout, find the matching bank credit (amount, date ±3 days, "Airbnb").
3. Enter in BoLaGio Control → Finance → manual entry: revenue per reservation (gross),
   expense "Airbnb host fee" with its VAT, refunds/adjustments as separate entries.
   Reference the Airbnb confirmation code on each.
4. Download Airbnb's monthly VAT invoice for the host fee and attach it to the expense.
5. Mark the bank line as reconciled against the payout. Differences → reconciliation note.
