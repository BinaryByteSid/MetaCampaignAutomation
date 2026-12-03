# Meta Marketing API reference

This page lists every request the script makes, in execution order. All calls go to
`https://graph.facebook.com/{version}/…`, except video uploads, which go to
`https://graph-video.facebook.com/{version}/…`.

- **Authentication:** an `Authorization: Bearer <token>` header, plus `appsecret_proof` when an app secret is configured.
- **Encoding:** object and array parameters are sent JSON-encoded in a form body (the Graph API accepts this).

Official documentation: <https://developers.facebook.com/docs/marketing-api>.

## 1. Account checks

| Call | Purpose | Code |
|---|---|---|
| `GET /me?fields=id,name` | token is valid | `MetaApi.me` |
| `GET /me/permissions` | granted permissions | `MetaApi.permissions` |
| `GET /act_{id}?fields=id,account_id,name,account_status,disable_reason,currency,timezone_name,…` | account must be `account_status = 1`; gives the currency (budget minor units) and time zone (schedule) | `MetaApi.account` |
| `GET /{page_id}?fields=id,name` | Page is accessible (preflight) | `MetaApi.page` |

## 2. Campaign: `POST /act_{id}/campaigns`

| Field | Source / rule |
|---|---|
| `name` | Campaign Name |
| `objective` | `OUTCOME_SALES`, `OUTCOME_TRAFFIC`, `OUTCOME_AWARENESS`, `OUTCOME_ENGAGEMENT`, `OUTCOME_LEADS` (`OUTCOME_APP_PROMOTION` is rejected locally) |
| `status` | Campaign Status (default `PAUSED`) |
| `buying_type` | `AUCTION` |
| `special_ad_categories` | `[]` for NONE, otherwise for example `["EMPLOYMENT"]`. **Always sent** (mandatory) |
| `special_ad_category_country` | e.g. `["IN"]` when a category is set |
| `daily_budget` / `lifetime_budget` + `bid_strategy` | only with a campaign budget (Advantage campaign budget). Amounts are in **minor units**: ₹1,000 → `100000` (zero-decimal currencies such as JPY use ×1) |
| `is_adset_budget_sharing_enabled=false` | sent when budgets are on ad sets (required since v24.0) |

Response: `{ "id": "<campaign id>" }`, which is written to *Campaign ID* in **every** row of that campaign.

## 3. Targeting search (before each ad set)

| Call | Used for |
|---|---|
| `GET /search?type=adinterest&q=<name>&limit=10` | resolves interest names to IDs; an exact name match is preferred, otherwise the closest result (or failure in strict mode) |
| `GET /search?type=adgeolocation&q=<place>&location_types=["city"]&country_code=IN&limit=10` | resolves `city:` / `region:` entries to Meta location keys |

Each resolution is written to the **Targeting Lookup** sheet. `city:` searches also accept Meta's `medium_geo_area` and `subcity` types (Meta files New Delhi as a `medium_geo_area`); these go to `geo_locations.medium_geo_areas` / `subcities`. Country codes, `city_key:` / `region_key:` / `medium_geo_area_key:` / `subcity_key:` / `neighborhood_key:` entries and numeric interest IDs are used as-is.

## 4. Ad set: `POST /act_{id}/adsets`

| Field | Source / rule |
|---|---|
| `name`, `campaign_id`, `status` | Ad Set Name, the parent ID, Ad Set Status (default `PAUSED`) |
| `daily_budget` / `lifetime_budget` | only when the campaign has no budget (minor units) |
| `bid_strategy`, `bid_amount` | bid strategy on the ad set when there is no campaign budget; `bid_amount` for `COST_CAP` / `LOWEST_COST_WITH_BID_CAP` |
| `billing_event` | `IMPRESSIONS` (any goal), `LINK_CLICKS` (with `LINK_CLICKS`), `THRUPLAY` (with `THRUPLAY`) |
| `optimization_goal` | must suit the objective (see `OBJECTIVE_RULES` in `Config.gs`) |
| `destination_type` | `WEBSITE` for traffic, sales and leads; `ON_POST` / `ON_VIDEO` for engagement goals |
| `promoted_object` | `{ "pixel_id", "custom_event_type" }` for `OFFSITE_CONVERSIONS` / `VALUE` |
| `start_time`, `end_time` | ISO-8601 with offset. Omitted start = starts immediately; a date-only end means 23:59 that day; lifetime budgets need an end ≥ 24 h after the start |
| `targeting` | see below |

```json
{
  "geo_locations": { "countries": ["IN"], "cities": [{ "key": "1035921" }], "regions": [{ "key": "1734" }] },
  "age_min": 22, "age_max": 45, "genders": [1],
  "flexible_spec": [{ "interests": [{ "id": "6003107902433", "name": "Yoga" }] }],
  "publisher_platforms": ["facebook", "instagram"],
  "facebook_positions": ["feed"], "instagram_positions": ["stream", "story"],
  "targeting_automation": { "advantage_audience": 0 }
}
```

