/**
 * SampleData.gs
 * ---------------------------------------------------------------------------
 * Clearly-labelled SAMPLE rows for a fictional health & wellness D2C brand.
 * Nothing here has been launched; IDs are empty until you launch.
 *
 * Structure (demonstrates grouping):
 *   SAMPLE – Immunity Boost Campaign         (campaign budget, OUTCOME_SALES)
 *     └ Mumbai Health Audience               → 2 ads (image + video)
 *   SAMPLE – Daily Wellness Traffic          (ad set budgets, OUTCOME_TRAFFIC)
 *     ├ Bengaluru Fitness Enthusiasts        → 2 ads
 *     └ Delhi NCR Nutrition Seekers          → 1 ad
 *   SAMPLE – Validation Demo (incomplete)    → 1 row with deliberate errors
 *
 * => 2 launchable campaigns, 3 ad sets, 5 ads (+1 invalid row for the demo).
 * Image URLs are placeholder stock photos (picsum.photos), the video is the
 * public Big Buck Bunny clip, landing pages are example.com. Replace them
 * with your own assets before a real campaign.
 */

const SampleData = {
  /** Pure: sample rows keyed by column key. Dates are relative to baseDate. */
  rows(baseDate) {
    const base = baseDate || new Date();
    const day = (offset, h) => { const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset, h || 0, 0, 0); return d; };
    const start = day(1, 9);
    const end = day(31, 23);

    const c1 = {
      campaign_name: 'SAMPLE – Immunity Boost Campaign', objective: 'OUTCOME_SALES', special_ad_categories: 'NONE', buying_type: 'AUCTION',
      campaign_status: 'PAUSED', campaign_budget_type: 'DAILY', campaign_daily_budget: 1000, bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
      adset_name: 'Mumbai Health Audience', adset_status: 'PAUSED', optimization_goal: 'OFFSITE_CONVERSIONS', billing_event: 'IMPRESSIONS',
      conversion_event: 'PURCHASE', start_date: start, end_date: end, age_min: 22, age_max: 45, gender: 'ALL',
      locations: 'city:Mumbai, IN', interests: 'Health & Wellness', placements: 'AUTOMATIC', advantage_audience: 'OFF',
      cta_type: 'SHOP_NOW', landing_page_url: 'https://example.com/products', row_status: STATUS.DRAFT
    };
    const c2 = {
      campaign_name: 'SAMPLE – Daily Wellness Traffic', objective: 'OUTCOME_TRAFFIC', special_ad_categories: 'NONE', buying_type: 'AUCTION',
      campaign_status: 'PAUSED', campaign_budget_type: 'NONE', bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
      optimization_goal: 'LINK_CLICKS', billing_event: 'IMPRESSIONS', start_date: start, end_date: end,
      gender: 'ALL', advantage_audience: 'OFF', row_status: STATUS.DRAFT
    };
    const blr = Object.assign({}, c2, {
      adset_name: 'Bengaluru Fitness Enthusiasts', adset_status: 'PAUSED', adset_budget_type: 'DAILY', adset_daily_budget: 500,
      age_min: 21, age_max: 40, locations: 'city:Bengaluru, IN', interests: 'Fitness & Yoga',
      placements: 'facebook_feed, instagram_feed, instagram_stories'
    });
    const del = Object.assign({}, c2, {
      adset_name: 'Delhi NCR Nutrition Seekers', adset_status: 'PAUSED', adset_budget_type: 'DAILY', adset_daily_budget: 500,
      age_min: 25, age_max: 55, locations: 'city:New Delhi, IN; city:Gurgaon, IN', interests: 'Nutrition Seekers',
      placements: 'AUTOMATIC'
    });

    return [
      Object.assign({}, c1, {
        ad_name: 'Immunity Booster Image Ad', ad_status: 'PAUSED', creative_type: 'IMAGE',
        image_url: 'https://picsum.photos/id/292/1080/1080.jpg',
        primary_text: 'Support your daily wellness routine with our immunity essentials. [SAMPLE AD]',
        headline: 'Discover Your Wellness Range', description: 'Explore our health and wellness products.'
      }),
      Object.assign({}, c1, {
        ad_name: 'Immunity Booster Video Ad', ad_status: 'PAUSED', creative_type: 'VIDEO',
        video_url: 'https://www.w3schools.com/html/mov_bbb.mp4',
        primary_text: 'A healthier routine starts with small daily habits. [SAMPLE AD]',
        headline: 'Wellness, Every Day', description: 'Placeholder video — replace with your own.'
      }),
      Object.assign({}, blr, {
        ad_name: 'Fitness Fuel – Protein Image Ad', ad_status: 'PAUSED', creative_type: 'IMAGE',
        image_url: 'https://picsum.photos/id/1080/1080/1080.jpg',
        primary_text: 'Fuel your workouts with clean, plant-based protein. [SAMPLE AD]',
        headline: 'Clean Protein for Active Days', description: 'Free shipping on your first order.',
        cta_type: 'LEARN_MORE', landing_page_url: 'https://example.com/protein'
      }),
      Object.assign({}, blr, {
        ad_name: 'Fitness Fuel – Yoga Image Ad', ad_status: 'PAUSED', creative_type: 'IMAGE',
        image_url: 'https://picsum.photos/id/1012/1080/1350.jpg',
        primary_text: 'Recover better after every yoga session. [SAMPLE AD]',
        headline: 'Recovery, Naturally', description: 'Ayurvedic recovery blends.',
        cta_type: 'SHOP_NOW', landing_page_url: 'https://example.com/recovery'
      }),
      Object.assign({}, del, {
        ad_name: 'Nutrition Starter Kit Ad', ad_status: 'PAUSED', creative_type: 'IMAGE',
        image_url: 'https://picsum.photos/id/1060/1080/1080.jpg',
        primary_text: 'Everything you need to start eating better, in one box. [SAMPLE AD]',
        headline: 'Your Nutrition Starter Kit', description: 'Curated by nutritionists.',
        cta_type: 'GET_OFFER', landing_page_url: 'https://example.com/starter-kit'
      }),
      {
        // Deliberately incomplete: missing headline, invalid URL, zero budget, end before start.
        campaign_name: 'SAMPLE – Validation Demo (incomplete)', objective: 'OUTCOME_TRAFFIC', campaign_budget_type: 'NONE',
        adset_name: 'Incomplete Ad Set', adset_budget_type: 'DAILY', adset_daily_budget: 0,
        optimization_goal: 'LINK_CLICKS', start_date: day(10, 9), end_date: day(5, 9), age_min: 18, age_max: 65,
        locations: 'city:Pune, IN', ad_name: 'Incomplete Ad', creative_type: 'IMAGE',
        primary_text: 'This row is intentionally incomplete to demonstrate validation.',
        cta_type: 'SHOP_NOW', landing_page_url: 'not-a-valid-url', row_status: STATUS.DRAFT
      }
    ];
  },

  /** Appends the sample rows below existing data on the Campaigns sheet. */
  load(ss) {
    const s = ss || SheetManager.ss();
    const sheet = s.getSheetByName(SHEETS.CAMPAIGNS) || SheetManager.setupTemplate(s);
    // The sample rows pick these groups in their Interests dropdown.
    SheetManager.addInterestGroups(SheetManager.setupInterestGroupsSheet(s), INTEREST_GROUP_EXAMPLES);
    const map = SheetManager.headerMap(sheet);
    const lastCol = sheet.getLastColumn();
    const rows = SampleData.rows(new Date());
    const values = rows.map(r => {
      const arr = new Array(lastCol).fill('');
      Object.keys(r).forEach(k => { if (map[k]) arr[map[k] - 1] = r[k]; });
      if (map.request_id) arr[map.request_id - 1] = Util.uuid();
      return arr;
    });
    const start = Math.max(sheet.getLastRow(), 1) + 1;
    sheet.getRange(start, 1, values.length, lastCol).setValues(values);
    return values.length;
  }
};
