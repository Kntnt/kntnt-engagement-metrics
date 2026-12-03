# Configured with data attributes, without an inline script

A site installs 2.0.0 with script tags only. The configuration is read from `data-` attributes on each package's own script tag (`document.currentScript.dataset`), and measurement starts by itself.

1.x needed an inline script to start measuring. On a site with a strict Content Security Policy that forces `'unsafe-inline'` or a nonce. The JavaScript API remains for bundler users and for anyone who wants more control.
