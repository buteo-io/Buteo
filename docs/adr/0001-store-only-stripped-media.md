# Store only stripped, downscaled media; keep no originals

Uploaded photos and videos were stored and served byte-for-byte, so EXIF GPS in shared files bypassed the share link's location blur. On upload we now read capture time, position and the original's hash into the media row, then replace the file: images are re-encoded to JPEG (long edge 2560 px, no metadata, HEIC converted), videos are re-wrapped without metadata. The original is not kept. Buteo is a travel log, not a photo backup: the phone or photo library holds the originals, and a 4 GB / small-disk VPS cannot afford a second full-size copy of every photo.

## Considered Options

- **Keep the original, strip only when serving through a share link**: needs a conversion on every share request or a cache that is a second copy of everything, and the leak returns the moment any new serving path forgets to strip.
- **Strip in the browser before upload**: HEIC and MOV are impractical to rewrite in the browser, and files from other clients or already on disk stay exposed.

## Consequences

- Full-resolution originals and their full EXIF cannot be recovered from Buteo. Anything needed later (capture time, precise position, hash for duplicate detection) must be extracted at upload time and stored on the media row.
- Duplicate detection compares the hash of the uploaded original, not of the stored file.
