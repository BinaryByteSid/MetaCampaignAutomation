/**
 * Targeting.gs
 * ---------------------------------------------------------------------------
 * Parsing of the Locations / Interests / Placements cells, resolution of
 * names to Meta IDs through the Targeting Search API, and assembly of the
 * ad set "targeting" spec.
 *
 * Interest and location names are NEVER sent to Meta as IDs. Names are looked
 * up with GET /search?type=adinterest and GET /search?type=adgeolocation.
 */

const Targeting = {
  /**
   * Meta location type -> geo_locations key. Meta classifies some large cities
   * (e.g. New Delhi) as "medium_geo_area" rather than "city".
   */
  GEO_KEYS: {
    city: 'cities', region: 'regions', zip: 'zips',
    medium_geo_area: 'medium_geo_areas', subcity: 'subcities', neighborhood: 'neighborhoods'
  },

  /** Location types accepted for each prefix used in the Locations cell, in order of preference. */
  ACCEPTED_TYPES: {
    city: ['city', 'medium_geo_area', 'subcity'],
    region: ['region'],
    medium_geo_area: ['medium_geo_area'],
    subcity: ['subcity'],
    neighborhood: ['neighborhood'],
    any: ['city', 'medium_geo_area', 'region', 'subcity']
  },

  /**
   * Parses one entry of the Locations cell.
   *   "IN"                          -> country
   *   "city:Mumbai, IN"             -> city search restricted to IN (also matches medium_geo_area / subcity)
   *   "region:Maharashtra, IN"      -> region search
   *   "neighborhood:Bandra, IN"     -> neighborhood search
   *   "city_key:2295424"            -> explicit Meta key (also region_key, zip_key,
   *                                    medium_geo_area_key, subcity_key, neighborhood_key)
   *   "Mumbai, IN"                  -> city / area / region search
   */
  parseLocation(entry) {
    const s = Util.str(entry);
    if (!s) return { error: 'Empty location entry' };
    if (/^[A-Za-z]{2}$/.test(s)) return { kind: 'country', code: s.toUpperCase(), input: s };

    const keyMatch = s.match(/^(city|region|zip|medium_geo_area|subcity|neighborhood)_key\s*:\s*([A-Za-z0-9:_-]+)$/i);
    if (keyMatch) return { kind: 'key', type: keyMatch[1].toLowerCase(), key: keyMatch[2], input: s };

    let type = 'any';
    let rest = s;
    const typed = s.match(/^(city|region|medium_geo_area|subcity|neighborhood)\s*:\s*(.+)$/i);
    if (typed) { type = typed[1].toLowerCase(); rest = typed[2]; }
    else if (/^[a-z_]+\s*:/i.test(s)) {
      return { error: `Unknown location prefix in "${s}". Use city:, region:, neighborhood:, city_key:, region_key:, medium_geo_area_key: or a 2-letter country code.` };
    }

    const parts = rest.split(',').map(p => p.trim()).filter(Boolean);
    let country = null;
    if (parts.length > 1 && /^[A-Za-z]{2}$/.test(parts[parts.length - 1])) country = parts.pop().toUpperCase();
    const query = parts.join(', ');
    if (!query) return { error: `Location "${s}" has no place name.` };
    return { kind: 'search', type, query, country, input: s };
  },

  /** Parses one entry of the Interests cell. */
  parseInterest(entry) {
    const s = Util.str(entry);
    if (!s) return { error: 'Empty interest entry' };
    if (/^\d{6,20}$/.test(s)) return { kind: 'id', id: s, input: s };
    const withName = s.match(/^(\d{6,20})\s*[:|]\s*(.+)$/);
    if (withName) return { kind: 'id', id: withName[1], name: withName[2].trim(), input: s };
    return { kind: 'search', query: s, input: s };
  },

  /**
   * Parses the Placements cell.
   * @return {{automatic:boolean, spec?:Object, errors:string[]}}
   */
  parsePlacements(value) {
    const s = Util.str(value);
    if (!s || s.toUpperCase() === 'AUTOMATIC') return { automatic: true, errors: [] };
    const tokens = s.split(/[,;\n]/).map(t => t.trim().toLowerCase()).filter(Boolean);
    const errors = [];
    const spec = { publisher_platforms: [] };
    tokens.forEach(t => {
      const m = PLACEMENT_MAP[t];
      if (!m) { errors.push(`Unknown placement "${t}"`); return; }
      if (spec.publisher_platforms.indexOf(m.platform) < 0) spec.publisher_platforms.push(m.platform);
      spec[m.key] = spec[m.key] || [];
      if (spec[m.key].indexOf(m.value) < 0) spec[m.key].push(m.value);
    });
    // Messenger and Audience Network cannot run alone; Meta requires Facebook as well.
    const p = spec.publisher_platforms;
    if (p.length && p.every(x => x === 'messenger' || x === 'audience_network')) {
      errors.push('Messenger / Audience Network placements must be combined with at least one Facebook placement.');
    }
    return { automatic: false, spec, errors };
  },

  /** Picks the interest that matches a search result list. */
  pickInterest(query, results, strict) {
    const list = results || [];
    const q = Util.normKey(query);
    const exact = list.find(r => Util.normKey(r.name) === q);
    const alternatives = list.slice(0, 5).map(r => `${r.name} (${r.id})`).join('; ');
    if (exact) return { match: 'exact', item: exact, alternatives };
    if (!list.length) return { match: 'none', item: null, alternatives: '' };
    if (strict) return { match: 'none', item: null, alternatives };
    return { match: 'closest', item: list[0], alternatives };
  },

  /** Picks the location that matches a search result list. */
  pickLocation(parsed, results) {
    const list = (results || []).filter(r => !parsed.country || Util.upper(r.country_code) === parsed.country);
    const q = Util.normKey(parsed.query.split(',')[0]);
    const accepted = Targeting.ACCEPTED_TYPES[parsed.type] || [parsed.type];
    const alternatives = list.slice(0, 5).map(r => `${r.name}, ${r.region || ''} ${r.country_code || ''} [${r.type}:${r.key}]`).join('; ');
    // Exact name match, preferring the earlier types (e.g. a real "city" over a "medium_geo_area").
    for (let i = 0; i < accepted.length; i++) {
      const exact = list.find(r => r.type === accepted[i] && Util.normKey(r.name) === q);
      if (exact) return { match: 'exact', item: exact, alternatives };
    }
    const first = list.find(r => accepted.indexOf(r.type) >= 0);
    if (first) return { match: 'closest', item: first, alternatives };
    return { match: 'none', item: null, alternatives };
  },

  /**
   * Reads the "Interest Groups" sheet values (without header).
   * @param {Array<Array>} values rows of [group name, interests, notes]
   * @return {Object<string,{name:string, interests:string[], row:number}>} keyed by normalised group name
   */
  parseGroups(values) {
    const groups = {};
    (values || []).forEach((r, i) => {
      const name = Util.str(r[0]);
      if (!name) return;
      groups[Util.normKey(name)] = {
        name,
        interests: Util.str(r[1]).split(/[,;\n]+/).map(x => x.trim()).filter(Boolean),
        row: i + 2
      };
    });
    return groups;
  },

  /**
   * Replaces interest-group names in an Interests cell with the group's interests.
   * Entries that are not a group name are kept as interest names / IDs.
   * @return {{interests:string, groups:string[], literal:string[], empty:string[]}}
   */
  expandInterests(cell, groups) {
    const out = [], used = [], literal = [], empty = [];
    Util.splitList(cell).forEach(entry => {
      const g = groups && groups[Util.normKey(entry)];
      if (g) {
        used.push(g.name);
        if (!g.interests.length) empty.push(g.name);
        g.interests.forEach(i => out.push(i));
      } else {
        literal.push(entry);
        out.push(entry);
      }
    });
    return { interests: Util.unique(out).join('; '), groups: used, literal, empty };
  },

  /**
   * Builds Meta's targeting spec from the effective row values and the
   * resolved geo / interest IDs.
   * @param {Object} eff effective row values
   * @param {{countries:string[], regions:Object[], cities:Object[], zips:Object[]}} geo
   * @param {Array<{id:string,name?:string}>} interests
   */
  buildSpec(eff, geo, interests) {
    const spec = {};
    const geoLocations = {};
    if (geo.countries && geo.countries.length) geoLocations.countries = geo.countries;
    ['regions', 'cities', 'zips', 'medium_geo_areas', 'subcities', 'neighborhoods'].forEach(k => {
      if (geo[k] && geo[k].length) geoLocations[k] = geo[k];
    });
    spec.geo_locations = geoLocations;

    const ageMin = Util.toNumber(eff.age_min);
    const ageMax = Util.toNumber(eff.age_max);
    if (ageMin) spec.age_min = ageMin;
    if (ageMax) spec.age_max = ageMax;

    const genders = GENDER_MAP[eff.gender || 'ALL'];
    if (genders) spec.genders = genders;

    if (interests && interests.length) {
      spec.flexible_spec = [{ interests: interests.map(i => (i.name ? { id: String(i.id), name: i.name } : { id: String(i.id) })) }];
    }

    const placements = Targeting.parsePlacements(eff.placements);
    if (!placements.automatic) {
      Object.keys(placements.spec).forEach(k => { spec[k] = placements.spec[k]; });
    }

    spec.targeting_automation = { advantage_audience: eff.advantage_audience === 'ON' ? 1 : 0 };
    return spec;
  },

  /**
   * Resolves the Locations and Interests of an ad set through Meta's
   * Targeting Search API and returns a complete targeting spec.
   * @param {Object} eff effective row values
   * @param {Object} api MetaApi client (searchLocations, searchInterests)
   * @param {{strictInterests:boolean, cache:Object}} opts
   * @return {{spec:Object, lookups:Array}} lookups are written to the "Targeting Lookup" sheet
   * @throws {LocalValidationError} when something cannot be resolved
   */
  resolve(eff, api, opts) {
    const options = opts || {};
    const cache = options.cache || {};
    const lookups = [];
    const problems = [];
    const geo = { countries: [], regions: [], cities: [], zips: [], medium_geo_areas: [], subcities: [], neighborhoods: [] };

    Util.splitList(eff.locations).forEach(entry => {
      const p = Targeting.parseLocation(entry);
      if (p.error) { problems.push(p.error); return; }
      if (p.kind === 'country') {
        geo.countries.push(p.code);
        lookups.push({ type: 'country', input: p.input, id: p.code, name: p.code, match: 'literal' });
        return;
      }
      if (p.kind === 'key') {
        geo[Targeting.GEO_KEYS[p.type]].push({ key: p.key });
        lookups.push({ type: p.type, input: p.input, id: p.key, name: '(key supplied)', match: 'literal' });
        return;
      }
      const types = Targeting.ACCEPTED_TYPES[p.type] || [p.type];
      const cacheKey = `geo|${types.join(',')}|${p.country || ''}|${Util.normKey(p.query)}`;
      let results = cache[cacheKey];
      if (!results) {
        results = api.searchLocations(p.query.split(',')[0], types, p.country);
        cache[cacheKey] = results;
      }
      const pick = Targeting.pickLocation(p, results);
      if (!pick.item) {
        problems.push(`Location "${p.input}" was not found by Meta's location search.` + (pick.alternatives ? ` Did you mean: ${pick.alternatives}` : ''));
        lookups.push({ type: 'location', input: p.input, id: '', name: '', match: 'NOT FOUND', alternatives: pick.alternatives });
        return;
      }
      const item = pick.item;
      const geoKey = Targeting.GEO_KEYS[item.type];
      if (!geoKey || item.type === 'zip') { problems.push(`Location "${p.input}" resolved to unsupported type ${item.type}.`); return; }
      geo[geoKey].push({ key: String(item.key) });
      lookups.push({ type: item.type, input: p.input, id: String(item.key),
        name: [item.name, item.region, item.country_code].filter(Boolean).join(', '), match: pick.match, alternatives: pick.alternatives });
    });

    const interests = [];
    Util.splitList(eff.interests).forEach(entry => {
      const p = Targeting.parseInterest(entry);
      if (p.error) { problems.push(p.error); return; }
      if (p.kind === 'id') {
        interests.push({ id: p.id, name: p.name });
        lookups.push({ type: 'interest', input: p.input, id: p.id, name: p.name || '(ID supplied)', match: 'literal' });
        return;
      }
      const cacheKey = `int|${Util.normKey(p.query)}`;
      let results = cache[cacheKey];
      if (!results) {
        results = api.searchInterests(p.query);
        cache[cacheKey] = results;
      }
      const pick = Targeting.pickInterest(p.query, results, options.strictInterests);
      if (!pick.item) {
        problems.push(`Interest "${p.query}" has no ${options.strictInterests ? 'exact ' : ''}match in Meta's interest search.` +
          (pick.alternatives ? ` Suggestions: ${pick.alternatives}` : ''));
        lookups.push({ type: 'interest', input: p.input, id: '', name: '', match: 'NOT FOUND', alternatives: pick.alternatives });
        return;
      }
      interests.push({ id: String(pick.item.id), name: pick.item.name });
      lookups.push({ type: 'interest', input: p.input, id: String(pick.item.id), name: pick.item.name, match: pick.match,
        audience: pick.item.audience_size_lower_bound || '', alternatives: pick.alternatives });
    });

    if (!Object.keys(geo).some(k => geo[k].length)) {
      problems.push('No valid location could be resolved for this ad set.');
    }
    if (problems.length) {
      const err = new LocalValidationError(problems.join(' | '), 'RESOLVE_TARGETING');
      err.lookups = lookups;
      throw err;
    }
    return { spec: Targeting.buildSpec(eff, geo, interests), lookups };
  }
};
