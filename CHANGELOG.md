# Changelog

## 2.39.0

### Audio track and subtitles in direct links

- Pick the **audio track** of a movie or TV link: the share window lists each one with its language, channels and format.
- Add **subtitles**: a track inside the video, a subtitle file next to it, or one added in MEDIARR's player. Show them as a track the viewer can switch on, or always on as part of the picture.
- With **Original file**, your choice is put in an MKV without re-encoding anything.
- Picture subtitles (PGS, VobSub) work too: as a track in MKV, drawn onto the picture in MP4 and WebM.
- Seasons, shows and folders use the language you pick in every episode that has it.
- The Docker image has fonts for more languages, for subtitles drawn onto the picture.

### Fixes

- **MKV · H.264, all tracks** no longer fails for MP4 files with subtitles.
- Sharing a single episode no longer converts the next one as well.
- Links made before this version keep working and keep their converted copies.

## 2.38.0

### Speed test

- **Menu → Speed test** (admins, desktop and phone): download, upload and ping of this server's internet connection, to the closest of about 50 public test servers.
- **Test around the world** measures one server in each region.
- Choose any test server yourself, and see all their pings.
- A history with a chart, and automatic tests every 6 hours, day or week that wait while someone is playing or downloading.
- Uses LibreSpeed's public servers, and Vultr's test files for Oceania and South America (download only).

## 2.37.0

### Your own tags in Clean up finished movies

- Add your own tags next to WEB, BluRay and Remux, such as HDTV, DVD, 2160p or x265. A tag matches a word in the file's quality or release name, or a tag you use in Radarr.
- Tags are saved. Untick one to pause it, or remove it with ×.
- The list shows which tag each movie matched.
- CAM, TS and screener copies are always kept, also when only the file name says so.
- Works with Radarr running and with Radarr stopped.

## 2.36.0

### Indexers

