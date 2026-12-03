# Meta API setup: step by step

This is the full setup path from no Meta access to a first live launch. Allow about 20 minutes.
The README sections 9–14 summarise the same steps.

## Step 1: Business portfolio, ad account and Page

1. Open <https://business.facebook.com/> and create or select a **Business portfolio**.
2. Go to **Business Settings → Accounts → Ad accounts** and add or create an ad account.
   - Choose the currency (for example INR) and time zone carefully: **neither can be changed later**. Budgets in the sheet use this currency.
   - Under **Billing & payments**, add a payment method. Without one, Meta may refuse to create ads or mark the account as unsettled.
3. Go to **Business Settings → Accounts → Pages** and add the Facebook Page the ads will run as.
4. Optional:
   - **Instagram accounts:** connect the Instagram professional account.
   - **Events Manager:** create a Pixel (dataset) if you will use `OFFSITE_CONVERSIONS`.

## Step 2: Developer app

1. Go to <https://developers.facebook.com/apps> and click **Create app**.
2. Choose the use case for creating and managing ads with the Marketing API, or **Other → Business**. Connect the app to the Business portfolio from step 1.
3. **Add product → Marketing API** (if the use case did not add it already).
4. Open **App settings → Basic**:
   - set a *Privacy Policy URL*, *Category* and *App icon*;
   - copy the **App ID** and, if you want `appsecret_proof`, the **App Secret**.
5. Switch **App Mode** to **Live**.

   > Without Live mode, `POST /adcreatives` fails with error subcode **1885183** ("Ads creative post was created by an app that is in development mode").

## Step 3: System user and token (recommended)

1. Go to **Business Settings → Users → System users → Add**. Name it, for example, `sheets-automation`, with role **Admin**.
2. Select the system user and click **Assign assets**:

   | Asset | Permission |
   |---|---|
   | Ad account | Manage campaigns (full control) |
   | Page | Create ads (or full control) |
   | Pixel / dataset | Use / manage |

3. Click **Generate new token**:
   - choose the app from step 2;
   - set **Token expiration: Never**;
   - tick `ads_management`, `ads_read`, `business_management`, `pages_show_list`, `pages_read_engagement` and `pages_manage_ads` (plus `instagram_basic` if you use an Instagram account ID).
4. Copy the token **once** and paste it into the sheet's credentials dialog (step 5). Do not save it in files, chats or the spreadsheet.

### Alternative: a user token (for short tests)

1. Open the Graph API Explorer at <https://developers.facebook.com/tools/explorer>.
2. Select your app and add the permissions listed above. Click **Generate Access Token** and approve.
3. In the [Access Token Debugger](https://developers.facebook.com/tools/debug/accesstoken/), click **Extend Access Token** to get a long-lived token (about 60 days).
4. Your personal Facebook user must have an Advertiser or Admin role on the ad account and the Page.

## Step 4: Collect the IDs

| What | Where |
|---|---|
| Ad Account ID | Ads Manager URL `…?act=1234567890` or Business Settings → Ad accounts |
| Page ID | Page → About → Page transparency, or Business Settings → Pages |
| Instagram account ID (optional) | Business Settings → Instagram accounts, or `GET /{page-id}?fields=instagram_business_account` in Graph API Explorer |
| Pixel ID (optional) | Events Manager → Data sources |

## Step 5: Configure the spreadsheet

1. Open **🚀 Meta Campaign Automation → ⚙️ Configure API Credentials**.
2. Paste the token. Enter the ad account (`act_…`) and the default Page ID, plus the default Pixel ID if you have one. Keep API version `v27.0` unless Meta has deprecated it.
3. Click **Save**.
4. Run **🚀 → 🔌 Test Meta API Connection**. A healthy setup shows:
   - a valid token, with the user or system user name;
   - `ads_management` granted;
   - the ad account status **ACTIVE**, with its currency and time zone;
   - the default Page as accessible.

## Step 6: Smallest possible live test

1. Run **🧰 Template → Load Sample Data**.
2. If you have no Pixel, change the first campaign's rows to Objective `OUTCOME_TRAFFIC`, Optimization Goal `LINK_CLICKS`, and clear *Conversion Event*.
3. Run **✔️ Validate All Rows**, then **🚀 Launch Selected Rows** on a single row (for example the Delhi NCR row).
4. Check the ad account in Ads Manager: one campaign, one ad set and one ad, all **Paused**.

## Versioning

- `META_API_VERSION` defaults to `v27.0`, released on 4 Nov 2026.
- Meta retires Marketing API versions on a published schedule. If calls fail with error **#2635**, raise the version in the dialog after reading the changelog: <https://developers.facebook.com/docs/marketing-api/marketing-api-changelog>.
- Version-sensitive behaviour in this code:

  | Behaviour | Since | Code |
  |---|---|---|
  | `is_adset_budget_sharing_enabled` required when budgets are on ad sets | v24.0 | `PayloadBuilder.gs` |
  | `instagram_user_id` replaces `instagram_actor_id` | v22.0 | `META.INSTAGRAM_IDENTITY_FIELD` |
  | Multi-ID `?ids=` lookups restricted for new apps | 2026 | verification uses a batch request instead |
