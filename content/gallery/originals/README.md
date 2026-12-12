# Galerie 26 — original photographs

Place the untouched photographs of the paintings here, named by permanent id:

    g26-001-original.jpg        the whole painting (required for publication)
    g26-001-detail-01.jpg       optional details, numbered 01, 02, …

`.jpg`, `.png` and `.tif` are accepted. These files are never modified and are not committed to git —
keep the master copies in the owners' archive. See docs/gallery-import.md.

## Committed exception — the photographs supplied on 11 December 2026

The `g26-0NN-original.png` masters stay out of git. What they are made from is committed, so the
exhibition can be rebuilt after any workspace reset:

    source/foto-01.webp … foto-15.webp   the fifteen prepared photographs exactly as supplied
                                         (Foto N = g26-0NN); source/prep-log.json holds each crop
    named/<original filename>.webp       the owners' named camera photographs, unchanged
    named/ARTWORK-MAPPING.md             the list that came with them (not authoritative on its own)
    named/identity-match.json            the feature-matching evidence: named file ↔ Foto N ↔ id

Rebuild a master: crop `source/foto-NN.webp` to the box in `prep-log.json` (fully opaque pixels only),
then turn it as its `rotate` field says (`ccw90` = 90° counter-clockwise, `cw90` = 90° clockwise; absent = as is),
save as `g26-0NN-original.png` with its sRGB profile, then run the importer. See
docs/galerie-26-handover.md § −2.
