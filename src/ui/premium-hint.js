/**
 * One-time hint for YouTube Premium members on Firefox.
 *
 * Firefox's Enhanced Tracking Protection blocks or partitions youtube.com
 * cookies inside third-party embeds. The embedded player then plays signed
 * out, and Premium members get ads. The parent page can't detect sign-in or
 * ad playback, so we can only explain the fix.
 */

const DISMISS_KEY = 'glareguard-premium-hint-dismissed';

/**
 * @param {string} userAgent
 * @param {{ getItem(k: string): string|null }|null} storage
 * @returns {boolean}
 */
export function shouldShowPremiumHint(userAgent, storage) {
  if (typeof userAgent !== 'string' || !/\bFirefox\//.test(userAgent)) return false;
  try {
    return !(storage && storage.getItem(DISMISS_KEY) === '1');
  } catch {
    return true;
  }
}

/**
 * Show the hint inside `container`, unless it doesn't apply or was dismissed.
 * @param {HTMLElement} container
 */
export function initPremiumHint(container) {
  let storage = null;
  try { storage = window.localStorage; } catch {}
  if (!container || !shouldShowPremiumHint(navigator.userAgent, storage)) return;

  container.innerHTML = `
    <div class="premium-hint" role="note">
      <p>
        <strong>YouTube Premium member seeing ads?</strong>
        Firefox blocks YouTube's sign-in cookies inside other sites, so the player
        here plays signed out. Click the shield icon in the address bar, turn off
        <em>Enhanced Tracking Protection</em> for this site, then reload.
      </p>
      <button type="button" class="premium-hint-dismiss">Got it</button>
    </div>
  `;
  container.querySelector('.premium-hint-dismiss').addEventListener('click', () => {
    try { storage && storage.setItem(DISMISS_KEY, '1'); } catch {}
    container.innerHTML = '';
  });
}
