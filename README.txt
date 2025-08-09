Latvian Root Flashcards — Web PWA
==================================
- Offline-first PWA (installable). No server required.
- IndexedDB storage for large decks (tens of thousands of cards).
- CSV + NDJSON import; SM‑2 spaced repetition; root-aware browsing.

Deploy (GitHub Pages)
---------------------
1) Create a public repo and upload this folder to the repo root.
2) GitHub → Settings → Pages → Build and deployment → Source: Deploy from a branch. Branch: main. Folder: /(root).
3) Open the URL in your browser. Add to Home Screen if you want the app icon.

Exhaustive Pack
---------------
This build includes a loader for a big dataset (CSV or NDJSON). Format columns:
root,root_gloss,lemma,pos,meaning,front,back,frequency
Only front/back are required, but including root enables family study.

Backups
-------
Use the Backup tab to export/import your data as JSON.
