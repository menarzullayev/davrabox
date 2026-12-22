# Held items (need people, money, permits or hardware)

| Item | Needed from | Prepared so far |
|---|---|---|
| Trademark registration (classes 9, 38, 42) and Madrid filing | user / IP lawyer | name davrabox free on .uz, .com, Telegram (2026-11-23); Instagram/Facebook/registry name unchecked |
| Company (MChJ), IT Park residency | user | none |
| Data-localisation legal opinion (plan says all personal data in UZ; 2026 amendments appear narrower) | IT lawyer | none |
| Cryptography permit/expertise question | IT lawyer | none |
| Independent pentest, ISO 27001 / SOC 2 audit | external firms, budget | none |
| Data-centre provider, production servers, 1-2 Gbit link | user, budget | LAN/PC hosting for now |
| EV code-signing cert, Apple Developer account | user, budget | none |
| Hiring, sales, support, 24/7 on-call | user | none |
| Figma design system (UI kit, brand identity, logo) | designer/user | design tokens with WCAG-tested light/dark palettes in packages/design-tokens |
| Wazuh SIEM host (about 4 GB RAM) | user, server | none |
| Staging cluster, remote repository | user | Helm chart validated on kind, Terraform validated; ArgoCD frozen per [ADR 0001](adr/0001-compose-is-the-deployment.md) |
| Media for participants outside the LAN (UDP/TCP reach to the server or a TURN relay on a public IP) | user: public IP / port forwarding or a small VPS (paid, needs approval) | staging2 (a cloud VM with a public address) carries media directly; the Cloudflare tunnel of the earlier LAN setup carried web and signalling only |
| Media through TURN end to end, and TURN over TLS on 443 | a Linux host or public IP with media ports reachable, a domain and certificate | TURN with 20 relay ports (BUG_REGISTER R-002); TURN over TLS on 443 runs on staging2 through the shared-host overlay (R-003), not yet checked from behind a UDP-blocking firewall; Helm values for UDP and TLS; firewall-mode switch in the app |
| Real capacity and quality numbers (100-300 participants per node, KPIs under load) | a separate load-generator machine and a dedicated Linux media server | measured on a two-core arm64 runner, results and limits in `docs/capacity.md`; not measured on the production host itself |
| Desktop code signing (Windows EV certificate, Apple Developer ID and notarisation) and a signed auto-update channel | user, budget | unsigned builds for Windows, macOS and Linux build in CI with verified fuses |
