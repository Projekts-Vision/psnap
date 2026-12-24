# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| `1.0.x` | Yes       |

## Reporting a Vulnerability

Please **do not** disclose security vulnerabilities in public issues, pull requests, or discussion threads.

Report vulnerabilities privately through GitHub Security Advisories:

- **Private Security Advisory:** [github.com/Projekts-Vision/psnap/security/advisories/new](https://github.com/Projekts-Vision/psnap/security/advisories/new)

When reporting, please include:

- A clear description of the vulnerability and potential impact.
- Steps to reproduce using a local fixture or synthetic data (do not include real user screenshots, credentials, or sensitive URLs).
- Extension version, Chromium version, and operating system.

## Scope & Threat Model

P-Snap processes untrusted web pages and user-imported `.psnap` ZIP archives locally. High-priority security areas include:

- **Message boundary validation:** Spoofed or malformed messages from content scripts/pages rejected by Zod envelope validation and sender/tab checks.
- **`.psnap` archive handling:** Path traversal (`../`, absolute paths, Windows drive letters), decompression bombs, oversized entries, spoofed MIME magic bytes, executable payloads, and SVG `<script>` injection.
- **Permanent redaction integrity:** Ensuring sanitized rasters, thumbnails, previews, and `.psnap` exports retain zero original sensitive pixels.
- **Capture Recipes:** Strict declarative schema validation rejecting arbitrary JavaScript or background surveillance.
- **Privileged sessions:** Guaranteed `chrome.debugger` detach and DOM/style restoration in `finally` paths on success, cancellation, or failure.
- **Least-privilege permissions & CSP:** Strict MV3 Content Security Policy with zero remote code execution and zero `unsafe-eval`.
- **Logging hygiene:** Redacting logger never emits raw screenshot bytes, page text, or URL query parameters/tokens.

See [docs/security/threat-model.md](docs/security/threat-model.md) for the full threat matrix.

## Disclosure Expectations

- Initial acknowledgment target: within 5 business days.
- Please keep findings confidential until a fix and advisory are coordinated.
