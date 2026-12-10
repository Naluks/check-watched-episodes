/// <reference path="./plugin.d.ts" />
/// <reference path="./app.d.ts" />
/// <reference path="./core.d.ts" />

// Check Watched Episodes
// Marks the episodes you have watched on the anime page, and lets you manage the marks from the tray.

function init() {
    $ui.register((ctx) => {
        // An episode counts as watched when this share of it has been played
        const THRESHOLD = 0.85
        const POLL_MS = 5000

        const ICON = "https://raw.githubusercontent.com/Naluks/check-watched-episodes/main/icon.png"

        const BIG = "[data-episode-card]"
        const SMALL = "[data-episode-grid-item]"
        const OVERLAY = "[data-cwe]"
        const HEADER_BADGE = "[data-media-page-header-progress-badge]"
        const HEADER_NUMBER = "[data-media-page-header-progress-badge-progress]"
        const HEADER_OURS = "[data-cwe-progress]"

        // ------------------------------------------------------------------ data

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

        let settings = Object.assign({ mode: "current" }, load("settings", {}))
        let watched = load("watched", {}) // mediaId -> { eps: [numbers], seeded, lastProgress }
        let handled = load("handled", {}) // mediaId -> time of the last watch-history item taken into account

        const collection = {} // mediaId -> { status, progress, title }
        let collectionAt = 0
        const infoCache = {} // mediaId -> { episodes, title }

        function saveWatched() {
            $storage.set("watched", watched)
        }

        function saveHandled() {
            $storage.set("handled", handled)
        }

        function record(id) {
            if (!watched[id]) watched[id] = { eps: [], seeded: false, lastProgress: 0 }
            return watched[id]
        }

        function isMarked(id, episode) {
            const rec = watched[id]
            return !!rec && rec.eps.indexOf(episode) > -1
        }

        function addEpisodes(id, from, to) {
            const rec = record(id)
            for (let n = from; n <= to; n++) {
                if (rec.eps.indexOf(n) < 0) rec.eps.push(n)
            }
            rec.eps.sort((a, b) => a - b)
        }

        function toMillis(time) {
            if (!time) return 0
            if (typeof time.unixMilli === "function") return time.unixMilli()
            return Date.parse(String(time)) || 0
        }

        // What Seanime already knows about the user's AniList lists
        function loadCollection(force) {
            if (!force && Date.now() - collectionAt < 20000) return
            try {
                const data = $anilist.getAnimeCollection(false)
                const lists = (data && data.MediaListCollection && data.MediaListCollection.lists) || []
                Object.keys(collection).forEach((key) => delete collection[key])
                lists.forEach((list) => {
                    (list.entries || []).forEach((entry) => {
                        if (!entry.media) return
                        const title = entry.media.title || {}
                        // The list a media sits in is its status; custom lists carry no status
                        if (!list.status && collection[entry.media.id]) return
                        collection[entry.media.id] = {
                            status: String(list.status || entry.status || ""),
                            progress: entry.progress || 0,
                            episodes: entry.media.episodes || 0,
                            title: String(title.userPreferred || title.romaji || title.english || ""),
                        }
                    })
                })
                collectionAt = Date.now()
            }
            catch (e) {
                console.error("Could not read the anime collection", e)
            }
        }

        function mediaInfo(id) {
            if (infoCache[id]) return infoCache[id]
            const info = { episodes: 0, title: "" }
            try {
                const media = $anilist.getAnime(id)
                if (media) {
                    const title = media.title || {}
                    info.title = String(title.userPreferred || title.romaji || title.english || "")
                    info.episodes = media.episodes || (media.nextAiringEpisode && media.nextAiringEpisode.episode ? media.nextAiringEpisode.episode - 1 : 0) || 0
                }
            }
            catch (e) {
                console.warn("Could not read the anime " + id, e)
            }
            if (!info.title && collection[id]) info.title = collection[id].title
            if (info.episodes || info.title) infoCache[id] = info
            return info
        }

        // Episodes AniList already counts as watched are marked, so shows watched before the plugin show up.
        // A finished show counts as watched in full, even when its progress was never filled in.
        // Later deletions stay deleted: only new AniList progress is added afterwards.
        function seed(id) {
            const entry = collection[id]
            if (!entry) return // not known yet: try again later instead of giving up for good
            const rec = record(id)
            let progress = entry.progress
            if (entry.status === "COMPLETED" && entry.episodes > progress) progress = entry.episodes

            // Records created before the collection was known, or emptied by mistake, are filled in again
            const retry = rec.seeded && rec.eps.length === 0 && !rec.cleared && progress > 0
            let changed = false
            if (!rec.seeded || retry) {
                if (progress > 0) addEpisodes(id, 1, progress)
                rec.seeded = true
                rec.lastProgress = progress
                changed = true
            }
            else if (progress !== rec.lastProgress) {
                if (progress > rec.lastProgress) addEpisodes(id, rec.lastProgress + 1, progress)
                rec.lastProgress = progress
                changed = true
            }
            if (changed) saveWatched()
        }

        // What AniList says is watched right now, the same way seed() reads it
        function currentProgress(id) {
            const entry = collection[id]
            if (!entry) return 0
            return entry.status === "COMPLETED" && entry.episodes > entry.progress ? entry.episodes : entry.progress
        }

        function allowed(id) {
            if (settings.mode === "all") return true
            const entry = collection[id]
            return !!entry && (entry.status === "CURRENT" || entry.status === "REPEATING")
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
                    // Played long enough: this one counts as watched
                    seed(item.mediaId)
                    if (!isMarked(item.mediaId, item.episodeNumber)) {
                        addEpisodes(item.mediaId, item.episodeNumber, item.episodeNumber)
                        saveWatched()
                        touched = true
                    }
                    handled[item.mediaId] = updated
                    saveHandled()
                }
            })
            if (touched) refresh()
        }

        // ------------------------------------------------------------------ page

        const page = ctx.state({ pathname: "/", id: 0 })

        function currentId() {
            const current = page.get()
            return current.pathname === "/entry" ? current.id : 0
        }

        const CHECK_SVG = '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#22c55e" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="filter:drop-shadow(0 1px 3px rgba(0,0,0,.6))"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'

        function overlayHTML(big) {
            return big
                ? '<span style="color:#22c55e;font-weight:700;font-size:1.7rem;letter-spacing:.02em;text-shadow:0 1px 4px rgba(0,0,0,.7)">Watched</span>'
                : CHECK_SVG
        }

        const OVERLAY_STYLE = "position:absolute;top:0;left:0;right:0;bottom:0;z-index:3;display:flex;align-items:center;justify-content:center;"
            + "background:rgba(0,0,0,.55);pointer-events:none;border-radius:inherit"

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

        async function clearAll() {
            const overlays = await ctx.dom.query(OVERLAY)
            overlays.forEach((element) => element.remove())
            const ours = await ctx.dom.queryOne(HEADER_OURS)
            if (ours) {
                ours.remove()
                const original = await ctx.dom.queryOne(HEADER_NUMBER)
                if (original) original.setCssText("")
            }
        }

        async function paint() {
            const id = currentId()
            if (!id) {
                await clearAll()
                return
            }
            loadCollection(false)

            // Overlays on the episode images
            const wanted = {}
            const targets = []
            const collect = async (selector, big) => {
                const elements = await ctx.dom.query(selector)
                elements.forEach((element) => {
                    const attributes = element.attributes || {}
                    const mediaId = Number(attributes["data-media-id"])
                    const episode = Number(attributes["data-progress-number"]) || 0
                    if (!mediaId || !episode) return
                    seed(mediaId)
                    if (!allowed(mediaId) || !isMarked(mediaId, episode)) return
                    const key = (big ? "card:" : "item:") + mediaId + ":" + episode
                    wanted[key] = true
                    targets.push({ element: element, key: key, big: big })
                })
            }
            await collect(BIG, true)
            await collect(SMALL, false)

            const existing = {}
            const overlays = await ctx.dom.query(OVERLAY)
            for (const overlay of overlays) {
                const key = (overlay.attributes || {})["data-cwe-key"]
                if (!key || !wanted[key] || existing[key]) overlay.remove()
                else existing[key] = true
            }
            for (const target of targets) {
                if (existing[target.key]) continue
                existing[target.key] = true
                const container = await target.element.queryOne(target.big ? "[data-episode-card-image-container]" : "[data-episode-grid-item-image-container]")
                if (!container) continue
                const overlay = await ctx.dom.createElement("div")
                overlay.setAttribute("data-cwe", "")
                overlay.setAttribute("data-cwe-key", target.key)
                overlay.setCssText(OVERLAY_STYLE)
                overlay.setInnerHTML(overlayHTML(target.big))
                container.append(overlay)
            }

            // The number at the top of the page
            seed(id)
            const badge = await ctx.dom.queryOne(HEADER_BADGE)
            if (!badge) return
            const count = allowed(id) ? (watched[id] ? watched[id].eps.length : 0) : 0
            const ours = await ctx.dom.queryOne(HEADER_OURS)
            const original = await badge.queryOne(HEADER_NUMBER)
            if (!original) return
            if (!count) {
                if (ours) {
                    ours.remove()
                    original.setCssText("")
                }
                return
            }
            if (ours && (ours.attributes || {})["data-cwe-progress"] === String(count)) return
            if (ours) ours.remove()
            original.setCssText("display:none")
            const number = await ctx.dom.createElement("span")
            number.setAttribute("data-cwe-progress", String(count))
            number.setInnerHTML(String(count))
            original.after(number)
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
            refresh()
        })

        ctx.registerEventHandler("cwe-mark", () => {
            markError.set("")
            notice.set("")
            const id = currentId()
            if (!id) return
            const info = mediaInfo(id)
            const number = parseNumber(markRef.current)
            if (number === null || number < 1) {
                markError.set("Enter an episode number, 1 or higher.")
                return
            }
            if (info.episodes && number > info.episodes) {
                markError.set("This anime only has " + info.episodes + " episodes.")
                return
            }
            try {
                $anilist.updateEntryProgress(id, number, info.episodes || undefined)
            }
            catch (e) {
                markError.set("Could not update AniList: " + e)
                return
            }
            seed(id)
            addEpisodes(id, 1, number)
            const rec = record(id)
            rec.cleared = false
            rec.lastProgress = Math.max(number, currentProgress(id))
            saveWatched()
            markRef.setValue("")
            notice.set("Episodes 1 to " + number + " marked as watched and AniList updated.")
            ctx.toast.success("Episodes 1 to " + number + " marked as watched")
            ctx.setTimeout(() => {
                try {
                    $anilist.refreshAnimeCollection()
                    loadCollection(true)
                }
                catch (e) {
                    console.warn("Could not refresh the collection", e)
                }
            }, 300)
            bump()
            refresh()
        })

        // Deleting only touches the marks shown here, never AniList. The playback item is
        // remembered so the episode is not marked again by what was already played.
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

        ctx.registerEventHandler("cwe-clear-all", () => {
            deleteError.set("")
            notice.set("")
            const id = currentId()
            if (!id) return
            seed(id)
            const rec = record(id)
            rec.eps = []
            rec.cleared = true
            rec.lastProgress = currentProgress(id)
            saveWatched()
            forgetPlayback(id)
            notice.set("All checked episodes were removed here. AniList was not changed.")
            bump()
            refresh()
        })

        ctx.registerEventHandler("cwe-clear-range", () => {
            deleteError.set("")
            notice.set("")
            const id = currentId()
            if (!id) return
            const info = mediaInfo(id)
            const from = parseNumber(fromRef.current)
            const to = parseNumber(toRef.current)
            if (from === null || to === null || from < 1 || to < 1) {
                deleteError.set("Enter both numbers, 1 or higher.")
                return
            }
            if (info.episodes && (from > info.episodes || to > info.episodes)) {
                deleteError.set("This anime only has " + info.episodes + " episodes.")
                return
            }
            if (from > to) {
                deleteError.set("The first number must not be larger than the second.")
                return
            }
            seed(id)
            const rec = record(id)
            rec.eps = rec.eps.filter((n) => n < from || n > to)
            if (rec.eps.length === 0) rec.cleared = true
            rec.lastProgress = currentProgress(id)
            saveWatched()
            forgetPlayback(id)
            notice.set("Episodes " + from + " to " + to + " were unchecked here. AniList was not changed.")
            bump()
            refresh()
        })

        tray.render(() => {
            revision.get()
            const id = currentId()
            const items = [
                tray.text("Check Watched Episodes", { style: { fontWeight: "600", fontSize: "1rem" } }),
                tray.select("Show marks on", {
                    fieldRef: modeRef,
                    onChange: "cwe-mode",
                    options: [
                        { label: "Only anime I'm currently watching", value: "current" },
                        { label: "All anime I've watched (tracked on AniList)", value: "all" },
                    ],
                }),
            ]

            if (!id) {
                items.push(tray.text("Open an anime page to manage its episodes.", { style: { opacity: "0.6" } }))
                return tray.stack(items, { gap: 3 })
            }

            loadCollection(false)
            const info = mediaInfo(id)
            seed(id)
            const count = watched[id] ? watched[id].eps.length : 0
            const limit = info.episodes ? " (1 to " + info.episodes + ")" : ""

            items.push(tray.text(String(info.title || "This anime"), { style: { fontWeight: "600", fontSize: "1.05rem", marginTop: "0.5rem" } }))
            items.push(tray.text(count + (count === 1 ? " episode" : " episodes") + " checked", { style: { opacity: "0.7" } }))

            items.push(tray.input("Mark episodes as watched" + limit, { fieldRef: markRef, placeholder: "Up to episode number" }))
            if (markError.get()) items.push(tray.text(markError.get(), { style: { color: "#ef4444" } }))
            items.push(tray.button("Mark 1 to this episode as watched", { onClick: "cwe-mark", intent: "primary" }))

            items.push(tray.button("Delete all checked episodes", { onClick: "cwe-clear-all", intent: "alert-subtle" }))

            items.push(tray.flex([
                tray.input("Delete from episode", { fieldRef: fromRef, placeholder: "From" }),
                tray.input("to episode", { fieldRef: toRef, placeholder: "To" }),
            ], { gap: 2 }))
            if (deleteError.get()) items.push(tray.text(deleteError.get(), { style: { color: "#ef4444" } }))
            items.push(tray.button("Delete checked episodes", { onClick: "cwe-clear-range", intent: "alert-subtle" }))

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
            if (id) ctx.setTimeout(() => refresh(), 400)
            else refresh()
        })
        ctx.screen.loadCurrent()

        ctx.dom.onReady(() => {
            ctx.dom.observe(BIG, () => refresh())
            ctx.dom.observe(SMALL, () => refresh())
            ctx.dom.observe(HEADER_BADGE, () => refresh())
        })
        ctx.dom.onMainTabReady(() => {
            painting = false
            refresh()
        })

        ctx.setInterval(() => checkPlayback(), POLL_MS)
        checkPlayback()
    })
}
