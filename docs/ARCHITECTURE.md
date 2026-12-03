# Architecture

## Layers

```mermaid
flowchart TB
  subgraph UI["Google Sheets UI"]
    M[Menu.gs<br/>onOpen menu] --> C[Code.gs<br/>handlers + Launcher]
    D[ConfigDialog.html] --> CR[Credentials.gs]
    E[onEdit trigger] --> C
    T[time trigger<br/>continueLaunch] --> C
  end
  subgraph Core["Business logic (pure, unit-tested)"]
    RM[RowModel.gs] --> V[Validation.gs]
    TG[Targeting.gs]
    P[PayloadBuilder.gs]
    LE[BatchProcessor.gs<br/>LaunchEngine]
    ME[MetaErrors.gs]
  end
  subgraph IO["Adapters"]
    SM[SheetManager.gs]
    EL[ErrorLogger.gs]
    DB[Dashboard.gs]
    SS[StateStore.gs<br/>PropertiesService]
    RG[Registry.gs<br/>_Registry sheet]
    API[MetaApi.gs<br/>UrlFetchApp]
  end
  C --> SM & V & LE & EL & DB
  LE --> P & TG & API & SS & RG
  API --> GRAPH[(Meta Graph API v27.0)]
```

- **The core does not touch Apps Script services.** `LaunchEngine.run()` receives its dependencies (`api`, `sheet`, `state`, `registry`, `logger`, `clock`) as arguments. In production these are the real adapters; in tests they are in-memory doubles.
- **Columns are found by header text** (`SheetManager.headerMap`), never by letter, so moving or inserting columns does not break the script.
- **`Config.gs` is the single schema.** It drives the template, the validation, the CSV/.xlsx generator and the tests.

## Launch sequence

```mermaid
sequenceDiagram
  actor U as User
  participant L as Launcher (Code.gs)
  participant V as Validator
  participant E as LaunchEngine
  participant S as Sheet / Registry / State
  participant G as Graph API
  U->>L: Launch All Ready
  L->>L: LockService.tryLock
  L->>V: validate all rows (group-aware)
  V-->>L: errors per row → invalid rows = ERROR
  L->>G: GET act_{id} (must be ACTIVE)
  L->>U: confirm counts (+ 2nd confirm if ACTIVE)
  L->>E: run(target rows)
  E->>G: preflight: batch GET existing parents, GET pages
  loop each campaign
    E->>S: existing ID? registry? pending marker?
    E->>S: set pending marker
    E->>G: POST campaigns
    E->>S: write ID to all campaign rows, registry, clear marker
    loop each ad set
      E->>G: search interests / locations
      E->>G: POST adsets
      E->>S: write ID to all ad set rows
      loop each ad row
        E->>G: adimages | advideos (+ poll status)
        E->>G: POST adcreatives
        E->>G: POST ads
        E->>S: write IDs, status LAUNCHED
      end
    end
  end
  E->>G: batch GET effective_status (verify)
  E-->>L: result (created / reused / errors / review / pending)
  L->>S: Error Log, Targeting Lookup, Execution Log, Dashboard
  L->>L: schedule resume if rows pending
```

## Row status lifecycle

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> READY: Validate (no errors)
  DRAFT --> ERROR: Validate (errors)
  READY --> DRAFT: cell edited
  ERROR --> DRAFT: cell edited / Reset Failed Rows
  READY --> PROCESSING: Launch
  PROCESSING --> LAUNCHED: ad created
  PROCESSING --> ERROR: Meta rejected
  PROCESSING --> NEEDS_REVIEW: outcome unknown, not reconcilable
  PROCESSING --> PROCESSING: time limit / video processing → auto-resume
  NEEDS_REVIEW --> DRAFT: Reset Failed Rows (after checking Ads Manager)
  LAUNCHED --> UPDATE_PENDING: launched row edited
  UPDATE_PENDING --> LAUNCHED: Launch (changes applied with POST /{id})
  UPDATE_PENDING --> ERROR: change not allowed by Meta / rejected
  LAUNCHED --> [*]
