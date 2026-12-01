# PayGlocal

PayGlocal is a payment gateway an admin connects in **Platform → Payments**
(permission `payment.gateway.manage`) and gives the payments from India, from
outside it, or both. Razorpay's keys stay in the server's settings.

## Setting it up

1. Run the database migration first (`20261201100000-payment-gateway-routing`):
   every payment reads the routing table, so the API must not start before it.
2. In Platform → Payments press **Connect PayGlocal** and follow the steps
   there. Five values are needed, and test and live ones are separate sets:
   the Merchant ID, PayGlocal's public key and its key ID, and the academy's
   private key and its key ID.
3. Send PayGlocal's support the email the screen shows. They set the webhook.
4. Choose PayGlocal under **Who takes which payments**.

If the server cannot confirm its public address when connecting, set
`API_PUBLIC_URL` (the API's address without `/v1`'s path, e.g.
`https://api.example.com`).

On a live site (`DEPLOYMENT=production`, or a live Razorpay key) payments can
only be given to live PayGlocal keys. Keys are stored encrypted with
`MFA_ENCRYPTION_KEY` and are rotated by `encryption-key:rotate`.

## How it works

- `packages/services/src/payment/payglocal/`: the gateway. Requests are
  encrypted to PayGlocal (JWE) and signed with our key (JWS).
- **Only a status call we make decides.** The buyer's return, the browser and
  PayGlocal's webhook carry no proof; each only has the payment asked about,
  and the transaction id, amount and currency must be the order's.
- A PayGlocal transaction takes one payment. The next try gets a new
  transaction and a payment row of its own; the ended one stays on record and
  is asked about for a day.
- Every id of ours starts with a reference to the credentials it was made
  with. Replaced or disconnected credentials stay, encrypted, only for the
  payments made with them.
- Another amount or currency than the order's buys nothing and is on the
  staff's "needs refund" list. It is not refunded by itself.
- Dollar payments count in the rupee reports at the day's rate, an estimate:
  PayGlocal's status names no settlement amount.
- Refund from VeoLMS, not from PayGlocal's dashboard: PayGlocal documents no
  refund notice, so a refund made there is not seen here. The one exception is
  money listed under "needs refund" that VeoLMS does not return by itself (a
  wrong amount, or an automatic refund PayGlocal refused): return it in
  PayGlocal's dashboard. It stays on that list, so note that it was returned.
- A payment is judged late by when we learn of it. Should PayGlocal's status
  be unreachable for more than an hour after a payment, the money is sent back
  instead of the course being unlocked.

## Trying it with PayGlocal's test system

Test credentials come from PayGlocal's test dashboard, `gcc.uat.payglocal.in`,
which has its own login (ask PayGlocal for it), Merchant ID and keys. Those
from `dashboard.payglocal.in` or `gcc.prod.payglocal.in` are live ones: the
test system answers them with 401 (`GL-400-001`), as it does any wrong value.

Put the test credentials in `.payglocal-sandbox/` at the repository root (git
ignores it): the Merchant ID in `merchant-id.txt`, and the two key files under
the names PayGlocal gave them. Then:

```bash
pnpm --filter @veolms/api payglocal:sandbox check
pnpm --filter @veolms/api payglocal:sandbox start USD 1.00
# pay on the page it prints, then
pnpm --filter @veolms/api payglocal:sandbox status <transaction id>
pnpm --filter @veolms/api payglocal:sandbox refund <transaction id> USD 0.40
```

For the whole path, run the app locally, connect the same files in Platform →
Payments as test keys, set `PAYMENT_TEST_COUNTRY=US` for a buyer abroad, and
buy a course. Webhooks need a public address (a tunnel).

### What has to be proven there before going live

Nothing has been tried with real PayGlocal credentials. The code follows
PayGlocal's documentation and shipped plugins, which differ in places.

| To prove                                                                 | If it is otherwise                                           |
| ------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `check` says ok with right keys and rejected with wrong ones             | The check's reading of an unknown id needs changing          |
| `start` is accepted in USD and INR with name and email only              | PayGlocal wants more buyer details, such as an address       |
| `status` finds a payment by our transaction id, before and after paying  | It must be looked up by PayGlocal's own id instead           |
| `status` shows the amount and currency that were asked for               | Payments are kept as "wrong amount" and nothing is unlocked  |
| A cancelled and a declined payment end in the states listed in the code  | They stay "confirming" until the order's time runs out       |
| A page left with Back can be opened again                                | The buyer waits for the payment lock to run out (12 minutes) |
| A full refund, two partial ones, and the same refund asked for twice     | Refund lookup by our id needs changing                       |
| A second `refund` after a first partial one is still accepted            | The payment's state changes after a refund                   |
| The return to `/payment/<order>` by POST, and by GET after a bank's page | Both are accepted; the page asks the server either way       |
| The live address (`api.prod.payglocal.in` or `api.payglocal.in`)         | Set `PAYGLOCAL_API_URL_LIVE`                                 |