- **Menu → Indexers** (admins, desktop and phone): the indexers of Radarr, Sonarr and Lidarr in one place.
- Add (with the apps' ready-made ones), edit, turn on or off, test and remove them. **Test all** checks every one that's on.
- Turning an indexer on again brings back what it was used for, and tests it.
- Saving tests first, and shows what's wrong at the field it's about.
- Indexers the app has paused after failures, and those managed by Prowlarr, are marked.
- Saved API keys, passwords and cookies are never sent to the browser.

## 2.35.0

### Encrypted FTP server

- **Settings → Encrypted FTP server**: the folder behind the Downloads button (local or WebDAV) in FTP programs such as FileZilla or WinSCP. Off until you turn it on.
- Encryption is required (explicit FTP over TLS, TLS 1.2 or newer). Read-only, and limited to the Downloads folder.
- People log in with their MEDIARR username and password. The login lockout, the activity log and the daily limit apply.
- Downloads can be resumed. MEDIARR makes its own certificate, or uses yours.
- Docker: publish ports 2121 and 2122-2141 (see the README).

### Fixed

- **Downloads from a local folder** now respect the daily limit, as downloads from WebDAV already did. Each download is counted once (it was counted twice), and resuming an interrupted one isn't counted again.

## 2.34.0

### New on Netflix

- **Settings → New on Netflix**: add titles from Netflix's release list (media.netflix.com) to Radarr (films, stand-up) and Sonarr (series).
- **Show the list** shows each title, its Netflix date and what it was matched to, with **Add** and **Skip**.
- **Add new titles automatically** (off by default) checks on a schedule. Choose the country, days ahead and back, kinds of titles, how many to add per check, and whole shows or only new episodes.
- Only sure matches are added on their own: the same name, and the date, year or Netflix as studio or network agrees. For names shared by several titles, you choose from the list.
- Titles you later remove from Radarr or Sonarr aren't added again on their own.
- Additions appear in the activity log and are sent as notifications like other adds.

## 2.33.0

### Fluxer notifications

- **Fluxer** is a new notification destination (Settings → Notifications → **Fluxer — webhook URL**). Paste the webhook URL from the Fluxer channel's settings → Webhooks; a self-hosted Fluxer's own URL works too, and `id/token` alone means fluxer.app.
- Every notification MEDIARR sends goes there as an embed: adds, downloads, RSS, jobs, blocked streams, errors, services going down and logins, as you choose. Adds and downloads come as media cards (poster, quality and size, plot, and IMDb/TMDB/Trakt links), the same as Discord's. If Fluxer refuses a card, the plain message is sent instead.
- **Test** sends a test message and an example card from your library.
- The webhook token is stored on the server and hidden in the settings list, like the other destinations.
- The URL box's example now follows the chosen destination.

## 2.32.0

### Christmas

- **Snow.** Snowflakes drift over MEDIARR (some plain, some six-pointed, nearer ones bigger and faster, with a slow wind), snow rests on top of the MEDIARR wordmark (fitted to the letters, on every page: sign-in, desktop, phone, music) and on top of the panels: the sign-in card, search tabs and search box, home page stat boxes, Continue Watching posters, request rows, search-result posters, phone cards. Each drift is drawn for its panel: piled in the middle, tapering at the ends, with a few drips over the edge. Panels that clip their edges get their snow just inside the top, under badges and buttons. Panels that appear later get snow too.
- **Appearance → Snow**: **Christmas season** (1 December to 6 January, the default), **On** (all year) or **Off**; saved to your account like the rest of Appearance. Works with every theme.
- **Christmas theme**: pine green, cranberry red and gold.
- The falling snow never takes clicks or focus, pauses while the tab is hidden, and is lighter for people whose device asks for reduced motion.

## 2.31.1

### Fixes

- **A damaged index stopped the cleanup and compact with Radarr stopped** (“row 183687 missing from index IX_Credits_CreditTmdbId”). When every problem the check finds is in an index (rows missing from it, wrong entry counts, duplicate entries in a unique one), MEDIARR now rebuilds those indexes from the data (`REINDEX`), after the backup and under the lock, checks the whole database again, and carries on only if it's clean. Damage beyond indexes still stops it with nothing changed.
- **Check for damage** for Radarr, Sonarr and Lidarr now runs the full check (the quick one doesn't compare indexes with their data, so it missed this kind of damage), and says when only an index is damaged and how to repair it.

## 2.31.0

### Radarr & Sonarr maintenance

- **Compact while stopped.** When Radarr, Sonarr or Lidarr is stopped (or won't start), its card no longer shows only an error: if MEDIARR can see the app's data folder, it offers **Compact while stopped**, **Measure** and **Check for damage**. Compacting works on the database file directly: MEDIARR locks it (and stops with nothing changed if anything still has it open), saves a backup (`…_before-compact.zip`, streamed, any size), checks it for damage (and stops if it's damaged), then compacts it (VACUUM), updates its statistics (ANALYZE), restores WAL mode and measures it again. It runs in the background and needs write access to the data folder.
- **Clean up finished movies with Radarr stopped.** The cleanup card works on `radarr.db` directly when Radarr isn't answering: same choices and preview, read straight from the database (Radarr's quality ids mapped to WEB / BluRay / Remux / CAM…). Under an exclusive lock it always backs the database up first, checks it, re-checks each picked movie, records them as kept, then removes them (Movies and every table linked by movie id, plus list exclusions) in one transaction, and compacts afterwards if ticked. 40,000 movies: read in 0.3 s, ~18,000 removed in under 2 s.
- Backups made in the same second no longer get the same name (one could overwrite another).

## 2.30.1

### Fixes

- **MEDIARR slowed down or hung after a large “Clean up finished movies”.** With tens of thousands of kept movies, checking whether movies are already added compared every movie still in Radarr with every kept movie, freezing the whole server for seconds at a time, at least once a minute (40,000 kept and 3,000 in Radarr: about 5 s). Kept movies are now looked up through indexes, and their ids and Movies-page entries are built once per change: 0.02 s.
- **The cleanup itself was slow** for big libraries: the kept-movies file was rewritten after every 50 movies. It's now written at most every 2 seconds (and when MEDIARR stops); remembering 40,000 movies went from about a minute to under a second.
- **The kept-movies file is smaller**: the overview and genres (not used) are no longer stored, and are removed from existing files (68 MB → 53 MB for 40,000 movies).

## 2.30.0

### Radarr & Sonarr maintenance

- **Clean up finished movies.** Takes movies off Radarr's list once their file is WEB (WEB-DL/WEBRip), BluRay (incl. BR-DISK) or Remux; pick which of the three count. The files stay on disk. CAM/TELESYNC/TELECINE/workprint, screener, DVD, HDTV and unknown-source files, and movies with no file yet, are kept so Radarr keeps looking.
- **Find movies** previews what would go (title, quality, size, with a tick box each) and what's kept and why; removing asks once more.
- **Back up Radarr before removing** (on by default): a fresh Radarr backup plus `removed-movies.json`, saved as `…_before-cleanup.zip` with the other backups. If the backup fails, nothing is removed.
- **MEDIARR keeps the removed movies** (`kept-movies.json`): search still shows them as **In library** instead of offering to add them again, the Movies page lists them (marked “Kept by MEDIARR”), and their details page plays them from their files. **Add back to Radarr** puts one back in its own folder so Radarr finds the file; a movie that's in Radarr again is no longer kept. The cleanup card lists kept movies, with **Forget**. Kept movies are included in MEDIARR's backups.
- **Don't let import lists add them back** (on by default) adds Radarr list exclusions. Each picked movie is checked again just before removing; ones that no longer qualify are left alone.
- Long file names in this window's history and backup lists now wrap instead of pushing the window off the side of a phone screen.

## 2.29.0

### Music

- **Much faster music scans on a NAS or network share.** File reads ran on Node's 4 background threads, so the scan's parallel reads waited in line on every network round trip. MEDIARR now uses 32 threads (`UV_THREADPOOL_SIZE`, unless you set it) and reads 32 songs at a time (`MEDIARR_MUSIC_SCAN_THREADS`, was 12). On a simulated slow share, 800 songs went from 60 s to under 8 s.
- **New songs show up during a long scan**, about every 30 seconds, instead of only when it finishes.
- **The scan banner says more**: “Reading new and changed songs · 3,546 of 5,327 · about 4 min left”, and how many unchanged songs were skipped.

## 2.28.0

### Holiday search

- **Sort by IMDb rating.** Holiday results can be sorted by **Most popular**, **IMDb rating**, **TMDB rating** (was “Highest rated”) or **Newest**. IMDb rating ranks the holiday's best-known titles (most votes on TMDB) by their IMDb score, highest first, with titles that have none last; **Load more** ranks more. Ratings come from each title's IMDb id (TMDB) and Cinemeta, and are cached in `imdb-ratings.json` for a week. New `GET /api/imdb-ratings`.
- **Cards show the score** the list is sorted by (★ 8.2 IMDb, or ★ 7.4 TMDB).
- **Phones get the Sort menu** next to ← All holidays.
- The sort you pick is remembered for every holiday.

## 2.27.0

### Download guard

- **New Menu → Download guard** (admins; phone 🛡️): checks the downloads Radarr and Sonarr send to SABnzbd about once a minute and removes the ones they can't import, so they grab another release instead of getting stuck. Only downloads Radarr or Sonarr sent are checked (matched by SABnzbd's job id); everything else in SABnzbd, torrents and failed downloads are left alone.
- **What it catches**: downloads with **programs or scripts** in them (`.exe`, `.scr`, `.lnk`… — fake releases), **password-protected** ones, ones with **no video** (or only a sample), ones whose **name is a different movie, show or episode** than the one grabbed (checked with Radarr/Sonarr's own name parser), and finished downloads Radarr/Sonarr **won't import** (not an upgrade, unable to parse, matched by ID, no eligible files…), quoting their reason.
- **Removing** goes through Radarr/Sonarr: deleted from SABnzbd, the release is blocklisted, and they search again. Or only delete it from SABnzbd. Programs, passwords and missing videos go straight away; name and import problems wait 10 minutes first (2 minutes to 2 hours) in case Radarr/Sonarr sort them out.
- **Fix import**: when a finished download is right but blocked over its name (“matched to movie by ID, Manual Import required”, “Unable to parse”…), Radarr/Sonarr's Manual Import is asked what the files are and, if they're the movie or episodes that were grabbed, told to import them, with their quality, language and release group, instead of the download being removed. Season packs import every matching episode; samples are skipped. Never for another movie or episode, a sample or one that isn't an upgrade, and if the import fails it's removed as usual. On by default; a **Fix import** button with “only show me”.
- **Modes**: remove automatically, only show me (with **Remove now** and **Leave it**), or off; each check can be turned off. Removals are listed and send a notification.
- Obfuscated (random) download names aren't treated as wrong: Radarr/Sonarr import those by their download id.
- API: `/api/admin/guard` and `/api/admin/guard/{run,remove,fix,ignore,settings}`.

## 2.26.0

### Holiday search

- **New 🎄 Holiday search mode** (desktop next to Genre, phone next to Studio): movies and shows themed around **New Year's, Lunar New Year, Valentine's Day, St. Patrick's Day, Easter, Mother's Day, Father's Day, Fourth of July, Halloween, Day of the Dead, Diwali, Thanksgiving, Hanukkah, Christmas and Kwanzaa**. The next holiday comes first; those within about six weeks are marked **Coming up** with a countdown (Easter, Mother's Day, Father's Day and Thanksgiving are worked out for each year).
- **Uses the same search as everything else**: a TMDB discover by the holiday's keywords (for example Christmas, Christmas Eve, Santa Claus, Christmas tree), shown in the same result cards with the All / Movies / TV filter, Hide added, in-library checks, Add to Radarr/Sonarr, Load more, Show all and Auto add all. Desktop adds sort (most popular, highest rated, newest), year and **Family & kids only**.
- **Type it**: typing narrows the holidays, and a holiday's name or a common way of saying it ("xmas", "spooky", "new years", "4th of july", "turkey day", "halloween movies") opens it. A plain title search for a holiday shows a **See all … movies & shows** banner above the title results. Links like `/?mode=holiday&q=halloween` open a holiday directly.
- Keywords are looked up on TMDB once by name and remembered in the browser. Needs a TMDB key, like Genre and Year.

## 2.25.1

### Fixed

- **Phones: Watch history, Radarr & Sonarr maintenance, Plex maintenance and Unplayable media couldn't be scrolled.** On phones these windows were pinned to the screen's height and cut off everything below it. They now grow with their content and scroll, without the page behind them moving along.
- Phones: in Radarr & Sonarr maintenance, the "Also copy each backup to" folder field now takes the full width.

## 2.25.0

### Radarr & Sonarr maintenance

- **Zipped backups.** **Menu → Radarr & Sonarr maintenance** (admins; phone 🗄️): **Back up** has Radarr, Sonarr and Lidarr each make a fresh backup with their own Backup command, downloads them and packs them into one compressed ZIP (`mediarr-arr-backup_<date>.zip`, a folder per app with the app's own backup unchanged, plus `manifest.json` with versions and SHA-256 checksums and `README.txt` with restore steps). Download or delete them on the page. If one app fails, the others are still backed up, with the reason shown.
- **On a schedule** (every night or week, at 3–6 am, with a notification), **keep** the newest 3–60, **copy each backup to** another folder (picked with a folder browser), and optionally **remove the copy left in each app**.
- **Defragment**: asks the app to run its Housekeeping task, which cleans up and then compacts (VACUUMs) its own database, so nothing writes to it from outside. Backs the app up first by default. PostgreSQL setups are recognised and skipped.
- **Measured before and after** when MEDIARR can read the app's data folder (optional, read-only is enough; common locations found by themselves, or **Find data folder…** with a picker that marks the folder holding the database): size, empty space and fragmentation, plus **Check for damage**.
- The folder picker from Plex maintenance is now shared (`MediarrPlexCare.pickFolder`).
- API: `/api/admin/arrcare` and `/api/admin/arrcare/{backup,defrag,measure,integrity,settings,backups/<name>}`.

## 2.24.0

### Watch history

- **Every play is recorded**, like Tautulli, in MEDIARR's database (`mediarr.db`, table `watch_history`; database schema 7): who, what (movie, episode, track), when it started and stopped, time watched and paused, progress (85% counts as watched), and **how it was played**: direct play, direct stream or transcode, with the source (resolution, codecs, bitrate) and what it was converted to (codecs, size, hardware). A play that transcoded at any point counts as a transcode. Also the **IP address**, local network or remote, the public IP, bandwidth, and the **device**, app and platform.
- **Sources:** Plex (its live sessions, read every 10 seconds), MEDIARR's player (it now reports whether it's direct, remuxing, converting the sound or transcoding, and keeps reporting while paused) including watch parties, and direct links (whose link, the IP and player that opened it).
- A play picked up again within 10 minutes continues the same entry; plays under 30 seconds aren't kept; plays running during a restart are closed where they were last seen.
- **Menu → Watch history** (admins; phone: 📜): **Watching now**, an **overview** for today, 7, 30, 90 days or all time (plays, time watched, people, share transcoded, plays per day, direct play / direct stream / transcode split, most watched, most active, devices), and the **history** with filters, search (title, person, device, IP), details for each play and delete. **Download as CSV**, **Bring in Plex's history** (Plex's own record of plays, without IPs or stream details), and settings: sources, minimum length, watched threshold, how long to keep history, clear all.
- API: `/api/history` and `/api/history/{stats,users,export.csv,<id>,settings,purge,import-plex}`. `MEDIARR_HISTORY_POLL_MS` sets how often Plex is read.

## 2.23.0

### Converted direct links

- **Choose the format when you share a movie or episode.** The share window has a **Format** menu: the original file, or **MP4 · H.264** (plays everywhere), **MP4 · H.265 (HEVC)**, **MP4 · AV1**, **WebM · VP9**, or **MKV · H.264 with every audio and subtitle track**. Then **Resolution** (original, 4K, 1440p, 1080p, 720p, 480p; never enlarged), **Quality** (high, balanced, small file) and **Audio** (stereo, or surround up to 5.1). Only formats the server's ffmpeg can make are offered, and your last choice is remembered.
- **Plays straight away, seekable when done.** Each video is converted once in the background, starting when you copy or open the link. While it converts, the link already plays; when it's done it's a normal file that seeks and downloads (MP4s have their index at the front). The share window shows progress, time left and the size when ready. If the video already has the right codec and size, only the audio is converted. HDR is turned into normal colours (SDR). Downloads get the new name (`Heat (1995).mp4`).
- **Shows and seasons**: playlists carry the format to every episode; each is converted when first played, and the next episode is converted while one plays.
- **Safe to share**: the format is part of the link and signed with a secret only the server knows, so whoever gets the link can't change it.
- **For admins** (Direct links → For everyone): **Allow converted links**, **space for converted videos** (default 50 GB, least recently used removed first), **delete after** 3–90 days unused (default 2 weeks), and a list of converted videos with **Remove**. `MEDIARR_CONVERT_JOBS` sets how many convert at once (default 1); one someone is waiting for goes first.
- API: `GET /api/video/convert/options`, `POST|GET /api/video/keys/<id>/convert`, admins: `GET /api/video/converted`, `DELETE /api/video/converted/<id>`. Links: `?c=<format>.<signature>`.

## 2.22.2

### Fixed

- **Library Intelligence could show no missing movies, so no movie Repair buttons.** It read Radarr's whole movie list with a 20-second limit, and a slow or unexpected answer looked like "nothing missing", while episodes from Sonarr still showed. Now it waits up to 2 minutes, also reads Radarr and Sonarr when they answer in pages, and if it still can't read one, it says so ("Couldn't read Radarr: …") instead of looking healthy. Automation's **Run repair** reports the same problem instead of "0 missing movies".
- **Two menu entries called "Library health".** The 2.20 scanner for files Plex can't play is now called **Unplayable media** (🎞️ on phones), so **Library health** is again only the page with missing movies and episodes and their **Repair** buttons. Unplayable media links there. **Plex maintenance** is 🧰 on phones, so it no longer shares Automation's 🛠️.

## 2.22.1

### Fixed

- **Plex maintenance: Back up database, Clean old cache files and Run now failed with "Plex answered HTTP 404".** Plex starts its scheduled tasks with a POST request and MEDIARR sent a PUT, which Plex doesn't accept. They now work. If Plex doesn't have a task, or it's turned off in Plex's Settings → Scheduled Tasks, MEDIARR now says that instead of showing an HTTP error.

## 2.22.0

### Plex maintenance

- **Browse for Plex's data folder.** **Browse…** (next to the folder field, and **Change…** under the database path) opens a folder picker: type a path or click through folders, go up, or jump to a Plex folder MEDIARR found. Folders that hold Plex's database are marked **Plex data**, and **Use this folder** is only offered where the database is. Choosing it saves the folder and measures the database straight away. In Docker it browses inside MEDIARR's container, so mounted folders show up under their container path. It lists folder names only, never files, and only for admins.
- **Stop all scans.** Stops every library scan Plex is running and cancels the work scans set off (thumbnails, analysis, intro detection and the like), and reports what stopped and anything Plex wouldn't cancel. Database work such as an optimize is never cancelled. While Plex scans, a banner shows which libraries are scanning and what Plex is working on, with **Stop all scans** right there; it's also a card under **Cleanups and scans**, and it's in History. API: `POST /api/admin/plexcare/stopscans`; folders: `GET /api/admin/plexcare/browse?path=`.

## 2.21.0

### Plex maintenance

- **Database health.** Admins get **Plex maintenance** (desktop menu, after Library health; phone: **🛠️ Plex maintenance**). It shows how fragmented Plex's library database is (how much of it is out of order on disk), how much is empty space, its size and pending writes, with a verdict: in good shape, optimizing soon would help, or optimizing is recommended. **Biggest tables** shows where the size and fragmentation are.
- **How it's measured:** MEDIARR reads Plex's database file read-only (it never writes to it), in the background, using SQLite's own page statistics. It works with Plex's custom search tables and with a read-only mount. It needs Plex's data folder: MEDIARR finds it on the usual installs and Docker mounts (`/plex`, `/config/Library/Application Support/Plex Media Server`, `/var/lib/plexmediaserver/…`, Windows, macOS, Synology, unRAID), or set it on the page or with `MEDIARR_PLEX_DATA`. It also checks that the database belongs to the Plex server MEDIARR is connected to.
- **Optimize database** asks Plex to optimize, follows Plex's progress, measures before and after ("Fragmentation 81% → 0%, size 30 MB → 26 MB") and sends a notification. It asks once, and warns when people are watching. Works without the data folder too (just without the measurements).
- **Check for damage** runs SQLite's integrity check read-only. If the database is damaged, it says so and how to restore Plex's backup, and automatic optimizing is paused.
- **Cleanups:** clean bundles, empty trash (every library), clean old cache files, back up the database, and clear old photo cache (resized images not used in 30 days; needs the data folder writable). Each shows when it last ran and what it did.
- **Performance settings:** Plex's settings that affect speed (preview thumbnails, chapter thumbnails, loudness, intro and credits detection as scheduled tasks; low-priority scans; automatic partial scans; hardware acceleration; transcoder folder and presets; maintenance window; DLNA; verbose logging), each with why it matters and a recommended value where there is one. Change them right there, or **Use recommended** for all at once. Only settings your Plex has are shown, with Plex's own choices.
- **Plex's scheduled tasks** with **Run now**, **Storage** (sizes of Plex's databases, caches, metadata, media and logs), **History**, and **Automatic optimize** (weekly or monthly at night, only when the database is fragmented, optionally only when nobody's watching).
- API (admins): `GET /api/admin/plexcare`; `POST /api/admin/plexcare/measure`, `/integrity`, `/folders`, `/action` (`optimize`, `bundles`, `trash`, `cache`, `backup`, `photocache`), `/butler`, `/prefs`, `/settings`. State is kept in `plex-care.json` in the data folder.

## 2.20.0

### Library health

- **Find dead movies and episodes.** Admins get **Library health** (desktop: menu, next to Resource Monitor; phone: **🩺 Library health**). A check reads every movie and TV library in Plex and lists everything Plex has no video details for (what Plex shows as "Resolution: None" when you open them): files Plex never analysed, empty (0-byte) files, files that went missing and items with no file at all. Each one is checked with Plex again to tell a missing or unreadable file from one that's there.
- **The list** shows the problem, whether the file is there, its path, its library and whether Radarr or Sonarr has it. Filter by movies, episodes, being repaired, needs you or ignored; search by title or path; **Download list** saves it as a CSV file.
- **Repair** one, a selection or all of them. When the file is there, Plex is asked to analyse it again first, which fixes most of them without downloading anything. Otherwise the release the dead file came from is blocklisted in Radarr/Sonarr (so it isn't grabbed again), the dead file is removed there, and they search for a replacement. MEDIARR follows it through downloading and importing, asks Plex to rescan that folder, and marks it fixed once Plex shows video details. Every step is listed under the item.
- Items not in Radarr or Sonarr are marked **Needs you**, with the reason. Searches that find nothing for a day are marked **No release yet**. Unmonitored movies and episodes are monitored again so the replacement is kept, and that's noted in the item's steps.
- **Settings:** check daily or weekly, analyse first (on), blocklist (on) and repair new finds automatically (off). Notifications (Jobs) for new finds and for each repair.
- API (admins): `GET /api/admin/health`, `GET /api/admin/health/export.csv`, `POST /api/admin/health/scan`, `/repair` (`{ids}` or `{all:true}`), `/ignore` (`{ids, ignore}`), `/settings`. State is kept in `media-health.json` in the data folder.

## 2.19.0

### Video playback, rebuilt

- **Exact converted streams for MKV.** With the picture copied and only the sound converted (5.1 → stereo, AC3/DTS → AAC), the stream was cut wherever ffmpeg found a keyframe while the player was told every piece is 6 seconds. Pieces were up to a keyframe interval off after every jump or join, and with keyframes more than 6 seconds apart the positions drifted until playback hung. MEDIARR now reads the keyframes from the MKV index and cuts exactly there; timestamps are identical however a piece was made. Verified piece by piece against the playlist, and in a real player on a local test server: jumps took under 2 seconds and a watch-party guest joined mid-film in under a second.
- **One playback engine** (`public/playback.js`) for desktop and phone replaces two copies of the logic. It tries the original file, a converted stream and live conversion in the order that suits the file; a way that errors or doesn't start is abandoned and the next begins from the same position. Fatal stream errors are retried (network) or recovered (media) before giving up. Before, any fatal stream error ended at "This file can't be played in the browser".
- **Details** under the player shows a copyable report of what was tried and why it failed; **Try again** restarts.
- **Stereo sound when converting** (was "Downmix surround to stereo") no longer forces a conversion. Since 2.17.1 it sent every 5.1 file through a converted stream, even ones the browser plays directly. Directly playable files are direct again; the option applies whenever sound is converted anyway.
- **No waiting on files without a length.** 2.18.1 measured such files before answering, which could hold playback for up to 45 seconds. Now the player is told at once and plays another way; local files are measured in the background for next time. The MKV header is one more place the length is read from.
- Watch parties: shared streams work with exact streams, including a guest who is elsewhere in the film. The streams' pieces being exact also removes a cause of players chasing each other.
- The playback probe lists each audio track's channels (`audioTracks`); `/api/webdav/hls/start` reports `exact`.
- Not changed: files without an MKV index (MP4, MKVs without cues) with copied picture are streamed as before, in pieces of about 6 seconds.

## 2.18.1

### Fixes

- **"Couldn't start playback: Could not read media duration".** Some files (often MKVs) don't record their length, and converted playback (5.1 downmix, HEVC, lower quality) needs it. MEDIARR now looks for the length in the streams and MKV's per-stream DURATION tags, then in the file's size and bitrate, and as a last resort measures it by reading through the file once without decoding (a few seconds for a local episode; remembered afterwards). Such files now stream with seeking as usual.
- If the length still can't be found (a slow remote file), the player no longer stops with an error. It plays the original file when the browser can play it and nobody chose converting, otherwise it converts live (without seeking) and says so. A file that can't be read at all is tried as the original file, with the reason shown.
- Probing a file on a WebDAV or debrid server now waits up to 25 seconds (was 12), for files that aren't cached on the server yet.
- The player's information (length for seek previews and chapter marks) uses the same length fallbacks.

## 2.18.0

### Smoother Watch Together

- **The party waits for whoever is loading.** When someone's video stalls (or is still loading after a jump), everyone pauses at the same moment with a "Waiting for Sam…" notice and resumes together when they're ready. A connection stuck for 20 seconds no longer holds everyone: the party carries on, doesn't wait for that person again for two minutes, and tells them a lower quality may help.
- **No more chasing.** Small drift is corrected by playing up to 10% faster or slower until back in step; only players more than 6 seconds off jump. Before, anyone 2.5 seconds behind jumped ahead, which made them load again and fall further behind.
- **No more echoes.** A player following the room (a jump, a pause for someone loading) no longer sends that back to everyone as if its viewer had pressed something, and the player's own tiny seeks (skipping a gap, recovering from a stall) are no longer broadcast as jumps. Both could make the whole party reload repeatedly.
- **One stream for the whole party.** Party members watching a converted video (5.1 sound, HEVC, a lower quality) with the same options share one HLS session: one ffmpeg and one read of the file. A party started while the host is already watching a converted stream shares that one. When a member is elsewhere in the film (a guest's player loading the opening before it jumps to the party), MEDIARR makes those segments on the side instead of moving the shared conversion away from everyone else. The Transcode Dashboard shows "… + N in a watch party".
- **Joining mid-film starts there.** Converted streams can start at a position (`/api/webdav/hls/start?start=`), so a guest's stream starts at the party's position instead of converting from the beginning.

## 2.17.1

- The video player's **Downmix surround to stereo** (renamed from "Downmix to stereo") is now **on by default**, on the desktop and phone sites.
- It only applies to audio with more than two channels. A 5.1 or 7.1 track is converted to stereo while H.264 video is copied as it is; stereo and mono files keep direct play and seeking instead of being transcoded. Before, ticking the box transcoded every video.
- Unticking it is remembered in that browser. The playback probe now reports the audio's channel count (`audioChannels`).

## 2.17.0

### Media cards in notifications

- Notifications about movies, shows and music now show the **cover art**, the **plot**, **rating** (IMDb, Rotten Tomatoes or TMDB), **runtime**, **genres**, release or air date, network or studio, the downloaded file's **quality and size**, and **links** to IMDb, TMDB, Trakt, TVDB, Letterboxd or MusicBrainz. The title links to the first one.
- TV downloads name the episode with its own plot, air date and (with a TMDB key) still; several episodes at once are listed in order. Music shows the album cover and links to MusicBrainz.
- Each service gets its own format: Discord embeds, Slack blocks, a Telegram photo with caption, ntfy and Gotify markdown with the picture, Pushover with the picture attached, Pushbullet link pushes, and a `media` object in generic webhooks.
- Settings → Notifications: turn media cards off, choose the poster, a large picture (episode still or backdrop) or no artwork, and pick the links. **Test** also sends an example card made from your library.
- Details come from Radarr, Sonarr and Lidarr, with TMDB filling gaps when a key is set. Artwork only on your own network is skipped; a service that rejects a card gets the plain notification.

### Fixes

- **RSS adds** in the notification settings now controls RSS adds (they were sent as **New adds**); a new **Downloads** switch controls download notifications.
- ntfy notifications with emoji or non-English titles (every "⬇ …" download, for example) never arrived and only showed up in the error log; titles are now encoded so ntfy shows them.

## 2.16.0

### Direct movie and TV links

- Movies and TV shows get **direct links**, like the music player: a link that plays a movie or an episode in VLC, Infuse, Kodi, MPV, a browser or a smart TV without signing in. A season, a show or any folder is an M3U playlist with every video in order; samples and extras folders are left out.
- **Link keys can be scoped**: a key can open just one file or one folder (a movie, a season, a whole show), so it's safe to share with a friend, or everything you can browse, for your own devices. The share window offers a key just for what you're sharing, warns when a key opens more, and reuses a show's key for its episodes.
- Get a link from the 🔗 button next to every video in **Downloads**, **🔗 Folder link** for the current folder, **🔗 Direct link** on movie and show pages (whole show, season or episode), or **Settings → Direct link to this video** in the player. **Menu → Direct links** lists your keys: change their expiry, copy their link or revoke them.
- Options: the original file (seekable), **Convert while playing** for players that can't open the original, or **Download instead of play**.
- Each key has its own expiry (1 hour to 1 year, or never if allowed) and counts its uses. Admins choose whether links are allowed, whether everyone or only admins can make them, the longest a key can work and the default; lowering the limit shortens existing keys. Admins see and can revoke everyone's keys. Deleting a user removes their keys.
- Links stream from the local folder or WebDAV server with seeking (byte ranges), HEAD and CORS. Only videos and subtitle files can be opened; hidden files and anything outside the download folder are refused. Playing a link doesn't use anyone's daily download limit.
- New: `GET/POST /api/video/keys`, `POST/DELETE /api/video/keys/{id}`, public `/video/d/<key>/f/<path>` and `/video/d/<key>/folder/<path>/playlist.m3u8`, config `videoLinks {enabled, users, maxDays, defaultDays}`. Database schema 6 adds the `video_keys` table.

## 2.15.1

### Faster music scans

- The music scan is much faster, above all for music on a NAS, network share or spinning disk, where every file operation is a round trip. With 6,000 songs and network-share-like delays, a first scan went from about a minute to under 5 seconds, and a check for new music from about 4 seconds to under one. On a local SSD a first scan is about 2.5 times faster.
- Tags are now read with read-ahead: the start of each file is fetched in one go and the rest in 64 KiB blocks, so most songs need one or two disk reads instead of 7 to 40 small ones (M4A files were the worst). The file size from the scan is reused instead of being looked up again.
- 12 songs are read at once instead of 4 (set `MEDIARR_MUSIC_SCAN_THREADS` to change it), files are checked 32 at a time, and folders are listed 8 at a time instead of one by one. Ordinary folders no longer need an extra path lookup; only symbolic links do.
- What a scan finds is unchanged: the same tracks, tags, folder artwork and folder status, with the same handling of symbolic links and loops.

## 2.15.0

### Resource Monitor

- New **Resource Monitor** in the menu under Monitoring (phone: 📊 Resource Monitor), for admins.
- **Overview**: CPU (total, every core, load, model and temperature where available), memory (in use, cache, available, swap, and the container's memory limit if it has one), disk read/write and network download/upload, each with a six-minute chart; storage for every disk (used, free, total, read/write speed; bind mounts of one disk grouped; network shares labelled); and the busiest processes.
- **Processes**: every process with PID, user, CPU (as a share of the whole computer), memory, threads, running time and state. Search, sort by any column, click for the full command line. Kernel tasks hidden by default. MEDIARR and its ffmpeg transcodes are labelled.
- **Docker**: CPU, memory (without file cache), memory limit, network and process count for every container, when the Docker socket is mounted.
- Readings are taken every 2 seconds only while the page is open (`GET /api/admin/monitor`, admins only) and stop a minute after it closes. Linux reads /proc and /sys; macOS uses `ps`/`df`, Windows `tasklist`.
- The Compose files have a commented `pid: host` line: uncomment it to list every process on the computer from inside Docker.

## 2.14.0

### A new video player

- MEDIARR now draws its own player controls on the desktop and phone pages: a seek bar with chapter marks, play/pause, previous and next episode, volume, speed, picture-in-picture and full screen, with keyboard shortcuts and double-tap to jump on phones. The playback engine (direct play, HLS, transcoding, resume, casting) is unchanged; its audio, quality and casting options moved into a drawer under the video. The player window is wider and shows a readable title (the episode title with "S1 · E2 · Show Name") instead of the file name.
- **Up Next**: at the credits chapter, or in an episode's last seconds, a card offers the next episode and plays it after a countdown. The next episode is the next video in the folder (natural order), then the first of the next Season folder. Autoplay can be turned off per browser.
- **Skip intro / Skip recap** when the video has chapters named for them, with an option to skip without asking. Those parts and the credits are marked on the seek bar.
- **Picture previews** while moving along the seek bar, with chapter name and time. Frames are made with ffmpeg on demand, cached in `cache/thumbs` in the data folder and removed a month after a video was last opened. Admins can turn them off.
- **Subtitles panel**: tracks in the video, subtitle files next to it (`.srt`, `.vtt`, `.ass`, `.ssa`), your own uploaded file, and **online search through OpenSubtitles** (admin adds a free API key in the player's settings). Timing can be shifted in quarter-second steps and the size changed; the language you chose carries over to the next episode. Added subtitles are kept in `subtitles/` in the data folder; media folders are never written to.
- **Watch Together**: start a watch party from the player and share the link or six-letter code. Play, pause, jumps and next episode stay in step for everyone, with a list of who's watching, chat and reactions. Invite links also work on phones.
- Esc closes an open player panel, then the player itself.

## 2.13.0

### Continue listening on another device

- What you're playing now follows you between devices. Open the Music player on another device and a card shows the song with **Play here** (while the first device is still playing) or **Continue** (after you paused it). This device then takes over the same Up Next list, song, position, shuffle and repeat, and the first device pauses and offers **Play here** to hand it back. Pressing play with nothing queued continues too; **×** hides the card until something new is played.
- Updates arrive straight away over a small per-account live connection (`/api/music/sync/stream`), and again whenever you return to the player. Positions are reported on play, pause, seek, song change and about every 10 seconds while playing, and when a tab closes.
- A device that only opens the player never overwrites what you played elsewhere, and a paused device can't push aside one that's playing.
- **Music settings → Your devices**: turn **Continue listening on other devices** on or off (on by default, per account; off forgets what was shared) and name this device. Only your own account sees it. The last state is kept in `mediarr.db` across restarts and removed when the account is deleted.

## 2.12.0

### Lyrics in the Music player

- New **Lyrics** button in the player bar and Now Playing (shortcut **L**). Timed lyrics highlight the line being sung, scroll along, and jump to a line when you click it; plain lyrics are shown as text. On wide screens Now Playing shows the cover and lyrics side by side; on phones the lyrics replace the cover. Now Playing remembers whether lyrics were showing.
- Lyrics stored with your music come first: `.lrc` and `.txt` files with the same name next to a song (UTF-8, UTF-16 or Windows code pages; `[offset:]`, several times per line and word timings understood), and lyrics embedded in the file (ID3 USLT/SYLT/TXXX, Vorbis/FLAC LYRICS, UNSYNCEDLYRICS and SYNCEDLYRICS, MP4 ©lyr, APE LYRICS, and others through ffprobe).
- Songs without timed lyrics of their own are looked up on **LRCLIB** (lrclib.net, free and open) the first time someone opens them: exact match first, then a search that ignores "(Remastered …)", "feat." and similar and checks artist and length. Only title, artist, album and length are sent; answers are cached in `mediarr.db` (schema 5), "busy" answers are waited out, and lyrics already found are kept when LRCLIB can't be reached.
- Admins can search LRCLIB and pick different lyrics, type or paste their own (with **Insert time** to time each line while the song plays), make lyrics appear ½ second earlier or later, go back to automatic lyrics, look up again, or hide lyrics for a song. Changes apply for everyone; music files are never changed.
- **Music settings → Lyrics** (admins): turn lyrics on or off, turn LRCLIB lookups on or off, and **Forget online lyrics** (keeps admins' picks, edits, timing fixes and hidden songs).

## 2.11.0

### Appearance settings for every user

- New **Appearance** settings, saved per user and applied on every device: in **Profile** (desktop), **🎨 Appearance & profile** (phone, renamed from My profile) and the music player's **Music settings**.
- **Theme**: MEDIARR's original look or one of 35 themes (Abyss, Acid, Aqua, Autumn, Black, Bumblebee, Business, Caramellatte, Cmyk, Coffee, Corporate, Cupcake, Cyberpunk, Dark, Dim, Dracula, Emerald, Fantasy, Forest, Garden, Halloween, Lemonade, Light, Lofi, Luxury, Night, Nord, Pastel, Retro, Silk, Sunset, Synthwave, Valentine, Winter, Wireframe), shown as a gallery with each theme's colours. Every theme keeps text, accents and muted text readable.
- **Font**: Default, System UI, Serif, Monospace, Classic Sans. **Font size**: Small, Medium, Large, Extra Large (the whole interface scales).
- **Grid hover delay** (Instant to Extra Long) for posters and album covers lifting and showing their play button, and **Grid cover size** (Smallest to Largest) for the desktop, phone and music player grids, with rows kept full.
- Themes apply to the dashboard, the phone app, the music player and the Hub; the Hub now also follows MEDIARR's light mode.
- On a named theme, the header's light/dark button switches back to MEDIARR's own look. Custom colours still recolour the MEDIARR theme.
- Pages open in the right look straight away (the choice is remembered by the browser too), and `appearance.js` is versioned like MEDIARR's other scripts.

## 2.10.0

### Direct music links

- New: **link keys** for playing music outside MEDIARR without signing in (VLC, browsers, Kodi, foobar2000, smart speakers, other apps). A key only plays music and has its own expiry (1 hour, 1 day, 7 days, 30 days, 90 days, 1 year, or never if allowed) that its owner can change at any time (also after it has expired, which brings its links back) or revoke. Each key shows its uses and last use.
- **Copy direct link…** on songs, **Copy album link (M3U)…** on albums and **Copy playlist link (M3U)…** on playlists, with **Original files** or **MP3**. Song links support seeking and cross-site playback (CORS); album and playlist links are M3U playlists of song links with titles and lengths.
- Admins: allow or turn off direct links for everyone (off stops all links; on restores them), the longest a key can work (1 day to 1 year, or no limit) and the default for new keys. Lowering the limit shortens existing keys. Admins see and revoke everyone's keys without seeing the keys. Deleting a user removes their keys; keys are forgotten 30 days after expiring.
- A key can't open someone else's playlists and can't be used for anything else in MEDIARR.

### Downloads: folders that looked empty

- Fixed: a movie folder showed "No sub-folders or videos in this folder" when its video was a link (symlink) to a folder MEDIARR can't see, which is common with debrid, Zurg and rclone mounts that aren't mounted into the MEDIARR container. Such videos are now listed as **unavailable** with the reason; admins also see where the link points and that the folder needs mounting. Files MEDIARR isn't allowed to read and unfinished downloads (.part, …) are listed with the reason too.
- Fixed: with a WebDAV source, folders whose names contain brackets, such as "28 Years Later (2025)", could look empty when the server redirected them to its own spelling of the address. MEDIARR now spells such addresses the way WebDAV servers do (%28, %29), follows redirects on the same server when listing and playing, and decodes &amp; and other XML entities in names.
- A WebDAV answer that isn't a readable folder listing now shows an error instead of an empty folder.
- Downloads mention how many other files (subtitles, .nfo, artwork) a folder has that aren't videos.

## 2.9.0

### Plex-style matching for the Music player

- New **Fix match…** for albums and artists (admins): search MusicBrainz and Deezer with editable title and artist, see each candidate's cover, artist, year, release type, track count, source and match score, and pick the right one. For albums with their own picture, **Use the matched album's cover** replaces it. Hand-picked matches are never replaced automatically.
- New **Refresh metadata** (re-reads the current match; for hand-picked ones, the album you picked) and **Unmatch** / **Match automatically again** in album and artist menus, including the right-click menu on album covers.
- New **Album matches** page for admins (sidebar and Music settings → **Review matches**): every album as Matched (with score; under 90% flagged), Fixed by hand, No match, Unmatched or Not looked up yet, with filters, counts and **Fix match…** on each row. Albums needing attention are listed first.
- Candidate covers in Fix match load through MEDIARR, which only fetches from the Cover Art Archive, archive.org and Deezer's image servers, so the browser never contacts these services.

### Better automatic matching

- "ACDC" matches "AC/DC" (and similar spellings): artist and title comparisons also ignore spaces and punctuation.
- Folder leftovers in album names are ignored when matching: a trailing "CD" or "Disc 2", "[FLAC]", "(320kbps)", "{WEB}" and a leading "1976 - ".
- When searching MusicBrainz with the artist finds nothing, MEDIARR searches by album title alone and checks the artist itself; Deezer gets a title-only search as well.
- Each match records a score, shown on the Album matches page.

### Fixed

- "Last problem: MusicBrainz is busy (rate limited)": when MusicBrainz asks MEDIARR to slow down, MEDIARR now waits as long as asked (or backs off), temporarily spaces its requests further apart and tries again, instead of giving up on that album until the next day. Albums that are still refused are put back in line after a minute.
- Requests to each service are now queued strictly one after another, so a Fix match search and background lookups together still stay within MusicBrainz's one request a second.
- Music settings only shows a red problem when it's still happening: "can't reach the music services" for connection failures (with the internet hint), and a calm note when MusicBrainz is just busy.

## 2.8.0

### Online album info for the Music player

- New: the Music player looks up details your music files are missing. **MusicBrainz** provides the album match, release year, release type and genres; the **Cover Art Archive** provides front covers up to 1200 px; **Deezer** provides covers and details for albums MusicBrainz doesn't have, and artist photos. No account or API key is needed.
- Fills gaps only: folder and embedded cover art, tag years and tag genres are kept. Admins can turn on **Prefer online cover art** to use the online cover anyway.
- Matching ignores edition suffixes such as "(Deluxe Edition)" or "[2011 Remaster]", matches compilations as Various Artists, and doesn't use an album with the same title by a different artist. Deezer's blank "no photo" picture is ignored.
- Runs in the background after each scan at about one MusicBrainz request a second, as MusicBrainz asks, with a User-Agent that identifies MEDIARR. Albums with no match are retried after a month; if a service can't be reached, MEDIARR retries the next day and keeps anything it already found. Rescans don't look anything up again.
- Pictures are downloaded once into `cache/music-meta/` and served by MEDIARR, so browsers never contact these services. Only artist and album names are sent. Music files are never changed.
- Album and artist pages credit where the cover, details and photo came from, with links to MusicBrainz and Deezer, and show EPs, singles and live albums as such.
- Admins get an **Online album info** card in the player's Music settings: on/off (on by default; off also hides what was found), MusicBrainz + Cover Art Archive, Deezer, Prefer online cover art, progress and match counts, **Look up unmatched albums now** and **Forget online info**. Album and artist **⋯** menus add **Look up online again** and **Don't use online info** for admins.
- Online genres appear under Genres, and online years in album sorting and on album pages.

## 2.7.0

### Music player

- New **Music player** at `/music`, separate from the video player: its own page, audio player, queue and settings. Open it from **Music player** in the desktop menu (it opens in its own tab so music keeps playing) or **🎧 Music player** in the phone menu.
- **Music folders:** admins add any number of folders under **Settings → Music player folders** (desktop and phone) or in the player's **Music settings**, which also has a server folder browser. Every folder inside them is scanned at any depth; hidden and NAS system folders are skipped and symbolic-link loops are ignored.
- **Formats:** MP3, FLAC (including 24-bit / 96 kHz and above), OGG Vorbis, Opus, M4A/AAC, ALAC, WAV, AIFF, WMA, APE, WavPack, Musepack, DSD and more. Files the browser can't play are converted on the fly with ffmpeg (128–320 kbps, seeking supported).
- **Albums kept together:** each folder of songs is one album, Disc 1 / CD2 sub-folders join their album, an album split over a folder and its sub-folders is one album, and folders that mix many albums are sorted by their tags. Each person can switch this off for classic tag grouping, or make every folder its own album.
- **Library:** Listen Now, Recently Added, Artists, Albums, Songs (sortable, filterable), Genres, search, cover art from folder images or embedded pictures, Hi-Res and Lossless badges, and disc headings on multi-disc albums.
- **Playback:** Up Next queue with Play Next / Add to Up Next and drag to reorder, shuffle (optionally whole albums at a time), repeat all / one, keep playing the album, per-person playlists, play counts, smart playlists (Recently Played, Top 100 Most Played, Recently Added Songs), keyboard shortcuts, lock-screen and headphone controls, and the queue remembered on each device.
- **Scanning:** incremental rescans that only re-read new or changed files (about 6,000 songs in under 5 seconds), on a schedule (every 12 hours by default), shortly after Lidarr imports music, and at startup. Songs from a disconnected share are kept until it is back. Unreadable files are listed for admins.
- Every signed-in person can listen. Only admins see folder paths, browse server folders or start scans. Audio and cover art are addressed by IDs from the scanned library, never by file path.
- Playlists and play counts are stored in `mediarr.db` and included in configuration backups (`music.json`).
- The Compose files include a commented-out music mount (`/path/to/your/music:/music:ro`).
- The Lidarr library item in the desktop menu is now called **Artists**, so it isn't confused with the Music player.

### Updates reach every browser

- MEDIARR now adds its version to its own script addresses (`/v200.js?v=2.7.0`). After an update, browsers, proxies and CDNs that kept an old copy have to load the new one. A stale copy of the hub script is what makes notification rows run off the right edge of an iPhone with oversized text, which was fixed in 2.3.1.
- The service worker no longer handles music streams and cover art, so audio seeking works reliably in Safari.

## 2.6.2

### Sign-in page

- Fixed: a few seconds after the sign-in page opened, it showed "Your session expired — please sign in again" to people who had never signed in. On a brand-new install it also switched **Create admin account** to **Sign in**, so the first admin couldn't be created from the desktop page. A 401 now only counts as an expired session if someone was signed in.
- The signed-out page no longer polls the server: Download Activity, the setup wizard and the Path Mapping Manager wait until someone signs in. Before, the wizard checked once a second for 3 minutes, filling Chrome's console with 401 errors. The page now makes one account check and one setup check.
- Fixed: the Path Mapping Manager could stay hidden for an admin who signed in on the same page, because the "not an admin" answer from before sign-in was remembered.
- The Tron background (the default) draws everything that doesn't move once and reuses it, and uses soft strokes instead of blur filters for its glows. Rendering a frame went from about 95 ms to 4 ms in a browser without hardware graphics: smooth instead of about 10 frames a second. Its random flicker and full-screen darkening flashes are gone.
- The Rain background's lightning is one smooth flash instead of a rapid strobe.
- The sign-in card no longer blurs the animated background behind it, which made Chrome re-blur it every frame and can cause flicker or black boxes on some graphics drivers.
- With **Reduce motion** turned on in the operating system, the sign-in background is a still picture.
- Headings and text fall back to system fonts when Google Fonts can't load, instead of Times New Roman.
- hls.js (only needed for video) no longer holds up the page while it downloads. If it can't be downloaded, the page gets an empty placeholder instead of a 502 error, and MEDIARR waits 10 minutes before retrying.

## 2.6.1

### System Update: Docker detection

- MEDIARR no longer reports a Docker install as "Node / non-Docker". Whether it runs in Docker is now decided from inside the container: the official image says so (`MEDIARR_RUNTIME=docker`), backed up by `/.dockerenv`, Podman's `/run/.containerenv`, and cgroup and mount information. It used to depend on the Docker socket being mounted, the container's hostname matching its ID, and the Docker API answering within a few seconds, so it was wrong with a custom `hostname:`, host networking, no socket, or a busy Docker daemon.
- Finding MEDIARR's own container for one-click updates now uses its container ID from mount information. That works with custom hostnames and custom Docker data folders. It falls back to the new `MEDIARR_CONTAINER_NAME` (set to `mediarr` in the included Compose files), then the hostname, and with host networking to the single running MEDIARR of the same version. Every candidate is verified, so a wrong name can't point the updater at another container. A brief Docker API error is retried, and once found the container is remembered until MEDIARR restarts.
- When one-click update isn't possible, System Update now explains why under **Runtime**: no Docker socket, no permission to use it, Docker not answering, or the container not identified. It also shows the manual `docker compose pull && docker compose up -d` command. The reason now appears even when the GitHub release check fails.
- Docker Controls recognises MEDIARR's own container the same way, so it isn't offered a container update that would replace MEDIARR from underneath itself.
- System info reports the same runtime.
- Releases now run a real-Docker check: the image must report Docker with a custom hostname, both with and without the Docker socket, and find its own container when the socket is mounted.

## 2.6.0

### Spotify

- People can link their own Spotify account from the new **My Spotify** menu item (desktop page and installed app). It shows their top artists, followed artists and saved albums, each marked **In library** or **Wanted** when Lidarr already has it.
- **Request artist** and **Request album** send them to Lidarr through the same path as music search, so daily limits, **Can add: Music**, request history and notifications apply. Album names with edition suffixes such as “(Deluxe Edition)” still match.
- Artists already in the library link to their MEDIARR artist page. **Hide what's in the library** narrows the list to what's missing.
- Settings has a Spotify section for the admin's Spotify app: Client ID, Client secret (kept on the server), redirect URI with a suggested value, a **Test** button and step-by-step setup notes. Redirect URIs Spotify would refuse (plain http on a network address, `localhost`) are caught before saving.
- Works without https: when Spotify returns to `http://127.0.0.1`, people paste that page's address into My Spotify to finish, and an open My Spotify window also notices a link finished elsewhere.
- Spotify tokens stay on the server and refresh automatically. If someone removes MEDIARR's access in Spotify, My Spotify asks them to link again. A Spotify account not yet added under the app's User Management gets a plain explanation.
- New endpoints: `GET /api/spotify/status`, `POST /api/spotify/link`, `GET /api/spotify/callback`, `POST /api/spotify/complete`, `GET /api/spotify/library`, `POST /api/spotify/request`, `POST /api/spotify/unlink`.

### Fixes

- Installed app on phones: since 2.4 added the Music search mode, the mode bar made the whole page wider than the screen, which pushed windows (My Plex, Details and others) past the right edge. The bar now scrolls sideways.
- Settings: if saving fails, the reason is shown instead of the window closing as if it had saved.

## 2.5.0

### What each user can add

- User management has **Can add** checkboxes for **Movies**, **TV** and **Music** on every regular user, on desktop and mobile. The Add-a-user form has them too, all ticked by default.
- Unticking one stops that person adding that kind of media. They can still search, browse and play it.
- Add buttons they can't use read **Adding off**. Title pages and Lidarr artist pages say adding isn't enabled for their account instead of showing Add or Request. The hub's Universal Search does the same.
- **Auto add all** leaves out kinds the person can't add, and a queue that is already running skips them if an admin changes the setting mid-way.
- The server enforces the setting on every add path: `/api/add`, music requests, the Radarr/Sonarr/Lidarr proxy, the auto-add queue and personal API keys. A refused add returns HTTP 403 with a plain explanation.
- Changes apply immediately, without signing out.
- `/api/me`, `/api/admin/users`, the home page data and `/api/v1/ping` now include `canAdd: { movies, tv, music }`. Admins can set it with `canAdd` on `POST`/`PATCH /api/admin/users`.
- Existing accounts keep every permission after updating. Admins can always add everything.

### Fixes

- User management on desktop: the columns now line up from row to row.

## 2.4.0

### Lidarr (music)

- Connect Lidarr in Settings or in the new Lidarr step of the setup wizard: URL, API key, quality profile, metadata profile, root folder, and which albums to monitor when an artist is added. **Test & load options** pre-selects the root folder's default profiles.
- New **🎵 Music** search mode on the desktop page and installed app, shown once Lidarr is connected. Results are grouped into Artists and Albums and marked when they're already in Lidarr. The address bar follows music searches (`?mode=music&q=…`).
- Add an artist from a search card or artist page. Lidarr searches for missing albums right away.
- Request a single album: for an artist already in Lidarr, MEDIARR monitors that album and searches for it; for a new artist, it adds the artist with only that album monitored.
- Artist pages list albums with release year and tracks on disk. Admins can switch monitoring per album and search for one album or all monitored albums. Links to an artist page (`?title=artist:<MusicBrainz id>`) can be shared.
- Admin menu: **Music** opens the Lidarr library, with tracks on disk per artist.
- Calendar shows upcoming album releases, with a **Music** filter.
- Download Activity has a Lidarr tab, and Health monitors Lidarr.
- New webhook endpoint `/api/webhooks/lidarr?token=…`, listed in the wizard and Live Dashboard. Imports refresh the music library immediately and send notifications such as "Radiohead — Kid A".
- Music requests count toward daily limits and appear in request history, home pages, the admin activity log and notifications.
- Regular users can read Lidarr's catalogue and calendar through MEDIARR but can't change Lidarr settings or send commands. The Lidarr API key never reaches the browser.

### Fixes

- Setup wizard: going Back and then Next no longer clears an API key typed earlier (Radarr, Sonarr, Lidarr and TMDB).
- Settings: the API key hint names the app with a capital letter ("in Radarr").

### Not yet included

- Music on the separate mobile page, manual album release selection, and music playback.

## 2.3.1

### Hub on phones

- Fixed hub lists (Notifications, Requests, Pipeline, Library and others) growing wider than the screen on phones. Long titles pushed every row past the right edge, cutting off text.
- Fixed iPhone Safari enlarging text in those over-wide rows, which made notification titles and messages roughly twice their normal size. Desktop, mobile and the hub now turn off Safari's automatic text enlargement.
- Long titles now wrap onto a second line on narrow screens instead of being cut off, and the hub's tabs stay on one line and scroll sideways.
- The hub background is now solid, so the page behind no longer shows through.

## 2.3.0

### Navigation

- The MEDIARR logo on desktop and mobile returns to the home page: it clears the search, switches back to Title mode and the All filter, closes the menu and hub, and scrolls to the top. Ctrl/Cmd/middle-click opens home in a new tab. Added a **Home** item at the top of the desktop menu.
- **Escape** closes the topmost window on desktop (Library, Settings, Calendar, Details, the hub and every other window) by pressing its own ✕, so cleanup such as stopping the player still runs.
- The browser and phone **Back** button now closes windows one at a time and steps back through searches instead of leaving MEDIARR. Forward works too.
- The address bar follows the current search (`?q=…`, `?mode=person&q=…`) and the open title (`?title=movie:tt…`, `?title=series:tmdb:…`). Opening such a link (after signing in, if needed) restores the search or opens the title.

### One place for the hub

- Removed the floating "MEDIARR 2.0" button, which covered content on phones.
- Desktop menu: new **Insights** section with Overview, Requests, Notifications, Library health, Storage & quality and Automation (admins only).
- Mobile menu: the same entries under **Insights**.
- A notification bell in the desktop and mobile headers opens the Notifications inbox and shows the unread count; the menu's Notifications item shows it too.
- The hub is now titled "MEDIARR Hub".
- Fixed: the mobile page never showed the unread-notification count (the hub didn't recognise the mobile page's signed-in user).

### Search

- When the search service (Cinemeta) can't be reached, desktop and mobile now say "Search is unavailable" and offer **Try again**, instead of "No results". A partial outage (only movies or only TV) still shows the results that did load.
- Other search failures (person, year, studio, genre) also offer **Try again**.

### Accessibility and touch

- Desktop menu items are real keyboard controls (Tab, Enter, Space) with a visible focus ring.
- The closed menu is no longer reachable with Tab.
- When a window opens, keyboard focus moves into it and Tab stays inside; when it closes, focus returns to where it was.
- On touch screens, buttons, menu items, close buttons and the logo are at least 44px tall on desktop (including the installed app on phones) and mobile.

### Polish

- The theme switch in the menu has a label ("Light mode" / "Dark mode") instead of a bare icon.
- "Now streaming" replaces the odd "– streaming" item; its count is hidden until Plex is configured.
- Menu icons are consistent outline icons.
- Header tagline changed from "Cinemeta · Radarr · Sonarr" to "Requests · Library · Playback".
- Removed the permanent "Powered by Stremio Cinemeta…" line under the search bar; the other search modes still show their instructions.

## 2.2.0

### Built-in database for history and per-user state

- Added `mediarr.db`, a single SQLite file in the data directory, using Node's built-in `node:sqlite` module (still no `npm install`).
- Moved into the database: the activity/audit log (`adds.json`), watch progress (`watch-progress.json`), the Notification Center and 2.0 automation settings (`v2-state.json`), the admin error log (`errors.json`), service-health history (`health.json`) and the Plex stream-block log (`blocked.json`).
- Settings and accounts stay as editable JSON: `config.json`, `users.json`, `favorites.json`, `rss.json`, `autoadd.json`.

### Automatic migration on first launch

- MEDIARR 2.2 reads the six old files, saves them in a backup named `mediarr-config-<date>-pre-sqlite-migration.json`, imports them in one transaction, checks that every record is present, and then deletes them.
- If the backup can't be written or any record fails verification, the old files are kept and the migration retries on the next start. Re-running it never creates duplicates.
- A file that isn't valid JSON is left untouched and reported in the admin error log; the rest are still migrated.
- Admins get a Notification Center message when the migration completes.
- The migration backup is excluded from automatic backup pruning, so it stays until an admin deletes it.

### Stay signed in

- Login sessions are stored in the database, so restarts and one-click updates no longer sign everyone out.
- Only a SHA-256 hash of each session token is stored; a copy of the database can't be used to sign in.
- Signing out, account deletion and backup restores still end sessions as before.

### Longer history and safer writes

- The activity log keeps up to 50,000 entries (previously 3,000). The admin Activity page searches the full history; home pages and request lists use the most recent entries.
- Error log: last 2,000 distinct errors (was 300). Plex block log: 5,000 (was 500). Notification Center: 2,000 (was 500). Watch progress: 1,000 titles per user (was 250).
- Writes now change one record at a time in a crash-safe database instead of rewriting whole JSON files.
- Daily add limits are counted with an indexed database query.
- The database is closed cleanly on shutdown.

### Backups

- Backups keep the same format: database contents are written under their old names (`adds.json`, `watch-progress.json`, `v2-state.json`, `blocked.json`). Backups from 2.1 and earlier restore into 2.2, and a 2.2 backup restores into older versions.
- Restoring the pre-migration backup also merges back error and health history.
- Restoring now also resets the Notification Center and automation state correctly (in 2.0/2.1 an in-memory copy could survive a restore).

### Requirements and release pipeline

- **Source installs now require Node.js 22.13 or newer.** MEDIARR exits with a clear message on older versions. Docker images already include a suitable Node.js.
- The release workflow now smoke-tests the Docker image before publishing: it must start, migrate a pre-2.2 data folder, keep the backup, remove the old files, and pass its health check.

### Upgrade notes

- Nothing to do by hand; back up your data folder first if you like.
- If you roll back to 2.1 after the migration, 2.1 won't see the history that moved into `mediarr.db`. Restore the `pre-sqlite-migration` backup from the admin Backups page in 2.1 to get it back.

## 2.1.0

### Security

- **Regular users could read stored service credentials.** The connection-test endpoint fell back to the saved Radarr/Sonarr/Plex/TMDB/SABnzbd/WebDAV credentials while letting the caller choose the URL, so any signed-in user could have the key sent to a server they control. Connection tests are now admin-only.
- Radarr/Sonarr commands (`/api/command`), item edits (`/api/update`), season/episode monitoring and the missing-episode search were hidden in the UI but not enforced on the server. They are now admin-only server-side.
- The Radarr/Sonarr passthrough now limits regular users to the read-only endpoints the interface uses. Host configuration (which contains the Arr API key), download clients, indexers, backups and logs are admin-only.
- The raw Plex passthrough, which uses the server owner's Plex token, is now admin-only. The Plex artwork proxy only fetches artwork paths and only returns image responses.
- `X-Forwarded-For` is only trusted from loopback/private-network peers by default (configurable with `TRUST_PROXY`), so internet clients cannot spoof their address to bypass registration and CAPTCHA rate limits.
- Unknown-username logins now take the same time as wrong-password logins.
- Saved maintenance commands, notification targets and the Docker allow-list are no longer included in the configuration returned to non-admin users.

**Upgrade recommendation:** if you have non-admin users, consider rotating your Radarr, Sonarr, Plex, SABnzbd and WebDAV credentials after upgrading.

### Performance

- The 2.0 hub and Universal Search use a shared 90-second library list that is cleared immediately on adds, edits and Radarr/Sonarr webhooks. Search no longer downloads the entire Radarr and Sonarr library on every keystroke.
- Sonarr's missing-episode scan is cached for 5 minutes and cleared on any Sonarr change.
- API JSON, proxied Radarr/Sonarr/TMDB responses, HTML, JavaScript and CSS are compressed with Brotli or gzip when the browser supports it.
- App files are served with ETags and `Cache-Control: no-cache` instead of `no-store`: browsers revalidate on every load (so releases still appear immediately) but receive a `304` when nothing changed.
- Download Activity and SABnzbd views share upstream results for 2.5 seconds, so multiple open dashboards no longer multiply SABnzbd/Radarr/Sonarr traffic.
- A single cached ffprobe (6 hours, re-probed if a local file changes) now serves both the playback plan and the audio/subtitle track list.
- Password hashing uses asynchronous scrypt, so logins no longer pause other requests and streams.
- The add/activity log is written in the background at most once per second as compact JSON, via temp file and rename. Pending entries are flushed on shutdown and before backups.
- Favorites are cached in memory and only re-read when the file changes.

### Maintenance

- Fixed `.gitignore` entries for `errors.json`, `tmdb-map.json`, `watch-progress.json` and `v2-state.json`.
- Updated README version references, the runtime-file table and the backup file list.

## 2.0.0

### Media Intelligence platform

- Added the shared responsive **MEDIARR 2.0 Hub** for desktop, mobile, and installed PWA.
- Added a Media Intelligence snapshot that correlates Radarr/Sonarr library state, missing media, active downloads, Plex streams, service health, request history, storage, and watch progress.
- Added an admin repair action for monitored movies without files and aired monitored Sonarr episodes without files.
- Added a unified pipeline view combining requests, current download summary, and recent Arr download/import events.
- Added Universal Search across the existing Radarr/Sonarr library and TMDB, with direct Add for titles not yet in the library.
- Added user-scoped request history and server-wide request visibility for administrators.

### Notification Center

- Added persistent in-app notifications with per-user read/unread state.
- Existing MEDIARR notification events now enter the local inbox even when Discord/Pushover/other outbound providers are disabled.
- Notification and automation state is stored in `v2-state.json` and included in backups.

### Automation & self-healing

- Added report-only and repair automation modes.
- Report mode audits monitored missing movies and aired monitored missing episodes without changing the library.
- Repair mode queues Radarr `MoviesSearch` and targeted Sonarr `EpisodeSearch` commands; it does not delete media or alter download jobs.
- Added optional scheduled repair with a minimum 15-minute interval and explicit movie/episode search toggles.

### Storage / quality / PWA

- Added Arr-reported movie, TV, and total storage summaries plus largest-item and movie quality views.
- PWA launches now open the desktop application shell and the MEDIARR 2.0 overview even on mobile user agents.
- Added PWA shortcuts for Media Intelligence, Universal Search, Download Pipeline, and Notifications.
- Bumped the service-worker cache to 2.0.0.
- Release ZIP now includes `v200.js`, the web manifest, service worker, and PWA icons.

## 1.9.2

### PWA desktop-mode launch fix

- Installed MEDIARR PWAs now launch the full desktop interface even on phones and tablets.
- Added a dedicated PWA launch marker to the manifest start URL so the server can distinguish an installed-app launch from an ordinary mobile-browser visit.
- Normal mobile browser visits to `/` continue redirecting to the optimized mobile interface.
- Removed the Mobile shortcut from the installed PWA so home-screen/app launches cannot accidentally enter the mobile surface.
- Updated the service-worker cache version and offline navigation fallback for the PWA desktop launch URL.

## 1.9.1

### Progressive Web App

- Added full **PWA installability** to the desktop and mobile MEDIARR interfaces.
- Added a web app manifest with standalone display mode, app identity, theme/background colors, icons, and Home/Mobile shortcuts.
- Added MEDIARR 192px and 512px install icons plus an SVG favicon/app icon.
- Added Apple mobile web-app metadata and an Apple touch icon for iPhone/iPad Home Screen installs.
- Added a service worker with safe app-shell fallback behavior.
- Authenticated APIs, media/HLS traffic, application JavaScript, and HTML remain network-first/no-store so PWA caching cannot expose stale user data or hide a MEDIARR update.
- Service-worker upgrades remove previous MEDIARR PWA caches and activate promptly after an application release.
- Added explicit manifest MIME handling and no-cache headers for the manifest/service worker.
- Documented installation for iOS/iPadOS, Android/Chrome, and supported desktop browsers.

## 1.9.0

### Download-aware RSS reconciliation

- Upgraded RSS automation from one-time add detection to persistent **library + disk reconciliation**.
- Previously seen RSS titles are now rechecked instead of being ignored forever after their first feed pass.
- Movies already in Radarr are checked for an actual Radarr-managed movie file / on-disk size.
- If an RSS movie exists in Radarr but still has no file, MEDIARR queues a targeted Radarr **MoviesSearch**.
- TV series already in Sonarr are checked episode-by-episode through the **most recent aired regular episode**.
- Missing aired TV episodes are monitored when needed and queued with targeted Sonarr **EpisodeSearch** commands in safe batches.
- Specials and future/unaired episodes are excluded from RSS missing-episode recovery.
- Added a six-hour per-title search cooldown to prevent repeated indexer searches while downloads are already pending.
- RSS additions are now recorded in MEDIARR's add history so later file-arrival events can be attributed to prior RSS additions.
- Fixed the old max-per-run behavior so entries deferred by the cap are not permanently marked handled before MEDIARR gets a chance to process them.

### Download notifications

- Added notification event classes for **downloaded** and **pastDownloaded** items; both are enabled by default when notifications are enabled.
- Radarr/Sonarr Download/Import webhooks now generate file-arrival notifications after media is actually imported into the library.
- Sonarr download notifications include season/episode labels when the webhook provides episode metadata.
- Downloads are matched against MEDIARR's add history. When a movie/show was added earlier, the notification identifies it as a download for a **previously added item**.
- RSS disk reconciliation independently detects missing → present transitions, so previously missing RSS movies/episodes can generate a completion notification even when the original add happened in an earlier feed cycle.
- RSS automatic additions now use the normal **added** notification class with an RSS-specific message.

## 1.8.2

### Login page hotfix

- Fixed a malformed JavaScript newline introduced in v1.8.1 that prevented the desktop application script from parsing and stopped the main login page from initializing.
- Corrected the over-escaped year-matching regular expressions used by the Sonarr lookup improvements.
- Validated the complete desktop and mobile inline application scripts before release.

## 1.8.1

### Sonarr lookup reliability

- Fixed **No match found in Sonarr** for newly released/revived TV series that are present in TVDB but are not yet reliably searchable through Sonarr by IMDb id.
- Sonarr adds now prefer the canonical **TVDB id** before IMDb whenever it is available.
- TMDB-backed TV cards now always enrich the add request with TMDB external IDs and canonical title/year data before querying Sonarr.
- Added multi-strategy Sonarr lookup fallback: TVDB id → canonical title + year → title → IMDb id.
- Empty results from one Sonarr lookup strategy no longer end the add attempt; MEDIARR automatically tries the next safe strategy.
- Added title/year scoring so same-name series and revivals select the correct result instead of blindly using Sonarr's first result.
- Handles abbreviated searches such as **The Drop** by preferring the canonical TMDB/TVDB match when available.
- Desktop and mobile add requests now send the displayed release year to the server for better Sonarr disambiguation.
- The shared `/api/lookup` endpoint now uses the same resilient Sonarr resolver, fixing detail/season-selection flows as well as one-click Add.

## 1.8.0

### Download Activity Center

- Added a new **⬇️ Download activity** center to both desktop and mobile navigation.
- Replaces the small SAB-only Queue entry point with a unified activity dashboard while keeping the legacy SAB API route compatible.
- Combines **SABnzbd**, **Radarr**, and **Sonarr** download activity in one read-only view.
- Added live summary cards for active downloads, SAB speed, remaining queue size, Arr-tracked downloads, completed downloads in the last 24 hours, and current problem count.
- SAB rows now show per-download progress, downloaded/total size, ETA, category, priority, queue status, free disk space and recent history/failures.
- Radarr/Sonarr rows show queue progress, download client, protocol, tracked state/status, ETA and status/error messages.
- Added recent Arr download/import event history sourced from the existing Radarr/Sonarr webhook event stream.
- Added visibility for the signed-in user's recent direct browser downloads through MEDIARR.
- Added source tabs, instant text filtering, failure highlighting, responsive mobile layout, active-count navigation badges and five-second auto-refresh while open.
- Background navigation badges refresh every 30 seconds without requiring the Activity Center to remain open.
- The Activity Center remains read-only so normal users cannot accidentally pause, delete, or alter SAB/Radarr/Sonarr download jobs.

## 1.7.3

### Casting reliability fix

- Replaced the ineffective browser `RemotePlayback.prompt()` implementation with Google's official **Cast Web Sender SDK / Cast Application Framework**.
- Chrome/Edge now initialize the **Default Media Receiver**, open the actual Google Cast device picker, and load the selected MEDIARR movie/episode with `CastSession.loadMedia()`.
- Added short-lived, high-entropy cast media URLs because Chromecast/TV receivers cannot use the browser's MEDIARR login cookie.
- Added Cast-safe HLS URLs for media that MEDIARR needs to remux or transcode, while direct-compatible files keep Range-seekable direct playback.
- Added CORS response handling required by Google Cast media/HLS requests.
- Added a **DLNA/UPnP fallback** for smart TVs. MEDIARR discovers MediaRenderer devices over SSDP and starts playback with AVTransport `SetAVTransportURI` and `Play`.
- Firefox now uses the DLNA/UPnP fallback when a compatible TV is discoverable; Google Cast Web Sender itself is a Cast-supported-browser/HTTPS feature.
- Added a TV picker for discovered DLNA devices and actionable errors instead of a Cast button that silently does nothing.
- Added `MEDIARR_CAST_URL` override for deployments where the browser-facing hostname is not the address a TV should use to fetch media.
- Cast bearer URLs expire automatically and expose only the media/HLS session selected by the authenticated MEDIARR user.

## 1.7.2

### Local-network TV casting

- Added **📺 Cast to TV** to the desktop and mobile MEDIARR players.
- Uses the browser-native Remote Playback API for compatible local-network TVs/streaming devices, including Cast-capable targets exposed by the browser.
- Added Safari AirPlay support through the native WebKit playback-target picker.
- The Cast button reports connecting/connected state and remains integrated with the existing top-most player from v1.7.1.
- Remote playback is explicitly enabled on both MEDIARR video elements when a player opens.
- Device selection remains permission-driven through the browser; MEDIARR does not scan, store, or expose local TV IP addresses.
- Unsupported browsers show a disabled **Casting unavailable** control, while supported browsers can report **No TV found** or **Media not castable** without breaking local playback.

## 1.7.1

### Player layering

- The built-in media player is now always promoted above Unified Media Detail, TV season/episode detail, Downloads, and other open overlays when playback starts.
- Desktop playback raises `#playerOverlay` to a dedicated top-most application layer instead of sharing the generic overlay z-index.
- Mobile playback raises the Bootstrap player modal above any still-open detail/panel modal while preserving the normal player backdrop and controls.
- Player layering is applied through the shared playback wrapper, so the fix covers Unified Media Detail Play/Resume, Continue Watching, TV episode Play/Resume, and Downloads playback.
- The temporary player-active layer is removed when playback closes, restoring normal modal/overlay stacking.

## 1.7.0

### Playback Intelligence

- Added a shared **Media Resolver** for Radarr/Sonarr → Local/WebDAV playback paths.
- Added explicit administrator path mappings that run before automatic path guessing.
- Added **Path Mapping Manager** to Settings on desktop and mobile, with Radarr/Sonarr root mappings and a live file-path tester.
- Added **Playback diagnostics** to Unified Media Detail for administrators. It shows the original Arr path, selected MEDIARR path, candidate paths, mapping used, file verification, codec/container probe, and automatic Direct Play / Remux / Audio Transcode / Video Transcode decision.
- Local media candidates are filesystem-verified; WebDAV verification/probing is available on demand so opening a TV show does not generate one remote request per episode.

### Continue Watching

- Added persistent per-user Local/WebDAV playback progress in `watch-progress.json`.
- Desktop and mobile players now periodically save playback position, resume unfinished media, and mark media complete near 95%.
- User Home now merges MEDIARR Local/WebDAV Continue Watching with linked Plex Continue Watching.
- Clicking a MEDIARR Continue Watching card launches the built-in player directly at the saved position.
- Watch progress is included in MEDIARR backups.

### TV seasons and episodes

- Rebuilt the Unified Media Detail TV section with season tabs and a scrollable episode browser.
- Episodes now show SxxExx, title, overview, air date, monitored/downloaded state, and saved watch progress.
- Downloaded episodes expose direct **Play** or **Resume** actions.
- Sonarr episode-file IDs are carried through the resolver so multi-episode files and episode-to-file matching remain deterministic.

### Release/runtime

- Added shared `public/v170.js` for playback-progress tracking and the Path Mapping Manager.
- Release ZIP workflow now includes `v170.js`.
- Bumped Docker/source version to **1.7.0**.

## 1.6.10

- Fixed Unified Media Detail failing to show **▶ Play** when MEDIARR's local/WebDAV source is mounted one level above the Radarr/Sonarr root.
- The playback mapper now tries both root-relative layouts. For example, Radarr path `/movies/Resident Evil (2026)/file.mkv` can resolve as either `Resident Evil (2026)/file.mkv` or `movies/Resident Evil (2026)/file.mkv` beneath MEDIARR's configured source.
- Added the original Arr full media path as a safe source-relative fallback candidate, allowing common Docker layouts where Radarr sees `/movies` but MEDIARR sees a parent mount such as `/media`.
- App HTML and JavaScript are now served with `Cache-Control: no-store` so an in-app update cannot leave an older `v150.js` cached and hide newly added Unified Detail controls until a hard refresh.
- Retains the v1.6.9 movie and TV playback integration, including local-file verification, episode selection, automatic direct-play/remux/transcode selection, audio/subtitle controls, and HLS playback.

## 1.6.9

- Added **▶ Play** directly to Unified Media Detail when a downloaded movie or TV episode maps into the configured Local folder or WebDAV media source.
- Movie details now launch the existing MEDIARR player directly from the unified panel.
- TV details now expose an expandable downloaded-episode picker, with a play action for each Sonarr episode file instead of arbitrarily choosing one episode.
- Reused the existing desktop/mobile playback pipeline, so automatic direct play, HLS remux/transcode, quality overrides, audio tracks, subtitles, seeking, and session keepalive continue to work exactly as they do from the Downloads browser.
- Added Radarr/Sonarr root-folder-relative path mapping so the Arr file path shown in Unified Media Detail can be translated to the configured local/WebDAV playback path.
- Local-folder candidates are checked against the mounted filesystem before a Play button is shown.
- Added sanitized Sonarr episode-file metadata to the authenticated unified-detail response so TV playback can identify and label downloaded SxxExx files without exposing any new unauthenticated endpoint.

## 1.6.8

Reliability fixes for container updates — both **System Update** (MEDIARR itself) and **Docker Controls → Update** (Radarr, Sonarr, Plex, …).

- Fixed System Update detaching the `/data` volume on installs that use a **named volume** (or any mount Docker lists only under `Mounts`). The replacement container received a fresh empty volume, still passed its health check, and the update was reported as successful — so users landed on the first-run screen. Installs using the default `./data:/data` bind mount were not affected.
- Updates no longer delete the original container before the replacement exists. The original is now **renamed and stopped**, the new version is created under the original name, and the original is deleted only after the replacement is proven good.
- Rollback now **restores the original container itself** — same container, same image ID, same configuration — instead of rebuilding a copy. Previously the rollback container was built by the same code as the failed replacement, so one defect could break both and leave no container at all.
- Fixed updates failing — and taking the container with them — for containers attached to **more than one network** on Docker Engine older than 25 (API < 1.44), which rejects multiple networks at create time. Extra networks are now attached after creation, which works on every engine version.
- A replacement must now keep **every original mount** (same volume name / host path). MEDIARR's own update additionally confirms the new container can still read its data directory. Either check failing triggers an automatic rollback.
- System Update now preserves log rotation, memory/CPU limits, hostname, a Compose healthcheck override, static IPs and network links, matching what Docker Controls already kept.
- Environment variables baked into the *old* image (for example `PATH`, `NODE_VERSION`) no longer override the new image's own values; variables you set yourself are kept.
- If an update is interrupted part-way, the log prints the exact `docker rename … && docker start …` command to restore the original.
- The replace-and-rollback logic now lives in one shared module, `docker-recreate.js`, used by both updaters so they cannot drift apart again.

**Upgrading from 1.6.7:** System Update runs the updater bundled with the version you are *currently* on, so the jump from 1.6.7 to 1.6.8 still uses the old updater. Default installs (`./data:/data`) can use System Update as normal. If you use a named volume for `/data`, or attach MEDIARR to more than one network, update this once with `docker compose pull && docker compose up -d` instead. Every update after that uses the fixed updater.

## 1.6.7

- Added a built-in **CAPTCHA** challenge for every new public access request on desktop and mobile.
- Username/password registration now requires a fresh 5-digit CAPTCHA before the pending account can be created.
- New Plex registrations also require CAPTCHA verification before the Plex PIN flow starts.
- Existing approved users can still sign in normally without CAPTCHA, including existing Plex-linked accounts.
- The normal Plex sign-in path can no longer be used to bypass CAPTCHA: if no MEDIARR account is linked to that Plex account, the user is directed to **Request access** and must complete a CAPTCHA.
- CAPTCHA challenges are generated locally by MEDIARR with no third-party CAPTCHA provider, external API key, or tracking dependency.
- CAPTCHA responses use an image challenge, expire after five minutes, are bound to the requesting IP, and are invalidated after a single verification attempt whether correct or incorrect.
- CAPTCHA generation is rate-limited per IP and old challenges are pruned from memory automatically.
- Registration screens include a refresh button and automatically load a new challenge after a failed registration attempt.

## 1.6.6

- Added public **Request access** registration on desktop and mobile using MEDIARR username/password credentials.
- Added **Sign in with Plex** on the login screen. The first successful Plex authorization creates a pending MEDIARR account; after administrator approval, the same Plex account can sign directly into MEDIARR on future visits.
- Every public registration is created as **pending** and cannot create a session, use a personal API key, or access authenticated MEDIARR APIs until an administrator approves it.
- Existing MEDIARR accounts remain implicitly approved when upgrading, and administrator-created users continue to be active immediately.
- Added administrator approval/rejection controls to User Management on desktop and mobile, including registration provider details and Plex usernames where available.
- Added a pending-access count badge to the Admin menu plus in-app popup notifications when new registrations arrive. Dismissed requests stay visible in User Management until approved or rejected.
- Added an authenticated `/api/admin/registrations` endpoint for pending-request counts/details and extended the existing user-management PATCH route with approval state.
- Added registration abuse protection with per-IP rate limits for password registrations and Plex authorization starts.
- Plex public sign-in uses nonce-bound PIN requests and maps accounts by a stable Plex account ID rather than display name, avoiding automatic merges into existing local usernames.
- Preserved stable Plex account identity across Plex Home profile switching and added compatibility recovery for previously linked users whose stored profile ID differs from the root Plex account ID.
- Plex-only MEDIARR accounts do not expose the password-change control unless a MEDIARR password exists.

## 1.6.5

- Fixed a Unified Media Status regression that could display **Radarr movies as Sonarr TV shows** even though the underlying library match was correctly coming from Radarr.
- `/api/media/detail` now exposes its normalized media `type` and authoritative Arr `service` at the top level in addition to the existing nested identity object.
- The shared Unified Media Status client now normalizes media type primarily from the authoritative Radarr/Sonarr service, with nested identity/type fallbacks for compatibility.
- Movie detail panels now correctly show **Radarr**, movie download/file information, and movie technical details instead of **Sonarr**, Episodes `0 / 0`, and TV library status.
- TV shows continue to use Sonarr, episode progress, TV library status, and TV Favorites.
- Favorites, manual release browsing, Search Now, and service labels now all use the same normalized media-type decision so their behavior cannot disagree with the status cards.
- The server-side response fix also protects clients that still have an older cached `v150.js` from the original missing top-level type field.

## 1.6.4

- Added in-app **new version available** notifications for MEDIARR administrators on desktop and mobile.
- When a newer published GitHub Release is detected, MEDIARR shows a popup with the installed and available versions and a **Review update** button.
- **Review update** opens the existing System Update screen so the administrator can read release notes and use the normal automatic-update/download flow.
- Added a persistent **NEW** badge to the System Update menu item while a newer version remains available.
- Added **Later** dismissal behavior so the same release does not repeatedly interrupt the same browser; a future MEDIARR version will trigger a new notification.
- Update availability is checked after administrator sign-in, periodically while the app is open, and again when the desktop tab becomes active.
- Update notifications remain administrator-only because System Update is restricted to administrators.

## 1.6.3

- Added an administrator-only **Update** button to Docker Controls on both desktop and mobile, alongside Start, Restart, and Stop.
- Docker Update pulls the container's currently configured image tag and compares the pulled image ID with the container's existing image before making changes.
- Containers are left untouched when the configured tag is already current.
- When a newer image is pulled, MEDIARR recreates the allowed container while preserving its name, environment, command/entrypoint, ports, restart policy, mounts and named/anonymous volumes, networks/aliases, labels, devices, security options, resource limits, healthcheck, and running/stopped state.
- Added rollback protection: if the replacement container cannot be created or started, MEDIARR attempts to restore the previous container from its exact previous image ID.
- Docker Update remains constrained by the existing explicit container/service allow-list and administrator authentication.
- MEDIARR's own container cannot be updated from Docker Controls; it continues to use the dedicated System Update workflow.
- Update is disabled for containers created from immutable image digests or raw image IDs. Pinned version tags remain pinned and are never silently changed to `latest`.

## 1.6.2

- Added an **Add to Favorites / Remove from Favorites** control for TV shows directly inside the shared Unified Media Status panel.
- The favorite control is available to signed-in users on both desktop and mobile and uses MEDIARR's existing per-user TV favorites store.
- Unified Media Status now detects the current favorite state using IMDb, TVDB, TMDB, and normalized title matching.
- Favorites changed from the Unified Media Status panel immediately invalidate the personalized User Home cache so the Favorites and Up Next sections refresh correctly.
- Passed poster artwork through the desktop and mobile unified-detail launch paths so shows favorited from the status panel retain artwork on User Home.

## 1.6.1

- Fixed movie and TV-show detection when opening media details from personalized User Home sections.
- User Home click handling now treats the authoritative Arr service as the primary media-type signal: Radarr items open as movies and Sonarr items open as TV series.
- Fixed TV-only **Favorites** and **Up Next** items being able to fall through to movie/Radarr detail handling.
- Fixed historical **My Requests** items using stale media-type values instead of their actual Radarr/Sonarr service.
- Added normalized handling for movie/film and series/show/tv/episode/season type aliases, with TVDB/Sonarr state used as additional TV signals.
- Updated User Home Movie/TV badges to use the same normalized classifier as click behavior so the badge and opened detail type stay consistent.

## 1.6.0

- Added personalized **User Home Pages** for every signed-in MEDIARR account on desktop and mobile.
- Replaced the generic landing feed with a user-focused dashboard that prioritizes **Continue Watching**, **My Requests**, and **Up Next**.
- Added per-user Plex **Continue Watching**, **Recently Watched**, and **Watchlist** sections when that MEDIARR user has linked a Plex account/profile.
- Added **My Requests** status tracking from MEDIARR's own per-user add history, with Requested, In library, and Available states derived from Radarr/Sonarr library state.
- Added **Up Next** for upcoming episodes from each user's MEDIARR favorite TV shows.
- Added personalized **Favorites**, **Recently Available**, **Recommended for You**, and **Discover Now** rails.
- Recommendations use recent Plex viewing and MEDIARR favorites as seeds when TMDB is configured, with a short per-user recommendation cache.
- Added authenticated `/api/home` aggregation; home data is scoped to the current MEDIARR username and linked Plex profile.
- Plex history fallback to the server owner token is allowed only when MEDIARR has resolved the exact Plex account id, avoiding cross-user history leakage.
- Added Arr `added` timestamps to the compact library cache so recently available media can be ordered by library-add time.
- Added shared `public/v160.js` home UI and included it in source/Docker release archives.

## 1.5.0

- Added a shared **Unified Media Detail** panel to desktop and mobile title details.
- Added a new authenticated `/api/media/detail` aggregator that combines Radarr/Sonarr, Plex, TMDB, and local media-file state into one response.
- Movie details now surface Radarr library state, monitored/downloaded state, file size/path, quality, resolution, HDR/dynamic range, video/audio codecs, languages, subtitles, release group, and edition when available.
- TV details now surface Sonarr library state, downloaded/total episodes, monitored/missing/unaired counts, next episode, per-season completion, aggregate episode-file size, quality, codecs, dynamic range, languages, and subtitles.
- Added Plex availability detection against the configured Plex server, including watched/in-progress state and a direct **Open in Plex** action when the server item can be resolved.
- Added unified admin actions for **Browse releases**, **Search now**, and **Refresh details** while preserving all existing add/edit/monitor/episode controls below the unified panel.
- Added TMDB enrichment for media status, genres, runtime, rating, networks, and tagline when TMDB is configured.
- Added the new shared `public/v150.js` client to Docker/source release archives.

## 1.4.0

- Added token-protected **Radarr and Sonarr webhook endpoints** so MEDIARR can react to Connect events immediately instead of waiting for browser/library polling.
- Webhook events invalidate the affected live ID index, patch known media into the library cache when possible, and trigger a short service-specific reconciliation scan.
- Added an administrator-only **Live Dashboard** powered by Server-Sent Events (SSE).
- The Live Dashboard shows Radarr/Sonarr/Plex health, cached movie/show counts, active MEDIARR transcodes, SSE client count, webhook URLs, and a live event feed.
- Added SSE events for health changes/checks, library scans, MEDIARR activity, additions, webhook events, setup completion, and dashboard connections.
- Added a shared desktop/mobile **first-run setup wizard** for Radarr, Sonarr, TMDB, quality profiles, root folders, and real-time webhook configuration.
- The wizard can test Radarr/Sonarr/TMDB before saving and displays copy-ready webhook URLs for Radarr and Sonarr.
- Added a generated webhook secret stored in MEDIARR configuration; webhook requests without the matching token are rejected.
- Updated the release archive to include the shared v1.4 UI client.

## 1.3.4

- Fixed Sonarr TV cards remaining stuck on **Add to Sonarr** after the show was already present in Sonarr.
- Fixed the browser caching negative TMDB/Sonarr matches indefinitely.
- Negative TV-library checks now expire after 10 seconds and are revalidated automatically; positive matches remain cached.
- Reduced the desktop/mobile live library-ID refresh window to 15 seconds to match the faster Sonarr server cache.
- Added TMDB verification to title-search TV cards when Cinemeta supplies a TMDB identifier.
- Updated both desktop and mobile add flows to mark the just-added TV show as in-library immediately.

## 1.3.3

- Made Sonarr additions appear in MEDIARR much faster by patching successful adds directly into the cached Shows library.
- Added a short Sonarr-only library freshness window so externally added shows are detected on the next MEDIARR request after roughly 15 seconds.
- Reduced the Sonarr live "already added?" ID cache window from 60 seconds to 15 seconds while leaving Radarr unchanged.
- Added a short delayed Sonarr reconciliation scan after successful adds so episode/file statistics catch up without blocking the add response.
- Removed redundant forced full-library refreshes from desktop/mobile add flows; MEDIARR now reuses the freshly updated cache instead of immediately pulling the same Sonarr library twice.

## 1.3.2

- Replaced the crowded desktop action strip with a collapsible left-side navigation drawer.
- Grouped navigation into Library, Discover, Account, Monitoring, Administration, Support, and Session sections.
- Kept existing admin-only visibility rules for Settings, Admin, System Update, Docker controls, and the Transcode Dashboard.
- Added keyboard and accessibility behavior: Escape-to-close, outside-click close, focus handoff, ARIA state, and body scroll locking while the drawer is open.
- Preserved all existing action element IDs and handlers so the navigation redesign does not change feature behavior.
- Left the existing Bootstrap mobile menu intact while making the desktop layout substantially cleaner.

## 1.3.1

- Added an admin-controlled **Automatic playback selection** option, enabled by default.
- Added codec/container probing before WebDAV/local playback so MEDIARR can choose direct play, lossless HLS remux, audio-only transcode, or full video transcode automatically.
- Added an admin-only **Transcode Dashboard** on desktop and mobile with five-second live refresh.
- Added live MEDIARR HLS/fallback FFmpeg session details including mode, source codecs, quality, encoder, hardware acceleration, age, and HLS progress.
- Added Plex playback/transcode details to the Transcode Dashboard, including bitrate, transcode target, hardware usage, speed, and progress when Plex reports them.
- Kept manual quality, audio-track, stereo-downmix, and Force transcode controls as explicit overrides of automatic selection.
- Tightened HLS stream-copy decisions so MPEG-TS remux only copies compatible 8-bit H.264 video; incompatible video is automatically re-encoded to H.264.

## 1.3.0

- Added an admin-only **System Update** page on desktop and mobile.
- Added GitHub Releases update checking with semantic-version comparison and release notes.
- Added one-click Docker self-update for eligible Docker installs.
- Added an automatic configuration backup before self-update.
- Added a short-lived updater helper that replaces the MEDIARR container and rolls back to the previous image if the replacement fails its health check.
- Added GitHub Actions release automation that publishes versioned and `latest` GHCR images plus a clean release ZIP.
- Added GitHub-ready `.gitignore`, security notes, and publishing documentation.

## 1.2.0

- Added admin-only Docker Start / Stop / Restart controls with an explicit allow-list.

## 1.1.0

- Added manual Radarr/Sonarr release browsing and grabbing.
- Added Docker/Compose deployment and persistent `/data` state.
