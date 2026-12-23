# Connecting automatic calls

Today DueMate places no automatic calls to retailers. Settings says **Automatic calls: Not connected**. This page lists what is still needed to change that. Everything else in DueMate works without it.

## What exists

- The call itself: schedule, check, dial, listen, work out the result, and hand it to staff ([how it works](CALLING-AND-CONFIRMATION.md#ai-call-sample-workspaces-only)). It has been run in Bangla on our own test phone over a local network.
- The rules: permission, contact hours, the weekly limit, opt-out, disputes and "never dial twice" are checked on the server when a call is scheduled and again just before it is dialled.
- The boundary: a **calling station** asks DueMate for a due call, places it, and reports only what it heard. DueMate decides what that means. Changing the phone company changes the station, not the ledger.

## What is missing

| # | Needed | Who | Why |
|---|---|---|---|
| 1 | A contract with a phone company licensed in Bangladesh, giving a SIP trunk and a caller number that shows honestly | Business | No SIM boxes and no hidden caller number |
| 2 | Written advice on the rules for automated and recorded calls | Lawyer | Rules differ for people and machines |
| 3 | A separate yes from each retailer to **automated** calls, with its own opt-out | Software and retailers | The permission they gave so far covers calls from a person only |
| 4 | The retailer's number sent to the station, for that call only | Software | Today the station rings one fixed test phone |
| 5 | A spending limit for each business and a daily stop | Software | Calls cost money. Nothing may be charged without the owner's approval |
| 6 | Speech recognition with known storage terms | Business and software | The test uses Chrome, which sends the sound to Google with no published storage period we could find |
| 7 | Recognition tested on real Bangla phone calls | Both | It has not been measured on real shopkeepers |
| 8 | A small trial with retailers who agreed, watched by a person | Both | Before it is offered to anyone |

## Where the code changes

- `labs/ai-call/`: the station. Replace the local test phone with the provider's SIP trunk.
- `lib/ai-call/calls.ts`: `aiCallsOn` allows sample workspaces only. It must stay so until 1 to 5 are done. `aiCallBlock` then also checks the new permission and the spending limit.
- `lib/consent.ts` and the shop's page: the new permission, in Bangla and English.

Do not switch on `DUEMATE_ALLOW_REAL_DISPATCH`. It belongs to older, frozen code and is not this path.
