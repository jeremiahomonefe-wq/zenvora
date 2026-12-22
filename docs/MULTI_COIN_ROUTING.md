# Adding ETH, TRX and other tokens: feasibility and design

Status: **researched, not built.** The first leg of your plan (swap the token to USDT) cannot be done through Bitnob. It needs a second provider that you choose. Everything below is what I verified, what I could not, and the design I would build once a provider is chosen.

## 1. What was checked

| Question | Answer | Source |
|---|---|---|
| Can Bitnob's trading API swap ETH, TRX or other tokens to USDT or Naira? | **No.** Its trading API converts only **USDT, USDC, Bitcoin and NGN**. Supported pairs: USDT↔BTC, USDC↔BTC, USDC↔USDT, NGN↔USDT, NGN↔USDC, NGN↔BTC. | Bitnob Trading overview |
| Can Bitnob hold and move ETH, TRX and other tokens? | **Probably, through a different product**: Bitnob Enterprise (non-custodial wallet infrastructure, 10+ chains, per-customer wallets, gas stations, asset list endpoint). It is custody and transfers, not conversion, and it uses different authentication (`X-API-Key`), different webhooks, and needs separate account access. I found no swap feature in it. | Bitnob Enterprise docs |
| Does Bitnob have any swap beyond the pairs above? | Its dashboard "Swap" covers the same supported assets. Nothing for ETH or TRX was found. | Bitnob announcements |
| Is there any provider that lists ETH/TRX conversions? | Yes, other companies do. For example CoinsPaid's published documentation lists ETH and TRX and conversion pairs, including some conversions into NGN. **I have not verified** that they serve a Nigerian company, their fees, their onboarding requirements, whether ETH→USDT specifically is offered, or their licensing. Treat any provider as a candidate until you have spoken to them. | Provider documentation (public) |

So the answer to "can ETH be swapped to USDT" is **not with the provider we have.** It is possible in principle with a second provider, and your design (customer sees ETH → Naira; the backend does ETH → USDT → Naira) is the right one. Nothing is built for it, because building leg one without knowing the provider would mean guessing at its API with customer money.

## 2. What it would take

1. **A leg-one provider** that converts the token to USDT and can be queried by reference (idempotent orders or a status lookup). Needed: sandbox access, fees, minimums, supported tokens and networks, webhook signing, Nigeria eligibility.
2. **A way to receive the token.** Two options:
   - *Wallets we control*: Bitnob Enterprise gives each customer a wallet address per chain (and a gas station for token fees). We then move funds to the converter. More work and more security responsibility (key policies, sweeping, gas).
   - *Provider-side deposit addresses*: the provider's own deposit address with automatic conversion to USDT. Simpler for us, but ties the coin list to what that provider accepts.
3. **Token risk controls** (these matter more with many tokens): an allow-list of tokens you accept (never "any token", because scam tokens and look-alike contracts exist), per-token minimums and limits, screening of incoming funds against sanctions and illicit-activity lists, and a policy for unsupported or mistaken deposits.
4. **Legal review** of holding more asset types and of the Travel Rule for transfers. Not researched.

## 3. Customer experience (what the app would show)
Crypto screen, ETH row, **Sell**. The customer enters an ETH amount and sees one quote: "You receive ≈ ₦X, minimum ₦Y, fee ₦Z, valid for N seconds". After confirming they see one order with simple progress ("Converting", "Done"). They never see USDT. The same applies to buying: Naira → USDT → ETH.

## 4. Backend design (provider-agnostic)

```mermaid
stateDiagram-v2
  [*] --> RESERVED: ETH moved from available to reserved
  RESERVED --> LEG_A_PROCESSING: order ETH→USDT sent to provider
  LEG_A_PROCESSING --> LEG_A_DONE: provider confirms (amount verified)
  LEG_A_PROCESSING --> FAILED: provider definitively refused (ETH released once)
  LEG_A_PROCESSING --> UNKNOWN: timeout / 5xx (ETH stays held)
  UNKNOWN --> LEG_A_DONE
  UNKNOWN --> FAILED
  LEG_A_DONE --> LEG_B_PROCESSING: Bitnob order USDT→NGN
  LEG_B_PROCESSING --> SUCCESSFUL: Naira credited
  LEG_B_PROCESSING --> PARTIAL: Bitnob refused: customer credited the USDT instead
  LEG_B_PROCESSING --> UNKNOWN_B: timeout (USDT stays in transit, retried with the same reference)
  UNKNOWN_B --> SUCCESSFUL
  UNKNOWN_B --> REQUIRES_REVIEW
```

- **One customer transaction, two provider orders.** The customer's ledger shows a single transaction. Each leg has its own reference, idempotency and status check, exactly like today's trades.
- **Ledger.** Reserve the token. When leg A fills: release the reserve against the platform's token clearing account and hold the USDT in an "in transit" platform account (the customer owns nothing yet). When leg B fills: spend that USDT and credit the customer Naira. Every journal balances; nothing is edited afterwards.
- **If leg B fails after leg A succeeded:** the customer is credited the USDT leg A produced (they can sell it at the next price) and is told clearly. Nothing is silently refunded in the original token, and no money disappears. If leg B is merely uncertain (timeout), the USDT stays in transit and leg B is retried with the same reference (Bitnob's Naira pairs return the original order).
- **Price protection.** Leg B's price is not known when the customer confirms. Choose one policy (business decision): (a) *guaranteed minimum*: show a minimum Naira amount computed with a safety buffer; if the real result is lower, you absorb the difference up to a limit, beyond which the customer gets USDT instead; or (b) *indicative*: show an estimate and pass the difference to the customer. (a) is friendlier and costs you the spread, so set the buffer in `swap.buffer_bps` on the admin page.
- **Admin.** Each token has a switch (already built), plus its own limits, fee and route. Reconciliation gets a new check: USDT left in transit for more than a few minutes.
- **Tests I would write first** (against a fake provider, before any real one): leg A refused, leg A timeout then success, leg A success then leg B refused, leg B timeout then success, duplicate webhooks for each leg, concurrent requests, price-guarantee shortfall, in-transit balance returning to zero.

## 5. Build plan once you choose a provider
1. **Route engine and screens** (about one session): database functions, state machine, quote with buffer, admin settings, order screen, tests with a fake provider.
2. **Leg-one adapter** and sandbox confirmation (after you share the provider's documentation and test keys).
3. **Token intake** (Bitnob Enterprise wallets or the provider's deposit addresses), token allow-list, screening.
4. Rehearse with tiny amounts, then enable one token (suggest ETH or TRX) and watch reconciliation.

## 6. What Bitnob can already do for more coins (no second provider needed)
The pairs above include **USDC↔USDT, BTC↔USDT and BTC↔USDC**. Swapping between your three supported coins inside the app is a small build. One caution from Bitnob's documentation: crypto-to-crypto orders are not safe to repeat after a timeout (unlike Naira orders), so those swaps would use a look-up-first retry rule. Ask me if you want that first.

## 7. Decisions needed from you
1. Which provider will you use (or want evaluated) for the token → USDT leg, and do you have an account or a contact there?
2. Which tokens first? (Suggest 2 to 3, chosen by demand, not "all".)
3. Price policy: guaranteed minimum (you absorb small moves) or indicative?
4. Receive route: your own wallets through Bitnob Enterprise (if your account has access), or the provider's deposit addresses?
5. Who handles screening and the token allow-list?
