<!-- showcase:banner:start -->
<p align="center">
  <img src="docs/images/banner.png" alt="guildboard by CompleteTech LLC" width="100%">
</p>
<!-- showcase:banner:end -->

<!-- showcase:nav:start -->
**CompleteTech Discord Apps** · [All repositories](https://github.com/CompleteTech-DiscordApps) · [Docs](docs/) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
<!-- showcase:nav:end -->

<div align="center">

# Guildboard

<!-- showcase:badges:start -->
![Language Python](https://img.shields.io/badge/language-Python-1E3A8A)
![Type Workspace](https://img.shields.io/badge/type-Workspace-005ADD)
![License MIT](https://img.shields.io/badge/license-MIT-64748B)
<!-- showcase:badges:end -->

<!-- showcase:tagline:start -->
<!-- showcase:tagline:generated sha256=15ef54fc541beeb0e780aa0515be3bdeeac4a3b8530f64a081e69f6f8ae82456 -->
**Manage deployment configuration and documentation for Guildboard.**
<!-- showcase:tagline:end -->

</div>

---

## About

Guildboard is an open-source project for a moderated, collaborative whiteboard inside Discord.

<a id="foundation-status"></a>

## Install

```bash
npm install
```

## Quick Start

To get started, follow [T8 bot installation and administration research](docs/research/t8-bot-administration-research.md).

## Usage

For operating instructions, see [Consequences and validation](docs/adr/0002-server-authority-and-interactions.md#consequences-and-validation).

## Notes

### Repository status

The current foundation provides a lockfile-based workspace build, import-boundary checks, a pure configuration parser and local verification fixtures. The Activity, API and bot workspaces are scaffolds. There is no runnable Guildboard application, public website, Discord installation link or production deployment.

Follow the [development setup](docs/development.md) to build and test the foundation on Linux. It requires Git, Node.js 24 with npm, and Python 3.11 or later.

<a id="planned-system"></a>

### Planned system

The planned React/TypeScript Activity sends board requests over HTTPS/WSS. The server verifies Discord and session evidence, derives tenant scope and enforces current access policy. The API and bot route authorized board and moderation intent through the shared command service. Board state, revisions and receipts use private SQL, and assets use private persistent storage. The production target is a GoDaddy Linux VPS with Nginx HTTPS/WSS.

- [Architecture and interaction flows](docs/architecture.md)
- [Accepted T0 boundaries and foundation evidence](docs/workstreams/T0.md#t0-integration-and-handoff)
- [MVP acceptance traceability](planning/MVP-ACCEPTANCE.md)

### Contribute

- [Contribution process](CONTRIBUTING.md)
- [Security reporting](SECURITY.md)
- [Engineering & Delivery Project](https://github.com/users/CompleteDotTech/projects/7)
- [Canonical backlog](planning/guildboard-backlog.json)
- [Verified bootstrap report](planning/BOOTSTRAP-REPORT.md)
- [Live audit artifacts](planning/audit/)

## License

Original repository content is available under the [MIT license](LICENSE). Review dependency, asset and redistribution terms before adoption.

<!-- showcase:credit:start -->
<!-- generated-by: github-showcase-skill v=1.0.0 std=ct-std-v1 -->
<p align="center"><sub>README styled with <a href="https://github.com/CompleteTech-Skills/github-showcase-skill">github-showcase-skill</a> by CompleteTech LLC · <a href="https://github.com/CompleteTech-Skills/github-showcase-skill#quick-start">Get the skill</a></sub></p>
<!-- showcase:credit:end -->

<!-- showcase:footer:start -->
<p align="center">
  <a href="https://www.complete.tech">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/CompleteTech-Skills/github-showcase-skill/main/assets/brand/logo-dark.png">
      <img src="https://raw.githubusercontent.com/CompleteTech-Skills/github-showcase-skill/main/assets/brand/logo.png" alt="CompleteTech LLC" width="200">
    </picture>
  </a>
  <br>
  Built by <a href="https://www.complete.tech">CompleteTech LLC</a> · Innovation at Every Integration
</p>
<!-- showcase:footer:end -->
