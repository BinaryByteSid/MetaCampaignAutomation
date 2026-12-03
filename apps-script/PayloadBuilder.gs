/**
 * PayloadBuilder.gs
 * ---------------------------------------------------------------------------
 * Builds the request bodies for Meta's Marketing API from effective row
 * values. Pure logic. Nested objects are kept as objects here; MetaApi
 * JSON-encodes them when sending (Graph API accepts JSON-encoded parameters).
 *
 * Endpoints:
 *   POST /act_{id}/campaigns    -> Payloads.campaign
 *   POST /act_{id}/adsets       -> Payloads.adset
 *   POST /act_{id}/adcreatives  -> Payloads.creative
 *   POST /act_{id}/ads          -> Payloads.ad
 */

const Payloads = {
  /**
   * @param {Object} v effective row values
   * @param {{currency:string}} account
   */
  campaign(v, account) {
    const categories = Validator.specialCategories(v);
    const p = {
      name: Util.str(v.campaign_name),
      objective: v.objective,
      status: v.campaign_status || 'PAUSED',
      buying_type: v.buying_type || 'AUCTION',
      special_ad_categories: categories   // [] when NONE — the field is mandatory
    };
    if (categories.length) {
      p.special_ad_category_country = Util.splitComma(v.special_ad_country).map(c => c.toUpperCase());
    }
    if (v.campaign_budget_type === 'DAILY') {
      p.daily_budget = Util.toMinorUnits(Util.toNumber(v.campaign_daily_budget), account.currency);
      p.bid_strategy = v.bid_strategy;
    } else if (v.campaign_budget_type === 'LIFETIME') {
      p.lifetime_budget = Util.toMinorUnits(Util.toNumber(v.campaign_lifetime_budget), account.currency);
      p.bid_strategy = v.bid_strategy;
    } else {
      // Budgets live on the ad sets. Since v24.0 Meta requires an explicit
      // choice about ad-set budget sharing for such campaigns.
      p.is_adset_budget_sharing_enabled = false;
    }
    return p;
  },

  /**
   * @param {Object} v effective row values
   * @param {string} campaignId
   * @param {Object} targeting resolved targeting spec
   * @param {{currency:string, timeZone:string}} account
   * @param {Date} now
   */
  adset(v, campaignId, targeting, account, now) {
    const p = {
      name: Util.str(v.adset_name),
      campaign_id: String(campaignId),
      status: v.adset_status || 'PAUSED',
      billing_event: v.billing_event || 'IMPRESSIONS',
      optimization_goal: v.optimization_goal,
      targeting: targeting
    };

    const cbo = v.campaign_budget_type === 'DAILY' || v.campaign_budget_type === 'LIFETIME';
    if (!cbo) {
      if (v.adset_budget_type === 'DAILY') p.daily_budget = Util.toMinorUnits(Util.toNumber(v.adset_daily_budget), account.currency);
      if (v.adset_budget_type === 'LIFETIME') p.lifetime_budget = Util.toMinorUnits(Util.toNumber(v.adset_lifetime_budget), account.currency);
      p.bid_strategy = v.bid_strategy;
    }
    if (BID_AMOUNT_STRATEGIES.indexOf(v.bid_strategy) >= 0) {
      p.bid_amount = Util.toMinorUnits(Util.toNumber(v.bid_amount), account.currency);
    }

    const start = Util.parseDate(v.start_date);
    const end = Util.parseDate(v.end_date);
    const nowMs = (now || new Date()).getTime();
    if (start && start.date.getTime() > nowMs) p.start_time = Util.toIso(start.date, account.timeZone);
    if (end) p.end_time = Util.toIso(end.hasTime ? end.date : Util.endOfDay(end.date), account.timeZone);

    const rule = OBJECTIVE_RULES[v.objective] || {};
    if (rule.destination) p.destination_type = rule.destination;
    if (v.objective === 'OUTCOME_ENGAGEMENT' && ENGAGEMENT_DESTINATIONS[v.optimization_goal]) {
      p.destination_type = ENGAGEMENT_DESTINATIONS[v.optimization_goal];
    }
    if (PIXEL_GOALS.indexOf(v.optimization_goal) >= 0) {
      p.promoted_object = { pixel_id: String(v.pixel_id), custom_event_type: v.conversion_event };
    } else if (!Util.isBlank(v.pixel_id) && !Util.isBlank(v.conversion_event) && v.objective === 'OUTCOME_SALES') {
      p.promoted_object = { pixel_id: String(v.pixel_id), custom_event_type: v.conversion_event };
    }
    return p;
  },

  /**
   * @param {Object} v effective row values
   * @param {{imageHash?:string, videoId?:string, thumbnailUrl?:string}} media
   */
  creative(v, media) {
    const link = Util.str(v.landing_page_url);
    const cta = { type: v.cta_type, value: { link } };
    const story = { page_id: String(v.page_id) };
    if (!Util.isBlank(v.instagram_account_id)) story[META.INSTAGRAM_IDENTITY_FIELD] = String(v.instagram_account_id);

    if (v.creative_type === 'VIDEO') {
      const videoData = {
        video_id: String(media.videoId),
        message: Util.str(v.primary_text),
        title: Util.str(v.headline),
        call_to_action: cta
      };
      if (!Util.isBlank(v.description)) videoData.link_description = Util.str(v.description);
      if (media.thumbnailHash) videoData.image_hash = media.thumbnailHash;
      else if (media.thumbnailUrl) videoData.image_url = media.thumbnailUrl;
      story.video_data = videoData;
    } else {
      const linkData = {
        link,
        message: Util.str(v.primary_text),
        name: Util.str(v.headline),
        image_hash: media.imageHash,
        call_to_action: cta
      };
      if (!Util.isBlank(v.description)) linkData.description = Util.str(v.description);
      story.link_data = linkData;
    }
    return {
      name: Util.truncate(`${Util.str(v.ad_name)} — creative`, 100),
      object_story_spec: story
    };
  },

  ad(v, adsetId, creativeId) {
    return {
      name: Util.str(v.ad_name),
      adset_id: String(adsetId),
      creative: { creative_id: String(creativeId) },
      status: v.ad_status || 'PAUSED'
    };
  }
};
