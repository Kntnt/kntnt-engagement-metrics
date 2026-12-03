# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.1] – 2026-12-03

### Changed

- The Matomo and GA4 add-ons send no scanning event until the visitor has scrolled, so a visit to a short page that fits on the screen can still count as a bounce in Matomo.
- The add-ons accept version 1 of the core package only.
- The CDN snippets in the READMEs load an exact version, and the README recommends self-hosting the files.

### Fixed

- The core, Matomo and GA4 script-tag bundles no longer leak their internal names as page globals, so they load together as the README shows, and next to scripts such as jQuery.
- The scanning ratio no longer counts content below the screen as seen when the page loads, and it reaches 1 on a page whose content fits on the screen, so measurement stops there once the content is read. It is now the share of the content, from the top of the first measured element to the bottom of the last, that has been on screen. `scanningDepth`, `contentDepth` and the value of Matomo scanning events measure that same extent, so they are not comparable with 1.0.0.
- The measurement loop runs five times a second instead of on every frame, and uses about a tenth of the CPU on an idle page.
- A page opened in a background tab no longer counts reading time before it is first shown.
- Invalid configuration values now log a warning and fall back to the defaults, instead of firing every reading event at once, giving `NaN` ratios or throwing.
- The add-on packages ship their TypeScript declarations.

### Security

- The overlay no longer inserts the configured toggle key as HTML.
