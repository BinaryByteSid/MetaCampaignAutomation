/**
 * MetaApi.gs
 * ---------------------------------------------------------------------------
 * Thin, real HTTP client for the Meta Graph / Marketing API.
 *
 * Security
 *   - The access token travels only in the Authorization header, never in a URL.
 *   - Optional appsecret_proof (HMAC-SHA256 of the token with the app secret).
 *   - Every error message is passed through Util.redact() before it leaves this file.
 *
 * Reliability
 *   - GET requests are retried on transient failures (network, 5xx, rate limits).
 *   - POST (create) requests are retried ONLY when Meta explicitly rejected the
 *     request with a transient error code (so nothing was created). If the
 *     outcome is unknown (network failure / unreadable response) an
 *     UncertainResultError is thrown and the caller reconciles by name.
 *
 * All external dependencies (UrlFetchApp, Utilities) are injectable so the
 * retry / error logic can be unit-tested locally without network access.
 */

const MetaApi = {
  /**
   * @param {{token:string, adAccountId:string, version?:string, appSecret?:string}} cfg
   * @param {{fetch?:Function, sleep?:Function, hmacHex?:Function, base64?:Function, maxRetries?:number}} deps
   */
  create(cfg, deps) {
    const d = deps || {};
    const fetchFn = d.fetch || ((url, opts) => UrlFetchApp.fetch(url, opts));
    const sleep = d.sleep || (ms => Utilities.sleep(ms));
    const maxRetries = d.maxRetries !== undefined ? d.maxRetries : LIMITS.MAX_RETRIES;
    const version = cfg.version || META.DEFAULT_API_VERSION;
    const account = MetaApi.normalizeAccountId(cfg.adAccountId);
    const secrets = [cfg.token, cfg.appSecret];
    const hmacHex = d.hmacHex || MetaApi.hmacHex;
    const proof = cfg.appSecret ? hmacHex(cfg.token, cfg.appSecret) : null;

    const client = {
      version,
      accountPath: account,
      lastUsage: null,
      calls: 0,

      /**
       * Low-level request.
       * @param {'GET'|'POST'|'DELETE'} method
       * @param {string} path e.g. "act_123/campaigns" or "me"
       * @param {Object} params query (GET) or form body (POST)
       * @param {{operation?:string, host?:string, idempotent?:boolean}} opts
       */
      request(method, path, params, opts) {
        const o = opts || {};
        const op = o.operation || `${method} ${path}`;
        const host = o.host || META.GRAPH_HOST;
        const encoded = MetaApi.encodeParams(Object.assign({}, params || {}, proof ? { appsecret_proof: proof } : {}));
        let url = `${host}/${version}/${path}`;
        const fetchOpts = {
          method: method.toLowerCase(),
          muteHttpExceptions: true,
          headers: { Authorization: 'Bearer ' + cfg.token }
        };
        if (method === 'GET' || method === 'DELETE') {
          const qs = Object.keys(encoded).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(encoded[k])).join('&');
          if (qs) url += '?' + qs;
        } else {
          fetchOpts.payload = encoded;
        }
        const safeToRetryUnknown = method === 'GET' || o.idempotent === true;

        for (let attempt = 0; ; attempt++) {
          let resp;
          try {
            client.calls++;
            resp = fetchFn(url, fetchOpts);
          } catch (e) {
            const msg = Util.redact(e && e.message, secrets);
            if (safeToRetryUnknown && attempt < maxRetries) { sleep(MetaApi.backoff(attempt)); continue; }
            if (safeToRetryUnknown) throw new MetaApiError({ message: `Network error: ${msg}`, code: 0, httpStatus: 0, operation: op });
            throw new UncertainResultError(`Network error during ${op}: ${msg}`, op);
          }

          const status = resp.getResponseCode();
          const text = resp.getContentText();
          client.lastUsage = MetaApi.readUsage(resp);

          if (status >= 200 && status < 300) {
            let body;
            try { body = JSON.parse(text); } catch (e) {
              if (safeToRetryUnknown && attempt < maxRetries) { sleep(MetaApi.backoff(attempt)); continue; }
              if (safeToRetryUnknown) throw new MetaApiError({ message: 'Unreadable response from Meta', httpStatus: status, operation: op, raw: Util.redact(text, secrets) });
              throw new UncertainResultError(`Unreadable success response during ${op}`, op);
            }
            if (client.lastUsage >= 90) sleep(3000); // slow down before Meta throttles us
            return body;
          }

          const apiErr = MetaErrors.fromResponse(status, text, op);
          if (apiErr) {
            apiErr.message = Util.redact(apiErr.message, secrets);
            apiErr.raw = Util.redact(apiErr.raw, secrets);
            // Meta explicitly rejected the request => nothing was created => retrying is safe.
            if (apiErr.transient && attempt < maxRetries) { sleep(MetaApi.backoff(attempt, apiErr.category === 'RATE_LIMIT')); continue; }
            throw apiErr;
          }
          // Non-Graph error body (proxy / gateway failure): outcome unknown for POST.
          if (safeToRetryUnknown && attempt < maxRetries) { sleep(MetaApi.backoff(attempt)); continue; }
          if (!safeToRetryUnknown && status >= 500) throw new UncertainResultError(`HTTP ${status} without a Graph error body during ${op}`, op);
          throw new MetaApiError({ message: `HTTP ${status}: ${Util.truncate(Util.redact(text, secrets), 300)}`, httpStatus: status, operation: op });
        }
      },

      get(path, params, op) { return client.request('GET', path, params, { operation: op }); },
      post(path, params, op, extra) { return client.request('POST', path, params, Object.assign({ operation: op }, extra || {})); },

      /* ----------------------------- account ------------------------------ */

      me() { return client.get('me', { fields: 'id,name' }, 'GET me'); },

      permissions() {
        const res = client.get('me/permissions', {}, 'GET permissions');
        return (res.data || []).filter(p => p.status === 'granted').map(p => p.permission);
      },

      account() {
        return client.get(account, { fields: 'id,account_id,name,account_status,disable_reason,currency,timezone_name,amount_spent,spend_cap,business{name}' }, 'GET ad account');
      },

      page(pageId) { return client.get(String(pageId), { fields: 'id,name' }, 'GET page'); },

      /* ----------------------------- creation ----------------------------- */

      createCampaign(payload) { return MetaApi.requireId(client.post(`${account}/campaigns`, payload, 'CREATE_CAMPAIGN'), 'CREATE_CAMPAIGN'); },
      createAdSet(payload) { return MetaApi.requireId(client.post(`${account}/adsets`, payload, 'CREATE_ADSET'), 'CREATE_ADSET'); },
      createCreative(payload) { return MetaApi.requireId(client.post(`${account}/adcreatives`, payload, 'CREATE_CREATIVE'), 'CREATE_CREATIVE'); },
      createAd(payload) { return MetaApi.requireId(client.post(`${account}/ads`, payload, 'CREATE_AD'), 'CREATE_AD'); },

      /**
       * Updates fields of an existing campaign / ad set / ad (POST /{id}).
       * Setting the same values twice has the same effect, so an unknown
       * outcome is safe to retry.
       */
      updateObject(id, fields, op) {
        const operation = op || 'UPDATE_OBJECT';
        const res = client.post(MetaApi.requireNumeric(id, operation), fields, operation, { idempotent: true });
        if (!res || res.success !== true) {
          throw new MetaApiError({ message: `Meta did not confirm the update of ${id}`, operation, raw: Util.truncate(JSON.stringify(res || {}), 500) });
        }
        return true;
      },

      /**
       * Downloads an image and uploads it to the ad account image library.
       * Image uploads are content-addressed (same bytes => same hash), so a
       * repeated upload cannot create a duplicate visible object.
       * @return {string} image hash
       */
      uploadImageFromUrl(imageUrl) {
        const op = 'UPLOAD_IMAGE';
        let resp;
        try {
          resp = fetchFn(imageUrl, { muteHttpExceptions: true, followRedirects: true });
        } catch (e) {
          throw new LocalValidationError(`Could not download the image (${Util.redact(e.message, secrets)}).`, op, 'Check that Image URL is public (no login) and reachable.');
        }
        if (resp.getResponseCode() !== 200) {
          throw new LocalValidationError(`Image URL returned HTTP ${resp.getResponseCode()}.`, op, 'Use a direct, public link to a JPG or PNG file.');
        }
        const headers = resp.getHeaders ? resp.getHeaders() : {};
        const type = String(headers['Content-Type'] || headers['content-type'] || '');
        if (type && !/^image\//i.test(type)) {
          throw new LocalValidationError(`Image URL does not point to an image (Content-Type: ${type}).`, op, 'Use a direct link to the image file, not to a web page.');
        }
        const bytes = resp.getContent();
        if (bytes.length > LIMITS.IMAGE_MAX_BYTES) {
          throw new LocalValidationError('Image is larger than 30 MB.', op, 'Compress the image.');
        }
        const base64 = d.base64 ? d.base64(bytes) : Utilities.base64Encode(bytes);
        const res = client.post(`${account}/adimages`, { bytes: base64 }, op, { idempotent: true });
        const images = res && res.images ? res.images : {};
        const first = images[Object.keys(images)[0]];
        if (!first || !first.hash) throw new MetaApiError({ message: 'Meta did not return an image hash', operation: op, raw: JSON.stringify(res) });
        return first.hash;
      },

      /**
       * Starts a video upload from a public URL (Meta downloads the file).
       * @return {string} video ID (processing continues asynchronously)
       */
      uploadVideoFromUrl(videoUrl, name) {
        const res = client.request('POST', `${account}/advideos`, { file_url: videoUrl, name: name || 'Video' },
          { operation: 'UPLOAD_VIDEO', host: META.GRAPH_VIDEO_HOST });
        return MetaApi.requireId(res, 'UPLOAD_VIDEO');
      },

      /** @return {{status:string, progress:number}} status: ready | processing | error */
      getVideoStatus(videoId) {
        const res = client.get(String(videoId), { fields: 'status' }, 'GET_VIDEO_STATUS');
        const st = res.status || {};
        return { status: String(st.video_status || 'processing').toLowerCase(), progress: st.processing_progress || 0, raw: st };
      },

      /** Preferred auto-generated thumbnail URL for a processed video. */
      getVideoThumbnail(videoId) {
        const res = client.get(`${videoId}/thumbnails`, {}, 'GET_VIDEO_THUMBNAILS');
        const list = res.data || [];
        const preferred = list.find(t => t.is_preferred) || list[0];
        return preferred ? preferred.uri : null;
      },

      /* -------------------------- lookup / verify ------------------------- */

      /**
       * Finds existing objects by exact name, used to reconcile uncertain creates.
       * @param {'campaign'|'adset'|'ad'} kind
       * @param {string} name
       * @param {string} parentId campaign ID for ad sets, ad set ID for ads
       * @return {Array<{id:string,name:string,created_time:string}>}
       */
      findByName(kind, name, parentId) {
        const edge = kind === 'campaign' ? `${account}/campaigns` : kind === 'adset' ? `${parentId}/adsets` : `${parentId}/ads`;
        const params = {
          fields: 'id,name,created_time,effective_status',
          limit: 100,
          filtering: [{ field: 'name', operator: 'CONTAIN', value: name }]
        };
        let res;
        try {
          res = client.get(edge, params, 'RECONCILE_LOOKUP');
        } catch (e) {
          if (e.code !== 100) throw e;
          delete params.filtering;   // filtering unsupported on this edge -> filter locally
          res = client.get(edge, params, 'RECONCILE_LOOKUP');
        }
        return (res.data || []).filter(o => o.name === name);
      },

      /**
       * Reads objects back from Meta using a single batch request
       * (multi-ID "?ids=" lookups are a legacy feature not available to new apps).
       * @return {Object<string,Object>} id -> object (or {error})
       */
      getObjects(ids, fields) {
        const out = {};
        Util.chunk(Util.unique(ids.filter(Boolean).map(String)), 50).forEach(group => {
          const batch = group.map(id => ({ method: 'GET', relative_url: `${id}?fields=${fields}` }));
          const res = client.post('', { batch: batch, include_headers: false }, 'VERIFY_OBJECTS', { idempotent: true });
          (res || []).forEach((item, i) => {
            const id = group[i];
            if (!item) { out[id] = { error: 'No response' }; return; }
            let body = {};
            try { body = JSON.parse(item.body || '{}'); } catch (e) { body = {}; }
            out[id] = item.code === 200 ? body : { error: (body.error && body.error.message) || `HTTP ${item.code}` };
          });
        });
        return out;
      },

      /** Interest search (Targeting Search API). */
      searchInterests(query) {
        const res = client.get('search', { type: 'adinterest', q: query, limit: 10 }, 'SEARCH_INTERESTS');
        return res.data || [];
      },

      /** Location search (Targeting Search API). */
      searchLocations(query, types, countryCode) {
        const params = { type: 'adgeolocation', q: query, location_types: types || ['city', 'region'], limit: 10 };
        if (countryCode) params.country_code = countryCode;
        const res = client.get('search', params, 'SEARCH_LOCATIONS');
        return res.data || [];
      }
    };
    return client;
  },

  /** Guards POST /{id}: an empty or non-numeric ID must never turn into a request to another path. */
  requireNumeric(id, operation) {
    const s = Util.str(id);
    if (!Util.isNumericId(s)) throw new LocalValidationError(`Invalid Meta object ID "${s}".`, operation);
    return s;
  },

  /** "123" or "act_123" -> "act_123" */
  normalizeAccountId(id) {
    const s = Util.str(id).replace(/^act_/i, '');
    return s ? 'act_' + s : '';
  },

  /** Objects/arrays are JSON-encoded; scalars are sent as strings. */
  encodeParams(params) {
    const out = {};
    Object.keys(params).forEach(k => {
      const v = params[k];
      if (v === undefined || v === null) return;
      out[k] = (typeof v === 'object') ? JSON.stringify(v) : String(v);
    });
    return out;
  },

  requireId(res, op) {
    if (!res || !res.id) throw new UncertainResultError(`Meta returned no ID for ${op}`, op);
    return String(res.id);
  },

  backoff(attempt, rateLimited) {
    const base = rateLimited ? LIMITS.RETRY_BASE_DELAY_MS * 3 : LIMITS.RETRY_BASE_DELAY_MS;
    return Math.min(base * Math.pow(2, attempt), 30000);
  },

  /** Highest percentage from Meta's usage headers (0–100), or null. */
  readUsage(resp) {
    try {
      const h = resp.getHeaders ? resp.getHeaders() : {};
      const raw = h['x-business-use-case-usage'] || h['X-Business-Use-Case-Usage'] || h['x-ad-account-usage'] || h['X-Ad-Account-Usage'];
      if (!raw) return null;
      let max = 0;
      const walk = o => {
        if (Array.isArray(o)) o.forEach(walk);
        else if (o && typeof o === 'object') Object.keys(o).forEach(k => {
          if (typeof o[k] === 'number' && /call_count|total_cputime|total_time|acc_id_util_pct/.test(k)) max = Math.max(max, o[k]);
          else walk(o[k]);
        });
      };
      walk(JSON.parse(raw));
      return max;
    } catch (e) {
      return null;
    }
  },

  /** HMAC-SHA256 hex digest (appsecret_proof). */
  hmacHex(value, key) {
    const bytes = Utilities.computeHmacSha256Signature(value, key);
    return bytes.map(b => ((b < 0 ? b + 256 : b).toString(16)).padStart(2, '0')).join('');
  }
};
