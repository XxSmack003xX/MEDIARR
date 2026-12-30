<div align="center">

# MEDIARR

## MEDIARR 2.39

- **Audio track and subtitles in direct links**: choose which audio track a movie or TV link uses, and add subtitles, either as a track the viewer can switch on or always on in the picture. See [Direct movie and TV links](#direct-movie-and-tv-links).

## MEDIARR 2.38

- **Speed test**: measure this server's internet connection (download, upload and ping) to the closest test server, or to servers around the world, with a history and automatic tests. See [Speed test](#speed-test).

## MEDIARR 2.37

- **Your own tags in Clean up finished movies**: besides WEB, BluRay and Remux, add tags such as HDTV, DVD or 2160p to choose which movies count as finished. See [Clean up finished movies](#clean-up-finished-movies).

## MEDIARR 2.36

- **Indexers**: see the indexers of Radarr, Sonarr and Lidarr in one place, and add, change, turn on or off, test and remove them. See [Indexers](#indexers).

## MEDIARR 2.35

- **Encrypted FTP server**: the folder behind the Downloads button, in FTP programs such as FileZilla or WinSCP, with MEDIARR logins. Off until you turn it on. See [Encrypted FTP server](#encrypted-ftp-server).

## MEDIARR 2.34

- **New on Netflix**: add titles from Netflix's own release list ([media.netflix.com](https://media.netflix.com/en/)) to Radarr and Sonarr, one at a time or automatically. See [New on Netflix](#new-on-netflix).

## MEDIARR 2.33

- **Fluxer notifications**: post MEDIARR's notifications to a Fluxer channel through a webhook, with the same media cards as Discord (poster, details and links). See [Notifications](#notifications).

## MEDIARR 2.32

- **Christmas**: a **Christmas** theme (pine green, cranberry red and gold), and **Snow**: snowflakes falling over MEDIARR, snow resting on the MEDIARR logo and on top of the panels. Snow is on during the Christmas season (1 December to 6 January) for everyone, with any theme; turn it on all year or off in **Appearance**. See [Appearance](#appearance).

## MEDIARR 2.31

- **2.31.1**: a damaged index in Radarr's database (“row … missing from index …”) no longer stops the cleanup or compact with Radarr stopped: MEDIARR rebuilds the index from the data first.
- **Compact while stopped**: compact and check Radarr's, Sonarr's or Lidarr's database directly while the app is stopped, with a backup first. See [Compact while stopped](#compact-while-stopped).
- **Clean up finished movies with Radarr stopped**: the cleanup works on `radarr.db` directly, with a backup first and an optional compact afterwards; much faster for big libraries. See [Clean up finished movies](#clean-up-finished-movies).

## MEDIARR 2.30

- **2.30.1**: fixes MEDIARR slowing down or hanging after a large cleanup (tens of thousands of kept movies).
- **Clean up finished movies**: in Radarr & Sonarr maintenance, take movies off Radarr's list once they have a WEB, BluRay or Remux file (files stay on disk). CAM copies and movies without a file are kept. Preview the list first, and back up Radarr before removing (a checkbox, on by default). MEDIARR keeps the removed movies: search still shows them as in the library, the Movies page lists them, and they play as before. See [Clean up finished movies](#clean-up-finished-movies).

## MEDIARR 2.29

- **Music scans are much faster** on a NAS or network share (about 8x in testing): MEDIARR reads 32 songs at a time on 32 background threads instead of being held to Node's 4. New songs appear in the player while a long scan is still running, and the banner shows what's left and about how long.

## MEDIARR 2.28

- **Holiday search sorts by IMDb rating**: the best-known holiday movies and shows ranked by their IMDb score, shown on each card. Phones get the sort menu too (Most popular, IMDb rating, TMDB rating, Newest). See [Holiday search](#holiday-search).

## MEDIARR 2.27

- **Download guard**: checks what Radarr and Sonarr download through SABnzbd and removes the ones they can't import: fake releases with programs in them, password-protected ones, ones with no video, and ones named for a different movie or episode. Radarr or Sonarr blocklists the release and grabs another. Downloads that are right but blocked over their name ("matched by ID", "unable to parse") are imported instead, the way you would on the Manual Import screen. See [Download guard](#download-guard).

## MEDIARR 2.26

- **Holiday search**: a new 🎄 **Holiday** search mode finds movies and shows themed around Christmas, Halloween, New Year's, Thanksgiving, Easter, Valentine's Day and more, with the next holiday first. Typing a holiday (even "xmas" or "spooky") opens it, and a title search for one offers its full list. See [Holiday search](#holiday-search).

## MEDIARR 2.25

- **Zipped Radarr & Sonarr backups**: one click (or every night or week) has Radarr, Sonarr and Lidarr each make a fresh backup, and MEDIARR packs them into one ZIP you can download, keep and copy to another drive.
- **Defragment their databases**, measured before and after when MEDIARR can read their data folders. See [Radarr & Sonarr maintenance](#radarr--sonarr-maintenance).

## MEDIARR 2.24

- **Watch history**, like Tautulli: every play from Plex, MEDIARR's player and direct links is saved in MEDIARR's database, with the person, title, when, how long, how far, whether it was direct play, direct stream or a transcode, the IP address and the device. See [Watch history](#watch-history).

## MEDIARR 2.23

- **Converted direct links**: share a movie or episode as MP4 (H.264, H.265 or AV1), WebM (VP9) or MKV with every track, in the resolution, quality, audio track and subtitles you choose. It plays straight away and becomes seekable and downloadable once converted. See [Direct movie and TV links](#direct-movie-and-tv-links).

## MEDIARR 2.22

- **Browse for Plex's data folder** in Plex maintenance, instead of typing the path. See [Plex maintenance](#plex-maintenance).
- **Stop all scans**: one button stops every library scan on the Plex server, and the thumbnail and analysis work they set off.

## MEDIARR 2.21

MEDIARR 2.21 adds **Plex maintenance**. See [Plex maintenance](#plex-maintenance).

- **Database health**: how fragmented Plex's database is, how much is empty space, and an **Optimize** button that shows the result before and after.
- **Cleanups**: bundles, trash, cache, photo cache and backups, one click each.
- **Performance settings**: the Plex settings that matter for speed, with recommended values, and automatic optimize at night.

## MEDIARR 2.20

MEDIARR 2.20 adds the scanner now called **Unplayable media** (it was called Library health until 2.22.2). See [Unplayable media](#unplayable-media).

- **Finds dead movies and episodes**: everything Plex shows "Resolution: None" for, whether the file was never analysed, is empty or has gone missing.
- **Lists them** with the problem, the file and whether Radarr or Sonarr has it, and saves the list as a CSV file.
- **Repairs them**: Plex reads the file again when it's there; otherwise the bad release is blocklisted and Radarr or Sonarr gets a replacement, which MEDIARR follows until Plex can play it.

## MEDIARR 2.19

MEDIARR 2.19 rebuilds video playback. See [How playback is chosen](#how-playback-is-chosen).

- **Exact converted streams.** When only the sound of an MKV needs converting, the stream is now cut on the file's real keyframes, so jumping, resuming and joining a watch party land exactly where they should. Before, pieces could be seconds off, and files with keyframes more than 6 seconds apart could hang after a jump.
- **Playback finds a way.** One engine for desktop and phone tries the original file, a converted stream and live conversion in the order that suits the file, recovers from stream errors, and moves on by itself when a way fails. **Details** under the player shows what was tried.
- **Less converting.** The stereo option no longer forces a conversion: files your browser plays directly stay direct (the browser mixes 5.1 to stereo itself). It applies whenever the sound is converted anyway.
- **No more waiting on odd files.** A file that doesn't record its length starts another way at once instead of being measured first.

## MEDIARR 2.18

MEDIARR 2.18 makes **Watch Together** smoother. The party waits for anyone whose video is loading and carries on together, small differences are corrected by playing slightly faster or slower instead of jumping, and everyone watching a converted video shares one stream instead of the server converting it once per person. See [The video player](#the-video-player).

## MEDIARR 2.17

MEDIARR 2.17 turns movie, show and music notifications into **media cards** with the cover art, the plot (or the episode), rating, runtime, genres, the file's quality and links to IMDb, TMDB, Trakt, TVDB, Letterboxd or MusicBrainz. They work in Discord, Slack, Telegram, ntfy, Gotify, Pushover, Pushbullet and webhooks. Choose the artwork style and links in Settings → Notifications. See [Media cards](#media-cards).

## MEDIARR 2.16

MEDIARR 2.16 brings **direct links** to movies and TV shows, like the music player has had since 2.10. Copy a link to a movie, an episode, a season or a whole show and play it in VLC, Infuse, Kodi, a browser or a smart TV without signing in.

- **Share safely**: a link key can cover just one movie, episode, season or show, so a friend gets that and nothing else. Or make one key for everything for your own devices.
- **Seasons and shows are playlists**: one M3U link with every episode in order, skipping samples and extras.
- **Everywhere you find a video**: a 🔗 button next to every video in **Downloads**, a **Folder link** button, **Direct link** on movie and show pages, and **Direct link to this video** in the player's settings.
- **You stay in control**: each key has its own expiry (1 hour to 1 year), can be extended or revoked, and shows how often it was used. Admins set the longest a key can work, can limit sharing to admins, and can turn every link off at once.

See [Direct movie and TV links](#direct-movie-and-tv-links).

## MEDIARR 2.15

MEDIARR 2.15 adds a **Resource Monitor** for the computer MEDIARR runs on, in the menu under **Monitoring** (admins only).

- **Live overview**: CPU (with every core, load and temperature), memory, disk activity and network, each with a six-minute chart, updated every 2 seconds.
- **Storage**: every disk with used, free and total space and its read/write speed.
- **Processes**: every process with its CPU, memory, threads and running time. Search, sort by any column, and click one to see its full command line.
- **Docker**: when MEDIARR can reach the Docker socket, the CPU, memory and network of every container.

See [Resource Monitor](#resource-monitor).

## MEDIARR 2.14

MEDIARR 2.14 gives the video player its own controls, on the computer and the phone, and four things that streaming apps have and plain browser players don't:

- **Up Next, Skip intro and Skip recap.** At the credits (or the last seconds of an episode) a card offers the next episode and starts it after a countdown; **Skip intro** and **Skip recap** appear when the video marks those parts with chapters.
- **Picture previews on the seek bar.** Move along the bar to see the scene, the chapter name and the time before you jump.
- **Subtitles, found for you.** Subtitle files next to the video are picked up by themselves, you can add your own file, or search OpenSubtitles from the player. Fix the timing and size without leaving the video.
- **Watch Together.** Start a watch party, send the link, and everyone's player stays in step: play, pause, jump and next episode, with chat and reactions.

See [The video player](#the-video-player).

## MEDIARR 2.13

MEDIARR 2.13 lets your music follow you between devices. Start a song or an album on your computer, open the Music player on your phone, and a card offers **Play here** (or **Continue**, if you'd paused): the phone picks up the same song, Up Next list, shuffle and repeat from the same second, and the computer pauses. It works the other way round too, and between any of your signed-in browsers.

- Changes reach your other devices straight away while they have the player open, and when you come back to it.
- Turn it off, or name each device ("Continue from Living room PC"), in **Music settings → Your devices**. Only your own account sees what you're playing.

See [Continue on another device](#continue-on-another-device).

## MEDIARR 2.12

MEDIARR 2.12 adds **lyrics** to the Music player. Press the speech-bubble button (or **L**) to see the words of the song playing; timed lyrics highlight each line as it's sung, follow along by themselves and jump to a line when you click it. On phones, and in Now Playing on any screen, the lyrics replace or sit beside the cover.

- **Your own lyrics first**: a `.lrc` or `.txt` file with the same name next to the song, or lyrics embedded in it (MP3, FLAC, Ogg/Opus, M4A, WMA and more, timed or plain).
- **LRCLIB for the rest**: songs without timed lyrics of their own are looked up on [LRCLIB](https://lrclib.net), a free and open lyrics library, the first time someone opens them. Only the title, artist, album and length are sent, and the answer is remembered.
- **Admins can fix them**: search LRCLIB and pick different lyrics, type or paste your own (with an **Insert time** button to time each line while the song plays), make them appear earlier or later, or hide them for a song.

See [Lyrics](#lyrics).

## MEDIARR 2.11

MEDIARR 2.11 lets everyone make MEDIARR look the way they like. In **Profile → Appearance** (desktop), **🎨 Appearance & profile** (phone) or the music player's **Music settings**:

- **Theme** — MEDIARR's original look or one of 35 themes (Abyss, Acid, Aqua, Autumn, Black, Bumblebee, Business, Caramellatte, Cmyk, Coffee, Corporate, Cupcake, Cyberpunk, Dark, Dim, Dracula, Emerald, Fantasy, Forest, Garden, Halloween, Lemonade, Light, Lofi, Luxury, Night, Nord, Pastel, Retro, Silk, Sunset, Synthwave, Valentine, Winter, Wireframe), each shown with its colours.
- **Font** — Default, System UI, Serif, Monospace or Classic Sans.
- **Font size** — Small, Medium, Large or Extra Large; the whole interface scales.
- **Grid hover delay** — how long you hover over a poster or album cover before it lifts and shows its play button, from Instant to Extra Long.
- **Grid cover size** — posters and album covers from Smallest to Largest, with rows kept full.

Settings are saved to your account, so they follow you to every device and browser, and apply to the dashboard, the phone app, the music player and the Hub. See [Appearance](#appearance).

## MEDIARR 2.10

MEDIARR 2.10 adds direct music links and fixes "empty" folders in Downloads.

- **Direct links for music** — copy a link to any song, album or playlist and play it outside MEDIARR (VLC, a browser, Kodi, foobar2000, a smart speaker) without signing in. Links use a **link key** that only plays music and has its own expiry, from 1 hour to 1 year (or never, if the admin allows), which you can change or revoke at any time. Albums and playlists are M3U playlists; links can also convert to MP3 for players without FLAC. See [Direct music links](#direct-music-links).
- **Downloads no longer hide videos silently** — a movie folder could look empty when its video was a link (symlink) to a folder MEDIARR can't see, as with debrid or rclone mounts, or when the WebDAV server redirected folder names with brackets. Such videos are now listed as unavailable with the reason, WebDAV redirects are followed, and other files (subtitles, .nfo) are counted.

## MEDIARR 2.9

MEDIARR 2.9 gives the Music player Plex-style matching.

- **Fix match** — on any album (or artist), search MusicBrainz and Deezer yourself and pick the right one from a list with covers, year, type, track count and a match score. Your choice is kept and never replaced automatically.
- **Refresh metadata** and **Unmatch**, like Plex, in each album's and artist's **⋯** menu.
- **Album matches** — a new admin page lists every album as Matched (with its score), Fixed by hand, No match, Unmatched or Not looked up yet, with **Fix match** on each row. Low-confidence matches are flagged for a second look.
- **Better automatic matching** — "ACDC" now matches "AC/DC", and folder leftovers such as "CD", "Disc 2", "[FLAC]" or a leading year no longer get in the way.
- **"MusicBrainz is busy" fixed** — when MusicBrainz asks MEDIARR to slow down, it now waits as long as asked and tries again instead of giving up on those albums until the next day, and the settings page no longer shows it as an error.

## MEDIARR 2.8

MEDIARR 2.8 looks up the details your music files are missing.

- **Cover art** from the **Cover Art Archive** (up to 1200 px), or from **Deezer** when the Cover Art Archive has none, for albums without their own picture.
- **Release years, genres and release types** (EP, single, live, compilation) from **MusicBrainz**, the open music encyclopedia that Lidarr also uses, with Deezer as a fallback.
- **Artist photos** from Deezer on the Artists page and artist pages.
- Album and artist pages say where each detail came from, with links to MusicBrainz and Deezer. Admins can look an album up again or stop using online info for it.
- Lookups run in the background after each scan. Only artist and album names are sent, and your music files are never changed. Turn it off, choose sources or prefer online covers in the player's **Music settings**. See [Online album info](#online-album-info).

## MEDIARR 2.7

MEDIARR 2.7 adds a **Music player** for the music on your server, separate from the video player.

- **Your own folders** — admins list any number of music folders in Settings. MEDIARR scans each one and every folder inside it, however deep, and picks up new music on a schedule, after Lidarr imports, and when it starts.
- **Albums kept together** — each folder of songs becomes one album, Disc 1 / CD2 sub-folders join their album, and folders that mix many albums fall back to the album tags. Each person can switch this off, or make every folder its own album.
- **Plays almost anything** — MP3, FLAC (including 24-bit hi-res), OGG Vorbis, Opus, M4A/AAC, ALAC, WAV, AIFF, WMA, APE, WavPack, DSD and more. Formats a browser can't play are converted on the fly with ffmpeg, which the Docker image includes.
- **An iTunes-style library** — Listen Now, Recently Added, Artists, Albums, Songs, Genres, cover art, Up Next, shuffle by album, repeat, playlists, play counts, smart playlists, search, keyboard shortcuts, and lock-screen controls on phones.
- **Open it** from **Music player** in the desktop menu or **🎧 Music player** in the phone menu, or go to `/music`. See [Music player](#music-player).

## MEDIARR 2.6

MEDIARR 2.6 lets each person link their **Spotify** account.

- **My Spotify** — a new menu item shows your top artists, the artists you follow and your saved albums, each marked when it's already in the music library.
- **Request from Spotify** — one click requests an artist or album through Lidarr. Request limits, **Can add: Music** and request history apply as usual.
- **Admin setup** — add your own Spotify app (Client ID, Client secret, redirect URI) in Settings; see [Spotify linking](#spotify-linking).
- **Phones** — the search-mode bar no longer makes the installed app wider than the screen, so windows fit on phones again.

## MEDIARR 2.5

MEDIARR 2.5 lets admins choose what each person can add.

- **Can add: Movies, TV, Music** — three checkboxes per user in User management (desktop and mobile) and on the Add-a-user form. Untick one and that person can still search and browse it, but can't add it.
- **Clear on screen** — buttons they can't use read **Adding off**, and title and artist pages say adding isn't enabled for their account instead of showing an Add or Request button.
- **Enforced everywhere** — the server checks the setting on every add: search cards, title pages, the hub, music requests, Auto add all and personal API keys. Changes apply straight away, without signing out.
- Existing accounts keep every permission after the update, and admins can always add everything.

## MEDIARR 2.4

MEDIARR 2.4 adds **Lidarr** so music sits beside movies and TV.

- **Music search** — a new **🎵 Music** search mode finds artists and albums through Lidarr and marks what's already in your library. It appears once Lidarr is connected.
- **Request music** — add a whole artist, or ask for one album. Requesting a single album by a new artist adds the artist with only that album monitored, so nothing else downloads. Daily request limits count music too.
- **Artist pages** — albums with release year and tracks on disk. Users request albums from here; admins turn album monitoring on or off and search for an album or the whole artist.
- **Music everywhere else** — a Music library for admins, album releases on the calendar (with a Music filter), a Lidarr tab in Download Activity, Lidarr in Health, music in request history and on home pages, and download notifications such as "Radiohead — Kid A".
- **Setup** — Lidarr has its own step in the setup wizard and its own Settings block (quality profile, metadata profile, root folder, and which albums to monitor). Lidarr's webhook URL is listed with Radarr's and Sonarr's.
- **Setup wizard fix** — going Back and then Next no longer clears an API key you typed earlier.

Music search and requests are on the desktop page and the installed app; the separate mobile page gets them in a later release.

## MEDIARR 2.3

MEDIARR 2.3 is a usability release for desktop, mobile and the installed app.

- **Logo → home** — click the MEDIARR logo (or the new **Home** menu item) to clear the search and return to your home page. Ctrl/Cmd-click opens home in a new tab.
- **Escape and Back work** — Escape closes the window on top. The browser or phone Back button closes windows one at a time instead of leaving MEDIARR, and steps back through your searches.
- **Shareable links** — the address bar follows your search (`?q=matrix`, `?mode=person&q=keanu`) and the title you're viewing (`?title=movie:tt0133093`), so a link opens the same search or title after sign-in.
- **One navigation** — the floating "MEDIARR 2.0" button is gone. The hub's Overview, Requests, Notifications, Library health, Storage & quality and Automation (admins) are in the menu, and a bell in the header shows unread notifications.
- **Clear search errors** — if the search service can't be reached, MEDIARR says so and offers **Try again** instead of showing "No results".
- **Keyboard and touch** — every menu item works with Tab and Enter, focus moves into windows and returns afterwards, the hidden menu is skipped by Tab, and buttons on touch screens are at least 44px tall.
- **Tidier menu** — the theme switch has a label, "Now streaming" shows its count only when Plex is set up, icons match, and the header no longer advertises "Cinemeta · Radarr · Sonarr".

## MEDIARR 2.2

MEDIARR 2.2 moves history and per-user state into a built-in database.

- **Stay signed in through restarts and updates** — login sessions are stored in the database (only a hash of each token), so an update no longer signs everyone out.
- **Much longer history** — the activity log keeps up to 50,000 entries (it was capped at 3,000), and the admin Activity page searches all of it.
- **Safer writes** — watch progress, the Notification Center and logs are updated one record at a time instead of rewriting whole files, so a crash can't damage other users' data.
- **Automatic migration** — on first launch MEDIARR saves a backup of the old files, moves them into `mediarr.db`, checks that every record arrived, and then deletes them. Nothing to do by hand.
- **Same backups** — backups keep the same format, so 2.2 restores older backups and older versions can still read a 2.2 backup.
- **Requires Node.js 22.13+** for source installs (the database is built into Node, so there is still no `npm install`). Docker images already include it.

Settings and accounts (`config.json`, `users.json` and friends) intentionally stay as editable JSON files.

## MEDIARR 2.1

MEDIARR 2.1 is a speed and security release.

- **Faster hub and search** — the 2.0 hub and Universal Search reuse a shared library list (refreshed on adds, edits and Radarr/Sonarr webhooks) instead of downloading the whole library on every keystroke.
- **Smaller, cached pages** — HTML, JavaScript, CSS and API JSON are Brotli/gzip-compressed, and app files are revalidated with ETags, so a reload is a quick `304` instead of a full download.
- **Shared polling** — several people watching Download Activity share one set of SABnzbd/Radarr/Sonarr requests.
- **Quicker playback start** — one cached ffprobe per file serves both the playback plan and the audio/subtitle list.
- **No event-loop stalls** — logins hash passwords off the main thread, and the activity log is written in the background in batches.
- **Security fixes** — admin-only actions are now enforced on the server for every route, and regular users can no longer reach stored service credentials. See the [changelog](CHANGELOG.md#210).

## MEDIARR 2.0

MEDIARR 2.0 adds a shared responsive **Media Intelligence Hub** on desktop, mobile, and the installed PWA. The hub correlates Radarr, Sonarr, SABnzbd, Plex, watch progress, request/add history, health monitoring, and the on-disk state reported by the Arr applications into one operational view.

### 2.0 highlights

- **Media Intelligence** — monitored movies without files, series with missing aired episodes, unmonitored titles, service health, active downloads, Plex streams, and library totals in one snapshot.
- **Unified lifecycle / pipeline** — request and add history sits beside active download state and recent Radarr/Sonarr import events.
- **Persistent Notification Center** — MEDIARR events are retained locally for each user's read/unread inbox even when external notification providers are disabled.
- **Universal Search** — search the existing Radarr/Sonarr library and TMDB together; TMDB-only results can be added without leaving the 2.0 hub.
- **Request history** — users see their own request/add history; administrators see the server-wide request trail.
- **Storage & Quality Intelligence** — aggregates Arr-reported movie/TV storage and highlights the largest library items and available quality labels.
- **Automation & Self-Healing** — report-only mode audits missing media; optional repair mode queues safe Radarr movie searches and Sonarr searches for aired, monitored, missing episodes. Scheduled repair has a minimum 15-minute interval.
- **Responsive shared UI** — all new 2.0 features live in one `v200.js` interface used by desktop, mobile, and PWA instead of duplicating the feature implementation.
- **PWA-first launch** — installed MEDIARR launches the full desktop application shell on phones and opens directly into the hub overview. App shortcuts open Intelligence, Search, Pipeline, and Notifications.
- **Backups** — persistent 2.0 inbox/automation state is included in MEDIARR configuration backups.

The hub is opened from the menu's **Insights** section and the header bell on both desktop and mobile (since 2.3 there is no floating launcher button).


**A self-hosted media discovery, request, library-management, playback, and server-control dashboard for Radarr, Sonarr, Lidarr, Plex, Docker, SABnzbd, WebDAV/local media, and more.**

[![Version](https://img.shields.io/badge/version-2.39.0-35c5f0)](https://github.com/XxSmack003xX/MEDIARR/releases)
[![Node.js](https://img.shields.io/badge/Node.js-22.13%2B-43853d)](https://nodejs.org/)
[![Docker](https://img.shields.io/badge/Docker-supported-2496ed)](https://www.docker.com/)
[![License](https://img.shields.io/badge/license-not%20yet%20selected-lightgrey)](#license)

**Repository:** https://github.com/XxSmack003xX/MEDIARR

</div>

---

## What is MEDIARR?

MEDIARR is a lightweight, self-hosted web application that puts several common media-server workflows behind one responsive interface.

At its core, MEDIARR lets users discover movies and TV shows and send them to **Radarr** and **Sonarr**. It also adds features that are normally spread across several applications: manual release selection, library browsing, Plex activity and account tools, server health history, WebDAV/local-file playback, SABnzbd activity, Docker container controls, configuration backups, notifications, RSS automation, user quotas, an external API, and GitHub-based application updates.

The server is intentionally small: it is written with Node.js built-ins and does not require an npm dependency install. The desktop and mobile interfaces are served by the same Node.js process, and service credentials stay on the MEDIARR server instead of being embedded in browser JavaScript.

This README is written against the **v2.39.0 source in this repository**. Feature descriptions below are based on the routes and configuration that actually exist in `server.js`, not on a future roadmap.

> [!IMPORTANT]
> MEDIARR can optionally control Docker containers and run administrator-defined maintenance commands. Those features are powerful and must be treated like server-administration access. Read the [Security](#security) section before exposing MEDIARR outside your trusted network.

---

## Table of contents

- [Highlights](#highlights)
- [Supported services](#supported-services)
- [Architecture](#architecture)
- [Requirements](#requirements)
- [Quick start with Docker Compose](#quick-start-with-docker-compose)
- [Install from a GitHub release](#install-from-a-github-release)
- [Run directly with Node.js](#run-directly-with-nodejs)
- [First-run setup](#first-run-setup)
- [Configuration and persistent data](#configuration-and-persistent-data)
- [Networking with Docker](#networking-with-docker)
- [Accounts, roles, quotas, and API keys](#accounts-roles-quotas-and-api-keys)
- [Appearance](#appearance)
- [User home pages](#user-home-pages)
- [Playback intelligence and path mapping](#playback-intelligence-and-path-mapping)
- [Movie and TV discovery](#movie-and-tv-discovery)
- [Radarr and Sonarr integration](#radarr-and-sonarr-integration)
- [Lidarr and music](#lidarr-and-music)
- [Music player](#music-player)
- [Unified media detail](#unified-media-detail)
- [Real-time events and Live Dashboard](#real-time-events-and-live-dashboard)
- [Manual release search](#manual-release-search)
- [Library browser and monitoring controls](#library-browser-and-monitoring-controls)
- [Plex integration](#plex-integration)
- [Spotify linking](#spotify-linking)
- [SABnzbd activity](#sabnzbd-activity)
- [WebDAV and local media playback](#webdav-and-local-media-playback)
- [The video player](#the-video-player)
- [Direct movie and TV links](#direct-movie-and-tv-links)
- [Automatic playback selection and Transcode Dashboard](#automatic-playback-selection-and-transcode-dashboard)
- [Calendar, health, and activity](#calendar-health-and-activity)
- [Resource Monitor](#resource-monitor)
- [Unplayable media](#unplayable-media)
- [Plex maintenance](#plex-maintenance)
- [Watch history](#watch-history)
- [Radarr & Sonarr maintenance](#radarr--sonarr-maintenance)
- [Download guard](#download-guard)
- [Indexers](#indexers)
- [Speed test](#speed-test)
- [Favorites and automation](#favorites-and-automation)
- [RSS auto-add](#rss-auto-add)
- [New on Netflix](#new-on-netflix)
- [Encrypted FTP server](#encrypted-ftp-server)
- [Notifications](#notifications)
- [Configuration backups and restore](#configuration-backups-and-restore)
- [Docker container controls](#docker-container-controls)
- [System maintenance commands](#system-maintenance-commands)
- [System Update](#system-update)
- [Mobile interface](#mobile-interface)
- [External API](#external-api)
- [Environment variables](#environment-variables)
- [Reverse proxy and HTTPS](#reverse-proxy-and-https)
- [Security](#security)
- [Updating MEDIARR](#updating-mediarr)
- [Backup and migration](#backup-and-migration)
- [Troubleshooting](#troubleshooting)
- [Project layout](#project-layout)
- [Publishing releases](#publishing-releases)
- [Contributing](#contributing)
- [License](#license)
- [Acknowledgements](#acknowledgements)

---

## Highlights

### Personalized home

- Give every MEDIARR account its own signed-in home page.
- Surface personal Plex Continue Watching, Watchlist, and Recently Watched data when linked.
- Track each user's recent MEDIARR requests and whether they are merely requested, in-library, or available.
- Show favorite-show upcoming episodes and personalized recommendations.
- Fall back gracefully when Plex or TMDB is not configured.

### Discovery and requests

- Search movies and TV shows.
- Search by **title**, **person**, **year**, **genre**, **holiday** (Christmas, Halloween, New Year's…) or **studio** when TMDB is configured.
- Browse recently released titles.
- View cast, crew, overview, artwork, related titles, and similar recommendations.
- See whether a title is already present in Radarr/Sonarr before adding it.
- Detect newly added Sonarr series quickly: MEDIARR updates its cache immediately for in-app adds and refreshes stale Sonarr library data after about 15 seconds.
- Revalidate TV-card button state automatically so existing Sonarr shows switch from **Add to Sonarr** to **✓ In library** without requiring a browser reload.
- Add movies to Radarr and series to Sonarr without exposing service API keys to the browser.

### Radarr and Sonarr management

- Select quality profiles and root folders.
- Choose Radarr minimum availability.
- Choose Sonarr monitor schemes.
- Edit already-added titles.
- Trigger automatic searches.
- Monitor individual Sonarr seasons and episodes.
- Browse and grab exact Radarr/Sonarr releases manually.
- View rejection reasons, custom-format information, quality, size, indexer, seeders, and age when available.

### Plex tools

- Monitor Plex server health.
- View active streams.
- Link individual MEDIARR users to Plex accounts.
- Browse Plex watchlists and history.
- Switch Plex Home users.
- View watched-state information.
- Optionally enforce a Plex stream blocklist by IP.

### Playback and downloads

- Browse a WebDAV media source or a host-mounted local folder.
- Direct-play browser-compatible media.
- Proxy media through MEDIARR when required.
- Use FFmpeg/ffprobe for incompatible codecs.
- Seek through transcoded video using VOD HLS.
- Select audio tracks and subtitles when detected.
- Choose Original, 1080p, 720p, or 480p output presets.
- Use hardware H.264 acceleration when MEDIARR detects a supported encoder.
- Automatically choose direct play, HLS remux, audio-only transcode, or video transcode from source compatibility.
- Cast the active MEDIARR player to browser-supported TVs and streaming devices on the local network.

### Administration

- Multi-user authentication.
- Admin and regular-user roles.
- Per-user daily add/download quotas.
- Per-user API keys.
- Add-history auditing.
- Service health and outage history.
- Configuration snapshots and restore.
- Notifications to multiple providers.
- RSS-based automatic additions.
- Docker Start / Stop / Restart / Update controls using an explicit allow-list.
- Saved maintenance commands.
- GitHub Release update checking and Docker self-update with rollback.
- Admin-controlled automatic playback selection and a live Transcode Dashboard.

### Deployment

- Node.js 22.13+ with no runtime npm dependencies (uses Node's built-in SQLite).
- Docker and Docker Compose support.
- Persistent `/data` directory.
- FFmpeg included in the official Docker build.
- Desktop and mobile interfaces.
- Reverse-proxy friendly.
- GitHub Actions release workflow and GHCR image publishing.

---

## Supported services

| Service | What MEDIARR uses it for | Required? |
| --- | --- | --- |
| **Radarr** | Movie library, add/edit, searches, manual releases, calendar, health | Recommended |
| **Sonarr** | TV library, add/edit, episode monitoring, searches, manual releases, calendar, health | Recommended |
| **Lidarr** | Music search and requests, artist pages, album monitoring and searches, music library, calendar, download queue, health | Optional |
| **Spotify** | Each person's top artists, followed artists and saved albums, to request through Lidarr | Optional |
| **TMDB** | Rich discovery, person/year/studio search, metadata and recommendations | Optional but strongly recommended |
| **Plex** | Health, sessions, watchlists, history, watched state, account linking | Optional |
| **SABnzbd** | Download Activity Center, queue/history visibility | Optional |
| **WebDAV** | Remote media browsing, playback and downloads | Optional |
| **Docker Engine** | Container status/control and one-click self-update | Optional |
| **GitHub Releases / GHCR** | Version checking, release notes and official Docker updates | Optional |
| **RSS/Atom feeds** | Automated movie/series discovery and additions | Optional |
| **Discord / Slack / Telegram / ntfy / Gotify / Pushover / Pushbullet / generic webhook** | Notifications | Optional |

MEDIARR is not affiliated with Radarr, Sonarr, Lidarr, Spotify, Plex, TMDB, SABnzbd, Stremio, Docker, or GitHub.

---

## Architecture

MEDIARR uses a server-side proxy model so browser clients never need direct access to your Radarr/Sonarr/Plex API credentials.

```text
                         ┌─────────────────────┐
                         │  Desktop / Mobile   │
                         │       Browser       │
                         └──────────┬──────────┘
                                    │ HTTP / HTTPS
                                    ▼
                         ┌─────────────────────┐
                         │       MEDIARR       │
                         │  Node.js web/API    │
                         │  auth + proxy + UI  │
                         └───────┬─────┬───────┘
                                 │     │
                 ┌───────────────┘     └──────────────────┐
                 ▼                                        ▼
       ┌───────────────────┐                    ┌──────────────────┐
       │ Radarr / Sonarr   │                    │ Plex / SABnzbd   │
       └───────────────────┘                    └──────────────────┘
                 │                                        │
                 └───────────────┬────────────────────────┘
                                 │
              ┌──────────────────┼────────────────────┐
              ▼                  ▼                    ▼
        ┌───────────┐      ┌─────────────┐      ┌──────────────┐
        │   TMDB    │      │ WebDAV / FS │      │ Docker Engine│
        └───────────┘      └─────────────┘      └──────────────┘
```

Runtime state is stored in the MEDIARR data directory: settings and accounts as JSON files, history and per-user state in one SQLite file, `mediarr.db`. In Docker this is `/data`; source installs default to the application directory unless `DATA_DIR` is set.

---

## Progressive Web App (PWA)

MEDIARR can be installed as a standalone Progressive Web App on supported desktop and mobile browsers.

- Includes a web app manifest, standalone display mode, MEDIARR app icons, theme colors, and a service worker.
- iPhone/iPad users can open MEDIARR in Safari and use **Share → Add to Home Screen**.
- Android/Chrome and supported desktop Chromium browsers can use the browser's **Install app** action.
- The service worker deliberately does **not** cache authenticated API responses, media streams, HLS sessions, or versioned application JavaScript. MEDIARR continues to read live server state and new releases are not hidden behind stale PWA caches.
- A small shell/icon cache provides install metadata and a graceful app-shell fallback if navigation temporarily loses network access.
- PWA installation requires a secure browser context. HTTPS is recommended for normal remote/LAN use; browsers also treat localhost specially for development.

---

## Requirements

### Docker installation

- Docker Engine or Docker Desktop.
- Docker Compose v2 is recommended.
- Port `7575` available, unless changed.
- Optional Docker socket access for container controls and self-update.

### Direct Node.js installation

- Node.js **22.13 or newer** (MEDIARR uses Node's built-in SQLite module).
- FFmpeg and ffprobe are optional but required for transcoding and media probing.
- No `npm install` is required for the application itself.

### Recommended service versions

MEDIARR is designed around modern Radarr/Sonarr HTTP APIs and includes compatibility handling for multiple response layouts, including newer Sonarr release-search data structures.

---

## Quick start with Docker Compose

Clone the repository:

```bash
git clone https://github.com/XxSmack003xX/MEDIARR.git
cd MEDIARR
```

Create the persistent data directory and start MEDIARR:

```bash
mkdir -p data
docker compose up -d --build
```

Open:

```text
http://YOUR-SERVER-IP:7575
```

The first browser session will guide you through administrator-account creation and service configuration.

### View logs

```bash
docker compose logs -f mediarr
```

### Stop MEDIARR

```bash
docker compose down
```

### Rebuild after source changes

```bash
docker compose up -d --build
```

---

## Install from a GitHub release

Once a release has been published, the recommended community installation is the versioned GHCR image from this repository.

A release ZIP contains a `docker-compose.release.yml` that references the exact release image:

```bash
unzip mediarr-2.1.0.zip
cd mediarr-2.1.0
mkdir -p data
docker compose -f docker-compose.release.yml up -d
```

Using versioned images is important because MEDIARR's updater can retain the previous image as a deterministic rollback target.

The release workflow publishes images in this form:

```text
ghcr.io/xxsmack003xx/mediarr:2.1.0
ghcr.io/xxsmack003xx/mediarr:latest
```

For production installs, prefer the versioned tag over `latest` when you want completely deterministic deployments.

---

## Run directly with Node.js

```bash
git clone https://github.com/XxSmack003xX/MEDIARR.git
cd MEDIARR
node server.js
```

Open:

```text
http://localhost:7575
```

To use a separate persistent directory:

```bash
DATA_DIR=/opt/mediarr-data node server.js
```

To change the port:

```bash
PORT=8080 node server.js
```

To bind only to localhost behind a reverse proxy:

```bash
HOST=127.0.0.1 PORT=7575 node server.js
```

---

## First-run setup

On the first visit, MEDIARR asks you to create the first **administrator** account.

After that account is created, MEDIARR v1.4.0 opens a guided **first-run setup wizard** instead of dropping you directly into the full Settings screen. The wizard walks through:

1. Radarr URL/API key, connection test, quality profile, and root folder.
2. Sonarr URL/API key, connection test, quality profile, and root folder.
3. Optional Lidarr URL/API key, connection test, quality profile, metadata profile, and root folder.
4. An optional TMDB API key test.
5. Copy-ready Radarr, Sonarr and Lidarr webhook URLs for MEDIARR's real-time event system.

Every service step is optional. You can skip the wizard and configure the same services later in **Settings**. Existing installations that already have services configured are not forced back through the wizard.

### Radarr

Typical URL:

```text
http://192.168.1.50:7878
```

You need:

- Radarr URL.
- API key from Radarr's security/general settings.
- Quality profile.
- Root folder.

Use **Test & load options** to validate the connection and populate available quality profiles and root folders.

### Sonarr

Typical URL:

```text
http://192.168.1.50:8989
```

You need:

- Sonarr URL.
- API key.
- Quality profile.
- Root folder.

### Lidarr

Typical URL:

```text
http://192.168.1.50:8686
```

You need:

- Lidarr URL.
- API key (**Settings → General → Security** in Lidarr).
- Quality profile, metadata profile and root folder. **Test & load options** pre-selects the root folder's own defaults.
- Which albums to monitor when an artist is added: all, future, missing, existing, latest, first, or none.

Lidarr is optional. The **🎵 Music** search mode appears only after it is connected.

### TMDB

TMDB is optional, but several of MEDIARR's richest discovery features depend on it, including:

- Person searches.
- Year discovery.
- Genre and holiday discovery.
- Studio discovery.
- Rich metadata.
- Recommendations/similar titles.

### Plex

You can configure a server-level Plex URL/token for administration features, while individual MEDIARR users can separately link their own Plex accounts for personal watchlists/history.

### SABnzbd

Configure the SABnzbd URL and API key to expose queue/history information inside MEDIARR.

### WebDAV or local media

MEDIARR can browse either:

- A remote WebDAV source; or
- A local directory mounted into the MEDIARR process/container.

See [WebDAV and local media playback](#webdav-and-local-media-playback).

---

## Configuration and persistent data

MEDIARR intentionally keeps runtime data separate from application code.

### Docker

The image uses:

```text
DATA_DIR=/data
```

The default Compose file maps:

```text
./data:/data
```

Keep that directory when upgrading or rebuilding the image.

### Source install

Without `DATA_DIR`, MEDIARR stores its JSON state next to `server.js`.

### Runtime files

Depending on enabled features, the data directory can contain files such as:

| File | Purpose |
| --- | --- |
| `config.json` | Service URLs, API credentials and application settings |
| `users.json` | Users, scrypt password hashes, roles, quotas, themes, API keys and linked Plex-user data |
| `mediarr.db` (+ `-wal`, `-shm`) | SQLite database: activity/audit log, watch progress, Notification Center, error log, service-health history, Plex block log, 2.0 automation settings and login sessions |
| `favorites.json` | Per-user favorites |
| `rss.json` | RSS seen-state and RSS run log |
| `speedtest.json` | Speed test results and the last pings |
| `indexers.json` | What each indexer was used for before it was turned off in MEDIARR (no keys) |
| `ftp-cert.json` | The FTP server's own certificate and private key |
| `netflix.json` | New on Netflix: matches, titles already added or skipped, and the run log |
| `autoadd.json` | Resumable auto-add job state |
| `library-cache.json` | Cached Radarr/Sonarr library index |
| `tmdb-map.json` | Cached TMDB-to-IMDb/TVDB ID mappings |
| `backups/` | MEDIARR application-level configuration snapshots |

Before 2.2, the database contents lived in `adds.json`, `watch-progress.json`, `v2-state.json`, `errors.json`, `health.json` and `blocked.json`. The first 2.2 launch moves them into `mediarr.db`, verifies every record, saves a backup named `mediarr-config-<date>-pre-sqlite-migration.json` (which is never pruned automatically), and then deletes the old files. If anything goes wrong the old files are left in place and the migration retries on the next start. A file that isn't valid JSON is left untouched and reported in the admin error log.

These files are ignored by Git so secrets and runtime state are not accidentally published.

MEDIARR's **built-in application backup** snapshots `config.json`, `users.json`, `favorites.json`, `rss.json`, `netflix.json`, `autoadd.json`, plus the activity log, watch progress, Notification Center and Plex block log from the database. Database contents are stored in the backup under their pre-2.2 names (`adds.json`, `watch-progress.json`, `v2-state.json`, `blocked.json`), so backups from older versions restore into 2.2 and the other way round. For full disaster recovery, stop MEDIARR and copy the entire data directory so health history, error history, caches and every other runtime file are retained too.

> [!WARNING]
> `config.json` contains service credentials in plain text on the MEDIARR host. Protect the data directory with appropriate filesystem permissions and backups.

---

## Networking with Docker

### Services running directly on the Docker host

The included Compose file maps `host.docker.internal` on Linux as well as Docker Desktop.

Examples:

```text
Radarr: http://host.docker.internal:7878
Sonarr: http://host.docker.internal:8989
Plex:   http://host.docker.internal:32400
SAB:    http://host.docker.internal:8080
```

### Services running in Docker

If Radarr/Sonarr/Plex are containers on the same Docker network, attach MEDIARR to that network and use service/container DNS names, for example:

```text
http://radarr:7878
http://sonarr:8989
http://plex:32400
```

### Local folder media

If MEDIARR should browse a host media directory, add a read-only bind mount:

```yaml
volumes:
  - /mnt/media:/media:ro
```

Then configure MEDIARR with the **container path**, such as:

```text
/media/movies
```

Do not configure `/mnt/media/movies` unless that is also the path inside the container.

---

## Accounts, roles, quotas, and API keys

MEDIARR has its own account system.

### Registration and access approval

After the first administrator account has been created, the login screen supports two public access-request methods:

- **Request access** with a MEDIARR username and password.
- **Sign in with Plex**. The first successful Plex authorization creates a MEDIARR access request tied to that Plex account; after approval, Plex can be used as the sign-in method.

Every public registration starts in a **pending** state. Pending accounts cannot sign in, create authenticated sessions, or use MEDIARR personal API keys until an administrator approves them.

Administrators receive an in-app notification when new access requests arrive. The Admin menu shows the current pending-request count, and User Management provides **Approve** and **Reject** actions on both desktop and mobile.

Existing accounts from releases before v1.6.6 are treated as already approved, so upgrading does not lock out existing users. Accounts created manually by an administrator are active immediately.

Plex registration is matched by the stable Plex account identity rather than by username/display name. MEDIARR does not automatically merge a Plex login into an existing local account simply because the names match.

Public registration endpoints are rate-limited to reduce automated account-request flooding.

Every new public access request must also complete MEDIARR's built-in **CAPTCHA**. The challenge is generated locally by MEDIARR, expires after five minutes, is single-use, and is tied to the requesting IP. Username/password registrations and new Plex registrations are both protected. Existing approved users are not required to solve a CAPTCHA during normal login.

### Administrator accounts

Admins can access:

- Settings.
- User management.
- Add history.
- Service health and diagnostics.
- Plex administration.
- Manual release browsing/grabbing.
- Backup/restore.
- Notifications.
- Docker controls.
- System commands.
- RSS automation.
- System Update.
- Automatic playback selection settings.
- Transcode Dashboard for MEDIARR and Plex playback sessions.

### Regular users

Regular users can discover and add media while being constrained by a configurable daily quota.

The default daily add limit is **10**. Admins can change the limit for each user.

Downloads through MEDIARR can count against the same daily quota. Playback does not consume the quota.

### What each user can add

Each regular user has three **Can add** checkboxes in User management: **Movies** (Radarr), **TV** (Sonarr) and **Music** (Lidarr). All three are ticked for new and existing accounts. The Add-a-user form has the same checkboxes, and pending access requests can be adjusted before you approve them.

With a box unticked, the person can still search, browse and play that kind of media, but:

- its Add buttons read **Adding off**, and title and artist pages explain that adding isn't enabled for their account;
- **Auto add all** leaves those titles out;
- MEDIARR refuses the add on the server (HTTP 403) wherever it comes from, including the hub, the Radarr/Sonarr/Lidarr proxy and personal API keys.

Changes take effect immediately; the person doesn't need to sign in again. Admins can always add everything, so the checkboxes aren't shown for them. `/api/me` and the external API's `/api/v1/ping` report the current permissions as `canAdd: { movies, tv, music }`.

### Password storage

Passwords are hashed with Node.js `scrypt`; MEDIARR does not store plaintext user passwords.

### Sessions

Authentication uses an HttpOnly session cookie. The default lifetime is one hour.

Change it with:

```bash
SESSION_HOURS=8 node server.js
```

or in Docker Compose:

```yaml
environment:
  SESSION_HOURS: 8
```

Since 2.2, sessions are stored in `mediarr.db` (only a SHA-256 hash of each token), so restarts and updates no longer sign users out. Restoring a backup still signs everyone out.

### Per-user API keys

Users can create/revoke their own API key for MEDIARR's external `/api/v1` interface. See [External API](#external-api).

---

## Appearance

Each person chooses how MEDIARR looks for them. The settings live in their account (not just the browser), so they follow them to every device, and they apply to the desktop dashboard, the phone app, the music player and the Hub.

Open them from **Profile** in the desktop menu (**Appearance**), **🎨 Appearance & profile** in the phone menu, or **Music settings → Appearance** in the music player.

| Setting | Choices |
| --- | --- |
| **Theme** | **MEDIARR** (the original look: light or dark with the header toggle, plus your custom colours) or one of 36 themes (including **Christmas**: pine green, cranberry red and gold), each previewed with its colours |
| **Font** | Default, System UI, Serif, Monospace, Classic Sans (the MEDIARR wordmark keeps its own lettering) |
| **Font size** | Small, Medium (default), Large, Extra Large — the whole interface scales, like browser zoom |
| **Grid hover delay** | Instant, Short, Normal (default), Long, Extra Long — how long you hover over a poster or album cover before it lifts and shows its play button |
| **Grid cover size** | Smallest, Small, Default, Large, Largest — posters and album covers in grids; rows stay full and evenly spaced |
| **Snow** | **Christmas season** (default: 1 December to 6 January), **On** (all year) or **Off** — snowflakes falling over MEDIARR, snow resting on the MEDIARR wordmark and on top of the panels; works with any theme (try **Christmas**) |

- Changes apply straight away and are saved within a moment; **Reset appearance** goes back to the defaults.
- On a named theme, the header's light/dark button switches back to MEDIARR's own light or dark look.
- **Custom colours** (the per-colour editor) recolour the MEDIARR theme's light and dark looks, as before.
- The last choice is also remembered by the browser, so pages open in the right look before you're signed in.

---

## User home pages

MEDIARR v1.6.0 replaces the generic signed-in landing feed with a personalized **User Home** on both desktop and mobile. The page is assembled by the authenticated `/api/home` endpoint, so personal sections are scoped to the current MEDIARR account rather than being shared globally.

Depending on which services the user has linked and which integrations the administrator has configured, the home page can include:

- **Continue Watching** merged from the user's linked Plex profile **and MEDIARR local/WebDAV playback progress**.
- **My Requests** from that MEDIARR username's Radarr/Sonarr add history, with Requested, In library, and Available states.
- **Up Next** for upcoming episodes from that user's favorite TV shows.
- The user's **Plex Watchlist**.
- The user's MEDIARR **Favorites**.
- **Recently Available** media from Radarr/Sonarr library state.
- **Recommended for You**, seeded from recent Plex viewing and MEDIARR favorites when TMDB is configured.
- **Recently Watched** from the linked Plex profile.
- **Discover Now** as a generic recently-released/airing fallback when TMDB is configured.

The page also shows small per-user summary cards for Plex linkage, request usage, favorites, and recent request availability.

### Privacy and Plex profiles

Plex home data is tied to the Plex account/profile linked to the current MEDIARR user. MEDIARR does not intentionally use another user's Plex history as a fallback. When a server-owner Plex token must be used to read scoped history, MEDIARR only does so after resolving the exact Plex account id for that linked user.

Users who have not linked Plex still get MEDIARR request/favorite/library sections. Users without TMDB simply do not receive the recommendation/discovery rails.

---

## Playback intelligence and path mapping

MEDIARR v1.7.0 introduces a shared **Media Resolver** between Radarr/Sonarr file metadata and the Local/WebDAV player. The resolver is now the single place that decides how an Arr file becomes a playable MEDIARR path.

### Media Resolver

For each downloaded movie or episode, MEDIARR evaluates path candidates in priority order:

1. Administrator-defined path mappings.
2. Arr-root-relative paths.
3. Item/folder-relative paths.
4. Parent-root Docker layouts.
5. Safe compatibility fallbacks.

Local-folder candidates are checked against the filesystem before being exposed as playable. WebDAV candidates are resolved without issuing a network request for every episode; administrators can verify an exact path on demand with diagnostics or the mapping tester.

### Path Mapping Manager

Administrators can open **Settings → Media → Path Mapping Manager** on desktop or mobile.

Each rule contains:

- Service: Radarr, Sonarr, or both.
- **Arr root** — the path Radarr/Sonarr reports, such as `/movies`, `/tv`, or `D:\\Movies`.
- **Media source prefix** — the path beneath MEDIARR's configured Local/WebDAV source, such as `movies`, `tv`, or blank when MEDIARR is already rooted at the same library.

Rules are evaluated before automatic path guessing. The built-in tester accepts a real full Arr file path and shows every candidate, whether the target exists, and which path MEDIARR selected.

Example:

```text
Radarr file:        /movies/Resident Evil (2026)/Resident Evil (2026) TELESYNC.mkv
MEDIARR local root: /media
Mapping:            /movies -> movies
Resolved file:      /media/movies/Resident Evil (2026)/Resident Evil (2026) TELESYNC.mkv
```

### Playback Diagnostics

Administrators get a **Playback diagnostics** action in Unified Media Detail. Diagnostics show:

- Arr's original full file path.
- The selected Local/WebDAV relative path.
- Which mapping/resolver rule won.
- Every candidate MEDIARR considered.
- File-existence verification.
- The resolved target path.
- ffprobe container/video/audio information.
- The automatic playback decision: Direct play, Remux, Audio transcode, or Video transcode.

This is intended to make a missing Play button or unexpected transcode explainable without reading server logs.

### MEDIARR Continue Watching

Local and WebDAV playback now saves per-user position in `mediarr.db`. The player periodically records position/duration, resumes unfinished media, and marks titles complete near the end.

The User Home **Continue Watching** rail merges MEDIARR playback with linked Plex Continue Watching. Clicking a MEDIARR item resumes it directly in the built-in player.

Watch progress is included in MEDIARR configuration backups.

---

## Movie and TV discovery

MEDIARR supports several discovery modes.

### Title search

Search for movies and television normally and filter the result type.

### Person search

Search an actor or director and browse their filmography. Result cards identify the person's relationship to the title when available.

### Year search

Enter a four-digit year to browse titles released in that year.

### Holiday search

**🎄 Holiday** (next to Genre) finds movies and shows themed around a holiday:

New Year's · Lunar New Year · Valentine's Day · St. Patrick's Day · Easter · Mother's Day · Father's Day · Fourth of July · Halloween · Day of the Dead · Diwali · Thanksgiving · Hanukkah · Christmas · Kwanzaa

The list starts with the next holiday, and those coming up within about six weeks are marked **Coming up** with how many days away they are. Pick one, or type it: what you type narrows the list, and a holiday's name or a common way of saying it opens it straight away ("xmas", "santa", "spooky", "new years", "4th of july", "turkey day", "valentines", "chinese new year", "halloween movies"…).

Results are movies and TV shows TMDB has tagged with that holiday's keywords (for Christmas: Christmas, Christmas Eve, Santa Claus, Christmas tree, Christmas carol and more), so they're themed around it, not just titles with the word in them. They work like every other search: the All / Movies / TV filter, **Hide added**, the in-library check, **Add to Radarr/Sonarr**, **Load more**, **Show all** and **Auto add all**. Sort by **Most popular**, **IMDb rating**, **TMDB rating** or **Newest** (on phones too; the choice is remembered for every holiday), narrow to a **year**, or show **family & kids** titles only (desktop).

**IMDb rating**: TMDB doesn't have IMDb scores, so MEDIARR takes the best-known titles for the holiday (those with the most votes on TMDB, two pages to start), looks up each one's IMDb rating (its IMDb id from TMDB, then the rating from Cinemeta, the IMDb-based catalog MEDIARR already uses for title search) and ranks them, highest first; ties go to the title with more votes, and titles without an IMDb rating come last. Each card shows its rating (★ 8.2 IMDb). **Load more** ranks more titles. Ratings are saved in `imdb-ratings.json` in the data folder for a week, so the next time is instant. With **TMDB rating**, the cards show TMDB's score instead. API: `GET /api/imdb-ratings?ids=movie:603,tv:1399` (signed in; up to 100 TMDB ids).

A plain title search for a holiday ("christmas") also shows a **See all Christmas movies & shows** banner above the title results. Holiday search needs a TMDB key; the keywords are looked up once and remembered. A link such as `/?mode=holiday&q=halloween` opens a holiday directly.

### Studio search

Search a production company/studio and browse matching movies.

### Recently released

When TMDB is configured and the main search field is empty, MEDIARR can show a recently released discovery feed.

### Similar titles

Movie/show detail pages can display recommended or similar titles, letting you move from one title to related content without returning to the main search.

### Already-added indicators

MEDIARR maintains an index of Radarr/Sonarr content and marks search/discovery cards that are already in your library. A **Hide added** option can remove them from the result set.

---

## Radarr and Sonarr integration

### Adding a movie to Radarr

Movie additions can include:

- Quality profile.
- Root folder.
- Monitored state.
- Minimum availability.
- Immediate search.

### Adding a series to Sonarr

Series additions can include:

- Quality profile.
- Root folder.
- Monitor scheme.
- Immediate search.

Supported monitor workflows include common modes such as all, future, missing, existing, recent, pilot, first season, last season, and none.

### Editing an existing item

Admins can reopen titles already present in Radarr/Sonarr and change supported settings such as quality profile, root folder, monitored state, and search behavior.

### Search now

MEDIARR can trigger Radarr/Sonarr commands to search for an existing movie, series, season, or episode.

---

## Lidarr and music

When Lidarr is connected, the desktop page and installed app get a **🎵 Music** search mode. Results are grouped into **Artists** and **Albums**, and each shows whether it is already in Lidarr.

### Adding music

- **Add artist** sends the artist to Lidarr with your saved quality profile, metadata profile, root folder and monitor choice, and starts a search for missing albums.
- **Request album** for an artist already in Lidarr monitors that album and searches for it.
- **Request album** for an artist not yet in Lidarr adds the artist with only that album monitored, so the rest of the discography doesn't download.

Music requests count toward each person's daily limit and appear in request history, home pages, the admin activity log and notifications. Lidarr's API key never reaches the browser.

### Artist pages

Selecting an artist opens a page with its albums (newest first), release years and tracks on disk. Regular users can add the artist or request albums. Admins can also switch monitoring per album, search for one album, or search for every monitored album.

Artist pages can be shared: the address bar shows `?title=artist:<MusicBrainz id>`.

### Library, calendar and downloads

- **Artists** in the admin menu opens the Lidarr library with tracks on disk per artist and a per-artist search button.
- Upcoming album releases appear on the calendar with a **Music** filter.
- Download Activity has a **Lidarr** tab, and Health monitors Lidarr.
- Lidarr's webhook (below) refreshes the music library right after imports and sends download notifications.

To listen to your music, use the [Music player](#music-player). Lidarr's webhook also tells the player to look for new music after each import.

---

## Music player

The Music player is a separate page at `/music` for listening to the music stored on your server. It has its own audio player, queue and settings, so it never interrupts a video and a video never interrupts it. It works without Lidarr; any folder of music will do.

### Set it up

1. **Docker:** mount your music into the container. Read-only is fine, because MEDIARR never changes your music files:

   ```yaml
   volumes:
     - ./data:/data
     - /path/to/your/music:/music:ro
   ```

2. Open **Settings → Music player folders** (desktop or phone) and enter the folder as MEDIARR sees it, one per line, for example `/music`. Add as many folders as you like: another drive, a share, a Lidarr root folder.
3. Save. The first scan starts straight away. In the Music player, **Music settings** (admins only) also has a folder browser, **Scan for changes**, **Rescan everything**, the scan schedule and the conversion quality.

Every signed-in person can play the library. Only admins see folder paths, browse the server's folders or start scans.

### Scanning

- Every folder inside each music folder is scanned, at any depth. Hidden folders and NAS system folders (`@eaDir`, `#recycle`, `.AppleDouble`, …) are skipped, and symbolic-link loops can't trap the scan.
- Tags are read straight from the files: ID3v1/v2.2–2.4 and APE for MP3, Vorbis comments for FLAC/OGG/Opus, iTunes atoms for M4A/ALAC, and RIFF/AIFF chunks for WAV and AIFF. Other formats are read with ffprobe.
- Songs with no tags still appear, named from the file and folder names (`07 - Song Title.mp3` → track 7, "Song Title").
- Rescans are incremental: only new or changed files are read again. Several folders are listed and several songs read at once, and each song's tags are read in one or two disk reads, which matters most for music on a NAS, network share or spinning disk. A first scan of 6,000 songs takes about a second on a local SSD, and a check for new music a fraction of a second.
- `MEDIARR_MUSIC_SCAN_THREADS` sets how many songs are read at once (default 32 since 2.29, up to 64). A higher number can help a slow network share; a lower one keeps a busy hard disk quieter. MEDIARR also runs file reads on 32 background threads (Node's default is 4); set `UV_THREADPOOL_SIZE` to change that. With both at 64 the scan can be faster still on a NAS.
- Songs already in the library are only read again when their size or date changes, so after the first scan only new and changed songs take time. During a long scan, new songs show up in the player about every 30 seconds instead of only at the end, and the banner shows how many are left and roughly how long it will take.
- If a music folder disappears (a share that isn't mounted), its songs stay in the library until the folder is back, so playlists and play counts aren't lost.
- New music is picked up on a schedule (every 12 hours by default), about 90 seconds after Lidarr imports something, and when MEDIARR starts.
- Files that can't be read are listed under **Music settings** so you can find them.

### Albums

Each person chooses how songs become albums in **Music settings → Albums & playback**:

| Setting | What it does |
| --- | --- |
| **Keep albums together** (on by default) | A folder of songs is one album, the way it's organised on disk. Disc 1 / CD2 / "Disc 2" sub-folders join their album, and an album split over a folder and its sub-folders becomes one album. A folder that holds songs from many albums (a "Downloads" folder) is sorted by album tags instead. |
| **Every folder is one album** | Stricter: always group by folder, even when a folder's songs have different album tags. |
| Both off | Classic tag grouping by album and album artist, like iTunes. |

Compilations are shown as **Various Artists**, featured artists ("feat.", "&", …) don't split an album, and 24-bit or above-48 kHz lossless albums are marked **Hi-Res**.

### Playback

- Files the browser can play (usually MP3, AAC/M4A, FLAC, Opus, OGG Vorbis and WAV) are sent as they are, with instant seeking. Anything else (for example ALAC or OGG in some browsers, WMA, APE, WavPack, DSD) is converted on the fly to MP3 (or AAC) at 128–320 kbps, and seeking works there too. This needs ffmpeg, which the Docker image includes.
- **Up Next** queue (drag to reorder on desktop), Play Next, Add to Up Next, and Save as playlist.
- Shuffle (optionally whole albums at a time), repeat all, repeat one, and **Keep playing the album** after a song chosen from Songs or search.
- Playlists per person, play counts, and smart playlists: Recently Played, Top 100 Most Played, Recently Added Songs.
- The queue and position are remembered on each device, and can follow you to your other devices (see below). Phones get lock-screen and headphone controls.
- Keyboard: Space play/pause, ← → seek, Shift+← → previous/next, ↑ ↓ volume, S shuffle, R repeat, M mute, Q Up Next, L lyrics, / search.

On desktop, **Music player** opens in its own tab so music keeps playing while you use the rest of MEDIARR.

### Online album info

The Music player fills in what your music files don't have from two free services. Neither needs an account or API key.

| Source | What it provides |
| --- | --- |
| **MusicBrainz** + **Cover Art Archive** | The album match, release year, release type (album, EP, single, live, compilation), genres, and front cover art up to 1200 px. |
| **Deezer** | Cover art and details for albums MusicBrainz doesn't have or has no cover for, and artist photos. |

- **Only fills gaps.** Your own cover art (folder images and embedded pictures), years and genres always win, unless an admin turns on **Prefer online cover art**.
- **Careful matching.** Albums are matched on album title and artist. Edition suffixes such as "(Deluxe Edition)" or "[2011 Remaster]" and folder leftovers such as "CD", "Disc 2", "[FLAC]" or a leading year are ignored, punctuation in names doesn't matter ("ACDC" matches "AC/DC"), compilations match as Various Artists, and an album with the same title by a different artist isn't used. If nothing turns up for the artist's spelling, MEDIARR searches by album title and checks the artist itself.
- **In the background, politely.** After each scan, new albums and artists are looked up at about one MusicBrainz request a second, as MusicBrainz asks, so a large library fills in over the first hour or so. When MusicBrainz says it's busy, MEDIARR waits as long as it asks, slows down for a while and tries again; that's normal and isn't shown as an error. Albums with no match are tried again after a month. If the services can't be reached at all, MEDIARR tries again the next day and keeps anything it already found.
- **Private and safe.** Only artist and album names are sent. Pictures are downloaded once into `cache/music-meta/` in the data folder and served by MEDIARR, so browsers never contact these services. Music files are never modified.
- **Credits.** Album and artist pages show where the cover, details and photo came from, with links to the MusicBrainz or Deezer page.

Admins control it in the player's **Music settings → Online album info**: turn it on or off (on by default; off also hides what was found), choose the sources, prefer online cover art, see how many albums matched, **Review matches**, **Look up unmatched albums now** and **Forget online info**.

### Fixing matches (like Plex)

Admins fix wrong or missing matches the way Plex does:

- **Fix match…** (album or artist **⋯** menu, or the **Album matches** page) opens a search with the album title and artist filled in. Results from MusicBrainz and Deezer show their cover, artist, year, release type, track count and a match score; the current match is marked. Pick one to use it. For an album with its own picture, tick **Use the matched album's cover** to replace it.
- A match you pick is kept: later scans, **Look up unmatched albums now** and re-looking up everything never replace it. **Refresh metadata** re-reads the album you picked.
- **Unmatch** stops using online info for that album or artist; **Match automatically again** undoes it.
- **Album matches** (in the sidebar for admins) lists every album as **Matched** (with its score; scores under 90% are flagged), **Fixed by hand**, **No match**, **Unmatched** or **Not looked up yet**, with filters and a **Fix match…** button on each row. Albums needing attention come first.
- For artists, Fix match searches Deezer and changes the artist photo.

Candidate covers in the search load through MEDIARR, which only fetches pictures from the Cover Art Archive, archive.org and Deezer's image servers.

MEDIARR needs outbound internet access to `musicbrainz.org`, `coverartarchive.org` (which redirects to `archive.org`) and `api.deezer.com` and Deezer's image servers.

### Continue on another device

What you're playing follows you between your devices, like Spotify Connect:

- **On the device you pick up**, a card above the player shows the song: **Playing on Chrome on Windows** with **Play here** while the other device is playing, or **Continue from iPhone** with **Continue** after you paused there. Press it, or just press play, and this device takes over the same Up Next list, song, second, shuffle and repeat. **×** hides the card until you play something new.
- **The device you came from** pauses and shows **Playing on …** with **Play here**, so you can hand it back.
- Updates reach your other devices straight away while the Music player is open there (MEDIARR keeps a small live connection), and phones catch up as soon as you return to the player.
- A device that only opens the player, without playing, never replaces what you were playing elsewhere, and a paused device can't push aside one that's playing.
- **Music settings → Your devices**: **Continue listening on other devices** (on by default, per account; turning it off forgets what was shared) and **This device's name** (MEDIARR guesses one, such as "iPhone" or "Chrome on Windows"). Two tabs in one browser count as two players.

Only your own signed-in devices see what you're playing. MEDIARR remembers the last state in `mediarr.db`, so a server restart doesn't lose it.

### Lyrics

The speech-bubble button in the player bar (or **L**) opens the lyrics of the song playing beside your library. In **Now Playing**, the same button shows the lyrics beside the cover on wide screens and in place of it on phones; Now Playing remembers which you chose.

- **Timed lyrics** highlight the line being sung and scroll by themselves. Click or tap a line to jump there. Scroll by hand and the lyrics stay put for a few seconds.
- **Plain lyrics** are shown as text.

Where lyrics come from, best first:

| | Source |
| --- | --- |
| 1 | Lyrics an admin picked or typed for the song |
| 2 | Timed lyrics stored with the song: `Song.lrc` next to `Song.flac` (same name), or timed lyrics embedded in the file |
| 3 | Timed lyrics from LRCLIB |
| 4 | Plain lyrics stored with the song: embedded in the file, or `Song.txt` next to it |
| 5 | Plain lyrics from LRCLIB |

- **Files MEDIARR reads**: `.lrc` files (UTF-8, UTF-16 or Windows code pages; several times on one line, `[offset:]` and word timings are understood) and `.txt` files next to the song; ID3 USLT and SYLT, Vorbis/FLAC `LYRICS`, `UNSYNCEDLYRICS` and `SYNCEDLYRICS`, MP4 `©lyr` and APE `LYRICS` tags, and anything else ffprobe can read. Lyrics in tags may themselves be LRC text with times.
- **LRCLIB** ([lrclib.net](https://lrclib.net)) is free and needs no account. MEDIARR asks it only when someone opens the lyrics of a song that has no timed lyrics of its own, one request at a time, sending the title, artist, album and length. It tries an exact match first, then a search that ignores "(Remastered 2011)", "feat." and the like and checks the artist and length. The answer is remembered in `mediarr.db`: songs with no lyrics are tried again after a month, plain-only lyrics are checked for timed ones after a month, and when LRCLIB is busy or unreachable MEDIARR keeps what it had and tries again later. MEDIARR needs outbound access to `lrclib.net` for this.
- **Fixing lyrics (admins)**: the **⋯** button under a song's lyrics has **Search for lyrics…** (LRCLIB results with a preview, likely matches first, and a warning when the length differs), **Edit lyrics… / Add lyrics…** (type or paste plain text or LRC; play the song and press **Insert time** as each line starts to time it), **Lyrics are early / late** (moves them ½ second at a time; works for lyrics from files too), **Go back to automatic lyrics**, **Look up again** and **Hide lyrics for this song**. Changes apply for everyone. Music files are never changed.
- **Settings (admins)**: **Music settings → Lyrics** turns lyrics on or off for everyone and turns LRCLIB lookups on or off (both on by default; with LRCLIB off only lyrics stored with your music are shown). **Forget online lyrics** clears what was found online but keeps lyrics you picked, typed, retimed or hid.

### Direct music links

Each person can make **link keys** in the player's **Music settings → Direct links**. A key only plays music (it can't sign in or use anything else in MEDIARR) and has its own expiry, which its owner can change at any time, even after it has expired, or revoke.

- **Copy direct link…** in a song's **⋯** menu gives a link to that song. **Copy album link (M3U)…** and **Copy playlist link (M3U)…** give a playlist file with a direct link for every song, for VLC, foobar2000, Kodi and most music apps.
- Choose **Original files** (FLAC, ALAC, … as they are) or **MP3** for players that can't play the original format.
- Links work without signing in, support seeking and are allowed from other websites (CORS). Each key shows how often it was used and when. An expired link answers "This link has expired"; extending the key brings its links back.
- Admins choose whether direct links are allowed at all (turning them off stops every link at once; turning them back on restores them), the **longest a key can work** (1 day to 1 year, or no limit for permanent keys) and the **default** for new keys. Lowering the limit also shortens keys that already run longer. Admins see everyone's keys (but not the keys themselves) and can revoke any of them. Deleting a user removes their keys; expired keys are forgotten 30 days after they expire.

Link URLs look like `https://your-server/music/d/ml_…/t/<song>/<Artist - Title>.flac` and `…/album/<id>.m3u8`. Treat them like passwords until they expire.

### What's stored

The scanned library, online album info, lyrics found online and resized cover art are caches (`mediarr.db` and `cache/music-art/` in the data folder) that a rescan or a new lookup rebuilds. Lyrics an admin picked, typed or retimed are kept in `mediarr.db` too, but aren't part of configuration backups. Link keys are kept in `mediarr.db`; they aren't part of configuration backups, so restoring a backup on a new server means making new keys. Playlists and play counts are kept in `mediarr.db` and included in configuration backups as `music.json`.

---

## Unified media detail

MEDIARR v1.5.0 adds one shared status panel to movie and TV detail views on both desktop and mobile. It is designed to answer the questions that previously required jumping between discovery, Radarr/Sonarr, Plex, file information, and release tools.

The panel is populated by MEDIARR's authenticated `/api/media/detail` endpoint and can combine information from:

- Radarr or Sonarr.
- The configured Plex server.
- TMDB, when configured.
- Radarr/Sonarr media-file metadata already exposed by their APIs.

### Movies

For movies already in Radarr, the unified detail can show:

- In-library and monitored state.
- Downloaded or missing state.
- Root folder/path.
- File size.
- Quality and resolution.
- HDR/dynamic range.
- Video codec, bit depth, frame rate, and audio codec/channel information.
- Audio languages and subtitles.
- Release group and edition when Radarr provides them.
- Plex availability and watched/in-progress state.
- TMDB status, genres, runtime, rating, and tagline.

### TV shows

For shows already in Sonarr, the unified detail now includes a full season/episode browser in addition to aggregate library status. Season tabs expose each episode's title, overview, air date, monitored/downloaded state, watch progress, and a direct **Play/Resume** action when the Sonarr episode file resolves through the Media Resolver.

For shows already in Sonarr, the unified detail can show:

- In-library and monitored state.
- Downloaded/total episode counts.
- Missing monitored episodes.
- Unaired episode count and next known episode.
- Per-season completion percentages.
- Aggregate episode-file size.
- Quality formats seen across episode files.
- Video/audio codecs and dynamic-range formats.
- Languages and subtitles.
- Plex availability.
- TMDB status, genres, network information, rating, runtime, and tagline.

### Unified actions

When a downloaded Radarr/Sonarr file maps into the configured **Local folder** or **WebDAV** media source, the unified panel now exposes the existing MEDIARR player directly:

- Movies get a **▶ Play** button that opens the same local/WebDAV player used by the Downloads browser.
- TV shows get a **▶ Play** button plus a season/episode browser with per-episode **Play/Resume** actions for downloaded files.
- Playback keeps the existing automatic direct-play/remux/transcode selection, audio/subtitle controls, HLS seeking, and local/WebDAV handling.
- Local-folder matches are verified against the mounted filesystem before the button is shown.
- Path mapping supports MEDIARR being mounted either **at** the Radarr/Sonarr library root or **one level above it**. For example, Radarr can see `/movies/Resident Evil (2026)/file.mkv` while MEDIARR sees either `/media/movies/Resident Evil (2026)/file.mkv` or a source rooted directly at `/media/movies`.
- WebDAV playback uses the same candidate path mapping so a source can represent either the Arr library root or its parent.

Signed-in users can also manage TV favorites from the unified section, while administrators retain the existing library-management actions:

- **Add to Favorites / Remove from Favorites** for TV shows, using the current MEDIARR user's personal favorites list.
- **Open in Plex** when the matching Plex server item can be resolved.
- **Browse releases** using MEDIARR's existing manual-release tools.
- **Search now** in Radarr/Sonarr.
- **Refresh details** without closing the title.

The existing title controls remain immediately below the unified panel. This means movie/series add options, Radarr/Sonarr edits, season/episode monitoring, trailers, cast/crew, recommendations, and other established workflows are preserved.

---

## Real-time events and Live Dashboard

MEDIARR v1.4.0 adds a push-based event path for Radarr and Sonarr plus an administrator-only **Live Dashboard**.

### Radarr, Sonarr and Lidarr webhooks

MEDIARR exposes three webhook endpoints:

```text
/api/webhooks/radarr?token=<generated-secret>
/api/webhooks/sonarr?token=<generated-secret>
/api/webhooks/lidarr?token=<generated-secret>
```

The first-run wizard and the Live Dashboard show complete copy-ready URLs based on the address you used to reach MEDIARR.

In Radarr, Sonarr or Lidarr:

1. Open **Settings → Connect**.
2. Add a **Webhook** connection.
3. Paste the matching MEDIARR webhook URL.
4. Enable the events you want MEDIARR to receive.
5. Use the application's Test action to verify delivery.

Webhook requests use a generated secret token stored in MEDIARR's `config.json`. Requests without the matching token are rejected. Treat the full webhook URL as a secret because the token is included in its query string.

When a webhook arrives, MEDIARR:

- Invalidates the affected Radarr/Sonarr live ID cache.
- Updates the cached library entry immediately when the event includes movie/series data.
- Starts a short service-specific reconciliation scan so counts/file state catch up.
- Pushes the event to connected administrators in real time.

### Server-Sent Events (SSE)

The Live Dashboard uses **Server-Sent Events** at an authenticated admin endpoint. The browser keeps one lightweight HTTP stream open and MEDIARR pushes events over that connection.

This avoids repeatedly polling the browser for:

- Library changes.
- Webhook activity.
- Health updates.
- MEDIARR add/activity events.
- Active MEDIARR transcodes.
- Realtime connection state.

The dashboard also receives a lightweight snapshot roughly every five seconds from MEDIARR's in-memory state. This does not re-query Radarr/Sonarr every five seconds.

### Live Dashboard

Administrators get a **Live Dashboard** entry in the desktop left menu and mobile menu. It shows:

- Radarr, Sonarr, and Plex health.
- Cached Radarr movie and Sonarr TV-show counts.
- Cache age.
- Active MEDIARR transcode/remux sessions.
- Number of connected SSE dashboard clients.
- Copy-ready Radarr/Sonarr webhook URLs.
- A live chronological event feed.

The dashboard also includes a shortcut for re-opening the setup wizard.

### Reverse proxies

SSE works through normal HTTP reverse proxies, but the proxy must not buffer the event stream. MEDIARR sends `X-Accel-Buffering: no` for nginx-style proxies. A normal Caddy `reverse_proxy` configuration supports streaming responses without a special WebSocket upgrade.

---

## Manual release search

MEDIARR's manual release browser lets an administrator inspect the exact releases returned by Radarr or Sonarr instead of letting the service choose automatically.

### Movies

From the Radarr library browser, click the **⚡** release button, or open the movie's detail page and choose **Browse releases**.

### TV

Open a Sonarr series and choose releases for an individual season or episode. The mobile interface provides a season/episode picker before the search.

### Release information

When supplied by Radarr/Sonarr, MEDIARR can display:

- Release title.
- Quality.
- Indexer.
- Protocol.
- Size.
- Age.
- Seeder/leecher information.
- Custom-format score/tags.
- Language information.
- Rejection reasons.

### Grabbing a release

Press **Grab** to ask Radarr/Sonarr to grab that exact cached release.

MEDIARR does **not** accept an arbitrary torrent/NZB URL from the browser for this operation. The browser sends the release identity and MEDIARR forwards the Radarr/Sonarr cached release identifiers.

Rejected releases remain visible rather than being silently hidden, and require confirmation before a manual grab is attempted.

Manual release search/grab is administrator-only.

---

## Library browser and monitoring controls

MEDIARR includes dedicated Radarr **Movies** and Sonarr **Shows** library views.

Features include:

- Title filtering.
- Download/missing status.
- Episode counts.
- Automatic search buttons.
- Manual release buttons.
- Detail views.
- Cached library mode for faster browsing.

### Sonarr season/episode controls

For an existing series, MEDIARR can display live Sonarr episode status and let an admin:

- Monitor an entire season.
- Search a season.
- Monitor/search an individual episode.
- Distinguish downloaded, monitored, and unmonitored episodes.

A series can also be added initially with nothing monitored so seasons/episodes can be selected manually afterward.

---

## Spotify linking

Each MEDIARR user can link their own Spotify account. **My Spotify** in the menu then shows:

- **Top artists** (Spotify's medium-term list),
- **Following** — artists they follow,
- **Saved albums**,

each marked **In library** or **Wanted** when Lidarr already has it, with **Request artist** / **Request album** for the rest. Requests go through Lidarr exactly like music search: an album by a new artist adds the artist with only that album wanted, and daily limits, **Can add: Music** and request history all apply. Artists already in the library link to their MEDIARR artist page.

MEDIARR only reads from Spotify (scopes `user-top-read`, `user-follow-read`, `user-library-read`). Spotify tokens are stored on the server in `users.json` and never sent to browsers. People can unlink at any time from My Spotify, or by removing MEDIARR's access in their Spotify account settings.

### Setting it up (admin)

Spotify requires every install to use its own Spotify app:

1. Sign in at [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) and create an app. Tick **Web API**.
2. Add MEDIARR's **redirect URI** (shown in **Settings → Spotify**) to the app exactly as shown.
3. Paste the app's **Client ID** and **Client secret** into Settings, select **Test**, then save.
4. In the app's **User Management**, add the Spotify email address of each person who will link.

Spotify's current rules for apps in development mode, which is what a personal app is:

- the app owner needs **Spotify Premium**;
- up to **5 people** can use the app;
- the redirect URI must be **https://**, or **http://127.0.0.1:PORT/…** (`localhost` and network IPs such as `http://192.168.1.10` are refused).

**If MEDIARR is on https** (for example behind a reverse proxy), use `https://your-domain/api/spotify/callback`. People go to Spotify, approve, and land back in MEDIARR.

**If MEDIARR is on plain http**, keep the suggested `http://127.0.0.1:PORT/api/spotify/callback`. After someone approves, Spotify sends their browser to 127.0.0.1, which only opens on the MEDIARR server itself. On other devices, they copy that page's address and paste it into **My Spotify → Spotify sent you to a page that didn't load?** to finish. Each sign-in link works once and expires after 15 minutes.

---

## Plex integration

MEDIARR supports two kinds of Plex integration.

### Server-level Plex configuration

The admin Plex connection powers features such as:

- Plex server health checks.
- Active session monitoring.
- Watched-state lookup.
- Server selection/sign-in helpers.
- Stream-block enforcement.

### Per-user Plex account linking

Each MEDIARR user can link a Plex account separately. This enables personal features without sharing another user's Plex identity.

Supported user features include:

- Plex PIN/OAuth-style sign-in flow.
- Plex Home user selection/switching.
- Personalized Continue Watching on the MEDIARR home page.
- Watchlist browsing.
- Watchlist add/remove.
- Watch history / Recently Watched.
- Artwork proxying.

### Active Plex streams

Admins can view currently active Plex sessions, including media title, episode information, playback state, and progress.

MEDIARR intentionally reduces user-identifying information before returning session data to the browser, and does not expose viewer IP addresses in that UI.

### Plex stream blocklist

An optional admin feature can enforce configured IP rules against active Plex sessions and terminate matching sessions with a custom message.

Use this carefully. It is intended for administrators who understand their Plex network and session behavior.

---

## SABnzbd activity

When SABnzbd is configured, signed-in users can view a trimmed read-only representation of the SABnzbd queue/history.

MEDIARR v1.8.0 adds a shared **Download Activity Center** on desktop and mobile. It combines SABnzbd queue speed, per-download progress, remaining size, ETA, free disk space, recent completions and failures with the live Radarr and Sonarr activity queues. Arr rows include download-client state, protocol, tracked/import state, progress, ETA and status messages.

The center also surfaces recent Radarr/Sonarr download and import events received through MEDIARR's existing webhooks, plus the signed-in user's recent direct browser downloads through MEDIARR. It provides source tabs, instant filtering, problem highlighting, active-count navigation badges, five-second refresh while open, and a lightweight 30-second badge refresh in the background.

The Download Activity Center is intentionally **read-only**. It monitors the pipeline without exposing destructive pause/delete controls to ordinary MEDIARR users.

MEDIARR does not return the SABnzbd API key to the browser.

---

## WebDAV and local media playback

The Downloads/media browser supports either a remote WebDAV server or a local directory.

### WebDAV source

Configure:

- URL.
- Username.
- Password.
- Folder.
- Download mode.

MEDIARR can test the connection and report discovered media. When the WebDAV folder mirrors the Radarr/Sonarr library root, Unified Media Detail can map downloaded files into this source and launch them with **▶ Play**.

### Local source

Set the source to local and provide a path visible to the MEDIARR process/container. Unified Media Detail verifies mapped movie/episode files beneath this configured source before exposing **▶ Play**.

### Cast to TV

The desktop and mobile players include a **📺 Cast to TV** control with two transport paths:

- **Google Cast / Chromecast / Google TV:** MEDIARR loads Google's official Cast Web Sender SDK, initializes the Default Media Receiver, opens the real Cast device picker, and sends the selected movie/episode with `loadMedia()`. Google Cast Web Sender requires MEDIARR to be opened over **HTTPS**.
- **DLNA / UPnP smart TVs:** MEDIARR can discover MediaRenderer devices with SSDP and start playback with AVTransport `SetAVTransportURI` + `Play`. This fallback is browser-independent, so it can be used from Firefox when the TV supports DLNA/UPnP.

A TV does not receive the browser's MEDIARR login cookie. MEDIARR therefore creates a high-entropy, short-lived media URL for only the selected item. The TV can use Range requests for direct playback, while incompatible media is exposed through MEDIARR's HLS remux/transcode path. Cast/HLS responses include CORS support for Google Cast and DLNA streaming headers for compatible smart TVs.

If MEDIARR is opened as `http://localhost:7575`, a TV cannot fetch that address because `localhost` means the TV itself. Open MEDIARR through a LAN/reverse-proxy address that the TV can reach, or set:

```text
MEDIARR_CAST_URL=http://192.168.1.50:7575
```

For Google Cast, use an HTTPS MEDIARR URL; the media URL itself may still be HTTP if the receiver can reach it.

> [!NOTE]
> SSDP multicast may not cross Docker bridge networking on every host. If Google Cast is not being used and DLNA discovery finds no TVs, run MEDIARR with networking that can reach LAN multicast (for example host networking on a compatible Linux Docker host), or configure the deployment/network accordingly.

### Playback modes

Browser-compatible media can be direct-played without transcoding. When needed, MEDIARR can use FFmpeg to convert unsupported audio/video into browser-friendly output.

Common reasons to transcode include:

- HEVC/H.265 video in a browser without support.
- 10-bit H.264 profiles not supported by the client.
- AC3/E-AC3/DTS/TrueHD audio.
- Audio-track changes.
- Lower output resolution/bitrate.

### HLS transcoding and seeking

Transcoded playback can use VOD HLS. MEDIARR exposes a seekable timeline and can restart encoding around a seek point rather than requiring the entire file to be encoded first.

The timeline needs the file's length. For files that don't record it (some MKVs), MEDIARR reads it from the streams' own durations, MKV DURATION tags, the MKV header or the size and bitrate. If none of those has it, the player is told at once and plays another way (the original file, or live conversion without seeking), while MEDIARR measures the length in the background for local files so the next play is a normal seekable stream.

**Exact streams for MKV.** When the picture is copied and only the sound is converted, each piece of the stream must begin on one of the file's own keyframes. MEDIARR reads the keyframe positions from the MKV's index (a few small reads, also over WebDAV) and cuts the stream exactly there, so the timeline the player sees matches the pieces whether playback started at the beginning, after a jump, or mid-film in a watch party. Files without a usable index (MP4, or MKVs without cues) are streamed the older way, with pieces of about 6 seconds.

### How playback is chosen

The same engine (`public/playback.js`) runs on the desktop and phone sites. It asks the server what the file is, then tries these in order until one plays:

| Situation | Order tried |
|---|---|
| The browser should be able to play the file | Original file → converted stream → live conversion |
| The file needs converting (codec or container) | Converted stream → live conversion → original file |
| You chose a quality, another audio track or Force transcode | Converted stream → live conversion |
| No ffmpeg on the server | Original file |

- **Original file**: served as it is, with full seeking and no work for the server.
- **Converted stream** (HLS): seekable. The picture is copied when it's 8-bit H.264 and no lower quality was chosen; otherwise it's re-encoded.
- **Live conversion**: one continuous stream without seeking, for browsers that can't play streams in pieces and for files with no length.

A way that doesn't start in time, or reports an error, is abandoned and the next one starts from the same position. Stream errors are first retried the way hls.js recommends. The line under the player says what is playing and, after a problem, why; **Details** opens a report (file type, what was tried, errors, browser) with a **Copy** button, which is the thing to send when asking for help. If nothing works you get **Download it instead** and **Try again**.

### Quality presets

Available presets include:

- Original.
- 1080p High.
- 720p Medium.
- 480p Low.

Presets downscale when necessary and do not intentionally upscale lower-resolution content.

### Hardware acceleration

The application can probe for supported H.264 hardware encoders and use them when configured/available. `hwAccel=auto` attempts automatic selection; acceleration can also be disabled.

### Audio/subtitle tracks

MEDIARR can inspect media tracks using ffprobe and expose detected audio/subtitle options to the player.

### The video player

Since 2.14 MEDIARR draws its own controls over the video on the desktop and phone pages. Playback itself (direct play, HLS, transcoding, resume, casting) is unchanged; the engine's **Audio, quality and casting** options sit in a drawer under the video, and audio track and quality can also be picked from the player's **Settings**.

**Controls.** Play/pause, previous and next episode, volume, time, Watch Together, subtitles, settings (speed, autoplay, previews), picture-in-picture and full screen. The controls fade away while you watch and come back when you move the pointer or tap. On a phone, double-tap the left or right side to jump 10 seconds; on an iPhone, full screen fills the page so MEDIARR's controls stay available.

| Key | Does |
| --- | --- |
| Space / K | Play or pause |
| ← → (with Shift) | Back / forward 10 s (30 s) |
| ↑ ↓ | Volume |
| F · M · C | Full screen · mute · subtitles |
| N · S | Next episode · skip intro or recap |
| Esc | Close the open panel, then the player |

**Up Next and skipping.**

- The **next episode** is the next video in the same folder (natural order, so *E2* comes before *E10*), and after a season's last episode the first one in the next *Season* folder. Files named *sample* are ignored, and unrelated movies that merely share a folder are never chained together.
- When a video has **chapters** named like *Recap*, *Intro* / *Opening* or *Credits* / *Ending*, MEDIARR shows **Skip recap** and **Skip intro** during those parts and marks them on the seek bar. **Settings → Skip intros and recaps** skips them without asking.
- **Up Next** appears when the credits chapter starts, with a 10-second countdown; without chapters it appears in the last seconds and the next episode starts when this one ends. **Watch credits** / **Not now** keeps the current episode. **Settings → Play the next episode** turns autoplay off for this browser.
- The file name is read for a friendly title: `Show.Name.S01E02.The.Title.1080p.mkv` is shown as **The Title**, *S1 · E2 · Show Name*.

**Picture previews.** MEDIARR makes small frames with ffmpeg the first time a video is played, a few at a time and only while someone is watching it, and keeps them in `cache/thumbs` in the data folder (never in your media folder; removed a month after the video was last opened). Admins can turn them off for the server, and each person can turn them off for their browser. Needs ffmpeg.

**Subtitles.** The subtitles button lists, in one place:

- text subtitle tracks inside the video;
- subtitle files next to it with the same name, such as `Movie.en.srt` or `Movie.es.forced.srt` (`.srt`, `.vtt`, `.ass`, `.ssa`; the language is read from the name);
- files you add with **Add a file**, and subtitles picked from **Search online**. These are kept in `subtitles/` in the data folder and offered to everyone who plays that video. The person who added one, or an admin, can remove it.

For added subtitles you can move the **timing** earlier or later in quarter-second steps, and everyone can pick a **size**. Your choice of language carries over to the next episode, and subtitles move up out of the way while the controls are showing.

**Search online** uses [OpenSubtitles](https://www.opensubtitles.com). An admin adds a free API key under **Settings (in the player) → Player settings for everyone**; an OpenSubtitles username and password are optional and raise the daily download allowance. MEDIARR searches by show, season and episode (or movie and year) and, for local files, by the file's fingerprint, so subtitles made for exactly your file are listed first and labelled. A subtitle that was already downloaded for a video isn't downloaded again. Needs outbound access to `api.opensubtitles.com`.

**Watch Together.** Press the people button and **Start a watch party**: MEDIARR shows a six-letter code and copies an invite link (`https://your-mediarr/?party=CODE`). Friends with an account on your MEDIARR open the link, or type the code under **or join one**, and their player opens the same video at the same moment.

- Play, pause and jumping on any device happens for everyone, with a short note saying who did it.
- **Nobody runs ahead.** When someone's video stops to load, everyone pauses at the same moment ("Waiting for Sam…") and carries on together once they're ready. If one connection stays stuck for 20 seconds the party goes on without them (and doesn't stop for them again for two minutes); they're told a lower quality may help.
- **Small drift is corrected smoothly.** A player a little ahead or behind plays up to 10% slower or faster until it's back in step, instead of jumping (and reloading). Only players more than 6 seconds off jump.
- **One stream for the whole party.** When the video needs converting (5.1 sound, HEVC, a lower quality), everyone in the party watching it with the same options shares one conversion: one ffmpeg and one read of the file, however many people watch. A guest joining mid-film starts at the party's position instead of the beginning. The Transcode Dashboard shows the session as "… + N in a watch party".
- Starting the next episode (or any other video) takes the whole party along.
- The panel shows who is watching, a small chat and reactions that float over the picture.
- Closing the player leaves the party; a party ends shortly after the last person leaves. Admins can turn the feature off under **Player settings for everyone**.

Like the Live Dashboard, Watch Together keeps a small live connection open; see [Reverse proxies](#reverse-proxies).

### Direct movie and TV links

A direct link plays a movie or an episode outside MEDIARR (VLC, Infuse, Kodi, MPV, MX Player, a browser, a smart TV) without signing in. Links for a season, a show or any folder are M3U playlists with every video in it.

**Where to get one**

- **Downloads**: the 🔗 button next to a video, or **🔗 Folder link** for the folder you're in (with everything in its sub-folders).
- **Movie and show pages**: **🔗 Direct link** next to **Play**, when MEDIARR can find the files. For a show, pick the whole show, one season (when the season has its own folder) or one episode.
- **The player**: **Settings → Direct link to this video**.
- **Menu → Direct links** (phone: **🔗 Direct links**) lists your link keys.

**Link keys.** Every link is made with a link key. When you share something for the first time, MEDIARR offers a **New key just for this video** (or episode, season, show or folder): that key opens only that file or folder, so it's safe to send to a friend. A **key for everything** opens anything you can browse in Downloads; keep that one for your own devices. A key can't sign in or use anything else in MEDIARR. Each key has its own expiry (1 hour, 1 day, 7, 30 or 90 days, 1 year, or never if the admin allows it), which its owner can change at any time, even after it expired, or revoke. Each key shows how often it was used and when.

**Format.** When you share, pick how the video is delivered:

| Format | Good for |
| --- | --- |
| **Original file, as it is** | Fastest; seeking works. For players that support the file's format (VLC, Infuse, Kodi). |
| **MP4 · H.264** | Plays everywhere: browsers, phones, TVs, every player. |
| **MP4 · H.265 (HEVC)** | About half the size of H.264. Apple devices, newer TVs, VLC, Infuse. |
| **MP4 · AV1** | Smallest files. Newer browsers, phones and TVs. |
| **WebM · VP9** | Open format for browsers (Chrome, Firefox, Edge) and Android. |
| **MKV · H.264, all tracks** | Keeps every audio language and subtitle. VLC, Kodi, Infuse, Plex. |

For a converted format, also pick the **resolution** (same as the original, 4K, 1440p, 1080p, 720p or 480p; videos are never enlarged), the **quality** (high, balanced or small file) and the **sound** (stereo, or surround up to 5.1). HDR videos are turned into normal colours (SDR) so they look right everywhere. Only formats the server's ffmpeg can make are offered, and MEDIARR remembers your last choice.

**Audio track and subtitles.** The share window lists the video's own tracks:

- **Audio track**: pick a language, a commentary and so on. Leave it alone to get the usual track (every track in an MKV).
- **Subtitles**: pick one inside the video, a `.srt`, `.vtt`, `.ass` or `.ssa` file next to it (`Movie.en.srt`), or one added in MEDIARR's player. Then choose how they show:
  - **Viewer can turn them on or off**: a track inside the file. VLC, Infuse, Kodi and Apple devices show it; most browsers don't.
  - **Always on, part of the picture**: drawn onto the video, so they show in every browser, TV and player, but can't be turned off. The whole video has to be converted for this. `.ass` styling and fonts are kept.
- **With "Original file"**, choosing a track or subtitles makes an MKV with the original picture and sound untouched and only your tracks inside. Nothing is re-encoded, but it needs space for a copy of the video.
- **Picture subtitles** (PGS from Blu-rays, VobSub from DVDs) can be a track in an MKV only; in MP4 and WebM they're always on.
- **Seasons, shows and folders** work by language, because track numbers differ between episodes: "French" finds the French track in each one. An episode without it keeps its usual audio, or plays without subtitles.

The choice belongs to the link and can't be changed by the people you share it with. When subtitles inside a big file are drawn onto the picture, MEDIARR first reads them from the whole file, so the link can take a few minutes to start the first time.

**How converting works.** Each video is converted once, in the background, starting when you copy or open the link (or when someone first opens it). The link plays straight away while it converts; once it's done, seeking and downloading work too, and the share window shows the progress and when it's ready. When the video already has the right codec and size, only the audio is converted, which is quick. For a season or show, each episode is converted the first time it's played, and the next episode is converted while it plays. The format is part of the link and signed by the server, so someone you share it with can't change it. **Download instead of play** makes the browser save the file (with the new file name, e.g. `Heat (1995).mp4`). Older links made with **Convert while playing** (`?transcode=1`) still work.

**Playlists** list the videos in a folder and then in each sub-folder, in natural order (Episode 2 before Episode 10), three folder levels deep. Samples and Plex extras folders (`Extras`, `Featurettes`, `Trailers`, `Behind The Scenes`, `Deleted Scenes` and the like) are left out.

**For admins** (**Direct links → For everyone**):

- **Allow direct links**: turning it off stops every movie and TV link at once; turning it back on restores them. Music links have their own switch in the music player.
- **Let everyone make links**: when off, only admins can share, and links made by other people stop working until it's turned back on.
- **Longest a key can work** (1 day to 1 year, or no limit) and the **default** for new keys. Lowering the limit also shortens keys that already run longer.
- **Allow converted links** (on by default), **space for converted videos** (10 GB to 1 TB, default 50 GB; the least recently used are removed first) and **delete a converted video after** it hasn't been used for 3 days to 90 days (default 2 weeks). The list below them shows every converted video, its format and size, with **Remove**. Converted videos are kept in `converted/` in the data folder. One video is converted at a time (`MEDIARR_CONVERT_JOBS` for more); one someone is waiting for goes first.
- Admins see everyone's keys (but not the keys themselves) and can revoke any of them. Deleting a user removes their keys; expired keys are forgotten 30 days after they expire.

**Good to know.** Links work from any device that can reach your MEDIARR, so for friends outside your network MEDIARR needs a public address (see [Reverse proxies](#reverse-proxies)). Links stream from your local folder or WebDAV server through MEDIARR, support seeking and are allowed from other websites (CORS). Playing a link doesn't count toward anyone's daily download limit. Only videos and subtitle files can be opened; hidden files and paths outside the download folder can't.

Link URLs look like `https://your-server/video/d/vl_…/f/Movies/Heat (1995)/Heat.mkv` and `…/folder/TV/Show/Season 1/playlist.m3u8`. Treat them like passwords until they expire. Keys are kept in `mediarr.db` and aren't part of configuration backups.

### Download modes

WebDAV download behavior can be configured for different deployment constraints, including direct browser access or proxying through MEDIARR.

Use proxy mode when a browser cannot safely reach the WebDAV server directly, such as an HTTP WebDAV backend behind an HTTPS MEDIARR site.

---

## Automatic playback selection and Transcode Dashboard

MEDIARR v1.3.1 adds two administrator-focused playback tools: **Automatic playback selection** and the **Transcode Dashboard**. Both are available on the desktop and mobile interfaces.

### Automatic playback selection

Automatic playback selection is enabled by default and can be changed under **Admin → Playback & transcoding**.

Before starting a WebDAV/local video, MEDIARR uses `ffprobe` to inspect the source container, video codec, audio codec, and pixel format. It then chooses the least expensive playback path that is broadly browser-compatible:

| Source | Automatic decision | What MEDIARR does |
| --- | --- | --- |
| Browser-friendly container/codecs | **Direct play** | Sends the original media with range support; FFmpeg is not used. |
| H.264 + AAC/MP3 in a container that browsers do not reliably play directly, such as MKV | **Remux** | Uses seekable HLS and copies the compatible streams without re-encoding them. |
| H.264 video with incompatible audio such as AC3/E-AC3/DTS/TrueHD | **Audio transcode** | Copies H.264 video and converts only the audio to AAC. |
| HEVC/H.265, unsupported/10-bit video, or another HLS-incompatible video stream | **Video transcode** | Converts video to browser-friendly H.264 and converts audio only when necessary. |

The goal is to avoid unnecessary quality loss and CPU/GPU work. A remux changes the streaming container but does **not** re-encode compatible video/audio.

If `ffmpeg` or `ffprobe` is unavailable, MEDIARR falls back to the older direct-play-first behavior. The official Docker image includes both tools.

### Manual playback overrides

Automatic selection does not remove the existing player controls. These still take priority:

- **Force transcode**.
- Quality selection: Original, 1080p, 720p, or 480p.
- **Stereo sound when converting**, on by default. When MEDIARR converts the sound of a 5.1 or 7.1 track (because the browser can't play it, or you chose a quality, another audio track or Force transcode), it makes it stereo. It never causes a conversion by itself: a file the browser plays directly stays direct, and the browser mixes its surround sound to stereo. Unticking it is remembered in that browser.
- Selecting an alternate audio track.

The older **Force transcoded playback by default** WebDAV/local setting also overrides automatic selection when enabled.

### Transcode Dashboard

Administrators can open **Transcodes** from the desktop left navigation drawer, **Transcode Dashboard** from the mobile menu, or use the button under **Admin → Playback & transcoding**. The dashboard refreshes every five seconds while open.

The dashboard shows MEDIARR's active FFmpeg-backed sessions, including:

- File title and MEDIARR user.
- Local vs WebDAV source.
- Seekable HLS vs live fallback streaming.
- Remux, audio-transcode, or video-transcode mode.
- Source video/audio codecs.
- Selected quality.
- Encoder in use (`copy`, `libx264`, NVENC, Quick Sync, or VideoToolbox when available).
- Hardware-acceleration state.
- Session age.
- HLS generation progress when available.

When Plex is configured, the same dashboard also includes active Plex playback decisions and technical details reported by Plex, such as direct play/direct stream/transcode mode, source/stream bitrate, target codecs/resolution, hardware-transcode state, transcode speed, and progress.

> [!NOTE]
> A MEDIARR session that is truly direct-playing does not start FFmpeg, so it does not appear in the MEDIARR FFmpeg session list. Plex direct-play sessions still appear in the Plex portion of the dashboard because Plex reports all active sessions.

The dashboard API is administrator-only (`GET /api/admin/transcodes`). MEDIARR does not return WebDAV credentials, source URLs containing credentials, or Plex viewer IP addresses through this dashboard.

---

## Resource Monitor

**Menu → Monitoring → Resource Monitor** (phone: **📊 Resource Monitor**) shows what the computer running MEDIARR is doing. It's for admins only, because it lists every program and its command line.

**Overview**

- **CPU**: total use, each core, the load average, the CPU model and, where the computer reports it, the temperature.
- **Memory**: in use, available, cache (memory borrowed to speed up files, which is given back when needed) and swap. When MEDIARR's container has a memory limit, that's shown too.
- **Disk activity** and **Network**: read/write and download/upload speeds.
- Each has a chart of the last six minutes. A **Busiest processes** list links to the full list.
- **Storage**: each disk with used, free and total space and its own read/write speed. Folders on the same disk are shown together, and network shares are labelled.

**Processes**: every process with PID, user, CPU, memory, threads, running time and state. CPU is a share of the whole computer, as in Windows Task Manager (one busy core on a 4-core computer is 25%). Search by name, command, user or PID, sort by any column, and click a process for its full command line and details. Kernel tasks are hidden unless you tick **Show kernel tasks**. MEDIARR's own process and its ffmpeg transcodes are labelled.

**Docker**: with the Docker socket mounted (as in the included Compose file), every container with its CPU and memory use, memory limit, network traffic and process count. MEDIARR's own container is marked.

**In Docker.** CPU, memory, disks and network are always for the whole computer. The process list, though, only shows the processes inside MEDIARR's container unless you give the container the host's process list: uncomment `pid: host` in the Compose file and recreate the container. The page tells you when this applies. Disks appear under their paths inside the container (`/data`, `/media` and so on).

**Other systems.** On macOS the page uses `ps` and `df`; on Windows, `tasklist` (memory per process, but no CPU per process). Disk and network speeds and temperatures need Linux.

The monitor only takes readings while the page is open, every 2 seconds, and stops a minute after it's closed; MEDIARR keeps nothing on disk. Pause stops the updates while you read.

## Unplayable media

**Menu → Unplayable media** (next to Resource Monitor; phone: **🎞️ Unplayable media**) finds movies and episodes that Plex can't play because it has no video details for them: when you open them in Plex, the resolution says **None**. It's for admins only.

It's for files Plex can't play. Movies and episodes that have **no file at all** (missing in Radarr or Sonarr) are under **Library health** → **Library Intelligence**, each with **Repair**; the page links there.

**Checking.** **Check my library** reads every movie and TV library in Plex (about a minute for tens of thousands of items) and flags items:

| Problem | What it means |
| --- | --- |
| Plex shows Resolution: None | Plex never read the file, or couldn't, so it has no resolution for it (even if it knows the codec). |
| The file is empty (0 bytes) | The download or copy didn't finish. |
| Plex has no file for it | The item is left over in Plex without a file. |

Each flagged item is checked with Plex again to see whether the file is **there**, **not found** (deleted or a mount is down) or **can't be read** (permissions). The list shows that, the path, the library, and whether **Radarr** or **Sonarr** has the movie or episode (matched by TMDB/IMDb/TVDB id, then title and year). Filter and search it, or **Download list** for a CSV file.

**Repairing.** Pick items and **Repair**, or **Repair all** (it asks once). For each item, in turn:

1. If the file is there, Plex is asked to **analyse** it again. Often that's all it needed.
2. Otherwise, in Radarr or Sonarr, the release the file came from is **blocklisted** (marked failed, so it isn't grabbed again), the dead file is **removed**, and a **search** for a replacement starts. A movie or episode that wasn't monitored is monitored again, so the new file is kept.
3. MEDIARR follows the replacement (**Searching → Downloading → Imported**), asks Plex to rescan that folder, and marks the item **Fixed** once Plex shows its video details. It appears under **Recently fixed** and you get a notification.

Click an item to see every step taken. Items that Radarr/Sonarr don't have are marked **Needs you**: add them there, or replace the file by hand. A search that finds nothing for a day becomes **No release yet**; try again later. **Ignore** hides an item from the list and from repairs.

**Settings:** check every day or week; analyse first (on); blocklist (on); repair new finds automatically (off). Found items and repairs send notifications under **Jobs**. Nothing is deleted from Plex itself: once the new file is imported, Plex picks it up and the old entry goes away with Plex's own trash emptying.

## Plex maintenance

**Menu → Plex maintenance** (after Unplayable media; phone: **🧰 Plex maintenance**) keeps Plex Media Server quick. It's for admins, and it needs the **server owner's** Plex token in Settings → Plex.

### Database health

Plex keeps everything (libraries, watch history, metadata) in one SQLite database. As it changes, the database gets **fragmented**: its pages end up out of order on disk, and deleted rows leave **empty space**. Browsing, searching and scans then read more than they need to. Optimizing rewrites it in order.

The page shows:

| | |
| --- | --- |
| **Fragmented / out of order** | How much of the database isn't stored in order on disk. |
| **Empty space** | Space left by deleted rows, and how much optimizing would free. |
| **Database size**, **pending writes (WAL)** | The database file, and changes Plex hasn't merged into it yet. |
| **Biggest tables** | Where the size is, and how fragmented each table is. |

The verdict is **in good shape**, **optimizing soon would help**, or **optimizing is recommended**. **Optimize database** asks Plex to optimize, shows Plex's progress, then measures again: History shows the result, e.g. *Fragmentation 81% → 0%, size 30 MB → 26 MB*. It asks once, and warns if people are watching: Plex can be slow to answer while it optimizes. **Check for damage** runs SQLite's integrity check. If it finds damage, don't optimize: stop Plex and restore its newest backup (Plex keeps them next to the database as `com.plexapp.plugins.library.db-YYYY-MM-DD`).

**How it's measured.** MEDIARR opens Plex's database file **read-only** in the background and reads SQLite's own page statistics; it never writes to it. For that it needs Plex's data folder (the one called `Plex Media Server`, which contains `Plug-in Support/Databases`). It finds it by itself on the usual installs and Docker mounts, or you enter it on the page or set `MEDIARR_PLEX_DATA`. In Docker, mount Plex's config folder into MEDIARR:

```yaml
volumes:
  - /path/to/plex/config:/plex:ro     # :ro is enough to measure; clearing the photo cache needs it writable
```

**Browse…** opens a folder picker, so you don't have to type the path: click through folders (or type a path and press Enter), and the folder that holds Plex's database is marked **Plex data**. **Use this folder** saves it and measures the database right away. In Docker the picker shows MEDIARR's container, so look under the path you mounted (e.g. `/plex`). It shows folder names only, and only to admins.

Without the folder, everything else on the page still works through Plex's API, including Optimize, just without the measurements.

### Stop all scans

When Plex is scanning, a banner shows which libraries are being scanned and what Plex is working on, with **Stop all scans**. It's also under **Cleanups and scans**. It stops every library scan and cancels the work scans set off (video preview thumbnails, analysis, intro and credits detection), then says what it stopped and anything Plex wouldn't let go of. Database work such as an optimize keeps running. Nothing is lost: Plex picks it all up again at the next scan.

### Cleanups

| Cleanup | What it does |
| --- | --- |
| Stop all scans | Stops every library scan and the work it set off (see above). |
| Clean bundles | Removes artwork and metadata left by deleted media. |
| Empty trash | Removes items whose files are gone, in every library. Make sure all drives and shares are online first. |
| Clean old cache files | Plex removes cache files it no longer needs. |
| Clear old photo cache | Removes resized posters and thumbnails not used in 30 days (`Cache/PhotoTranscoder`, often many GB). Plex remakes any it needs. Needs the data folder writable. |
| Back up database | Plex saves a copy of its database now. |

### Performance settings

The Plex settings that make the most difference to speed, with why each matters and, where there is one, a recommended value. Change them on the page (they go straight to Plex), or **Use recommended** for all at once:

- Video preview thumbnails, chapter thumbnails, loudness analysis, intro, credits, ad and voice detection: **as a scheduled task**, so the heavy work happens in the maintenance window instead of when media is added.
- Run scanner tasks at a lower priority: **on**. Scan automatically, partially: **on**.
- The weekly optimize, bundle and cache cleanups, backups and media-analysis upgrades: **on**.
- Hardware-accelerated decoding and encoding (Plex Pass): **on**. Background transcoder preset: **veryfast**.
- DLNA server: **off** unless you use it. Verbose and debug logging: **off**.
- Shown without a recommendation: maintenance window hours, full-scan interval, empty trash after scans, transcoder folder (put it on an SSD or in RAM), throttle buffer, conversion limit.

Only settings your Plex version has are shown, with Plex's own wording and choices.

### Also on the page

- **Plex's scheduled tasks**, each with **Run now**.
- **Storage**: sizes of Plex's databases (with backups), photo cache, all cache, metadata, media and logs.
- **Automatic optimize**: weekly or monthly, at night (3–6 am). If the data folder is reachable it measures first and only optimizes when the database is fragmented over your threshold (10–30%); optionally only when nobody is watching. It's paused if the last damage check found problems.
- **History** of everything done, by whom.

## Watch history

**Menu → Watch history** (after Plex maintenance; phone: **📜 Watch history**) keeps a record of every play, like Tautulli. It's for admins.

**What's recorded.** Each play is saved in MEDIARR's database (`mediarr.db`, table `watch_history`) with:

- **who** watched and **what** (movie, episode with show and season/episode number, or music track), the library and year;
- **when** it started and stopped, **how long** was watched, time paused, and **how far** (a play that reaches 85% counts as watched);
- **how it was played**: **direct play** (the file as it is), **direct stream** (only the container or the sound changed) or **transcode** (the video converted), with what the source was (e.g. 4K HEVC, 5.1 E-AC3, 20 Mbps) and what it was converted to (e.g. H.264 1080p, hardware); a play that transcoded at any point counts as a transcode;
- the **IP address**, whether it was on your **local network or remote**, the public IP, and bandwidth;
- the **device** (e.g. "Living Room TV"), the **app** (e.g. Plex for Roku) and the **platform**.

**Where plays come from.**

| Source | How |
| --- | --- |
| **Plex** | Plex's live sessions, read every 10 seconds. Works for every Plex app and user. |
| **MEDIARR's player** | The player reports how it's playing (direct, remux, audio converted or transcoding), including watch parties. Device is the browser and system, e.g. "Safari on iPhone". |
| **Direct links** | Whose link it is, and the IP and player that opened it (e.g. VLC). Converted links count as transcodes. |

A play that's paused, buffers or is picked up again within 10 minutes continues the same entry. Plays shorter than 30 seconds aren't kept. If MEDIARR restarts during a play, the play is closed where it was last seen.

**The page.** **Watching now** shows what's playing, with progress, paused or playing, the stream type, device and IP. **Overview** (today, 7, 30, 90 days or all time) shows plays, time watched, people, how much was transcoded, plays per day, the split between direct play, direct stream and transcode, and the most watched titles, most active people and devices. **History** lists every play, newest first, with filters (person, movies/TV/music, stream type, source) and a search that also finds devices and IP addresses. Click a play for all its details, or to delete it.

**Download as CSV** saves the history (with the current filters). **Bring in Plex's history** imports the plays Plex itself remembers (who, what, when and on which device; Plex doesn't keep IPs or how it was played), skipping ones already there.

**Settings:** record or not, and which sources; ignore plays shorter than (none, 10 s to 5 min); count as watched at (80% to the very end); keep history (forever, or 2 years down to 30 days); clear all.

API (admins): `GET /api/history` (filters `user`, `type`, `decision`, `source`, `q`, `from`, `to`, `limit`, `offset`; includes `now`), `/api/history/stats`, `/api/history/users`, `/api/history/export.csv`, `GET|DELETE /api/history/<id>`, `POST /api/history/settings`, `/api/history/purge`, `/api/history/import-plex`.

## Radarr & Sonarr maintenance

**Menu → Radarr & Sonarr maintenance** (after Plex maintenance; phone: **🗄️**) backs up Radarr, Sonarr and Lidarr and defragments their databases. It's for admins, and works with the apps connected in Settings.

### Backups

**Back up Radarr & Sonarr** asks each connected app to make a fresh backup with its own Backup command (the same as System → Backup → Backup Now), downloads it, and packs them into one compressed ZIP:

```
mediarr-arr-backup_2026-12-06_210000.zip
├── radarr/radarr_backup_v5.16.3.9541_….zip   ← Radarr's own backup, unchanged
├── sonarr/sonarr_backup_v4.0.12.2823_….zip
├── lidarr/…
├── manifest.json                              ← versions, sizes and SHA-256 of each
└── README.txt                                 ← how to restore
```

To restore an app: unzip, then in the app go to **System → Backup → Restore Backup** and pick its file. If one app fails (unreachable, out of space), the others are still backed up and the page says why.

- **Back up automatically**: every night or every week, at night (3–6 am), with a notification each time.
- **Keep** the newest 3 to 60 backups (default 10).
- **Also copy each backup to** another folder, such as a second drive or a network share mounted into MEDIARR (**Browse…** to pick it).
- **Remove the copy left in each app** after downloading (the apps keep manual backups indefinitely).

Backups are saved in `arr-backups/` in MEDIARR's data folder, and can be downloaded or deleted from the page.

### Defragmenting

**Defragment** asks the app to run its **Housekeeping** task, which cleans out old data and then compacts its database (SQLite `VACUUM`): the database is rewritten in order and empty space is dropped, so lists, searches and activity pages get quicker. The app does this itself, so nothing writes to its database from outside. Radarr and Sonarr already run Housekeeping once a day; **Defragment** does it now, for example after removing a lot of movies, shows or history. By default the app is backed up first (kept apart, the newest 3). Apps that use PostgreSQL are skipped: PostgreSQL has its own maintenance.

**Optional: measuring.** If MEDIARR can read an app's data folder (the one with `radarr.db` and `config.xml`; in Docker, mount it into MEDIARR, read-only is enough), the page shows the database's size, empty space and how much is out of order, measured before and after defragmenting (e.g. *radarr.db: fragmentation 64% → 0%, size 412 MB → 380 MB*), and **Check for damage** runs SQLite's integrity check. **Find data folder…** opens a folder picker that marks the right folder; common locations are found by themselves.

### Compact while stopped

When Radarr, Sonarr or Lidarr is **stopped** (or won't start), its card in this window says it isn't answering and, if MEDIARR can see the app's data folder, offers **Compact while stopped** along with **Measure** and **Check for damage**. Defragment needs the app running (the app does the work); this works on the database file directly instead:

1. MEDIARR makes sure the app doesn't answer, then locks the database so nothing else can open it. If anything still has it open (the app's container still running, say), it stops with nothing changed.
2. It saves a backup of the database as it is (`…_before-compact.zip`, with the other backups here; streamed, so any size works).
3. It checks the database for damage (`integrity_check`). If only **indexes** are damaged (“row … missing from index …”, “wrong # of entries in index …”), it rebuilds them from the data (`REINDEX`) and checks again; the cleanup with Radarr stopped does the same. Any other damage stops it with nothing changed: restore one of the app's own backups, or the copy just saved.
4. It compacts it (`VACUUM`: rewritten in order, empty space dropped), updates its statistics (`ANALYZE`), puts it back in WAL mode if it was, and measures it again.

Start the app again afterwards. MEDIARR needs **write** access to the data folder for this (Measure and Check only read), and free space for about twice the database (plus the backup). It runs in the background, so MEDIARR stays usable while a big database is compacted. API: `POST /api/admin/arrcare/offline` (`{app}`).

### Clean up finished movies

**Clean up finished movies** (in this window, when Radarr is connected) takes movies off Radarr's list once their file is a finished copy, so Radarr stops watching them. **The files stay on disk**, so Plex keeps them. Which files count is up to you: **WEB** (WEB-DL, WEBRip), **BluRay** (Blu-ray encodes and BR-DISK) and **Remux**, all ticked to start. Everything else is kept (unless one of your own tags matches it) so Radarr keeps looking for a better copy: CAM, TELESYNC, TELECINE and workprints, screeners, DVD, HDTV, unknown sources, and movies with no file yet. The kind of file comes from the quality Radarr recorded for it (its source and modifier).

**Your own tags**: type one in **Add a tag** next to the three kinds (several at once with commas). A movie counts as finished if it matches **any** ticked choice; untick WEB, BluRay and Remux to use only your tags. A tag matches when it's:

- a whole word, or words, in the file's quality, resolution, release name, edition or release group: `HDTV`, `DVD`, `2160p` or `4K`, `x265`, `French`. Capitals, dots and dashes don't matter, and the movie's own title doesn't count; or
- a tag the movie has in Radarr.

CAM, TS, TC and screener copies are always kept, whatever tags you add, also when only the file name says so (`…1080p.HDCAM…`), and so are movies without a file. Tags are saved; untick one to pause it, or remove it with ×. The list shows which tag each movie matched. They work the same with Radarr stopped.

1. Press **Find movies**. MEDIARR reads Radarr's movies and lists the ones that can go (title, quality, size), with a count of what's kept and why.
2. Untick any you want to keep, then **Remove N movies from Radarr**, and confirm.
3. With **Back up Radarr before removing** ticked (the default), Radarr makes a fresh backup first; MEDIARR saves it with your backups here as `…_before-cleanup.zip`, together with `removed-movies.json` (title, year, TMDB id, quality and path of each removed movie). If the backup fails, nothing is removed.
4. With **Don't let import lists add them back** ticked (the default), Radarr adds each one to its list exclusions.

**With Radarr stopped**, the same card works on `radarr.db` directly (when MEDIARR can see Radarr's data folder; the card says so). It's much faster for big lists: 40,000 movies are read in under a second and thousands removed in a couple of seconds. MEDIARR locks the database (stopping with nothing changed if anything still has it open), **always** backs it up first (`…_before-cleanup.zip`), checks it for damage, then, under the lock, reads each picked movie again and removes only those that still have a WEB, BluRay or Remux file: their rows in Movies and in every table linked by movie id (files, history, blocklist, extra files…), plus import-list exclusions when ticked, all in one transaction. Titles and metadata are left for Radarr's own housekeeping, since import lists and collections share them. **Compact the database afterwards** (ticked to start) then VACUUMs it. MEDIARR records every movie as kept before anything is deleted, so they still show as added and play. Start Radarr again when it's done. Works with Radarr 4.1+ (MovieMetadata) and older layouts.

Just before removing, MEDIARR checks every picked movie again and leaves out any that no longer qualify (it lost its file, or it's now a CAM). The result, with the list of removed movies, is shown on the card and in the history, and sends a notification.

**MEDIARR keeps them.** Each removed movie is remembered in `kept-movies.json` in the data folder (its ids, title, folder and the movie file Radarr had, including quality and media info), so it still counts as being in your library:

- **Search** shows it as **In library**, not **Add to Radarr**, so nobody adds it again by mistake.
- The **Movies** page lists it as Downloaded, marked **Kept by MEDIARR** (without Radarr's search buttons).
- Its **details** page says it's kept by MEDIARR and has **Play**, **Direct link** and the file details, played from the file through your media folder and path mappings as before.
- Admins get **Add back to Radarr** there: it goes back into its own folder, so Radarr finds the file. A movie that's in Radarr again (added back here, by hand in Radarr, or by a list) is no longer kept: Radarr has it.
- The cleanup card lists them under **Kept by MEDIARR**, with **Forget** for one whose file is gone. `kept-movies.json` is included in MEDIARR's own backups.

API (admins): `GET /api/admin/arrcare`; `POST /api/admin/arrcare/cleanup/preview` (`{types:{web,bluray,remux}, tags:[…]}`), `POST /api/admin/arrcare/cleanup` (`{ids, types, tags, backupFirst, exclusion}`), `GET /api/admin/arrcare/kept`, `POST /api/admin/arrcare/kept/forget` (`{tmdbIds}`); `POST /api/admin/arrcare/backup` (`{apps}` optional), `/defrag` (`{app, backupFirst}`), `/measure`, `/integrity`, `/settings`; `GET|DELETE /api/admin/arrcare/backups/<name>`.

## Download guard

**Menu → Download guard** (admins; phone 🛡️) checks the downloads Radarr and Sonarr send to SABnzbd, about once a minute, and removes the ones they won't be able to import, so they grab a different release instead of getting stuck. It needs SABnzbd (Settings → Downloads) and Radarr and/or Sonarr. Only downloads Radarr or Sonarr sent are looked at (SABnzbd's job id is their download id); anything else in SABnzbd is left alone, and so are torrents and downloads that failed (Radarr and Sonarr handle those themselves).

| Problem | How it's found | When it's removed |
|---|---|---|
| **Contains programs or scripts** | the file list in SABnzbd has `.exe`, `.scr`, `.lnk`, `.bat`, `.vbs`, `.ps1`… (a fake release) | straight away |
| **Password-protected** | SABnzbd marks it ENCRYPTED | straight away |
| **No video in it** | nothing in it can be a video or an archive, or it's only a sample; or Radarr/Sonarr say "No files found are eligible for import" | straight away |
| **Name doesn't match** | Radarr/Sonarr's own parser (`/api/v3/parse`) reads the name as a different movie, show or episode than it was grabbed for; or they say "Unable to parse", "matched by ID", "manual import required" | after the wait (default 10 min) |
| **Not an upgrade** | Radarr/Sonarr won't import it because the file you have is as good | after the wait |
| **Can't be imported** | any other reason Radarr/Sonarr give for blocking an import | after the wait |

**Fix import** (on by default): when a finished download is blocked only over its name, such as Radarr's "matched to movie by ID, Manual Import required" or "Unable to parse", the guard asks Radarr/Sonarr's Manual Import (`GET /api/v3/manualimport?downloadId=`) what the files are. If they're the movie, or the episodes, that were grabbed, it tells them to import those files (`ManualImport` command, with each file's quality, language and release group), the same as picking them on the Manual Import screen, and the download is listed as **Import fixed**. Season packs import every episode that matches; samples and extras are skipped. It's never used when the files are another movie, show or episode, are only a sample, aren't an upgrade, or have another real objection; those are removed after the wait as usual, and so is one whose import fails. A fix is tried once per download, straight away, without waiting. With **Only show me**, fixable problems get a **Fix import** button.

Downloads with obfuscated (random) names aren't flagged for their name: Radarr and Sonarr know them by their download id and import them fine.

**Removing** goes through Radarr or Sonarr (`DELETE /api/v3/queue` with `removeFromClient`, `blocklist`, and a new search), so it's deleted from SABnzbd with its files, that release is never grabbed again, and they look for another one. Or choose **Only delete it from SABnzbd**. Each removal is listed under **Removed** and sends a notification.

**Settings**: **Remove automatically** (default), **Only show me** (lists problems with **Remove now** and **Leave it**, removes nothing), or **Off**; how it's removed; **Fix imports first**; the wait for name and import problems (2 minutes to 2 hours); and each check on or off. **Check now** runs a check straight away.

API (admins): `GET /api/admin/guard`; `POST /api/admin/guard/run`, `/remove` (`{downloadId}`), `/fix` (`{downloadId}`), `/ignore` (`{downloadId}`), `/settings` (`{mode, action, graceMinutes, fixImports, checks}`). State is kept in `download-guard.json` in the data folder.

## Indexers

**Menu → Indexers** (admins; phone 🔎) shows the indexers of Radarr, Sonarr and Lidarr: whether each is on, what it's used for, its priority, and whether the app has paused it after failures.

- **On/off switch**: turns an indexer off without losing its settings. Turning it on again brings back the same uses (RSS, automatic search, manual search) and tests it.
- **Test** checks one indexer, **Test all** those that are on. The reason is shown when one fails.
- **Add** lists every kind the app supports, with its ready-made ones (such as NZBgeek). For other sites use **Newznab** (Usenet) or **Torznab** (torrents, Jackett).
- **Edit** changes its name, address, API key, categories, uses, priority, download client, tags and the app's advanced options. **Load from the indexer** gets the categories it offers.
- **Remove** asks first, and removes it from that app only.

Saving tests the indexer first, as in the apps themselves. If the test fails nothing is changed, and you can still choose **Save anyway**, or **Add it turned off** for a new one.

Saved API keys, passwords and cookies are never sent to the browser: they show as dots, and stay as they are unless you type a new one. Indexers that **Prowlarr** manages are marked, because Prowlarr can put back what's changed here; change those in Prowlarr.

API (admins): `GET /api/admin/indexers`; per app (`radarr`, `sonarr`, `lidarr`) `GET /api/admin/indexers/<app>/kinds`, `/form` (`?id=` or `?implementation=&preset=`), `POST /save`, `/test`, `/toggle` (`{id, on}`), `/options`, and `DELETE /api/admin/indexers/<app>/<id>`.

## Speed test

**Menu → Speed test** (admins; phone ⚡) measures the internet connection of the computer MEDIARR runs on, which is what people watching from outside depend on. It isn't the speed of the device you're looking at it on.

- **Test my connection** finds the closest test server, then measures ping, download and upload (about 25 seconds). It also says roughly how many people could watch 1080p from outside at once with that upload.
- **Test around the world** tests the closest server that answers in each region: Europe, North and South America, Asia, the Middle East, Africa and Oceania (about two minutes).
- **Choose a test server** lists them all with their pings, to test one yourself.
- **History** keeps the last 500 tests, with a chart of those to the closest server. **Test automatically** runs one every 6 hours, day or week, and waits while someone is playing or downloading through MEDIARR. (It can't see people streaming directly from Plex.)

**Test servers.** The public [LibreSpeed](https://librespeed.org) servers, run by volunteers and hosting companies. MEDIARR gets the current list when a test starts and has a copy built in for when that fails. Sydney, São Paulo and Santiago use the test files Vultr publishes, which measure download only. The test servers see this server's public IP address, as any website does; nothing else about you or MEDIARR's users is sent.

**How it measures.** Six connections at once for download and four for upload, for 10 seconds each (6 around the world); the first moments, while they get up to speed, don't count. It uses the whole connection while it runs. One direction never uses more than 1.5 GB (400 MB per server around the world), so on a very fast line it stops early. It runs in its own thread, so MEDIARR stays responsive. Results depend on the test server too: if one looks low, try another.

API (admins): `GET /api/admin/speedtest`; `GET /api/admin/speedtest/servers`; `POST /api/admin/speedtest/run` (`{kind:"quick"|"world"|"one"|"ping", server}`), `/stop`, `/settings` (`{schedule:"off"|"6h"|"daily"|"weekly"}`); `DELETE /api/admin/speedtest/history`.

## Calendar, health, and activity

### Upcoming calendar

MEDIARR merges Radarr and Sonarr calendar information into one agenda.

You can filter movies/TV and switch between different time windows. Items include relevant release/air-date information and download status where available.

### Service health

MEDIARR can monitor configured services and maintain health history on disk. The history survives restarts, allowing the admin view to show previous service outages instead of only current status.

### Stream/activity view

MEDIARR can report active playback/download activity handled by MEDIARR. Admins can also see Plex session information when Plex is configured.

---

## Favorites and automation

Users can save favorites and use them with discovery/upcoming workflows.

MEDIARR also includes a resumable automatic-add job. Job state is stored on disk so an interrupted job can resume after a restart.

Admins can configure the interval between additions and an optional minimum runtime filter.

---

## RSS auto-add

MEDIARR can poll one or more RSS/Atom release feeds.

The automation can:

- Parse release names into movie/series candidates.
- Add movies to Radarr.
- Add TV series to Sonarr.
- Restrict movie additions by minimum year.
- Enable/disable movie or TV additions independently.
- Cap additions per run.
- Remember previously processed feed items.
- Reconcile previously seen feed titles against the actual Radarr/Sonarr file state on every feed cycle.
- For a movie already in Radarr, verify that Radarr reports a movie file on disk; if the file is still missing, queue a Radarr movie search.
- For a series already in Sonarr, inspect every regular episode that has aired through the most recent aired episode, verify `hasFile`, monitor missing aired episodes when necessary, and queue targeted Sonarr `EpisodeSearch` commands only for missing files.
- Apply a six-hour search cooldown per library item so a frequently-polled RSS feed does not repeatedly hammer indexers while a download is already in progress.
- Keep a run/activity log with disk-check and recovery-search results.
- Send notifications for additions and completed downloads.

RSS items are de-duplicated using persistent state, while download reconciliation continues for items that were seen previously. Old seen/reconciliation entries are periodically pruned.

Feed automation is administrator-controlled.

---

## New on Netflix

**Settings → New on Netflix** (administrators, desktop) reads the release calendar of Netflix's media site, [media.netflix.com](https://media.netflix.com/en/), and adds its titles: films and stand-up to Radarr, series to Sonarr.

- **Show the list** shows what Netflix releases in the chosen days, what each title was matched to, and **Add** and **Skip** buttons.
- **Add new titles automatically** (off by default) checks every 12 hours, or as often as you set, and adds up to the most per check. **Add sure matches now** does one check right away.
- Choose the country, the days ahead (30) and back (7), which kinds to include, and whether a show is added whole or only for new episodes.

**Matching.** Netflix's list has only a name, a kind and a date: no year and no IMDb, TMDB or TVDB id, and many names are shared by several titles. A title counts as a sure match only when the name is the same and the release date, the year, or Netflix as studio or network agrees, and only one title fits. Only sure matches are added automatically; for the others the list offers the possible titles to choose from. A title Radarr or Sonarr can't find yet is looked up again later. Live sports and events usually aren't found.

A title that was added, or was already there, is remembered: if you remove it from Radarr or Sonarr it isn't added again on its own. Films not out yet are added without a search; Radarr gets them when they're released.

Netflix has no official public API for this list. MEDIARR reads the same data the site's own page does, so a change to the site can stop it; the card then says so and nothing is added. Requests carry no account or personal details.

API (admins): `GET /api/admin/netflix`; `GET /api/admin/netflix/titles` (`?fresh=1`); `POST /api/admin/netflix/settings`, `/check`, `/add` (`{id, pick}`), `/skip` (`{id, skip}`); `DELETE /api/admin/netflix/log`.

---

## Encrypted FTP server

**Settings → Encrypted FTP server** (administrators, desktop) makes the folder set under **Downloads** available to FTP programs. It works with both kinds of Downloads source, a local folder or a WebDAV server (files then stream through MEDIARR). It's off by default and needs no extra software.

| In your FTP program | |
|---|---|
| Protocol / encryption | FTP, **Require explicit FTP over TLS** (not SFTP, which is a different protocol) |
| Host and port | your server, port **2121** |
| Transfer mode | Passive |
| Login | MEDIARR username and password |

**Docker.** Publish the ports in `docker-compose.yml`, then run `docker compose up -d`. One-click updates keep them.

```yaml
    ports:
      - "7575:7575"
      - "2121:2121"
      - "2122-2141:2122-2141"
```

**From outside your network**, forward the same ports (TCP) to the server on your router, and fill in **Public address** if a program can log in but not list folders. FTP doesn't pass through a web proxy such as Caddy, nginx or a Cloudflare tunnel.

**What it allows**

- **Read-only**: nothing can be uploaded, renamed or deleted.
- Only the Downloads folder and what's below it. Hidden files aren't served, and by default only videos are, as in Downloads; **Every file** adds subtitles and artwork.
- Logins and transfers without encryption are refused, and so is anything older than TLS 1.2.
- Everyone with an approved account can log in, or administrators only. Accounts made with Plex need a MEDIARR password first. Changing a password or removing an account ends its open sessions.
- Five wrong passwords lock the account and address for a while, shared with the website's login.
- Downloads appear in the activity log and count toward the daily limit; resuming a file, or fetching it in parts, counts once.

**Certificate.** MEDIARR makes its own the first time, so FTP programs ask once whether to trust it: compare the SHA-256 fingerprint with the one in Settings. To use your own, give the paths of a PEM certificate (with its chain) and key; a renewed file is picked up by itself.

API (admins): `GET /api/admin/ftp`; `POST /api/admin/ftp/settings` (`{enabled, port, pasvMin, pasvMax, pasvHost, access, files, certFile, keyFile}`), `/certificate` (makes a new one).

---

## Notifications

MEDIARR has a server-side notification dispatcher and can send selected events to multiple targets.

Supported target types in v1.3.0 include:

- Discord.
- Fluxer (2.33).
- Slack.
- Telegram.
- ntfy.
- Gotify.
- Pushover.
- Pushbullet.
- Generic webhook.

Configurable event classes include additions, completed downloads/imports, downloads of previously added items, RSS events, blocked Plex streams, background jobs, errors, service-down events, and optionally logins. Radarr/Sonarr Connect download webhooks include the movie or series/episode label; RSS reconciliation also detects when a previously missing file appears on disk.

Notification URLs/tokens are stored server-side and masked before configuration is returned to the browser.

**Fluxer**: in Fluxer, open the channel's settings → **Webhooks**, create a webhook and copy its URL (`https://api.fluxer.app/v1/webhooks/<id>/<token>`), then in MEDIARR choose **Fluxer — webhook URL** and paste it. A self-hosted Fluxer's own webhook URL works as well, and `<id>/<token>` on its own means fluxer.app. Messages arrive as embeds from **MEDIARR**, with the same media cards as Discord.

Use **Test** after adding a destination. When the library has a movie or show, the test also sends an example media card.

### Media cards

Since 2.17, notifications about movies, shows and music are **media cards**: the cover art, the plot, rating, runtime, genres and the downloaded file's quality and size, followed by links to IMDb and similar sites. For TV, a download names the episode with its own plot and air date (several episodes at once are listed); for music, the album cover and MusicBrainz.

They're used for adds (by people, auto-add and RSS), completed downloads and previously added items that arrive later. Other alerts (errors, service up/down, jobs) stay as they were.

Settings → **Notifications**:

- **Media cards** on or off. Off sends the plain text notifications from before 2.17.
- **Artwork**: the poster beside the text (default), a large picture (the episode still or the movie's backdrop), or none.
- **Links**: any of IMDb, TMDB, Trakt, TVDB, Letterboxd (movies) and MusicBrainz (music). The first one chosen is also where the title links to. TMDB links open the exact episode.

How each service shows them:

| Service | Card |
|---|---|
| Discord | Embed: linked title, poster (or large picture), plot, details as fields, a row of links |
| Slack | Blocks: linked title, poster, plot, details and links |
| Telegram | The picture with an HTML caption and links (plain message if Telegram can't fetch the picture) |
| ntfy | Markdown message with the picture attached, tapping opens the first link, up to 3 link buttons |
| Gotify | Markdown with the picture; tapping opens the first link |
| Pushover | The picture attached, HTML details, the first link as the button |
| Pushbullet | A link push |
| Generic webhook | The usual JSON plus `media` (`kind`, `title`, `year`, `overview`, `poster`, `backdrop`, `still`, `episode`, `facts`, `links`, `url`) |

Details come from Radarr, Sonarr and Lidarr. With a TMDB API key, MEDIARR also fills in what they lack, such as episode stills and plots. Pictures must be reachable from the internet, so artwork that only exists on your own network is left out. If a service rejects a card, MEDIARR sends the plain notification instead. Looking up details adds at most a few seconds before a notification goes out.

The **RSS adds** switch now applies to RSS adds (they used to count as **New adds**), and **Downloads** turns completed-download notifications on or off.

---

## Configuration backups and restore

MEDIARR can snapshot non-regenerable configuration/state into the `backups/` directory.

Backups can include:

- Settings.
- Users.
- Favorites.
- Add/activity history.
- RSS state.
- Plex block log/state.
- Auto-add job state.

Regenerable caches are deliberately excluded.

### Automatic backups

By default MEDIARR can:

- Create a debounced backup after configuration/user changes.
- Create scheduled backups.
- Keep a configurable number of backup files.

### Manual backups

Admins can create and download backups from the admin UI.

### Restore safety

Before restoring a backup, MEDIARR creates a **pre-restore safety snapshot** of the current state. Restoring also clears relevant caches and active sessions so stale state is not reused.

### System Update backup

A one-click Docker update also creates a configuration backup before replacing the running MEDIARR container.

---

## Docker container controls

MEDIARR can provide administrator-only Start / Restart / Stop / Update controls for selected Docker containers. Update pulls the container's currently configured image tag, compares the resulting image ID, and recreates the container only when a newer image was actually pulled.

The default allow-list is:

```text
plex
radarr
sonarr
```

You can add other exact container names or Docker Compose service names, for example:

```text
prowlarr
sabnzbd
qbittorrent
tautulli
overseerr
```

Compose-service matching lets an entry such as `radarr` match a generated container name such as `media-stack-radarr-1` when the Docker Compose service label identifies it as `radarr`.

### Enabling Docker controls

The Compose file mounts the socket by default:

```yaml
- ${DOCKER_SOCKET_HOST:-/var/run/docker.sock}:/var/run/docker.sock
```

Then:

1. Sign in as an admin.
2. Open **Admin → Docker controls**.
3. Review the allow-list.
4. Enable Docker controls.
5. Save.

### Restrictions enforced by MEDIARR

The API:

- Requires an administrator session.
- Accepts only Start, Stop, Restart, and Update actions.
- Requires an exact allowed container/service match.
- Refuses to control MEDIARR's own container; MEDIARR itself continues to use the dedicated System Update flow.
- Update refreshes the currently configured image tag; it does not silently change pinned version tags to `latest`.
- Update is disabled for immutable digest/image-ID references.
- When an image changes, MEDIARR recreates the container with its existing environment, ports, mounts/volumes, networks, restart policy, labels, device/resource settings, and running/stopped state.
- If recreation fails, MEDIARR attempts to restore the previous container using its previous image ID.
- Does not accept arbitrary Docker API paths from the browser.

> [!CAUTION]
> Mounting `/var/run/docker.sock` gives the MEDIARR container extremely powerful access to the Docker host. Docker socket access should be treated as equivalent to host-administrator/root capability. If you do not need Docker controls or one-click updates, remove the socket mount.

### Rootless Docker

For a nonstandard/rootless socket:

```bash
DOCKER_SOCKET_HOST=/run/user/1000/docker.sock docker compose up -d --build
```

The host socket is still presented inside MEDIARR as `/var/run/docker.sock`.

---

## System maintenance commands

Admins can define a small list of saved maintenance commands and run those saved entries from the System/Admin interface.

MEDIARR does **not** accept an arbitrary command string in the run request. A run request references a previously saved command ID.

This is still a high-risk administrative capability because the configured command itself can do anything the MEDIARR operating-system user is permitted to do.

Keep this feature disabled unless you specifically need it.

---

## System Update

MEDIARR v1.3.0 adds an administrator-only System Update page. Administrators are also notified in-app when MEDIARR detects a newer published release: desktop and mobile show a one-time-per-version popup with a **Review update** button that opens System Update, while the Update menu keeps a **NEW** badge as long as an update is available.

### Release checking

MEDIARR can query this repository's GitHub Releases feed and show:

- Installed version.
- Latest available release.
- Release date.
- Release notes.
- Whether a newer semantic version is available.

Source/non-Docker installs get a link to the published release artifact.

### How MEDIARR knows it's in Docker

System Update shows the runtime as **Docker** or **Node.js**. Since 2.6.1 this is worked out from inside the container, so it no longer depends on the Docker socket, the container's hostname or how quickly the Docker API answers:

- the official image sets `MEDIARR_RUNTIME=docker`;
- otherwise `/.dockerenv`, Podman's `/run/.containerenv`, or Docker/Kubernetes entries in the process's cgroups and mounts count as a container.

Set `MEDIARR_RUNTIME=node` to force Node.js, or `MEDIARR_RUNTIME=docker` for a custom image.

One-click updates also need to know **which** container is MEDIARR. It finds this from the container ID in its own mount information, which works with custom hostnames and custom Docker data folders. It falls back to `MEDIARR_CONTAINER_NAME` and then the hostname. Each candidate is checked, so a mistyped name can't make MEDIARR replace a different container, and once found the answer is kept until MEDIARR restarts. With host networking and no other clue, MEDIARR picks the single running MEDIARR container of its own version; if there are several, it doesn't guess.

When one-click update isn't possible, System Update says why under **Runtime**. Typical reasons are a missing Docker socket, no permission to use it, the Docker API not answering, or the container not being identified. It also shows the manual command: `docker compose pull && docker compose up -d`.

### One-click Docker update

An eligible Docker install with Docker socket access can perform a controlled update.

The update sequence is designed to be recoverable:

```text
Check release
     │
     ▼
Create configuration backup
     │
     ▼
Pull exact versioned GHCR image
     │
     ▼
Launch short-lived updater helper
     │
     ▼
Replace MEDIARR container
     │
     ▼
Wait for Docker health check
    / \
   /   \
 OK   Failed
 │      │
 ▼      ▼
Done   Remove failed replacement
            │
            ▼
      Restore previous image
```

The helper preserves important container settings such as mounts, exposed ports, labels, networks, and restart policy.

The replacement must become healthy. If it does not, the helper attempts to recreate the previous MEDIARR container from the previous image.

### Why releases use exact image versions

The release workflow publishes both:

```text
:2.1.0
:latest
```

MEDIARR self-update uses the exact release version so rollback never depends on what the moving `latest` tag currently points to.

---

## Mobile interface

MEDIARR includes a separate touch-friendly interface at:

```text
/m
```

Phones/tablets can be redirected automatically from `/`. Append `?d=1` to force the desktop interface.

The mobile interface includes the major workflows from desktop, including:

- Login/setup.
- Discovery/search.
- Movie/TV details.
- Add to Radarr/Sonarr.
- Libraries.
- Manual release browsing.
- Calendar.
- Health.
- Downloads/playback.
- Admin/user management.
- Docker controls.
- System Update.
- Settings.

Bootstrap assets are cached locally by MEDIARR after first retrieval so subsequent use does not depend on a CDN request.

---

## External API

Each MEDIARR user can generate an API key from their account interface. The external API lives under:

```text
/api/v1
```

The API executes with the permissions and quota of the user who owns the key.

Current high-level endpoints include:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/ping` | Validate the key and return user/quota information |
| `GET` | `/api/v1/search?q=...` | Search configured discovery data |
| `GET` | `/api/v1/library` | Read Radarr/Sonarr library summaries |
| `POST` | `/api/v1/add` | Add a movie/series using the calling user's permissions/quota |
| `GET` | `/api/v1/activity` | Read permitted active MEDIARR activity |
| `GET` | `/api/v1/sessions` | Read permitted session/activity information when available |

Treat API keys like passwords. Revoke and regenerate a key if it is exposed.

---

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `7575` | HTTP listen port |
| `DATA_DIR` | app directory / `/data` in Docker | Persistent state directory |
| `SESSION_HOURS` | `1` | Login session lifetime in hours |
| `SECURE_COOKIES` | automatic | Force secure-cookie behavior when set appropriately |
| `TRUST_PROXY` | automatic | `1` always trusts `X-Forwarded-For`, `0` never does. By default it is trusted only from loopback/private-network peers (a reverse proxy on the host or a Docker network) |
| `DOCKER_SOCKET` | `/var/run/docker.sock` | Docker Engine Unix socket inside the container/process |
| `MEDIARR_HISTORY_POLL_MS` | `10000` | How often Watch history reads Plex's sessions |
| `MEDIARR_CONVERT_JOBS` | `1` | How many videos converted links convert at the same time |
| `MEDIARR_PLEX_DATA` | found automatically | Plex's data folder (`Plex Media Server`), for Plex maintenance's database measurements |
| `MEDIARR_MUSIC_SCAN_THREADS` | `32` | How many songs the music scan reads at once (1–64) |
| `UV_THREADPOOL_SIZE` | `32` | Background threads for file reads (Node's default is 4); MEDIARR sets 32 unless you set it |
| `MEDIARR_RUNTIME` | `docker` in the official image | `docker` or `node`: overrides how System Update and System info describe the runtime |
| `MEDIARR_CONTAINER_NAME` | `mediarr` in the included Compose files | Name of MEDIARR's own container, used by one-click updates when the container ID can't be read; keep it equal to `container_name` |
| `MEDIARR_VERSION` | package version | Runtime version override, mainly for release images |
| `MEDIARR_UPDATE_REPO` | build/config dependent | GitHub `owner/repository` used by System Update |
| `MEDIARR_UPDATE_API_BASE` | GitHub API default | Advanced/test override for update metadata requests |

The updater helper also receives internal `MEDIARR_UPDATE_*` environment variables during a self-update. They are not normal user configuration options.

---

## Reverse proxy and HTTPS

MEDIARR is designed to work behind a normal same-origin reverse proxy. A `Caddyfile.example` is included.

A minimal Caddy example:

```caddyfile
mediarr.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:7575
}
```

Run MEDIARR bound to localhost:

```bash
HOST=127.0.0.1 PORT=7575 node server.js
```

MEDIARR serves both the UI and `/api` endpoints, so proxy the **entire site** to MEDIARR. Do not configure the reverse proxy to serve MEDIARR's HTML itself while forwarding only selected API paths.

When HTTPS is detected through the proxy, MEDIARR can mark the session cookie Secure. If TLS terminates in a way MEDIARR cannot infer, explicitly configure secure cookies.

### Docker + reverse proxy

If your proxy is another container, put the proxy and MEDIARR on a shared Docker network and proxy to:

```text
http://mediarr:7575
```

---

## Security

MEDIARR is an administrative application. Review the following before exposing it outside your LAN.

### Credentials

Service credentials are stored on the server, not in frontend source. Sanitized settings responses intentionally omit raw Radarr/Sonarr/Plex/SAB/WebDAV secrets.

However, the server still needs those credentials locally. Protect the data directory.

### Authentication

- Passwords are scrypt-hashed.
- Sessions use HttpOnly cookies.
- Administrative APIs are checked server-side, not only hidden in the UI. This includes Radarr/Sonarr commands, item edits, season/episode monitoring, the missing-episode search, and service connection tests.
- Regular users can read only the Radarr/Sonarr endpoints the interface needs (library, lookup, calendar, profiles, root folders); host config, download clients, indexers, backups and logs are admin-only.
- The raw Plex passthrough uses the server owner's token and is admin-only; the Plex artwork proxy only returns images.
- Manual-release endpoints are admin-only.
- Docker-control endpoints are admin-only.
- Login, registration and CAPTCHA rate limits use the real client address; `X-Forwarded-For` is only honoured from a trusted proxy (see `TRUST_PROXY`).

### Docker socket

Docker socket access is the highest-risk optional feature. A process controlling the Docker daemon can normally obtain effective root control over the host.

Remove this mount if you do not need Docker controls or self-update:

```yaml
# Remove/comment this line:
- /var/run/docker.sock:/var/run/docker.sock
```

### System commands

Keep saved shell commands disabled unless required. Review every saved command as if it were a system administration script.

### Internet exposure

If exposing MEDIARR remotely:

- Put it behind HTTPS.
- Use strong passwords.
- Keep MEDIARR updated.
- Restrict reverse-proxy/network access where practical.
- Do not expose Radarr/Sonarr/Plex administration ports unnecessarily.
- Consider removing Docker socket access on internet-facing deployments.

### Reporting security issues

See [`SECURITY.md`](SECURITY.md).

---

## Updating MEDIARR

### From v1.3.0 onward using System Update

For an official Docker installation with Docker socket access:

1. Sign in as an admin.
2. Open **System Update**.
3. Check for updates.
4. Review release notes.
5. Choose **Update now**.

MEDIARR creates a pre-update backup and uses the rollback-aware updater described earlier.

### Manual Docker source update

```bash
git pull
docker compose up -d --build
```

Do **not** delete `./data`.

### Manual release-image update

Change the image tag in your Compose file to the desired version and run:

```bash
docker compose pull
docker compose up -d
```

### Direct Node.js update

Back up your data directory, update the source files, and restart Node.

Because runtime state is externalized through `DATA_DIR`, upgrading the application code should not require replacing configuration files.

---

## Backup and migration

### Recommended Docker backup

Back up the complete host `data/` directory:

```bash
tar -czf mediarr-data-backup.tar.gz data/
```

For an application-level backup, also use MEDIARR's built-in backup page.

### Move to another server

1. Stop MEDIARR.
2. Copy the persistent `data/` directory to the new server.
3. Copy/update your Compose file.
4. Make sure local-media paths and Docker networking match the new host.
5. Start MEDIARR.
6. Test Radarr, Sonarr, Plex, SABnzbd, and WebDAV connections.

### Migrate a source install to Docker

Copy the existing JSON runtime files into the new `./data/` directory before starting the container.

---

## Troubleshooting

### MEDIARR cannot connect to Radarr/Sonarr from Docker

`localhost` inside the MEDIARR container refers to MEDIARR itself, not the Docker host.

If Radarr/Sonarr run on the host, use:

```text
http://host.docker.internal:7878
http://host.docker.internal:8989
```

If they are containers, place them on a shared network and use service names.

### Permission denied writing `/data`

Ensure the host directory exists and is writable by the container account:

```bash
mkdir -p data
```

On Linux, inspect ownership/permissions if the container logs show `EACCES`.

### Docker controls show a socket/permission error

Verify the socket is mounted:

```bash
docker inspect mediarr
```

and confirm the host Docker socket exists. The entrypoint attempts to account for the socket's group ID before dropping privileges to the Node user.

For rootless Docker, set `DOCKER_SOCKET_HOST` to the correct host socket.

### Docker controls cannot find a Compose container

Add the **Compose service name** to the allow-list, not only the generated container name.

For example, allow:

```text
radarr
```

rather than relying on:

```text
media-stack-radarr-1
```

### Self-update is unavailable

Automatic update requires all of the following:

- Docker deployment.
- Docker socket access.
- A configured GitHub update repository.
- A published release with a versioned GHCR image.
- The current MEDIARR container must be inspectable/recreatable by the Docker daemon.

Non-Docker installs intentionally get release checking/download links instead of trying to overwrite a running source tree.

### Release search returns no results

Confirm:

- Radarr/Sonarr indexers are functioning.
- The title is recognized by the corresponding service.
- You selected a valid movie, season, or episode.
- The Radarr/Sonarr API key is valid.

The result set comes from Radarr/Sonarr's own release search, so MEDIARR cannot return releases that the upstream service/indexers did not find.

### Video will not play

Check:

- FFmpeg is installed (`ffmpeg` and `ffprobe`) for a direct Node install.
- The file path is visible inside the Docker container.
- WebDAV credentials are valid.
- The browser supports direct-play codecs, or transcoding is enabled.
- Hardware acceleration is not forcing an unavailable encoder; try disabling it.

### Login fails behind a reverse proxy

Proxy the entire site—including `/api`—to MEDIARR. A configuration that serves HTML separately but does not forward API requests can cause JSON/parser errors on login.

### Users are signed out after restart

Since 2.2, login sessions survive restarts and updates. Users are still signed out when a session expires (`SESSION_HOURS`), when they sign out, or when an administrator restores a backup.

### MEDIARR exits with "needs Node.js 22.13 or newer"

MEDIARR 2.2 stores history in Node's built-in SQLite module. Docker images already include a suitable Node.js; for a source install, upgrade Node.js to 22.13 or newer.

### Data directory on a network share

SQLite works best on a local disk. If `/data` is on NFS/SMB, MEDIARR falls back from WAL mode automatically, but some network filesystems do not lock files reliably. Keep the data directory on local storage where possible.

### Configuration file is damaged

MEDIARR attempts to rescue `config.json` from the newest valid application backup when it detects a corrupt configuration file.

You can also restore a backup manually from the admin backup interface.

---

## Project layout

```text
MEDIARR/
├── .github/
│   └── workflows/
│       └── release.yml          # Tag -> GHCR images + GitHub Release ZIP
├── docs/
│   └── PUBLISHING.md            # Maintainer release instructions
├── public/
│   ├── index.html               # Desktop application
│   ├── music.html               # Music player
│   ├── nav.js                   # Shared Escape/Back/keyboard handling and address-bar state
│   ├── vlinks.js                # Direct movie and TV links: share window and key manager
│   ├── playback.js              # Playback engine: direct play, converted stream or live conversion, with fallbacks
│   ├── health.js                # Unplayable media page: dead movies and episodes, and their repair
│   ├── holidays.js              # Holiday search: holidays, their dates and TMDB keywords (desktop and phone)
│   ├── arrcare.js               # Radarr & Sonarr maintenance page: backups and defragmenting
│   ├── guard.js                 # Download guard page
│   ├── indexers.js              # Indexers page
│   ├── speedtest.js             # Speed test page
│   ├── snow.js                  # snow: falling flakes, snow on the logo and panels (Appearance → Snow)
│   ├── history.js               # Watch history page: watching now, overview, history, CSV, settings
│   ├── plexcare.js              # Plex maintenance page: database health, optimize, cleanups, settings
│   └── mobile.html              # Mobile application
├── .dockerignore
├── .gitignore
├── Caddyfile.example            # Reverse-proxy example
├── CHANGELOG.md
├── Dockerfile
├── README.md
├── SECURITY.md
├── docker-compose.yml
├── docker-entrypoint.sh         # Docker socket group handling + privilege drop
├── package.json
├── docker-recreate.js           # Shared container recreate + rename-and-restore rollback
├── server.js                    # Main HTTP server/API/integrations/background jobs
├── music.js                     # Music library: folder scanning, album grouping, audio streaming, cover art
├── music-tags.js                # Audio tag reader (ID3, Vorbis comments, MP4, RIFF/AIFF; ffprobe fallback)
├── music-meta.js                # Online album info: MusicBrainz, Cover Art Archive, Deezer
├── music-lyrics.js              # Lyrics: .lrc/.txt files, embedded lyrics, LRCLIB, admin fixes
├── player-extras.js             # Video player: chapters, next episode, seek previews, subtitles, Watch Together
├── system-monitor.js            # Resource Monitor: CPU, memory, disks, network, processes, containers
├── video-links.js               # Direct movie and TV links: link keys, streaming links, folder playlists
├── notify-media.js              # Media cards for notifications: artwork, details and links per service
├── media-index.js               # Keyframe index of MKV files, for exact converted streams
├── media-health.js              # Unplayable media: finds items Plex has no video details for, repairs them via Plex/Radarr/Sonarr
├── arr-maintenance.js           # Radarr/Sonarr/Lidarr: zipped backups (built-in ZIP writer), defragmenting via Housekeeping
├── kept-movies.js               # movies a cleanup took off Radarr's list: still shown as added, listed and playable
├── download-guard.js            # Download guard: checks Radarr/Sonarr downloads in SABnzbd, removes bad ones
├── netflix-titles.js            # New on Netflix: Netflix's release list, matched and added to Radarr/Sonarr
├── ftp-server.js                # Encrypted FTP server (FTPS) for the Downloads folder
├── arr-indexers.js              # Indexers of Radarr, Sonarr and Lidarr through their API
├── speed-test.js                # Speed test to LibreSpeed servers around the world (measured in a worker)
├── watch-history.js             # Watch history: plays from Plex, MEDIARR's player and direct links, with stream type, IP and device
├── link-convert.js              # Converted direct links: MP4/WebM/MKV conversions, cached, streamed while converting
├── plex-maintenance.js          # Plex maintenance: database fragmentation (read-only), optimize, cleanups, performance settings
├── store.js                     # SQLite storage (mediarr.db) + migration from pre-2.2 JSON files
└── update-helper.js             # One-shot Docker update/rollback helper
```

The project currently favors a compact architecture over a large dependency graph: the backend primarily lives in `server.js`, while desktop/mobile each have their own single-page frontend.

---

## Publishing releases

Maintainer instructions are in [`docs/PUBLISHING.md`](docs/PUBLISHING.md).

The short version:

1. Update `package.json` with the new semantic version.
2. Update `CHANGELOG.md`.
3. Commit and push to `main`.
4. Create a matching tag such as `v2.1.0`.
5. Push the tag.

The GitHub Actions workflow will:

1. Verify the tag matches `package.json`.
2. Build a versioned GHCR image.
3. Tag the same image as `latest`.
4. Publish both images.
5. Build a clean release ZIP without runtime state/secrets.
6. Create a GitHub Release and attach the ZIP.

The official image embeds its source repository so installed instances know which Releases feed to check.

After publishing the first GHCR package, make the package public if you want community installations to pull it anonymously.

---

## Contributing

Contributions are welcome.

When proposing a change:

1. Fork the repository.
2. Create a focused branch.
3. Keep runtime secrets and `data/` files out of commits.
4. Test both desktop and mobile when changing shared UI behavior.
5. Run a Node syntax check before submitting:

   ```bash
   node --check server.js
   node --check store.js
   node --check update-helper.js
   node --check docker-recreate.js
   ```

6. For Docker changes, validate the Compose file and build the image when Docker is available.
7. Explain security implications for changes involving authentication, Docker, shell execution, downloads, or updater behavior.
8. Open a pull request with a clear description and testing notes.

Because desktop and mobile currently maintain separate frontend implementations, a feature added to one interface may need an equivalent change in the other.

---

## License

No open-source license has been selected for this repository yet.

Publishing source code on GitHub does **not** automatically grant broad reuse/redistribution rights. If the project is intended to accept outside redistribution or derivative works, add an explicit license such as MIT, Apache-2.0, GPL-3.0, or another license appropriate for the project.

---

## Acknowledgements

MEDIARR builds on the APIs and ecosystems of projects/services including Radarr, Sonarr, Plex, TMDB, SABnzbd, Docker, GitHub, Bootstrap, hls.js, FFmpeg, and the wider self-hosted media community.

Project home: **https://github.com/XxSmack003xX/MEDIARR**


## Desktop navigation drawer

MEDIARR **v1.3.2** replaces the crowded desktop header action strip with a collapsible navigation drawer on the left side of the application. The header now stays focused on the MEDIARR brand and a single **Menu** control, while the existing actions are organized into logical sections inside the drawer.

The drawer groups tools into **Library**, **Discover**, **Account**, **Monitoring**, **Administration**, **Support**, and **Session** sections. Existing permissions are unchanged: admin-only actions such as **Transcodes**, **Settings**, **Admin**, **System Update**, Docker controls, and other administrative tools are still hidden from normal users.

The drawer closes automatically when an action is selected, when the dimmed backdrop is clicked, or when **Escape** is pressed. Focus is moved into the drawer when it opens and returned to the previous control when it closes. The existing mobile Bootstrap menu remains unchanged.

