/**
 * Removes the service worker's cached pages (they contain the signed-in user's name and
 * permissions). Called on sign-out and whenever the login screen is shown. Bills waiting
 * to sync live in IndexedDB and are not touched.
 */
export async function clearCachedPages(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    for (const key of await caches.keys()) if (key.startsWith("pos-pages-")) await caches.delete(key);
  } catch {
    /* storage unavailable (private mode): nothing cached */
  }
}
