# Label-reading test on real photos

How well does the app read real ingredient lists? Open Food Facts holds millions of shoppers' label photos, each
with the list typed by hand and Google Cloud Vision's reading of the photo. This test sends that reading through the
app's own steps (find the list in the photo, take the text in the box, parse, match) and compares the ingredients
found with the typed list. It exercises everything after the phone's text reader: finding the list, sideways and
upside-down text, columns, cut-off headings, missing commas, spelling fixes, matching.

The phone uses ML Kit, not Google Cloud Vision. Both read similar text but split blocks and lines a little
differently, so treat the numbers as a guide to the app's own code, not to the phone's reader.

```bash
npm run ocr:sample                       # ~6000 labelled products from the data export (about 3 minutes)
npm run ocr:eval                         # fetches readings (cached in tools/cache/), prints the scores
npm run ocr:eval -- --limit 1500 --show 10   # quicker; show the 10 labels where the box lost the most
npm run ocr:eval -- --lang fr            # one language
```

What the numbers mean:
- **list found**: the app found an ingredient list in the photo.
- **ingredients read: app**: typed ingredients the app recognised from the photo (labels in several languages:
  the section you'd pick on the review screen).
- **whole photo**: the same, reading all the text in the photo; about the most the photo holds (it's often a
  different pack version or a partial photo).
- **extras per label**: ingredients the app found that the typed list doesn't have (misreads, or a typed list that's
  incomplete).
- **labels >=90%**: labels where the app got at least 90% of the typed list.

Needs network access to static.openfoodfacts.org (and the S3 bucket it redirects to) and images.openfoodfacts.org.
Results per label go to tools/out/ocr-eval.jsonl.
