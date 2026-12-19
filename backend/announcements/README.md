# What's new updates

After each major change to the platform, add one file here in the same pull request as the change.
Everyone it affects sees it once in a pop-up on the website (and students in the Android app),
and it stays in the "What's new" list afterwards. Only a backend deploy is needed; no app release.

## Writing one

1. Copy the newest file and rename it `<YYYY-MM-DD>-<short-name>.js`. The `id` inside must match the file name.
2. Set `date` (the release date) and a short `title`.
3. Add a card only for each role the change affects: `student`, `campus_poc`, `coordinator`, `manager`.
   A role without a card never sees the update. Write each card for that role, about how it affects them:
   - `whatItIs`: one or two sentences, plain words.
   - `howItHelps`: 1 to 5 short points, from that person's point of view.
   - `steps` (optional): up to 8 steps to use it, or for students, how to read what they see.
   - `title` (optional): a different title for this role.
   - `showMe` (optional): a button. `label`, plus `web` (a website path such as `/coordinator/jobs`;
     required for staff) and, for students, `app` (an Android app tab: `home`, `jobs`, `alerts`, `profile`, `more`).
4. Run `npm run test:whats-new` from `backend/`. It fails if a card is missing a part or a role or path is wrong.

The pop-up shows unseen updates from the last 30 days (set `WHATS_NEW_POPUP_DAYS` to change it), at most 3 at a time.
Never edit an update's `id` after it ships: people who saw it would see it again.