- *Gender*: `ALL` omits `genders`; `MALE` → `[1]`; `FEMALE` → `[2]`.
- *Placements*: `AUTOMATIC` omits all placement keys (Advantage+ placements).

## 5. Media

| Call | Notes |
|---|---|
| `POST /act_{id}/adimages` with `bytes=<base64>` | Apps Script downloads the Image URL (≤30 MB, `Content-Type: image/*`) **without** sending the token, then uploads it. The response is `images.bytes.hash`. Uploads are content-addressed, so repeating one is harmless |
| `POST graph-video…/act_{id}/advideos` with `file_url`, `name` | Meta fetches the video. The video ID is stored immediately in *Image Hash / Video ID* |
| `GET /{video_id}?fields=status` | polled every 5 s for up to 90 s per run until `status.video_status = ready`; otherwise the row stays PROCESSING and resumes in the next run |
| `GET /{video_id}/thumbnails` | preferred thumbnail, used when *Video Thumbnail URL* is blank |

## 6. Creative: `POST /act_{id}/adcreatives`

```json
{
  "name": "<Ad Name> — creative",
  "object_story_spec": {
    "page_id": "<Page ID>",
    "instagram_user_id": "<optional IG account ID>",
    "link_data": {
      "link": "<Landing Page URL>", "message": "<Primary Text>", "name": "<Headline>",
      "description": "<Description>", "image_hash": "<hash>",
      "call_to_action": { "type": "SHOP_NOW", "value": { "link": "<Landing Page URL>" } }
    }
  }
}
```

Video ads use `video_data` instead of `link_data`:

```json
{ "video_id", "message", "title", "link_description", "image_url" | "image_hash", "call_to_action" }
```

## 7. Ad: `POST /act_{id}/ads`

```json
{ "name": "<Ad Name>", "adset_id": "<id>", "creative": { "creative_id": "<id>" }, "status": "PAUSED" }
```

## 8. Reconciliation and verification

| Call | When |
|---|---|
| `GET /act_{id}/campaigns`, `GET /{campaign_id}/adsets`, `GET /{adset_id}/ads` with `fields=id,name,created_time,effective_status` and `filtering=[{"field":"name","operator":"CONTAIN","value":…}]` | after an uncertain create, or when a run finds a pending marker. Exact name + `created_time` ≥ attempt − 5 min. If the filter is not accepted, the script lists the objects and filters locally |
| `POST /` with `batch=[{"method":"GET","relative_url":"<id>?fields=id,name,status,effective_status"}, …]` | preflight (are existing parents deleted or archived?) and post-launch verification. Up to 50 per batch. Used instead of the legacy multi-ID `?ids=` lookup |

## 8b. Updating launched objects

| Call | Use |
|---|---|
| `POST /` batch of `GET <id>?fields=…` | read the live campaign (`objective,daily_budget,lifetime_budget,bid_strategy,special_ad_categories,…`), ad set (`targeting,start_time,end_time,optimization_goal,billing_event,promoted_object,…`), ad (`creative{id}`) and creative (`object_story_spec`) before the confirmation |
| `POST /{campaign-id}` / `POST /{adset-id}` | only the changed fields, e.g. `daily_budget=50000`, `name`, `status`, `end_time`, a full `targeting` object. The response is `{"success": true}` |
| `POST /act_{id}/adcreatives`, then `POST /{ad-id}` with `creative={"creative_id":"…"}` | changed ad content: creatives are immutable, so a new one is created and attached to the existing ad |

Not sent, because Meta rejects them after creation: `objective`, `special_ad_categories`, switching between daily, lifetime, campaign and ad set budgets, `optimization_goal`, `billing_event`, `promoted_object`.

## 9. Error handling

| Meta code | Class | Retried? |
|---|---|---|
| 4, 17, 32, 613, 80000–80014 | rate limit | yes, with longer back-off (max 3 retries) |
| 1, 2, 341, 5xx with Graph body | transient | yes |
| network failure / 5xx without body / missing `id` on a **create** | **uncertain** | **no**: reconcile by name; otherwise NEEDS REVIEW |
| 102, 190 | auth (token expired or invalid) | no |
| 10, 200–299 | permission | no |
| 100 (+ subcodes) | invalid parameter (`error_user_msg` is shown) | no |
| 368 | policy block | no |
| 2635 | deprecated API version | no |
| subcode 1885183 | app in development mode | no |

Every failure is written with its code, subcode, message, the redacted raw response and a suggested fix (`MetaErrors.classify`).
