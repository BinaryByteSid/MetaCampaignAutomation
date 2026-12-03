/**
 * Config.gs
 * ---------------------------------------------------------------------------
 * Single source of truth for:
 *   - Meta Graph / Marketing API version and hosts
 *   - Spreadsheet structure (sheet names, column schema, dropdown values)
 *   - Enum mappings between spreadsheet labels and Meta API values
 *   - Execution limits (time budget, retries, polling)
 *
 * This file must stay free of Apps Script service calls at load time so it can
 * also be loaded by the local Node.js test harness (tests/harness.js).
 */

/* eslint-disable no-unused-vars */

const APP = Object.freeze({
  NAME: 'Meta Campaign Automation',
  MENU_TITLE: '🚀 Meta Campaign Automation',
  VERSION: '1.0.0'
});

/**
 * Meta API settings. The version can be overridden at runtime through the
 * "Configure API Credentials" dialog (stored as META_API_VERSION in Document
 * Properties). v27.0 was the newest Marketing API version when this was
 * written (released 4 Nov 2026). Check
 * https://developers.facebook.com/docs/marketing-api/overview/versioning
 * before changing it.
 */
const META = Object.freeze({
  DEFAULT_API_VERSION: 'v27.0',
  GRAPH_HOST: 'https://graph.facebook.com',
  GRAPH_VIDEO_HOST: 'https://graph-video.facebook.com',
  /** Object-story-spec field used for the Instagram identity (replaced instagram_actor_id in v22.0). */
  INSTAGRAM_IDENTITY_FIELD: 'instagram_user_id',
  /** Permissions checked by "Test Meta API Connection". */
  REQUIRED_PERMISSIONS: ['ads_management'],
  RECOMMENDED_PERMISSIONS: ['ads_read', 'business_management', 'pages_show_list', 'pages_read_engagement', 'pages_manage_ads']
});

/** Execution limits. Apps Script hard-stops a run at 6 minutes (consumer accounts). */
const LIMITS = Object.freeze({
  TIME_BUDGET_MS: 4.5 * 60 * 1000,      // stop scheduling new work after 4.5 min
  MIN_TIME_FOR_CREATE_MS: 25 * 1000,    // never start a create call with less than this left
  MAX_RETRIES: 3,                       // transient retries for a single request
  RETRY_BASE_DELAY_MS: 2000,            // exponential back-off base
  RECONCILE_WAIT_MS: 3000,              // wait before looking up an uncertain create
  RECONCILE_SAFE_AGE_MS: 2 * 60 * 1000, // pending marker older than this with no match => safe to retry
  VIDEO_POLL_INTERVAL_MS: 5000,
  VIDEO_POLL_MAX_MS: 90 * 1000,         // per video, per run; resumes in a later run if not ready
  MAX_RESUME_RUNS: 10,                  // automatic continuation triggers per launch
  RESUME_DELAY_MS: 60 * 1000,
  IMAGE_MAX_BYTES: 30 * 1024 * 1024,
  LOCK_WAIT_MS: 5000
});

const SHEETS = Object.freeze({
  CAMPAIGNS: 'Campaigns',
  ERROR_LOG: 'Error Log',
  EXECUTION_LOG: 'Execution Log',
  DASHBOARD: 'Dashboard',
  INSTRUCTIONS: 'Instructions',
  TARGETING: 'Targeting Lookup',
  INTEREST_GROUPS: 'Interest Groups',
  REGISTRY: '_Registry'
});

/** Row status values (column "Status"). */
const STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  READY: 'READY TO LAUNCH',
  PROCESSING: 'PROCESSING',
  LAUNCHED: 'LAUNCHED',
  UPDATE_PENDING: 'UPDATE PENDING',
  ERROR: 'ERROR',
  NEEDS_REVIEW: 'NEEDS REVIEW'
});

