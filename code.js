/// <reference path="./plugin.d.ts" />
/// <reference path="./app.d.ts" />
/// <reference path="./core.d.ts" />

// Check Watched Episodes
// Marks the episodes you have watched on the anime page, and lets you manage the marks from the tray.
//
// How the marks are decided, for one anime:
//   shown = (episodes up to your AniList progress, or checked by playback / "Mark episodes") minus the ones you deleted here.
// Deleting only hides marks in this plugin. It never changes AniList.

function init() {
    // ------------------------------------------------------------------ rewatch counting (shared with Entry Page Tools)
    // Seanime never updates the progress of an episode you have already seen, so it never counts a rewatch.
    // These hooks add one to AniList's rewatch counter when you finish the last episode of a rewatch.
    // Entry Page Tools has the same code: a shared lock makes sure it only counts once when both are installed.
    // Hook callbacks run in their own VM, so each one is self-contained.
    $app.onPreUpdateEntryProgress((e) => {
        try {
            let entry = null
            const collection = $anilist.getAnimeCollection(false)
            const lists = (collection && collection.MediaListCollection && collection.MediaListCollection.lists) || []
            for (let i = 0; i < lists.length && !entry; i++) {
                const entries = lists[i].entries || []
                for (let j = 0; j < entries.length; j++) {
                    if (entries[j].media && entries[j].media.id === Number(e.mediaId)) {
                        entry = entries[j]
                        break
                    }
                }
            }
            const total = Number(e.totalCount) || 0
            if (entry && String(entry.status) === "REPEATING" && total > 0 && Number(e.progress) >= total) {
                const key = "rewatch.finish." + Number(e.mediaId)
                const existing = $store.get(key)
                if (!existing || Date.now() - Number(existing.at || 0) > 60000) {
                    $store.set(key, { repeat: Number(entry.repeat) || 0, at: Date.now() })
                }
            }
        }
        catch (err) {
            console.error("check-watched-episodes: rewatch check failed", err)
        }
        e.next()
    })

    $app.onPostUpdateEntryProgress((e) => {
        try {
            const key = "rewatch.finish." + Number(e.mediaId)
            const flag = $store.get(key)
            if (flag && flag.at && Date.now() - Number(flag.at) < 60000) {
                $store.set(key, null)
                $anilist.updateEntryRepeat(Number(e.mediaId), (Number(flag.repeat) || 0) + 1)
                $anilist.refreshAnimeCollection()
                console.log("check-watched-episodes: rewatch counted for " + Number(e.mediaId))
            }
        }
        catch (err) {
            console.error("check-watched-episodes: could not count the rewatch", err)
        }
        e.next()
    })
    $ui.register((ctx) => {
        // An episode counts as watched when this share of it has been played
        const THRESHOLD = 0.85
        const POLL_MS = 5000
        const INFO_TTL = 30000
        const MAX_BATCHES = 10

        const ICON = "https://raw.githubusercontent.com/Naluks/check-watched-episodes/main/icon.png"

        const BIG = "[data-episode-card]"
        const SMALL = "[data-episode-grid-item]"
        const HEADER_BADGE = "[data-media-page-header-progress-badge]"
        const HEADER_NUMBER = "[data-media-page-header-progress-badge-progress]"
        const HEADER_OURS = "[data-cwe-progress]"

        // ------------------------------------------------------------------ storage

        // Stored values come back as Go objects, whose arrays cannot be changed in place: copy them into plain ones
        function load(key, fallback) {
            try {
                const value = $storage.get(key)
                return value ? JSON.parse(JSON.stringify(value)) : fallback
            }
            catch (e) {
                return fallback
            }
        }

        const settings = Object.assign({ mode: "current" }, load("settings", {}))
        const handled = load("handled", {}) // mediaId -> time of the last watch-history item taken into account

        // mediaId -> { extra: [episodes checked by playback or by hand], deleted: [episodes hidden here], batches: [...] }
        const marks = load("marks", {})
        if (!Object.keys(marks).length) {
            // Marks from the first versions of the plugin
            const old = load("watched", {})
            Object.keys(old).forEach((id) => {
                if (old[id] && old[id].eps && old[id].eps.length) marks[id] = { extra: old[id].eps.slice(), deleted: [], batches: [] }
            })
            if (Object.keys(marks).length) $storage.set("marks", marks)
        }

        function saveMarks() {
            $storage.set("marks", marks)
        }

        function saveHandled() {
            $storage.set("handled", handled)
        }

        function rec(id) {
            if (!marks[id]) marks[id] = { extra: [], deleted: [], batches: [] }
            const r = marks[id]
            if (!r.extra) r.extra = []
            if (!r.deleted) r.deleted = []
            if (!r.batches) r.batches = []
            return r
        }

        function toMillis(time) {
            if (!time) return 0
            if (typeof time.unixMilli === "function") return time.unixMilli()
            return Date.parse(String(time)) || 0
        }

        // ------------------------------------------------------------------ AniList

        // Your whole AniList list, kept in memory and saved here so the marks are there the moment a page opens.
        // mediaId -> { status, progress, episodes, title }
        const library = {}
        const saved = load("library", {})
        Object.keys(saved).forEach((key) => { library[key] = saved[key] })
        let librarySynced = 0
        let librarySavedAt = Number(load("libraryAt", 0)) || 0
        // When AniList says "rate limited", stop asking for a while
        let backoffUntil = 0
        const missingAt = {} // mediaId -> when the lookup last failed

        function limited(e) {
            if (/rate|429|too many|cooldown/i.test(String(e))) backoffUntil = Date.now() + 5 * 60 * 1000
        }
        let libraryCount = Object.keys(library).length
        let hasToken = true
        let syncProblem = ""
        const mediaCache = {} // mediaId -> { episodes, title }

        function getToken() {
            try {
                return String($database.anilist.getToken() || "")
            }
            catch (e) {
                return ""
            }
        }

        function gql(query, variables) {
            const res = $anilist.customQuery({ query: query, variables: variables }, getToken())
            if (res && res.errors && res.errors.length) throw new Error(String(res.errors[0].message))
            return res && res.data ? res.data : res
        }

        function pickTitle(title) {
            title = title || {}
            return String(title.userPreferred || title.romaji || title.english || "")
        }

        // Reads your whole list straight from AniList with your token
        function fetchFromToken() {
            if (!getToken()) {
                hasToken = false
                return null
            }
            hasToken = true
            let userId = load("userId", 0)
            if (!userId) {
                const viewer = gql("query{Viewer{id}}", {})
                userId = viewer && viewer.Viewer && viewer.Viewer.id
                if (!userId) throw new Error("no user")
                $storage.set("userId", userId)
            }
            const data = gql("query($u:Int){MediaListCollection(userId:$u,type:ANIME){lists{entries{mediaId status progress media{episodes title{userPreferred romaji english}}}}}}", { u: userId })
            const lists = (data && data.MediaListCollection && data.MediaListCollection.lists) || []
            const out = {}
            lists.forEach((list) => {
                (list.entries || []).forEach((entry) => {
                    const id = entry.mediaId || (entry.media && entry.media.id)
                    if (!id) return
                    out[id] = {
                        status: String(entry.status || ""),
                        progress: entry.progress || 0,
                        episodes: (entry.media && entry.media.episodes) || 0,
                        title: pickTitle(entry.media && entry.media.title),
                    }
                })
            })
            return out
        }

        // Seanime's own copy of your lists
        function fetchFromSeanime() {
            const data = $anilist.getAnimeCollection(false)
            const lists = (data && data.MediaListCollection && data.MediaListCollection.lists) || []
            const out = {}
            lists.forEach((list) => {
                (list.entries || []).forEach((entry) => {
                    if (!entry.media) return
                    // The list a media sits in is its status; custom lists carry no status
                    const status = String(list.status || entry.status || "")
                    if (!list.status && out[entry.media.id]) return
                    out[entry.media.id] = {
                        status: status,
                        progress: entry.progress || 0,
                        episodes: entry.media.episodes || 0,
                        title: pickTitle(entry.media.title),
                    }
                })
            })
            return out
        }

        // Returns true when something changed
        // thorough: also merge Seanime's own copy of your lists (slower)
        function syncLibrary(thorough) {
            let fromToken = null
            let fromSeanime = null
            syncProblem = ""
            if (Date.now() < backoffUntil) {
                syncProblem = "AniList is rate limited: trying again in a few minutes."
                return false
            }
            try {
                fromToken = fetchFromToken()
            }
            catch (e) {
                limited(e)
                syncProblem = "Could not read your list from AniList: " + e
                console.warn(syncProblem)
            }
            if ((thorough || !fromToken) && Date.now() >= backoffUntil) {
                try {
                    fromSeanime = fetchFromSeanime()
                }
                catch (e) {
                    limited(e)
                    console.warn("Could not read Seanime's collection", e)
                }
            }
            if (!fromToken && !fromSeanime) {
                if (!syncProblem) syncProblem = "Could not read your list."
                return false
            }
            if (!fromToken && !hasToken && !syncProblem) syncProblem = "No AniList token: using Seanime's copy of your list."
            else if (!fromToken && !syncProblem) syncProblem = "Using Seanime's copy of your list."
            // Without a fresh answer from AniList, keep what is saved for anime Seanime's copy does not have
            const keep = {}
            if (!fromToken) Object.keys(library).forEach((id) => { keep[id] = library[id] })

            const next = {}
            Object.keys(keep).forEach((id) => { next[id] = keep[id] })
            if (fromSeanime) Object.keys(fromSeanime).forEach((id) => { next[id] = fromSeanime[id] })
            // AniList's own answer is the freshest
            if (fromToken) Object.keys(fromToken).forEach((id) => { next[id] = fromToken[id] })

            // A rewatch began (Completed -> Rewatching, or the progress went back): forget the marks of the last watch
            Object.keys(next).forEach((id) => {
                const was = library[id]
                const now = next[id]
                if (was && now.status === "REPEATING" && (was.status !== "REPEATING" || now.progress < was.progress)) resetMarks(id)
            })

            const before = JSON.stringify(library)
            Object.keys(library).forEach((id) => { delete library[id] })
            Object.keys(next).forEach((id) => { library[id] = next[id] })
            librarySynced = Date.now()
            librarySavedAt = librarySynced
            $storage.set("libraryAt", librarySavedAt)
            libraryCount = Object.keys(library).length
            if (JSON.stringify(library) === before) return false
            $storage.set("library", library)
            return true
        }

        function mediaInfo(id) {
            if (mediaCache[id]) return mediaCache[id]
            const entry = library[id]
            const info = { episodes: entry ? entry.episodes || 0 : 0, total: entry ? entry.episodes || 0 : 0, title: entry ? entry.title || "" : "" }
            // A failed lookup is not repeated for 10 minutes (this runs on every redraw)
            const recentlyFailed = missingAt[id] && Date.now() - missingAt[id] < 10 * 60 * 1000
            if ((!info.episodes || !info.title) && !recentlyFailed && Date.now() >= backoffUntil) {
                try {
                    const media = $anilist.getAnime(id)
                    if (media) {
                        if (!info.title) info.title = pickTitle(media.title)
                        // total = the real number of episodes (0 while unknown); episodes = what can be marked right now
                        if (!info.total) info.total = media.episodes || 0
                        if (!info.episodes) info.episodes = media.episodes || (media.nextAiringEpisode && media.nextAiringEpisode.episode ? media.nextAiringEpisode.episode - 1 : 0) || 0
                    }
                }
                catch (e) {
                    limited(e)
                    console.warn("Could not read the anime " + id, e)
                }
                if (!info.episodes && !info.title) missingAt[id] = Date.now()
                else if (!info.episodes) missingAt[id] = Date.now()
            }
            if (info.episodes || info.title) mediaCache[id] = info
            return info
        }

        // Seanime's own copy of the list changes at once when you edit the counter by hand, while the saved library is only
        // refreshed now and then: read the current status and progress from Seanime's copy (remembered for 1.5 seconds)
        const freshMemo = {}
        let collMap = null
        let collAt = 0
        // One pass over Seanime's copy of the list serves every anime for 1.5 seconds
        function collectionMap() {
            if (collMap && Date.now() - collAt < 1500) return collMap
            const map = {}
            try {
                const collection = $anilist.getAnimeCollection(false)
                const lists = (collection && collection.MediaListCollection && collection.MediaListCollection.lists) || []
                for (let i = 0; i < lists.length; i++) {
                    const entries = lists[i].entries || []
                    for (let j = 0; j < entries.length; j++) {
                        if (entries[j] && entries[j].media) map[entries[j].media.id] = entries[j]
                    }
                }
            }
            catch (e) {
                console.warn("Could not read the collection", e)
                return collMap || map
            }
            collMap = map
            collAt = Date.now()
            return map
        }
        function fresh(id) {
            const hit = freshMemo[id]
            if (hit && Date.now() - hit.at < 1500) return hit
            const entry = collectionMap()[Number(id)]
            const now = entry ? { at: Date.now(), status: String(entry.status || ""), progress: Number(entry.progress) || 0 } : { at: Date.now(), none: true }
            freshMemo[id] = now
            if (!now.none) {
                const was = lastProgress[id]
                lastProgress[id] = now.progress
                // The counter was lowered by hand: checks above the new number no longer apply
                if (was !== undefined && now.progress < was && marks[id]) {
                    const r = rec(id)
                    r.extra = r.extra.filter((n) => n <= now.progress)
                    r.deleted = r.deleted.filter((n) => n <= now.progress)
                    r.batches.forEach((batch) => { batch.eps = batch.eps.filter((n) => n <= now.progress) })
                    r.batches = r.batches.filter((batch) => batch.eps.length > 0)
                    saveMarks()
                }
                if (library[id] && (library[id].progress !== now.progress || library[id].status !== now.status)) {
                    library[id].progress = now.progress
                    library[id].status = now.status
                    $storage.set("library", library)
                }
            }
            return now
        }
        const lastProgress = {}

        // Highest episode AniList counts as watched
        function derived(id) {
            const info = library[id]
            if (!info) return 0
            const f = fresh(id)
            let progress = f && !f.none ? f.progress : info.progress || 0
            const status = f && !f.none ? f.status : info.status
            // A finished show counts in full, even when its progress was never filled in
            if (status === "COMPLETED") progress = Math.max(progress, info.episodes || mediaInfo(id).episodes || 0)
            return progress
        }

        function allowed(id) {
            if (settings.mode === "all") return true
            const info = library[id]
            if (!info) return false
            const f = fresh(id)
            const status = f && !f.none ? f.status : info.status
            return status === "CURRENT" || status === "REPEATING"
        }

        // ------------------------------------------------------------------ marks

        function highest(id) {
            const r = marks[id]
            let top = derived(id)
            if (r) r.extra.forEach((n) => { if (n > top) top = n })
            return top
        }

        function isVisible(id, episode) {
            const r = marks[id]
            if (r && r.deleted.indexOf(episode) > -1) return false
            if (episode <= derived(id)) return true
            return !!r && r.extra.indexOf(episode) > -1
        }

        function visibleEpisodes(id, from, to) {
            const out = []
            const last = Math.min(to, highest(id))
            for (let n = from; n <= last; n++) {
                if (isVisible(id, n)) out.push(n)
            }
            return out
        }

        function count(id) {
            return visibleEpisodes(id, 1, highest(id)).length
        }

        function unhide(id, episodes) {
            const r = rec(id)
            r.deleted = r.deleted.filter((n) => episodes.indexOf(n) < 0)
            r.batches.forEach((batch) => {
                batch.eps = batch.eps.filter((n) => episodes.indexOf(n) < 0)
            })
            r.batches = r.batches.filter((batch) => batch.eps.length > 0)
        }

        function hide(id, episodes, kind, label) {
            const r = rec(id)
            episodes.forEach((n) => {
                if (r.deleted.indexOf(n) < 0) r.deleted.push(n)
            })
            r.batches.unshift({ kind: kind, label: label, eps: episodes.slice(), at: Date.now() })
            r.batches = r.batches.slice(0, MAX_BATCHES)
        }

        function checkEpisode(id, episode) {
            const r = rec(id)
            unhide(id, [episode])
            if (r.extra.indexOf(episode) < 0) r.extra.push(episode)
        }


        // ------------------------------------------------------------------ rewatching
        // A rewatch starts when you play episode 1 of an anime that is Completed. The old marks are cleared
        // and the episodes are checked again one by one as you watch them.

        function resetMarks(id) {
            marks[id] = { extra: [], deleted: [], batches: [] }
            saveMarks()
        }

        function collectionEntry(id) {
            try {
                const collection = $anilist.getAnimeCollection(false)
                const lists = (collection && collection.MediaListCollection && collection.MediaListCollection.lists) || []
                for (let i = 0; i < lists.length; i++) {
                    const entries = lists[i].entries || []
                    for (let j = 0; j < entries.length; j++) {
                        if (entries[j].media && entries[j].media.id === id) return entries[j]
                    }
                }
            }
            catch (e) {
                console.warn("Could not read the collection", e)
            }
            return null
        }

        function takeLock(key, ms) {
            const k = "rewatch.lock." + key
            const last = Number($store.get(k) || 0)
            if (last && Date.now() - last < ms) return false
            $store.set(k, Date.now())
            return true
        }

        // Returns true when a rewatch of several episodes has just started (the marks were cleared)
        function startRewatch(id, episode) {
            const info = library[id]
            if (!info || info.status !== "COMPLETED" || episode !== 1) return false
            const total = info.episodes || mediaInfo(id).episodes || 0
            const entry = collectionEntry(id)
            try {
                // Only one plugin tells AniList: the lock is shared with Entry Page Tools
                if (entry && takeLock("start." + id, 2 * 60 * 1000)) {
                    if (total === 1) {
                        $anilist.updateEntryRepeat(id, (Number(entry.repeat) || 0) + 1)
                        ctx.toast.info("Rewatch counted on AniList")
                    }
                    else {
                        $anilist.updateEntry(id, "REPEATING", Number(entry.score) || 0, 1, undefined, undefined)
                        ctx.toast.info("Rewatch started on AniList")
                    }
                    ctx.setTimeout(() => {
                        try { $anilist.refreshAnimeCollection() } catch (e) { console.warn("Could not refresh the collection", e) }
                    }, 400)
                }
            }
            catch (e) {
                console.error("Could not start the rewatch", e)
                return false
            }
            if (total === 1) return false
            resetMarks(id)
            library[id] = Object.assign({}, info, { status: "REPEATING", progress: 1 })
            $storage.set("library", library)
            return true
        }

        // ------------------------------------------------------------------ marking while playing

        function checkPlayback() {
            let history
            try {
                history = ctx.continuity.getWatchHistory() || {}
            }
            catch (e) {
                return
            }
            let touched = false
            Object.keys(history).forEach((key) => {
                const item = history[key]
                if (!item || !item.mediaId || !item.episodeNumber || !(item.duration > 0)) return
                const updated = toMillis(item.timeUpdated)
                if (updated <= (handled[item.mediaId] || 0)) return
                if (item.currentTime / item.duration >= THRESHOLD) {
                    // Played long enough: it counts as watched, also when it was deleted here before (a rewatch)
                    startRewatch(Number(item.mediaId), Number(item.episodeNumber))
                    checkEpisode(item.mediaId, item.episodeNumber)
                    handled[item.mediaId] = updated
                    touched = true
                }
            })
            if (touched) {
                saveMarks()
                saveHandled()
                refresh()
            }
        }

        // The item being played is remembered so what was already played does not mark the episode again
        function forgetPlayback(id) {
            try {
                const item = ctx.continuity.getWatchHistoryItem(id)
                if (item) {
                    handled[id] = Math.max(handled[id] || 0, toMillis(item.timeUpdated))
                    saveHandled()
                }
            }
            catch (e) {
                // nothing to forget
            }
        }

        // ------------------------------------------------------------------ page

        const page = ctx.state({ pathname: "/", id: 0 })

        function currentId() {
            const current = page.get()
            return current.pathname === "/entry" ? current.id : 0
        }

        // The marks are drawn by one style sheet, so they cost a single request however many episodes there are
        // and they also show on episodes the page draws later.
        function buildCss(id, episodes, deleted) {
            const big = []
            const small = []
            const unfade = []
            ;(deleted || []).forEach((n) => {
                const match = "[data-media-id=\"" + id + "\"][data-progress-number=\"" + n + "\"]"
                unfade.push(SMALL + match + " [data-episode-grid-item-image]")
            })
            episodes.forEach((n) => {
                const match = "[data-media-id=\"" + id + "\"][data-progress-number=\"" + n + "\"]"
                big.push(BIG + match + " [data-episode-card-image-container]::after")
                small.push(SMALL + match + " [data-episode-grid-item-image-container]::after")
            })
            const base = "{position:absolute;top:0;left:0;right:0;bottom:0;z-index:3;display:flex;align-items:center;justify-content:center;"
                + "background:rgba(0,0,0,.55);pointer-events:none;border-radius:inherit;color:#22c55e;font-weight:700;"
                + "text-shadow:0 1px 4px rgba(0,0,0,.7);"
            return (big.length ? big.join(",") + base + "content:\"Watched\";font-size:1.7rem;letter-spacing:.02em}\n"
                + small.join(",") + base + "content:\"\\2713\";font-size:2rem}" : "")
                + (unfade.length ? "\n" + unfade.join(",") + "{opacity:1!important}" : "")
        }

        let painting = false
        let paintAgain = false
        let paintStarted = 0

        async function refresh() {
            // A request to the page can be lost, for example when the tab changes mid-draw.
            // Never let one lost request block every later update.
            if (painting && Date.now() - paintStarted > 4000) painting = false
            if (painting) {
                paintAgain = true
                return
            }
            painting = true
            paintStarted = Date.now()
            try {
                do {
                    paintAgain = false
                    await paint()
                } while (paintAgain)
            }
            catch (e) {
                console.error("Could not update the episode marks", e)
            }
            painting = false
        }

        let lastCss = null

        async function setStyle(css) {
            let style = await ctx.dom.queryOne("[data-cwe-style]")
            if (!style) {
                if (!css) return
                const head = await ctx.dom.queryOne("head")
                if (!head) return
                style = await ctx.dom.createElement("style")
                style.setAttribute("data-cwe-style", "")
                head.append(style)
                lastCss = null
            }
            if (css === lastCss) return
            style.setInnerHTML(css)
            lastCss = css
        }

        async function paintHeader(total) {
            const badge = await ctx.dom.queryOne(HEADER_BADGE)
            if (!badge) return
            const ours = await ctx.dom.queryOne(HEADER_OURS)
            const original = await badge.queryOne(HEADER_NUMBER)
            if (!original) return
            if (!total) {
                if (ours) {
                    ours.remove()
                    original.setCssText("")
                }
                return
            }
            if (ours && (ours.attributes || {})["data-cwe-progress"] === String(total)) return
            if (ours) ours.remove()
            original.setCssText("display:none")
            const number = await ctx.dom.createElement("span")
            number.setAttribute("data-cwe-progress", String(total))
            number.setInnerHTML(String(total))
            original.after(number)
        }

        async function paint() {
            const id = currentId()
            const show = !!id && allowed(id)
            const episodes = show ? visibleEpisodes(id, 1, highest(id)) : []
            const deleted = show && marks[id] ? marks[id].deleted.slice() : []
            await setStyle(episodes.length || deleted.length ? buildCss(id, episodes, deleted) : "")
            await paintHeader(episodes.length)
        }

        // ------------------------------------------------------------------ tray

        const tray = ctx.newTray({ iconUrl: ICON, withContent: true, width: "24rem" })

        const modeRef = ctx.fieldRef(settings.mode)
        const markRef = ctx.fieldRef("")
        const fromRef = ctx.fieldRef("")
        const toRef = ctx.fieldRef("")
        const markError = ctx.state("")
        const deleteError = ctx.state("")
        const notice = ctx.state("")
        const revision = ctx.state(0)

        function bump() {
            revision.set(revision.get() + 1)
        }

        function parseNumber(value) {
            const text = String(value === undefined || value === null ? "" : value).trim()
            return /^\d+$/.test(text) ? parseInt(text, 10) : null
        }

        ctx.registerEventHandler("cwe-mode", (event) => {
            const value = event && event.value ? event.value : modeRef.current
            settings.mode = value === "all" ? "all" : "current"
            $storage.set("settings", settings)
            bump()
            refresh()
        })

        ctx.registerEventHandler("cwe-sync", () => {
            syncLibrary(true)
            if (syncProblem) ctx.toast.warning(syncProblem)
            else ctx.toast.success("Synced " + libraryCount + " anime from AniList")
            bump()
            refresh()
        })

        ctx.registerEventHandler("cwe-mark", () => {
            markError.set("")
            notice.set("")
            const id = currentId()
            if (!id) return
            const media = mediaInfo(id)
            const number = parseNumber(markRef.current)
            if (number === null || number < 1) {
                markError.set("Enter an episode number, 1 or higher.")
                return
            }
            if (media.episodes && number > media.episodes) {
                markError.set("This anime only has " + media.episodes + " episodes.")
                return
            }
            try {
                // Only the real total is sent: with a made-up total AniList would mark a releasing anime as completed
                $anilist.updateEntryProgress(id, number, media.total || undefined)
            }
            catch (e) {
                markError.set("Could not update AniList: " + e)
                return
            }
            const all = []
            for (let n = 1; n <= number; n++) all.push(n)
            unhide(id, all)
            const r = rec(id)
            all.forEach((n) => {
                if (r.extra.indexOf(n) < 0) r.extra.push(n)
            })
            saveMarks()

            const previous = library[id] || {}
            library[id] = {
                status: media.total && number >= media.total ? "COMPLETED" : (previous.status || "CURRENT"),
                progress: number,
                episodes: previous.episodes || media.total || 0,
                title: previous.title || media.title || "",
            }
            $storage.set("library", library)
            markRef.setValue("")
            notice.set("Episodes 1 to " + number + " marked as watched and AniList updated.")
            ctx.toast.success("Episodes 1 to " + number + " marked as watched")
            ctx.setTimeout(() => {
                try {
                    $anilist.refreshAnimeCollection()
                }
                catch (e) {
                    console.warn("Could not refresh the collection", e)
                }
                if (syncLibrary(false)) {
                    bump()
                    refresh()
                }
            }, 400)
            bump()
            refresh()
        })

        ctx.registerEventHandler("cwe-clear-all", () => {
            deleteError.set("")
            notice.set("")
            const id = currentId()
            if (!id) return
            const episodes = visibleEpisodes(id, 1, highest(id))
            if (!episodes.length) {
                notice.set("No episodes are checked.")
                bump()
                return
            }
            hide(id, episodes, "all", episodes.length + (episodes.length === 1 ? " episode" : " episodes") + " deleted")
            saveMarks()
            forgetPlayback(id)
            bump()
            refresh()
        })

        ctx.registerEventHandler("cwe-clear-range", () => {
            deleteError.set("")
            notice.set("")
            const id = currentId()
            if (!id) return
            const media = mediaInfo(id)
            const from = parseNumber(fromRef.current)
            const to = parseNumber(toRef.current)
            if (from === null || to === null || from < 1 || to < 1) {
                deleteError.set("Enter both numbers, 1 or higher.")
                return
            }
            if (media.episodes && (from > media.episodes || to > media.episodes)) {
                deleteError.set("This anime only has " + media.episodes + " episodes.")
                return
            }
            if (from > to) {
                deleteError.set("The first number must not be larger than the second.")
                return
            }
            const episodes = visibleEpisodes(id, from, to)
            if (!episodes.length) {
                deleteError.set("No episodes are checked between " + from + " and " + to + ".")
                return
            }
            hide(id, episodes, "range", (from === to ? "Episode " + from : from + "-" + to + " episodes") + " deleted")
            saveMarks()
            forgetPlayback(id)
            fromRef.setValue("")
            toRef.setValue("")
            bump()
            refresh()
        })

        // One handler per batch of deleted episodes shown in the tray
        for (let i = 0; i < MAX_BATCHES; i++) {
            ctx.registerEventHandler("cwe-recheck-" + i, () => {
                const id = currentId()
                if (!id) return
                const r = rec(id)
                const batch = r.batches[i]
                if (!batch) return
                unhide(id, batch.eps.slice())
                saveMarks()
                bump()
                refresh()
            })
        }

        tray.render(() => {
            revision.get()
            const id = currentId()
            const items = [
                tray.flex([
                    tray.text("Check Watched Episodes", { style: { fontWeight: "600", fontSize: "1rem" } }),
                    tray.button("Sync AniList", { onClick: "cwe-sync", intent: "primary-subtle", size: "sm" }),
                ], { gap: 2, style: { alignItems: "center", justifyContent: "space-between" } }),
                tray.select("Show marks on", {
                    fieldRef: modeRef,
                    onChange: "cwe-mode",
                    options: [
                        { label: "Only anime I'm currently watching", value: "current" },
                        { label: "All anime on my AniList", value: "all" },
                    ],
                }),
            ]

            const syncedText = librarySynced
                ? libraryCount + " anime synced from AniList at " + new Date(librarySynced).toTimeString().slice(0, 5)
                : libraryCount + " anime saved from the last sync"
            items.push(tray.text(syncProblem || syncedText, { style: { opacity: "0.6", fontSize: "0.75rem", color: syncProblem ? "#f59e0b" : undefined } }))

            if (!id) {
                items.push(tray.text("Open an anime page to manage its episodes.", { style: { opacity: "0.6" } }))
                return tray.stack(items, { gap: 3 })
            }

            const media = mediaInfo(id)
            const limit = media.episodes ? " (1 to " + media.episodes + ")" : ""
            const total = count(id)
            const r = rec(id)

            const batchButtons = (kind) => r.batches
                .map((batch, index) => ({ batch: batch, index: index }))
                .filter((entry) => entry.batch.kind === kind)
                .map((entry) => tray.button(entry.batch.label + " - re-check episodes", {
                    onClick: "cwe-recheck-" + entry.index,
                    intent: "gray-subtle",
                    size: "sm",
                }))

            items.push(tray.text(String(media.title || "This anime"), { style: { fontWeight: "600", fontSize: "1.05rem", marginTop: "0.5rem" } }))
            items.push(tray.text(total + (total === 1 ? " episode" : " episodes") + " checked", { style: { opacity: "0.7" } }))
            if (!hasToken) {
                items.push(tray.text("Your AniList list can't be read yet. Open Extensions, find this plugin and grant the \"AniList token\" and \"Database\" permissions.", { style: { color: "#f59e0b", fontSize: "0.8rem" } }))
            }
            else if (!library[id]) {
                items.push(tray.text("This anime is not on your AniList list yet, so only episodes you play or mark here are checked.", { style: { opacity: "0.6", fontSize: "0.8rem" } }))
            }
            if (!allowed(id)) {
                items.push(tray.text("Marks are hidden here because this anime is not in your Watching list. Change the setting above to see them.", { style: { opacity: "0.6", fontSize: "0.8rem" } }))
            }

            items.push(tray.input("Mark episodes as watched" + limit, { fieldRef: markRef, placeholder: "Up to episode number" }))
            if (markError.get()) items.push(tray.text(markError.get(), { style: { color: "#ef4444" } }))
            items.push(tray.button("Mark 1 to this episode as watched", { onClick: "cwe-mark", intent: "primary" }))

            items.push(tray.button("Delete all checked episodes", { onClick: "cwe-clear-all", intent: "alert-subtle" }))
            batchButtons("all").forEach((button) => items.push(button))

            items.push(tray.flex([
                tray.input("Delete from episode", { fieldRef: fromRef, placeholder: "From" }),
                tray.input("to episode", { fieldRef: toRef, placeholder: "To" }),
            ], { gap: 2 }))
            if (deleteError.get()) items.push(tray.text(deleteError.get(), { style: { color: "#ef4444" } }))
            items.push(tray.button("Delete checked episodes", { onClick: "cwe-clear-range", intent: "alert-subtle" }))
            batchButtons("range").forEach((button) => items.push(button))

            if (notice.get()) items.push(tray.text(notice.get(), { style: { color: "#22c55e" } }))
            return tray.stack(items, { gap: 2 })
        })

        // ------------------------------------------------------------------ wiring

        ctx.screen.onNavigate((event) => {
            const id = event.pathname === "/entry" ? Number(event.searchParams && event.searchParams.id) || 0 : 0
            page.set({ pathname: event.pathname, id: id })
            markError.set("")
            deleteError.set("")
            notice.set("")
            if (id) {
                // Marks come from what is saved here, so they appear at once; AniList is asked again in the background
                refresh()
                ctx.setTimeout(() => refresh(), 400)
                ctx.setTimeout(() => refresh(), 1500)
                // Only ask AniList again when this anime is not known yet
                if (!library[id] && Date.now() - librarySynced > 60000) {
                    ctx.setTimeout(() => {
                        if (syncLibrary(false)) bump()
                        refresh()
                    }, 1500)
                }
            }
            else refresh()
        })
        ctx.screen.loadCurrent()

        ctx.dom.onReady(() => {
            ctx.dom.observe(HEADER_BADGE, () => refresh())
        })
        ctx.dom.onMainTabReady(() => {
            painting = false
            lastCss = null
            refresh()
        })

        ctx.setInterval(() => checkPlayback(), POLL_MS)
        checkPlayback()

        // The page redraws its header by itself at times: look again now and then so the number never goes missing
        ctx.setInterval(() => {
            if (currentId()) refresh()
        }, 2000)

        // Read the whole AniList list on start and every few minutes
        // The saved copy is used at once: only ask AniList again at start when it is older than 10 minutes
        ctx.setTimeout(() => {
            if (!Object.keys(library).length || Date.now() - librarySavedAt > 10 * 60 * 1000) {
                if (syncLibrary(false)) bump()
            }
            refresh()
        }, 4000)
        ctx.setInterval(() => {
            if (syncLibrary(false)) {
                bump()
                refresh()
            }
        }, 600000)
    })
}
