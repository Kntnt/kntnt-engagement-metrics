# Add-ons use the analytics tool already on the page

The add-ons should work without setup, however the site has installed its analytics. Every step a user must or can do by hand is documented. The findings behind this were verified against Google's and Matomo's documentation and source, and in a browser, on 2026-12-03.

## GA4

- If a global `gtag` function exists, the add-on calls it, because MonsterInsights turns it into a no-op for visitors it excludes. Otherwise the add-on pushes `arguments` to the data layer, as Google's own snippet does.
- **Under Google Tag Manager,** a plain `gtag('event', …)` is dropped. Since November 2026 this also applies to Google's own tag snippet, which now loads like a Tag Manager container. The event is sent when it carries `send_to` with a G- measurement ID. The add-on therefore adds `send_to` with the measurement IDs already loaded on the page. It finds them through Google's undocumented globals (`google_tag_data`, `google_tag_manager`). The IDs can also be given in a `data-` attribute.
- The add-on never adds an ID that is not on the page by itself. If it did, Google would load GA itself and get past a site that holds GA back until the visitor consents. An ID given in the attribute is used as given, and the documentation warns to give only an ID the page already loads.
- The manual route in Tag Manager is documented as a fallback: a Custom Event trigger and a GA4 Event tag.

## Matomo

- The add-on pushes to `_paq`, but only after Matomo has loaded and applied its settings, that is when `Matomo.initialized` is true and at least one async tracker exists. Under Matomo Tag Manager, pushes made earlier run before the container's consent settings apply.
- Matomo Tag Manager processes `_paq` only when "Register As Default Tracker" is on. It has been on by default since 2019. The documentation covers the setting and the manual route: a Custom Event trigger and an Event-type Matomo tag.
- No custom dimensions are used, so nothing has to be created in Matomo. The milestones and the summary carry every value.

## Consent

Consent is left to the analytics tool. The add-ons never call a consent API.
