/**
 * StateStore.gs
 * ---------------------------------------------------------------------------
 * Persistent execution state:
 *   - pending-create markers (idempotency / reconciliation)
 *   - resume queue for runs that hit the Apps Script time limit
 *   - an execution clock with a time budget
 *
 * Markers live in Document Properties so they survive crashes and are shared
 * by everyone who launches from this spreadsheet.
 */

const StateStore = {
  /** Properties-backed pending marker store used by LaunchEngine. */
  pendingStore(props) {
    const p = props || PropertiesService.getDocumentProperties();
    const keyFor = k => PROP.PENDING_PREFIX + StateStore.digest(k);
    return {
      getPending(k) {
        const raw = p.getProperty(keyFor(k));
        if (!raw) return null;
        try { return JSON.parse(raw); } catch (e) { return null; }
      },
      setPending(k, info) { p.setProperty(keyFor(k), JSON.stringify(Object.assign({ key: k }, info))); },
      clearPending(k) { p.deleteProperty(keyFor(k)); },
      listPending() {
        const all = p.getProperties();
        return Object.keys(all).filter(k => k.indexOf(PROP.PENDING_PREFIX) === 0).map(k => {
          try { return JSON.parse(all[k]); } catch (e) { return null; }
        }).filter(Boolean);
      }
    };
  },

  /** In-memory equivalent (tests, dry runs). */
  memoryPendingStore() {
    const m = {};
    return {
      data: m,
      getPending(k) { return m[k] ? JSON.parse(JSON.stringify(m[k])) : null; },
      setPending(k, info) { m[k] = Object.assign({ key: k }, info); },
      clearPending(k) { delete m[k]; },
      listPending() { return Object.keys(m).map(k => m[k]); }
    };
  },

  /** Short stable digest so long entity keys fit in property names. */
  digest(s) {
    if (typeof Utilities !== 'undefined' && Utilities.computeDigest) {
      const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8);
      return bytes.map(b => ((b < 0 ? b + 256 : b).toString(16)).padStart(2, '0')).join('');
    }
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(16) + '_' + s.length;
  },

  /**
   * Execution clock with a time budget.
   * @param {{budgetMs?:number, nowFn?:Function, sleepFn?:Function}} opts
   */
  clock(opts) {
    const o = opts || {};
    const nowFn = o.nowFn || (() => new Date());
    const sleepFn = o.sleepFn || (ms => Utilities.sleep(ms));
    const budget = o.budgetMs || LIMITS.TIME_BUDGET_MS;
    const start = nowFn().getTime();
    const c = {
      now: () => nowFn(),
      elapsed: () => nowFn().getTime() - start,
      timeLeft: () => budget - (nowFn().getTime() - start),
      sleep: ms => sleepFn(ms),
      ensureTime(minMs) {
        if (c.timeLeft() < minMs) throw new TimeBudgetExceeded();
      }
    };
    return c;
  },

  /* ---------------------------- resume queue ---------------------------- */

  getResumeQueue() {
    const raw = PropertiesService.getDocumentProperties().getProperty(PROP.RESUME_QUEUE);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  },

  setResumeQueue(queue) {
    PropertiesService.getDocumentProperties().setProperty(PROP.RESUME_QUEUE, JSON.stringify(queue));
  },

  clearResumeQueue() {
    PropertiesService.getDocumentProperties().deleteProperty(PROP.RESUME_QUEUE);
    StateStore.deleteResumeTriggers();
  },

  scheduleResume(queue) {
    StateStore.setResumeQueue(queue);
    StateStore.deleteResumeTriggers();
    ScriptApp.newTrigger('continueLaunch').timeBased().after(LIMITS.RESUME_DELAY_MS).create();
  },

  deleteResumeTriggers() {
    ScriptApp.getProjectTriggers()
      .filter(t => t.getHandlerFunction() === 'continueLaunch')
      .forEach(t => ScriptApp.deleteTrigger(t));
  }
};