```

## Idempotency design

There are four layers, and each one alone prevents the common duplicate cases:

1. **IDs in the sheet.** Campaign and ad set IDs are written to **every** row of the group, so a sibling row added later reuses them. An entity with an ID is never created again.
2. **Registry.** A hidden `_Registry` sheet records `entity key → Meta ID` for every object created:

   | Key | Object |
   |---|---|
   | `C\|campaign` | campaign |
   | `A\|campaign › ad set` | ad set |
   | `R\|request` | creative |
   | `V\|request` | video |
   | `D\|request` | ad |

   If someone clears an ID cell, the next launch restores the ID instead of duplicating the object.
3. **Pending markers.** Before each create, `{kind, name, startedAt, runId}` is stored in Document Properties and cleared once the ID is saved. A marker that survives means the previous run died or the HTTP result was unknown. The next run then looks the object up by exact name and `created_time` before doing anything:

   | Lookup result | Action |
   |---|---|
   | exactly one match | adopted |
   | several matches | **NEEDS REVIEW** |
   | no match, marker < 2 min old | **NEEDS REVIEW** (Meta may not list the object yet) |
   | no match, marker older | the earlier attempt provably did not create anything, so the object is created |

4. **Concurrency.** `LockService.getDocumentLock()` serialises validation and launches across all users and triggers.

`MetaApi` retries **create** calls only when Meta returned an explicit transient error (the request was rejected, so nothing was created). Network failures, 5xx responses without a Graph error body, and success responses without an `id` are *uncertain* and go through reconciliation instead.

Creatives and image uploads are safe to repeat: an orphan creative is invisible and image hashes are content-addressed. Videos are flagged for review rather than re-uploaded.

## Updating launched objects (`Sync.gs`)

`SyncEngine.plan()` runs before the confirmation dialog. It is read-only: one batch GET each for the campaigns, ad sets, ads and their creatives, plus targeting search for ad sets. It compares Meta's live values with the payloads the sheet would produce today:

- scalar fields (name, status, budgets in minor units, bid amount, start / end time);
- targeting as an order-insensitive fingerprint, so the extra fields Meta adds (city names, `location_types`, `genders:[1,2]`) are not reported as changes;
- the creative's `object_story_spec`.

`LaunchEngine.run()` applies the plan in the usual dependency order with `MetaApi.updateObject()` (`POST /{id}`, only the changed fields). Updates set values, so an unknown outcome is safe to retry. A changed creative is created under a registry key that includes a hash of its payload (`R|request|hash`), so a retry reuses it, and the ad is then switched with `creative={creative_id}`. Changes Meta refuses after creation are reported per object, and that object's rows fail without any request being sent.

## Resumable execution

- `StateStore.clock()` gives each run a **4.5-minute budget**. No create starts with less than 25 s left, and video polling stops early.
- Unfinished rows stay **PROCESSING**. Their Launch Request IDs are saved as `RESUME_QUEUE` and a one-off time trigger (`continueLaunch`) is created to run about 60 s later.
- The resumed run re-reads the sheet, re-validates, and continues. IDs already written are reused, so no work is repeated.
- At most 10 automatic resumes run, and **Cancel Scheduled Resume** stops them.

## Partial failures

Errors are isolated to the branch where they happen:

| Failure | Effect |
|---|---|
| Campaign | its rows become ERROR; other campaigns continue |
| Ad set | only its ads become ERROR |
| Ad | only that row becomes ERROR, with its media hash and creative ID kept |

Re-launching a failed row reuses every parent and the creative, and creates only what is missing.

## Data stored where

| Data | Location | Scope |
|---|---|---|
| Access token, app secret | `UserProperties` | each Google user, private |
| Ad account, API version, default Page/IG/Pixel, strict matching | `DocumentProperties` | spreadsheet |
| Pending markers, resume queue | `DocumentProperties` | spreadsheet |
| Meta IDs, statuses, errors | Campaigns sheet | spreadsheet |
| Created-object registry | `_Registry` (hidden sheet) | spreadsheet |
| Error / run / targeting history | Error Log, Execution Log, Targeting Lookup sheets | spreadsheet |
