# Step 11: Photos and logos

This file covers section 26 of `mvp.txt`.

## Decisions

1. The table `images` keeps one small WebP copy (256 x 256) for each person or organisation. No file store is necessary.
2. `sharp` makes a new copy of each image. Thus, location data and other hidden data go away (rule 26.8).
3. The content of the file gives its format, not its name. PNG, JPEG and WebP below 2 MB are correct (rule 26.6).
4. An image shows only to a signed-in person, and only while its owner is active. An erasure removes it.
5. The browser asks for each image again (`no-cache` with an `ETag`). Thus, a removed image goes away immediately.

## Logo from an address

- `fetchPublic` accepts only public HTTPS addresses. It connects to the address that it examined, and examines each redirect again (rule 26.7).
- For a website, the platform looks for `apple-touch-icon`, then `icon`. It shows the logo, and the person confirms it (rule 26.3).
- Before the use of a logo from a website, the domain must have a TXT record: `_dh.<domain>` with `dh-organisation=<id>` (rule 26.4).

## Misuse

- A person reports the profile (rule 26.10). An administrator suspends the account, and the image is hidden.

## HTTP API

- `GET /api/v1/images/:id`, `PUT|DELETE /api/v1/me/photo`.
- `PUT|DELETE /api/v1/organisations/:id/logo`, `POST /api/v1/organisations/:id/logo/find`, `/copy`.
