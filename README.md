# Check Watched Episodes (Seanime plugin)

Marks the episodes you have watched on the anime page.

## What it does
- **Big episode cards:** a semi-transparent box over the image with "Watched" in green.
- **Small episode list:** the same box with a green check mark.
- **Number at the top** of the anime page (the `0/12`) shows how many episodes are checked.
- An episode is checked automatically once about **85%** of it has been played, so watching only a minute does not count. Episodes AniList already counts as watched are checked too, for every anime on your list, including shows you finished before installing the plugin (a completed show is checked in full). Your whole AniList list is read with your AniList token when Seanime starts and every 10 minutes (and at start only if the saved copy is older than 10 minutes), and a copy is saved in the plugin's storage, so the marks show up instantly when a page opens. "Only anime I'm currently watching" follows your Watching and Rewatching lists on AniList. Seanime already updates AniList by itself, so this plugin does not touch AniList for automatic marks.

## Tray (Tray Plugins, then Check Watched Episodes)
- **Sync AniList** (top right): reads your whole AniList list again right now. The line under it shows how many anime were synced, or what went wrong.
- **Show marks on:** only anime you are currently watching, or all anime on your AniList. Switching never loses marks.
- When an anime page is open, the tray shows the anime name and:
  - **Mark episodes as watched:** enter a number; episodes 1 up to it are checked and your AniList progress is updated. An error is shown if the number is higher than the episode count.
  - **Delete all checked episodes:** hides every mark. Display only, AniList is not changed. A button "N episodes deleted - re-check episodes" appears under it to bring them back.
  - **Delete checked episodes:** enter a from and to number; hides the marks in that range, then clears the boxes. A button "x-x episodes deleted - re-check episodes" appears to bring them back. Display only, AniList is not changed. An error is shown if a number is higher than the episode count.
  - Watching a deleted episode again (about 85%) checks it again.

## Rewatching (v1.5.0)
- When you finish episode 1 of an anime that is **Completed**, the plugin sets it to **Rewatching** on AniList (progress 1). Seanime itself never does this, because it ignores episodes you have already seen.
- The old marks (checked, deleted and undo history) of that anime are cleared, and the episodes are checked again one by one as you watch them.
- When you finish the last episode of a rewatch, AniList's rewatch counter goes up by one. A one-episode anime just gets its counter raised.
- Entry Page Tools has the same engine. With both installed, a shared lock makes sure each step happens only once.

## Install
Extensions, Add extension, paste:
`https://raw.githubusercontent.com/Naluks/check-watched-episodes/main/check-watched-episodes.json`

Then grant all permissions in the Extensions page, including **AniList token** and **Database**: they are needed to read your whole list. After updating from an older version, grant them again. For automatic marking, turn on "Enable watch history" in Seanime's settings.

## Files
`code.js`, `check-watched-episodes.json`, `icon.png` (the tray icon) and this README all go in the root of the repository.

## Notes
- Marks are stored in the plugin's own storage. They are not synced to AniList except through "Mark episodes as watched".
- Specials (episodes without a progress number) are not marked.
- If an anime's episode count is unknown (some airing shows), the upper limit check is skipped.
