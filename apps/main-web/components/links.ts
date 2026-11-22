export const REPO_URL = "https://github.com/montara-project/montara-pass";

/** The hosted service (Cloud Edition): the web app. */
export const APP_URL = "https://app.montarapass.com";

/** The hosted API, on its own origin. */
export const API_URL = "https://api.montarapass.com";

/** A page of the documentation site; no argument gives its home. */
export function docsUrl(page = "") {
  return `https://docs.montarapass.com${page && `/${page}`}`;
}
