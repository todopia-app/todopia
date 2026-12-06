# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. E-mail **hello@todopia.app** with "Security" in the
subject, and include:

- what an attacker can do, and what they need first (an account, a shared list, network access);
- the steps to reproduce it, or a proof of concept;
- the version or commit, and whether it affects todopia.app, a self-hosted instance, or both.

You'll get a reply within three working days. We'll keep you posted while we fix it, and credit you in the release
notes unless you'd rather stay anonymous. Please give us a reasonable time to ship a fix before you publish anything.

## Supported versions

Fixes land on `main` and in the next release. todopia.app runs the latest release. If you self-host, update to the
latest image (`docker compose pull && docker compose up -d`); older releases don't get backported fixes.

## Scope

In scope: the server, the web app, the Android and iOS apps, the self-host images and their default configuration.

Out of scope: problems that need a compromised device or browser, denial of service by volume, missing security
headers with no demonstrated impact, and reports from automated scanners without a working exploit.
