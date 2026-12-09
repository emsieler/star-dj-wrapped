// Anonymous usage counts for the website, sent to PostHog: which steps people
// get through (opened, chose a library, made their Wrapped, saved an image)
// and why loading failed. Never sends anything from the library: no track or
// artist names, play counts, file names or paths. No cookies: a random id in
// localStorage ties one browser's steps together. Off when the browser asks
// not to be tracked, and when the page isn't the published site.

const KEY = "phc_uKx3ey6oqEzewAWaPympikn4YBWXAy4rNxtNtaToe3iq"; // public project key
const ENDPOINT = "https://us.i.posthog.com/i/v0/e/";
const SITE = "emsieler.github.io";

const optedOut = navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1";
const enabled = location.hostname === SITE && !optedOut;

function visitorId() {
  try {
    let id = localStorage.getItem("star-dj-wrapped-id");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("star-dj-wrapped-id", id);
    }
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

const id = enabled ? visitorId() : null;

// Visiting with ?internal=1 marks this browser as ours (the developer's or a
// test's): its events carry internal: true, so PostHog's "filter out internal
// and test users" can leave them out. ?internal=0 unmarks it.
function internalBrowser() {
  try {
    const flag = new URLSearchParams(location.search).get("internal");
    if (flag === "1") localStorage.setItem("star-dj-wrapped-internal", "1");
    if (flag === "0") localStorage.removeItem("star-dj-wrapped-internal");
    return localStorage.getItem("star-dj-wrapped-internal") === "1";
  } catch {
    return false;
  }
}
const internal = enabled && internalBrowser();

export const platform = /Windows/i.test(navigator.userAgent)
  ? "windows"
  : /Mac/i.test(navigator.userAgent)
    ? "mac"
    : "other";

/** Send one event. properties must hold only counts and categories. */
export function track(event, properties = {}) {
  if (!enabled) return;
  const body = JSON.stringify({
    api_key: KEY,
    event,
    distinct_id: id,
    properties: {
      ...properties,
      ...(internal ? { internal: true } : {}),
      platform,
      $current_url: location.origin + location.pathname,
      $process_person_profile: false,
    },
    timestamp: new Date().toISOString(),
  });
  // sendBeacon survives the tab closing; fetch is the fallback.
  if (!navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: "text/plain" }))) {
    fetch(ENDPOINT, { method: "POST", body, keepalive: true }).catch(() => {});
  }
}

export function pageview() {
  let referrer = "";
  try {
    referrer = document.referrer ? new URL(document.referrer).hostname : "";
  } catch {}
  track("$pageview", { $referring_domain: referrer || "$direct" });
}
