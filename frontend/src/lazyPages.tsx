import React from 'react';

const RELOADED_KEY = 'hkkd_reloaded_for_new_version';

const PageLoadError: React.FC = () => (
  <div className="noka-section p-8 text-center space-y-3">
    <p className="text-sm text-[var(--text-muted)]">Không tải được trang. Vui lòng kiểm tra mạng và thử lại.</p>
    <button type="button" onClick={() => window.location.reload()} className="noka-btn-primary text-xs">
      Tải lại
    </button>
  </div>
);

/**
 * Loads a page's code on first use. After a deploy, a tab opened earlier asks for files that
 * no longer exist: reload once to pick up the new version, then show an error instead of looping.
 */
export function lazyPage<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  return React.lazy(async () => {
    try {
      const module = await load();
      sessionStorage.removeItem(RELOADED_KEY);
      return { default: module[name] as unknown as React.ComponentType<any> };
    } catch {
      if (!sessionStorage.getItem(RELOADED_KEY)) {
        sessionStorage.setItem(RELOADED_KEY, '1');
        window.location.reload();
        return { default: () => null };
      }
      return { default: PageLoadError };
    }
  });
}

/** Fetches pages in the background once the first screen is up, so later clicks do not wait. */
export function preloadWhenIdle(loaders: Array<() => Promise<unknown>>): void {
  window.setTimeout(() => {
    loaders.forEach((load) => load().catch(() => {}));
  }, 2500);
}
