# Security policy

## Reporting a problem

Please report a security problem privately, not in a public issue. On GitHub, open the repository's **Security** tab and choose [**Report a vulnerability**](https://github.com/richardadalton/pathwrite/security/advisories/new). Only you and the maintainer can see the report.

Say which package and version it affects, and how to reproduce it. A small example helps most.

You will get a reply within **five working days**. It will say whether the problem is confirmed and what happens next. Once a fix is released, the problem is published as a GitHub security advisory, with credit to you if you want it.

## Which versions are fixed

The latest release. From 1.0, see [What 1.0 promises](docs/reference/stability.md) for how long an older major version gets fixes.

## What to know when you use Pathwrite

Pathwrite runs in the user's browser or app. Its guards and validation are there to help the user, and anyone can get round them, so check what you receive on your server too. A saved draft holds whatever the user typed: `LocalStorageStore` keeps it on their device, unencrypted.
