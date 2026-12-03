# Test cases

## How to run

```powershell
npm test
```

The suite needs Node.js 18 or later and has no npm dependencies. The last local run: **112 tests, 112 passed, 0 failed** (Node v22.14.0, Windows 11).

## Test levels

| Level | Files | Meta credentials | What it proves |
|---|---|---|---|
| **Unit** | `grouping`, `validation`, `payload-targeting`, `metaapi`, `launch`, `schema` | none | business rules, request bodies, retry and idempotency logic (in-memory test doubles) |
| **Simulated end-to-end** | `e2e.test.js` | none | the real menu functions (`Code.gs`, `SheetManager`, `MetaApi`, `ErrorLogger`, `Dashboard`) against an in-memory Sheets mock and a **simulated** Graph API |
| **Live integration** | manual, see [docs/DEMO_GUIDE.md](../docs/DEMO_GUIDE.md) | your token and ad account | that Meta accepts the requests and the objects appear in Ads Manager |

The test doubles live only in `tests/`. The production code never contains mocked or simulated responses.

## Assessment test matrix

| # | Required case | Test(s) | Result |
|---|---|---|---|
| 1 | Campaign grouping | `grouping › 1. campaign grouping` | ✅ |
| 2 | Ad set grouping | `grouping › 2. ad set grouping` (scoped per campaign) | ✅ |
| 3 | Multiple ads in one ad set | `grouping › 3. multiple ads in one ad set`; `launch › 15` | ✅ |
| 4 | Missing campaign name | `validation › 4. missing campaign name` | ✅ |
| 5 | Invalid objective | `validation › 5`, `5b` (app promotion) | ✅ |
| 6 | Zero budget | `validation › 6`, `6b` (both levels set), `6c` (missing ad set budget) | ✅ |
| 7 | Invalid date range | `validation › 7`, `7b` (lifetime needs an end, ≥24 h) | ✅ |
| 8 | Missing image URL | `validation › 8` (image and video) | ✅ |
| 9 | Missing headline | `validation › 9` | ✅ |
| 10 | Invalid landing page URL | `validation › 10` | ✅ |
| 11 | Duplicate campaign prevention | `launch › 11`, `11b` (registry restore); `e2e › relaunch` | ✅ |
| 12 | Existing Meta ID handling | `launch › 12`; preflight deleted-parent test | ✅ |
| 13 | Error logging | `launch › 13`; `e2e › validate` (Error Log sheet) | ✅ |
| 14 | Partial failure recovery | `launch › 14`, `14b` | ✅ |
| 15 | Multiple campaign execution | `launch › 15`; `e2e › full flow` | ✅ |

## Additional coverage

**Validation**
- objective ↔ optimization goal ↔ billing event compatibility;
- pixel goals, bid caps, special ad categories, ages, gender, locations, placements, CTA;
- group consistency, duplicate ad names, copied IDs;
- all errors reported together; readiness summary;
- sample data validity.

**Payloads**
- currency minor units (INR ×100, JPY ×1);
- campaign budget vs. ad set budget, and `is_adset_budget_sharing_enabled`;
- `special_ad_category_country`, promoted object, destination type;
- past start date omitted; date-only end date;
- image and video `object_story_spec`; `instagram_user_id`.

**Targeting**
- country / city / region / key parsing; `medium_geo_area` (New Delhi), `subcity`, `neighborhood`; interest IDs vs. names;
- exact vs. closest vs. strict matching; resolution through search; unresolved suggestions.

**HTTP client**
- token only in the `Authorization` header; account-ID normalisation; configurable version; `appsecret_proof`;
- create retried only on an explicit transient Meta error; network failure on a create is *uncertain* (no retry);
- 5xx without a body and missing IDs are uncertain; GET retries;
- error-message enrichment, token redaction;
- image download validation; video host; batch verification (no `?ids=`); error classification.

**Launch engine**
- dependency order;
- reconciliation (adopt a single match; NEEDS REVIEW for an unconfirmed result or several matches; safe retry after the window; recovery after a crash);
- time budget and resume without duplicates;
- video processing and resume without re-upload;
- Page preflight; deleted-parent preflight; read-back verification; launch plan counts; PAUSED defaults.

**Updating launched rows** (`sync.test.js`, `e2e.test.js`)
- targeting / creative / time comparison ignores Meta's extra fields and ordering;
- budget amount change applied, budget type switch refused;
- edited rows → UPDATE PENDING; launch updates the same campaign / ad set / ad (no new objects); changed text → new creative attached to the existing ad;
- new image URL → old hash cleared, new upload, new creative;
- PAUSED → ACTIVE through an edit needs the second confirmation;
- optimisation goal change refused with a clear message, nothing sent; reverting it syncs cleanly;
- launching unchanged rows again sends no updates.

**Interest groups**
- comma-separated group interests expand into the row's interests (group names are never searched); an empty group is an error;
- the template creates the Interest Groups sheet with examples, and the sample rows use them;
- editing a group flags only the launched rows that use it, and the next launch updates their ad set targeting.

**End-to-end (simulated)**
- template sheets and columns;
- credential storage (token only in User Properties, never echoed);
- connection test; validate → launch → relaunch → verify;
- confirmation cancel; second confirmation for ACTIVE;
- invalid token; missing credentials;
- `onEdit` back to DRAFT; Reset Failed Rows; menu build;
- token never in any cell.

## Manual live test plan (requires credentials)

| # | Step | Expected |
|---|---|---|
| L1 | Test Meta API Connection | ✅ token, permissions, ACTIVE account, Page |
| L2 | Validate the sample data | 5 READY, 1 ERROR (demo row) |
| L3 | Launch All Ready | 2 campaigns, 3 ad sets, 5 creatives, 5 ads; all IDs in the sheet; Meta Verification shows PAUSED |
| L4 | Ads Manager | the same names and IDs; budgets ₹1,000 (campaign) and ₹500 (ad sets); the schedule; targeting; ad previews |
| L5 | Launch again (all and selected) | "Nothing to launch"; no new objects in Ads Manager |
| L6 | Add a 6th ad to an existing ad set and launch it | only 1 creative and 1 ad created; existing campaign and ad set IDs reused |
| L7 | Put an invalid interest name or an inaccessible Page in a row and launch | the row is ERROR with Meta's message and a suggested fix; the other rows are unaffected |
| L8 | Expire or revoke the token and launch | "Launch stopped" alert with the token guidance; Execution Log shows FAILED |
| L9 | Verify Launched Objects after pausing an ad in Ads Manager | *Meta Verification* reflects the change |

Record the outcome of each live step in the submission. Do not mark a live step as passed without running it.
