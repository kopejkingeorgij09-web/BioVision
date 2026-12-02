/* The forest is read from the server. Only unsent card reviews are kept on this device. */
window.PhagiForestProgress = (() => {
  'use strict';

  function connect(db, uid, { change, reward }) {
    const modeKey = 'ph-forest-mode:' + uid;
    const outboxKey = 'ph-forest-card:' + uid + ':';
    const oldOutboxKey = 'ph-forest-outbox:' + uid + ':';
    const queue = new Map();
    let mode = 'bacteria';
    let state = null;
    let error = false;
    let snapshot = '';
    let revision = 0;
    let activeRead;
    let refreshAgain = false;
    let busy = false;
    let retryTimer;
    let delay = 1000;

    function announce(next) {
      if (!next || !Array.isArray(next.plants)) throw Error('Нет данных леса');
      const sig = JSON.stringify(next);
      if (sig === snapshot && !error) return;
      error = false;
      snapshot = sig;
      state = next;
      change();
    }

    async function refresh() {
      if (activeRead) {
        refreshAgain = true;
        return activeRead;
      }
      const version = revision;
      activeRead = (async () => {
        try {
          const next = await db.forestState();
          if (revision === version) announce(next);
        } catch {
          if (!error && revision === version) {
            error = true;
            change();
          }
        }
      })();
      try {
        await activeRead;
      } finally {
        activeRead = null;
        if (refreshAgain) {
          refreshAgain = false;
          void refresh();
        }
      }
    }

    function schedule(ms) {
      if (busy || !queue.size) return;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(flush, ms);
    }

    async function flush() {
      if (busy || !queue.size) return;
      const [key, claim] = queue.entries().next().value;
      busy = true;
      let nextDelay = 0;
      try {
        const result = await db.forestCard(claim);
        revision++;
        announce(result?.state);
        queue.delete(key);
        try { localStorage.removeItem(key); } catch {}
        if (result.earned && mode === 'forest' && claim.origin) reward(1, claim.origin);
        delay = 1000;
      } catch (failure) {
        if (failure?.dbCode === '22023' || failure?.dbCode === '42501') {
          queue.delete(key);
          try { localStorage.removeItem(key); } catch {}
        } else {
          nextDelay = delay;
          delay = Math.min(delay * 2, 30000);
        }
      } finally {
        busy = false;
        schedule(nextDelay);
      }
    }

    try {
      if (localStorage.getItem(modeKey) === 'forest') mode = 'forest';
      for (const key of Object.keys(localStorage)) {
        const previous = key.startsWith(oldOutboxKey);
        if (!previous && !key.startsWith(outboxKey)) continue;
        try {
          const values = JSON.parse(key.slice((previous ? oldOutboxKey : outboxKey).length));
          const [oldDay, pair] = previous ? values : [];
          if (previous && (typeof oldDay !== 'string' || typeof pair !== 'string' || !oldDay.startsWith('cards-'))) continue;
          const [day, deck, card] = previous ? [oldDay.slice(6), ...JSON.parse(pair)] : values;
          const rating = previous ? 3 : Number(localStorage.getItem(key));
          if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || typeof deck !== 'string' ||
              typeof card !== 'string' || ![2, 3, 4].includes(rating)) continue;
          const claimKey = outboxKey + JSON.stringify([day, deck, card]);
          if (previous) {
            localStorage.setItem(claimKey, String(rating));
            localStorage.removeItem(key);
          }
          queue.set(claimKey, { day, deck, card, rating });
        } catch {}
      }
    } catch {}
    window.addEventListener('online', () => { void refresh(); schedule(0); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { void refresh(); schedule(0); }
    });
    setInterval(() => { if (!document.hidden && mode === 'forest') void refresh(); }, 6000);
    void refresh();
    schedule(0);

    return {
      get mode() { return mode; },
      get ready() { return Boolean(state); },
      get error() { return error; },
      get points() { return this.legacyPoints + (state?.cardPoints ?? 0); },
      get legacyPoints() { return state?.legacyPoints ?? 0; },
      get pendingPoints() { return state?.pendingPoints ?? 0; },
      get plants() { return state?.plants ?? []; },
      refresh,
      setMode(value) {
        mode = value === 'forest' ? 'forest' : 'bacteria';
        try { localStorage.setItem(modeKey, mode); } catch {}
        if (mode === 'forest') void refresh();
        change();
      },
      card(day, deck, card, rating, origin) {
        if (![2, 3, 4].includes(rating)) return;
        const key = outboxKey + JSON.stringify([day, String(deck), String(card)]);
        if (queue.has(key)) return;
        queue.set(key, { day, deck: String(deck), card: String(card), rating, origin });
        try { localStorage.setItem(key, String(rating)); } catch {}
        schedule(0);
      }
    };
  }

  return { connect };
})();
