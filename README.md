# Check Watched Episodes (Seanime plugin)

Marks the episodes you have watched on the anime page.

## What it does
- **Big episode cards:** a semi-transparent box over the image with "Watched" in green.
- **Small episode list:** the same box with a green check mark.
- **Number at the top** of the anime page (the `0/12`) shows how many episodes are checked.
- An episode is checked automatically once about **85%** of it has been played, so watching only a minute does not count. Episodes AniList already counts as watched are checked too. Seanime already updates AniList by itself, so this plugin does not touch AniList for automatic marks.

## Tray (Tray Plugins, then Check Watched Episodes)
- **Show marks on:** only anime you are currently watching, or all anime you have watched (anything tracked on AniList).
- When an anime page is open, the tray shows the anime name and:
  - **Mark episodes as watched:** enter a number; episodes 1 up to it are checked and your AniList progress is updated. An error is shown if the number is higher than the episode count.
  - **Delete all checked episodes:** removes every mark. Display only, AniList is not changed.
  - **Delete checked episodes:** enter a from and to number; removes the marks in that range. Display only, AniList is not changed. An error is shown if a number is higher than the episode count.

## Install
Extensions, Add extension, paste:
`https://raw.githubusercontent.com/Naluks/check-watched-episodes/main/check-watched-episodes.json`

Then grant the permissions in the Extensions page. For automatic marking, turn on "Enable watch history" in Seanime's settings.

## Files
`code.js`, `check-watched-episodes.json`, `icon.png` (the tray icon) and this README all go in the root of the repository.

## Notes
- Marks are stored in the plugin's own storage. They are not synced to AniList except through "Mark episodes as watched".
- Specials (episodes without a progress number) are not marked.
- If an anime's episode count is unknown (some airing shows), the upper limit check is skipped.
