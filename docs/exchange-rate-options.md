# Exchange-Rate Integration: Decision Brief

## Current behavior

Parrly records a transaction's currency and exchange-rate snapshot at entry. For a non-base-currency expense, the user supplies a manual rate; the application marks it as overridden. The saved snapshot is used for later balance calculations, so a future rate change cannot rewrite history. Transaction entry and offline queuing do not depend on a rate service.

## Integration options

| Option | Benefits | Costs and risks |
|---|---|---|
| Keep manual rates only | No provider dependency, API key, licensing uncertainty, or network requirement | Users must find and enter rates themselves |
| Fetch a quote on demand | Convenient for the common entry flow; still allows confirmation and override | Quotes can be stale/unavailable; rate source and timestamp need to be clear |
| Maintain a scheduled rate table | Predictable lookups and less provider traffic | More storage, scheduling, supported-date policy, and historical source/precision decisions |

## Safe design if automatic quotes are approved

- Fetch rates on the backend, never expose a provider secret in browser code.
- Show the rate source, quote timestamp, and conversion direction in the expense composer.
- Treat provider quotes as suggestions. Preserve a clear manual override and allow entering an expense when the service is unreachable or the device is offline.
- Snapshot the selected rate, source, timestamp, and override state on the transaction. Never recalculate past balances from a newer quote.
- Define whether lookup means “current quote” or “rate on expense date”; do not silently substitute one for the other.
- Cache by currency pair and quote date only within the provider's licensing/usage rules. Bound cache age and expose stale quotes to the user rather than presenting them as fresh.
- Add provider timeout, throttling, unavailable-provider, stale-cache, precision, and offline tests before enabling it by default.

## Decisions required before implementation

1. Is automatic FX lookup worth adding, or is manual entry adequate for Parrly's audience?
2. Which provider, supported currencies, attribution, and usage/license terms are acceptable?
3. Should rates be current-at-entry or tied to the expense date?
4. What cache lifetime/staleness threshold is acceptable, and may the user proceed with a stale quote?
5. Should automatic quotes be the default, with manual rates always available?

No provider or automatic behavior is selected by this brief. Do not make expense entry depend on the network.
