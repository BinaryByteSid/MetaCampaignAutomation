/**
 * Registry.gs
 * ---------------------------------------------------------------------------
 * Parent-child tracking of every object this spreadsheet created in Meta.
 * Stored in the hidden "_Registry" sheet: entity key → Meta ID.
 *
 * Entity keys
 *   C|<campaign name>                 campaign
 *   A|<campaign name> › <ad set name> ad set
 *   R|<launch request id>             creative
 *   V|<launch request id>             video upload
 *   D|<launch request id>             ad
 *
 * The registry is a second line of defence against duplicates: if a user
 * clears an ID cell by mistake, the next launch reuses the recorded ID
 * instead of creating the object again.
 */

const Registry = {
  sheetRegistry(ss) {
    const sheet = SheetManager.ensureSheet(ss, SHEETS.REGISTRY, REGISTRY_HEADERS);
    const map = {};
    const last = sheet.getLastRow();
    if (last > 1) {
      sheet.getRange(2, 1, last - 1, REGISTRY_HEADERS.length).getDisplayValues().forEach(r => {
        if (r[0] && r[2]) map[r[0]] = { type: r[1], id: r[2], name: r[3], parentId: r[4] };
      });
    }
    return {
      get(key) { return map[key] || null; },
      put(key, info) {
        map[key] = info;
        const row = sheet.getLastRow() + 1;
        const range = sheet.getRange(row, 1, 1, REGISTRY_HEADERS.length);
        range.setNumberFormat('@');
        range.setValues([[key, info.type, String(info.id), info.name || '', info.parentId ? String(info.parentId) : '',
          Util.stamp(new Date()), info.runId || '']]);
      },
      all() { return map; }
    };
  },

  memoryRegistry() {
    const map = {};
    return {
      data: map,
      get(key) { return map[key] || null; },
      put(key, info) { map[key] = info; },
      all() { return map; }
    };
  }
};
