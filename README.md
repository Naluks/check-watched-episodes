# Check Watched Episodes

> See at a glance which episodes you have watched.

Check Watched Episodes puts a green **Watched** mark on the episodes of an anime page, based on your real viewing and on AniList.

| | |
| --- | --- |
| **ID** | `check-watched-episodes` |
| **Author** | Naluks |
| **Language** | Multi-language, written in JavaScript |
| **Manifest URL** | `https://raw.githubusercontent.com/Naluks/check-watched-episodes/main/check-watched-episodes.json` |
| **Website** | https://github.com/Naluks/check-watched-episodes |

## Features

- **Big episode cards:** a semi-transparent box with **Watched** in green.
- **Episode list:** the same box with a green check mark.
- **Counter** at the top of the anime page shows how many episodes are checked.
- An episode is checked once about **85%** of it has been played. Episodes AniList already counts as watched are checked too (a completed show is checked in full).
- **Rewatching:** finishing episode 1 of a Completed anime sets it to **Rewatching** on AniList and clears the old marks. Finishing the last episode adds **+1 to AniList's rewatch counter**.
- **Plugin tray:**
  - **Sync AniList** reads your whole list again.
  - **Show marks on** only anime you are watching, or all anime.
  - **Mark episodes as watched** (episodes 1 to N, also updates AniList progress).
  - **Delete all / a range of checked episodes** (display only) with an undo button.

## Requirements

- **Seanime 3.x** with plugin support (developed and tested on 3.10).
- *Enable watch history* turned on in Seanime's settings (for automatic marking).
- An **AniList account** logged in to Seanime.

## Recommended companions

- [Entry Page Tools](https://github.com/Naluks/seanime-entry-page-tools): has the same rewatch engine. With both installed a shared lock makes each step happen only once.

## Installation

1. In Seanime, open **Extensions**.
2. Click **Add extension** and paste this manifest URL:

   ```
   https://raw.githubusercontent.com/Naluks/check-watched-episodes/main/check-watched-episodes.json
   ```

3. Click **Find**, then **Install**.
4. Open the plugin's permission prompt and **grant every permission** it lists (see [Permissions](#permissions) for why each one is needed).
5. Reload the page (**Ctrl+R**) so the plugin starts.

**Updating:** Seanime may not update plugins that use the script permission by itself. If a new version is not picked up, remove the plugin and add it again with the same URL, then reload and grant the permissions again.

## Permissions

| Permission | Why it is needed |
| --- | --- |
| `storage` | Keeps the marks and a copy of your list so marks appear instantly. |
| `anilist` | Reads your list and episode counts. |
| `database`, `anilist-token` | Reads your whole list, and sets Rewatching / the rewatch counter. |

## How to use it

1. Open any anime page: marks appear automatically.
2. Open the plugin tray (**Tray Plugins**, then **Check Watched Episodes**) to sync, filter or edit marks.

## Good to know

- Marks are stored in the plugin's own storage. They are not sent to AniList except through *Mark episodes as watched* and the rewatch handling.
- Specials (episodes without a progress number) are not marked.
- If an anime's episode count is unknown (some airing shows), the upper limit check is skipped.
- After updating from an older version, grant the permissions again.

## Changelog

- **1.6.0** - Removing marks by hand now also removes the faded look of the episode card. Lowering the episode counter by hand now clears the checks above the new number. The current progress is read from Seanime's own copy of your list, so changes show within a couple of seconds. Fixed the status being read wrongly in the rewatch counter.
- **1.5.1** - Marking episodes of a **releasing** anime no longer sets it to Completed in Seanime and AniList. The plugin only sends the real episode total, never the number of aired episodes.

## More plugins by Naluks

| Plugin | What it does |
| --- | --- |
| [Entry Page Tools](https://github.com/Naluks/seanime-entry-page-tools) | Watch/Continue button, AniList editor, episode tools and skip buttons on every anime page |
| [Sequel Alert](https://github.com/Naluks/seanime-sequel-alert) | Never miss the sequel of an anime you finished |
| [Planning Watch](https://github.com/Naluks/seanime-planning-watch) | A page that reminds you what to start and what to resume |
| [Studio Follow](https://github.com/Naluks/seanime-studio-follow) | Follow studios and staff, browse everything they made |
| [For You](https://github.com/Naluks/seanime-for-you) | Personal recommendations from your highest rated anime |
| [Exclude Anime on List](https://github.com/Naluks/Remove-anime-already-on-list) | Hide anime you already have from Home carousels |
| [Recently Watched](https://github.com/Naluks/Recently-watched-seanime) | A "Recently watched" row on your Home screen |
| [Hover Redesign](https://github.com/Naluks/seanime-hover-redesign) | A cleaner hover card on every poster |

---
Made by [Naluks](https://github.com/Naluks). Found a bug or have an idea? [Open an issue](https://github.com/Naluks/check-watched-episodes/issues).