const STATUS_COLORS = Object.freeze({
  'DRAFT': { bg: '#e0e0e0', fg: '#424242' },
  'READY TO LAUNCH': { bg: '#cfe2ff', fg: '#0b3d91' },
  'PROCESSING': { bg: '#fff3c4', fg: '#7a5b00' },
  'LAUNCHED': { bg: '#c8e6c9', fg: '#1b5e20' },
  'UPDATE PENDING': { bg: '#e1d5f5', fg: '#4a148c' },
  'ERROR': { bg: '#f8d0d0', fg: '#8b0000' },
  'NEEDS REVIEW': { bg: '#ffe0b2', fg: '#8a4b00' }
});

/* ------------------------------------------------------------------------ */
/* Enumerations (values are the exact strings Meta's API expects)          */
/* ------------------------------------------------------------------------ */

const ENUMS = Object.freeze({
  OBJECTIVES: ['OUTCOME_SALES', 'OUTCOME_TRAFFIC', 'OUTCOME_AWARENESS', 'OUTCOME_ENGAGEMENT', 'OUTCOME_LEADS', 'OUTCOME_APP_PROMOTION'],
  SPECIAL_AD_CATEGORIES: ['NONE', 'FINANCIAL_PRODUCTS_SERVICES', 'EMPLOYMENT', 'HOUSING', 'ISSUES_ELECTIONS_POLITICS'],
  BUYING_TYPES: ['AUCTION'],
  OBJECT_STATUSES: ['PAUSED', 'ACTIVE'],
  CAMPAIGN_BUDGET_TYPES: ['NONE', 'DAILY', 'LIFETIME'],
  ADSET_BUDGET_TYPES: ['DAILY', 'LIFETIME'],
  BID_STRATEGIES: ['LOWEST_COST_WITHOUT_CAP', 'COST_CAP', 'LOWEST_COST_WITH_BID_CAP'],
  OPTIMIZATION_GOALS: ['LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'OFFSITE_CONVERSIONS', 'VALUE', 'REACH', 'IMPRESSIONS', 'AD_RECALL_LIFT', 'THRUPLAY', 'POST_ENGAGEMENT'],
  BILLING_EVENTS: ['IMPRESSIONS', 'LINK_CLICKS', 'THRUPLAY'],
  CONVERSION_EVENTS: ['PURCHASE', 'ADD_TO_CART', 'INITIATED_CHECKOUT', 'ADD_PAYMENT_INFO', 'LEAD', 'COMPLETE_REGISTRATION', 'CONTENT_VIEW', 'SEARCH', 'SUBSCRIBE', 'START_TRIAL', 'CONTACT'],
  GENDERS: ['ALL', 'MALE', 'FEMALE'],
  ADVANTAGE_AUDIENCE: ['OFF', 'ON'],
  CREATIVE_TYPES: ['IMAGE', 'VIDEO'],
  CTA_TYPES: ['SHOP_NOW', 'LEARN_MORE', 'SIGN_UP', 'CONTACT_US', 'DOWNLOAD', 'GET_OFFER', 'BOOK_NOW', 'ORDER_NOW', 'SUBSCRIBE', 'APPLY_NOW'],
  ROW_STATUSES: [STATUS.DRAFT, STATUS.READY, STATUS.PROCESSING, STATUS.LAUNCHED, STATUS.UPDATE_PENDING, STATUS.ERROR, STATUS.NEEDS_REVIEW]
});

/** Gender label -> Meta targeting "genders" array (omit for ALL). */
const GENDER_MAP = Object.freeze({ ALL: null, MALE: [1], FEMALE: [2] });

/**
 * Local pre-check of objective -> optimization goals. Meta's API remains the
 * final authority; this only catches obvious mistakes before any request.
 */
const OBJECTIVE_RULES = Object.freeze({
  OUTCOME_AWARENESS: { goals: ['REACH', 'IMPRESSIONS', 'AD_RECALL_LIFT', 'THRUPLAY'], destination: null },
  OUTCOME_TRAFFIC: { goals: ['LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'REACH', 'IMPRESSIONS'], destination: 'WEBSITE' },
  OUTCOME_ENGAGEMENT: { goals: ['POST_ENGAGEMENT', 'THRUPLAY', 'IMPRESSIONS', 'REACH'], destination: null },
  OUTCOME_LEADS: { goals: ['OFFSITE_CONVERSIONS', 'LANDING_PAGE_VIEWS', 'LINK_CLICKS'], destination: 'WEBSITE' },
  OUTCOME_SALES: { goals: ['OFFSITE_CONVERSIONS', 'VALUE', 'LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'IMPRESSIONS', 'REACH'], destination: 'WEBSITE' },
  OUTCOME_APP_PROMOTION: { goals: [], destination: null, unsupported: 'App promotion campaigns need an app ID and store URL (promoted_object.application_id / object_store_url), which this template does not collect. Use the Meta Ads Manager for app installs.' }
});

/** Engagement destination per optimization goal (ODAX engagement campaigns). */
const ENGAGEMENT_DESTINATIONS = Object.freeze({ POST_ENGAGEMENT: 'ON_POST', THRUPLAY: 'ON_VIDEO' });

/** Billing event -> optimization goals it may be combined with. */
const BILLING_RULES = Object.freeze({
  IMPRESSIONS: null,               // null = any goal
  LINK_CLICKS: ['LINK_CLICKS'],
  THRUPLAY: ['THRUPLAY']
});

/** Goals that need a pixel + conversion event in promoted_object. */
const PIXEL_GOALS = Object.freeze(['OFFSITE_CONVERSIONS', 'VALUE']);

/** Bid strategies that need an ad-set bid_amount. */
const BID_AMOUNT_STRATEGIES = Object.freeze(['COST_CAP', 'LOWEST_COST_WITH_BID_CAP']);

/**
 * Placement tokens accepted in the "Placements" column, mapped to Meta's
 * targeting spec. "AUTOMATIC" means Advantage+ placements (no placement keys).
 */
const PLACEMENT_MAP = Object.freeze({
  facebook_feed: { platform: 'facebook', key: 'facebook_positions', value: 'feed' },
  facebook_stories: { platform: 'facebook', key: 'facebook_positions', value: 'story' },
  facebook_reels: { platform: 'facebook', key: 'facebook_positions', value: 'facebook_reels' },
  facebook_marketplace: { platform: 'facebook', key: 'facebook_positions', value: 'marketplace' },
  facebook_video_feeds: { platform: 'facebook', key: 'facebook_positions', value: 'video_feeds' },
  facebook_right_column: { platform: 'facebook', key: 'facebook_positions', value: 'right_hand_column' },
  facebook_search: { platform: 'facebook', key: 'facebook_positions', value: 'search' },
  instagram_feed: { platform: 'instagram', key: 'instagram_positions', value: 'stream' },
  instagram_stories: { platform: 'instagram', key: 'instagram_positions', value: 'story' },
  instagram_reels: { platform: 'instagram', key: 'instagram_positions', value: 'reels' },
  instagram_explore: { platform: 'instagram', key: 'instagram_positions', value: 'explore' },
  audience_network: { platform: 'audience_network', key: 'audience_network_positions', value: 'classic' },
  messenger_stories: { platform: 'messenger', key: 'messenger_positions', value: 'story' }
});

/**
 * Currency offsets: Meta budgets are sent in the currency's minor unit.
 * Most currencies use 100 (₹10.00 -> 1000). These use 1.
 * Source: https://developers.facebook.com/docs/marketing-api/currencies
 */
const ZERO_DECIMAL_CURRENCIES = Object.freeze(['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND']);

/** Meta account_status codes -> label (ad account). */
const ACCOUNT_STATUS = Object.freeze({
  1: 'ACTIVE', 2: 'DISABLED', 3: 'UNSETTLED', 7: 'PENDING_RISK_REVIEW', 8: 'PENDING_SETTLEMENT',
  9: 'IN_GRACE_PERIOD', 100: 'PENDING_CLOSURE', 101: 'CLOSED', 201: 'ANY_ACTIVE', 202: 'ANY_CLOSED'
});

/* ------------------------------------------------------------------------ */
/* Column schema for the "Campaigns" sheet                                  */
/* ------------------------------------------------------------------------ */
/*
 * level:    campaign | adset | ad | system
 * type:     text | number | date | id
 * options:  dropdown values (data validation)
 * def:      default applied when the cell is blank
 * width:    column width in pixels
 */
const COLUMNS = Object.freeze([
  // ---- Campaign level -----------------------------------------------------
  { key: 'campaign_name', header: 'Campaign Name', level: 'campaign', type: 'text', width: 220,
    note: 'Required. Rows with the same Campaign Name are grouped into ONE Meta campaign.' },
  { key: 'objective', header: 'Campaign Objective', level: 'campaign', type: 'text', options: ENUMS.OBJECTIVES, width: 190,
    note: 'Required. Meta outcome-based (ODAX) objective.' },
  { key: 'special_ad_categories', header: 'Special Ad Category', level: 'campaign', type: 'text', options: ENUMS.SPECIAL_AD_CATEGORIES, def: 'NONE', width: 170,
    note: 'NONE for normal ads. Credit / employment / housing / political ads must declare a category (Meta policy).' },
  { key: 'special_ad_country', header: 'Special Ad Country', level: 'campaign', type: 'text', width: 140,
    note: 'Only when a Special Ad Category is set: comma-separated 2-letter country codes, e.g. IN' },
  { key: 'buying_type', header: 'Buying Type', level: 'campaign', type: 'text', options: ENUMS.BUYING_TYPES, def: 'AUCTION', width: 110,
    note: 'AUCTION (Reach & Frequency reservations are not supported by this template).' },
  { key: 'campaign_status', header: 'Campaign Status', level: 'campaign', type: 'text', options: ENUMS.OBJECT_STATUSES, def: 'PAUSED', width: 130,
    note: 'Status the campaign is CREATED with. Default PAUSED (no spend). ACTIVE needs an extra confirmation at launch.' },
  { key: 'campaign_budget_type', header: 'Campaign Budget Type', level: 'campaign', type: 'text', options: ENUMS.CAMPAIGN_BUDGET_TYPES, def: 'NONE', width: 170,
    note: 'NONE = budgets are set on each ad set (columns "Ad Set Daily/Lifetime Budget").\nDAILY / LIFETIME = Advantage campaign budget (CBO): fill the campaign budget and leave ad set budgets blank.' },
  { key: 'campaign_daily_budget', header: 'Campaign Daily Budget', level: 'campaign', type: 'number', width: 160,
    note: 'In the ad account currency, major units (e.g. 1000 = ₹1,000). Only when Campaign Budget Type = DAILY.' },
  { key: 'campaign_lifetime_budget', header: 'Campaign Lifetime Budget', level: 'campaign', type: 'number', width: 180,
    note: 'Major units. Only when Campaign Budget Type = LIFETIME (ad sets then need an End Date).' },
  { key: 'bid_strategy', header: 'Bid Strategy', level: 'campaign', type: 'text', options: ENUMS.BID_STRATEGIES, def: 'LOWEST_COST_WITHOUT_CAP', width: 210,
    note: 'Applied to the campaign when it has a campaign budget, otherwise to each ad set.\nCOST_CAP / LOWEST_COST_WITH_BID_CAP need "Bid Amount".' },

  // ---- Ad set level -------------------------------------------------------
  { key: 'adset_name', header: 'Ad Set Name', level: 'adset', type: 'text', width: 200,
    note: 'Required. Rows with the same Campaign Name + Ad Set Name are grouped into ONE ad set.' },
  { key: 'adset_status', header: 'Ad Set Status', level: 'adset', type: 'text', options: ENUMS.OBJECT_STATUSES, def: 'PAUSED', width: 120 },
  { key: 'adset_budget_type', header: 'Ad Set Budget Type', level: 'adset', type: 'text', options: ENUMS.ADSET_BUDGET_TYPES, width: 150,
    note: 'Required when Campaign Budget Type = NONE. Leave blank when the campaign has its own budget.' },
  { key: 'adset_daily_budget', header: 'Ad Set Daily Budget', level: 'adset', type: 'number', width: 150,
    note: 'Major units of the ad account currency (e.g. 500 = ₹500). Meta enforces a per-currency minimum.' },
  { key: 'adset_lifetime_budget', header: 'Ad Set Lifetime Budget', level: 'adset', type: 'number', width: 170,
    note: 'Major units. Requires an End Date.' },
  { key: 'bid_amount', header: 'Bid Amount', level: 'adset', type: 'number', width: 110,
    note: 'Major units. Required only for COST_CAP and LOWEST_COST_WITH_BID_CAP.' },
  { key: 'optimization_goal', header: 'Optimization Goal', level: 'adset', type: 'text', options: ENUMS.OPTIMIZATION_GOALS, width: 180,
    note: 'Must suit the objective, e.g. TRAFFIC → LINK_CLICKS / LANDING_PAGE_VIEWS; SALES → OFFSITE_CONVERSIONS (needs Pixel ID); AWARENESS → REACH.' },
  { key: 'billing_event', header: 'Billing Event', level: 'adset', type: 'text', options: ENUMS.BILLING_EVENTS, def: 'IMPRESSIONS', width: 130,
    note: 'IMPRESSIONS works with every goal. LINK_CLICKS only with LINK_CLICKS; THRUPLAY only with THRUPLAY.' },
  { key: 'pixel_id', header: 'Pixel ID', level: 'adset', type: 'id', width: 150,
    note: 'Meta Pixel / dataset ID. Required for OFFSITE_CONVERSIONS and VALUE goals. Falls back to the default Pixel ID from "Configure API Credentials".' },
  { key: 'conversion_event', header: 'Conversion Event', level: 'adset', type: 'text', options: ENUMS.CONVERSION_EVENTS, width: 160,
    note: 'Pixel event to optimise for (e.g. PURCHASE). Required with a Pixel ID.' },
  { key: 'start_date', header: 'Start Date', level: 'adset', type: 'date', width: 140,
    note: 'Date or date-time (spreadsheet time zone). Must be in the future.' },
  { key: 'end_date', header: 'End Date', level: 'adset', type: 'date', width: 140,
    note: 'Optional for daily budgets, required for lifetime budgets. A date without time means end of that day.' },
  { key: 'age_min', header: 'Age Min', level: 'adset', type: 'number', def: 18, width: 80, note: '13–65 (18+ for special ad categories).' },
  { key: 'age_max', header: 'Age Max', level: 'adset', type: 'number', def: 65, width: 80, note: '13–65. 65 means 65+.' },
  { key: 'gender', header: 'Gender', level: 'adset', type: 'text', options: ENUMS.GENDERS, def: 'ALL', width: 90 },
  { key: 'locations', header: 'Locations', level: 'adset', type: 'text', width: 220,
    note: 'Separate entries with ";"\n• IN  (2-letter country code)\n• city:Mumbai, IN\n• region:Maharashtra, IN\n• city:New Delhi, IN (also matches Meta areas such as New Delhi)\n• neighborhood:Bandra, IN\n• city_key:2295424  /  region_key:1734  /  medium_geo_area_key:2727942 (Meta keys)\nNames are resolved with Meta\'s targeting search. Use menu → Look Up Targeting to preview.' },
  { key: 'interests', header: 'Interests', level: 'adset', type: 'text', width: 220,
    note: 'Optional. Pick an interest group from the dropdown: groups and their interests are defined on the "Interest Groups" sheet. You can also type interest names or Meta interest IDs (e.g. 6003107902433), or several group names, separated by ";". Names are resolved with Meta\'s interest search (exact match preferred). Preview with menu → Look Up Targeting.' },
  { key: 'placements', header: 'Placements', level: 'adset', type: 'text', def: 'AUTOMATIC', width: 220,
    note: 'AUTOMATIC (Advantage+ placements) or a comma list of: facebook_feed, facebook_stories, facebook_reels, facebook_marketplace, facebook_video_feeds, facebook_right_column, facebook_search, instagram_feed, instagram_stories, instagram_reels, instagram_explore, audience_network, messenger_stories' },
  { key: 'advantage_audience', header: 'Advantage+ Audience', level: 'adset', type: 'text', options: ENUMS.ADVANTAGE_AUDIENCE, def: 'OFF', width: 150,
    note: 'OFF = use the age/gender/interest targeting exactly. ON = let Meta expand beyond it (targeting_automation.advantage_audience = 1).' },

  // ---- Ad level -----------------------------------------------------------
  { key: 'ad_name', header: 'Ad Name', level: 'ad', type: 'text', width: 220, note: 'Required. One row = one ad.' },
  { key: 'ad_status', header: 'Ad Status', level: 'ad', type: 'text', options: ENUMS.OBJECT_STATUSES, def: 'PAUSED', width: 100 },
  { key: 'creative_type', header: 'Creative Type', level: 'ad', type: 'text', options: ENUMS.CREATIVE_TYPES, width: 120 },
  { key: 'image_url', header: 'Image URL', level: 'ad', type: 'text', width: 240,
    note: 'IMAGE ads: public https URL of a JPG/PNG. It is downloaded and uploaded to the ad account (adimages).' },
  { key: 'video_url', header: 'Video URL', level: 'ad', type: 'text', width: 240,
    note: 'VIDEO ads: public https URL of an MP4/MOV. Meta downloads it (advideos, file_url) and processes it before the ad is created.' },
  { key: 'video_thumbnail_url', header: 'Video Thumbnail URL', level: 'ad', type: 'text', width: 200,
    note: 'Optional for VIDEO ads. If blank, Meta\'s preferred auto-generated thumbnail is used.' },
  { key: 'primary_text', header: 'Primary Text', level: 'ad', type: 'text', width: 300, note: 'Required. Main ad copy.' },
  { key: 'headline', header: 'Headline', level: 'ad', type: 'text', width: 220, note: 'Required (max ~255 chars; ~40 shows fully).' },
  { key: 'description', header: 'Description', level: 'ad', type: 'text', width: 220, note: 'Optional link description.' },
  { key: 'cta_type', header: 'CTA Type', level: 'ad', type: 'text', options: ENUMS.CTA_TYPES, def: 'LEARN_MORE', width: 120 },
  { key: 'landing_page_url', header: 'Landing Page URL', level: 'ad', type: 'text', width: 240, note: 'Required. Full http(s) URL.' },
  { key: 'page_id', header: 'Page ID', level: 'ad', type: 'id', width: 150,
    note: 'Facebook Page the ad runs as. Falls back to the default Page ID in "Configure API Credentials".' },
  { key: 'instagram_account_id', header: 'Instagram Account ID', level: 'ad', type: 'id', width: 170,
    note: 'Optional Instagram account ID (sent as instagram_user_id, which replaced instagram_actor_id). Blank = Page-backed Instagram identity / default from configuration.' },

  // ---- System columns (written by the script) -----------------------------
  { key: 'campaign_id', header: 'Campaign ID', level: 'system', type: 'id', width: 160, note: 'Written by the script after Meta returns the campaign ID. Do not edit.' },
  { key: 'adset_id', header: 'Ad Set ID', level: 'system', type: 'id', width: 160, note: 'Written by the script.' },
  { key: 'media_id', header: 'Image Hash / Video ID', level: 'system', type: 'id', width: 200, note: 'Image hash or video ID returned by Meta. Cleared automatically when you change the Image URL, Video URL or Creative Type of a launched row, so the new file is uploaded on the next launch.' },
  { key: 'creative_id', header: 'Creative ID', level: 'system', type: 'id', width: 160, note: 'Written by the script.' },
  { key: 'ad_id', header: 'Ad ID', level: 'system', type: 'id', width: 160, note: 'Written by the script.' },
  { key: 'row_status', header: 'Status', level: 'system', type: 'text', options: ENUMS.ROW_STATUSES, def: STATUS.DRAFT, width: 140,
    note: 'DRAFT → (Validate) → READY TO LAUNCH → (Launch) → PROCESSING → LAUNCHED. ERROR = see Error Log column. NEEDS REVIEW = outcome of a create call is uncertain; check Ads Manager. UPDATE PENDING = a launched row was edited; Launch again to apply the changes to Meta.' },
  { key: 'error_log', header: 'Error Log', level: 'system', type: 'text', width: 320, note: 'Latest validation / API error for this row. Full history in the "Error Log" sheet.' },
  { key: 'meta_verification', header: 'Meta Verification', level: 'system', type: 'text', width: 300,
    note: 'Read back from Meta after launch: effective_status of campaign / ad set / ad. Creation ≠ delivery: PAUSED or IN_PROCESS objects are not spending.' },
  { key: 'last_updated', header: 'Last Updated', level: 'system', type: 'text', width: 160 },
  { key: 'request_id', header: 'Launch Request ID', level: 'system', type: 'id', width: 290,
    note: 'Stable unique ID for this row (idempotency key). Assigned automatically. Do not copy between rows.' }
]);

/** Fields whose values define the campaign / ad set; must be identical across grouped rows. */
const CAMPAIGN_FIELDS = Object.freeze(COLUMNS.filter(c => c.level === 'campaign').map(c => c.key));
const ADSET_FIELDS = Object.freeze(COLUMNS.filter(c => c.level === 'adset').map(c => c.key));
const INPUT_FIELDS = Object.freeze(COLUMNS.filter(c => c.level !== 'system').map(c => c.key));

const ERROR_LOG_HEADERS = Object.freeze([
  'Timestamp', 'Run ID', 'Request ID', 'Row', 'Campaign Name', 'Ad Set Name', 'Ad Name',
  'Operation', 'Error Code', 'Error Message', 'API Response', 'Suggested Resolution'
]);

const EXECUTION_LOG_HEADERS = Object.freeze([
  'Timestamp', 'Run ID', 'Action', 'Triggered By', 'Rows Targeted', 'Campaigns Created', 'Ad Sets Created',
  'Ads Created', 'Reused Objects', 'Errors', 'Needs Review', 'Result', 'Duration (s)', 'API Version', 'Ad Account'
]);

const TARGETING_HEADERS = Object.freeze([
  'Looked Up At', 'Row', 'Ad Set', 'Type', 'Input', 'Resolved ID / Key', 'Resolved Name', 'Match', 'Audience Size (lower)', 'Alternatives'
]);

const REGISTRY_HEADERS = Object.freeze(['Entity Key', 'Type', 'Meta ID', 'Name', 'Parent ID', 'Created At', 'Run ID']);

/** "Interest Groups" sheet: an umbrella name shown in the Interests dropdown, and the interests it stands for. */
const INTEREST_GROUP_HEADERS = Object.freeze(['Interest Group (shown in the Interests dropdown)', 'Interests (separate with commas)', 'Notes']);

/** Example groups added to an empty "Interest Groups" sheet (same interests as the sample rows). */
const INTEREST_GROUP_EXAMPLES = Object.freeze([
  ['Health & Wellness', 'Health and wellness', 'SAMPLE – broad health audience'],
  ['Fitness & Yoga', 'Physical fitness, Yoga', 'SAMPLE – fitness audience'],
  ['Nutrition Seekers', 'Nutrition', 'SAMPLE – diet and nutrition audience']
]);

/** Property keys. Secrets live in UserProperties, shared settings in DocumentProperties. */
const PROP = Object.freeze({
  TOKEN: 'META_ACCESS_TOKEN',          // UserProperties
  APP_SECRET: 'META_APP_SECRET',       // UserProperties (optional, enables appsecret_proof)
  AD_ACCOUNT: 'META_AD_ACCOUNT_ID',    // DocumentProperties
  APP_ID: 'META_APP_ID',               // DocumentProperties (informational)
  API_VERSION: 'META_API_VERSION',     // DocumentProperties
  DEFAULT_PAGE_ID: 'DEFAULT_PAGE_ID',
  DEFAULT_IG_ID: 'DEFAULT_INSTAGRAM_ACCOUNT_ID',
  DEFAULT_PIXEL_ID: 'DEFAULT_PIXEL_ID',
  STRICT_INTERESTS: 'STRICT_INTEREST_MATCH',
  RESUME_QUEUE: 'RESUME_QUEUE',
  PENDING_PREFIX: 'PENDING::'
});
