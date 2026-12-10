# ADR-0009: Served at https://blockduino.app

Status: accepted. Refines ARCHITECTURE.md "Hosting".

## Decision

- The site is still built and hosted by GitHub Pages (GitHub Actions
  workflow, $0), but served at the root of the owner's domain,
  **https://blockduino.app**. Vite's `base` is `/` (it was `/BlockDuino/`).
  `https://zanderconner.github.io/BlockDuino/` redirects there automatically
  once the custom domain is set.
- DNS is at Cloudflare and is **DNS only (grey cloud)**: GitHub Pages issues
  and renews the HTTPS certificate itself. That needs GitHub to see its own
  IP addresses, which Cloudflare's proxy hides. Nothing in the app needs
  Cloudflare's proxy.
- `.app` is on the browsers' HSTS preload list: it only ever loads over
  HTTPS. Web Serial needs HTTPS anyway.
- With an Actions-deployed site GitHub ignores a `CNAME` file; the domain is
  set in the repo's Pages settings (`scripts/setup-pages-domain.sh`).

## Cloudflare DNS records (zone blockduino.app, all "DNS only")

| Type | Name | Content |
| --- | --- | --- |
| A | `@` | 185.199.108.153 |
| A | `@` | 185.199.109.153 |
| A | `@` | 185.199.110.153 |
| A | `@` | 185.199.111.153 |
| AAAA | `@` | 2606:50c0:8000::153 |
| AAAA | `@` | 2606:50c0:8001::153 |
| AAAA | `@` | 2606:50c0:8002::153 |
| AAAA | `@` | 2606:50c0:8003::153 |
| CNAME | `www` | zanderconner.github.io |

GitHub redirects `www.blockduino.app` to `blockduino.app`.

Recommended: verify the domain for the GitHub account (GitHub → Settings →
Pages → Add a domain, then a TXT record `_github-pages-challenge-ZanderConner`
in Cloudflare). This stops anyone else's repo from claiming the domain.

## Consequences

- School web filters must allow `blockduino.app` (ARCHITECTURE.md, "What
  district IT has to do"), and `SerialAllowUsbDevicesForUrls` should list
  `https://blockduino.app`.
- A short, memorable URL for students; the service worker and compiler cache
  are per origin, so they start fresh on the new domain (one download).
- If Cloudflare's proxy is turned on later, set SSL/TLS to "Full (strict)"
  first, and only after GitHub's certificate has been issued.
