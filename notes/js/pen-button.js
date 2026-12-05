export const defaultPenButton = { hold: 'erase', tap: 'none', double: 'lasso' };

const tapMinimum = 18;
const tapMaximum = 280;
const doubleWindow = 360;

export function createPenButton({ settings, enabled, changed, activate }) {
  let contact = null;
  let firstRelease = null;
  let timer;

  function clearPending() {
    clearTimeout(timer);
    firstRelease = null;
  }

  function tap() {
    clearPending();
    if (enabled()) activate(settings().tap, 'tap');
  }

  function reset() {
    const wasHeld = Boolean(contact);
    contact = null;
    clearPending();
    if (wasHeld) changed();
  }

  function input(down, touching, canceled, now = performance.now()) {
    if (canceled) { reset(); return; }
    if (down) {
      if (contact) {
        // Android can report the same button transition through hover and touch.
        if (touching) contact.used = true;
        return;
      }
      if (firstRelease !== null) {
        if (now - firstRelease > doubleWindow) tap();
        else clearTimeout(timer);
      }
      contact = { start: now, used: Boolean(touching) };
      changed();
      return;
    }

    if (!contact) return;
    const { start, used } = contact;
    contact = null;
    changed();
    const duration = now - start;
    if (used || touching || !enabled() || duration > tapMaximum) { clearPending(); return; }
    if (duration < tapMinimum) {
      // Electrical bounce during a possible second tap should not cancel the first.
      if (firstRelease !== null) timer = setTimeout(tap, Math.max(0, firstRelease + doubleWindow - now));
      return;
    }
    if (firstRelease !== null) {
      clearPending();
      activate(settings().double, 'double');
      return;
    }
    if (settings().double === 'none') { tap(); return; }
    firstRelease = now;
    timer = setTimeout(tap, doubleWindow);
  }

  return {
    input, reset,
    held: () => contact ? settings().hold : 'none',
    isPressed: () => Boolean(contact),
    use() { if (contact) contact.used = true; },
  };
}
