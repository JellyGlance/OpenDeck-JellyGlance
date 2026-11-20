<p align="center"><img src="assets/jellyglance-icon.svg" width="120" alt="JellyGlance"></p>

# OpenDeck JellyGlance


Live [JellyGlance](https://jellyglance.com) widgets on your OpenDeck / Stream Deck keys: now playing, playback stats, library size, downloads, requests, calendar, health and more. 36 key types, each with per-key options.

- Zero dependencies (Node 20+), authenticates with a JellyGlance API key (`x-api-token`).
- Keys are drawn by the plugin: category colour, icon, big value, caption, page counter and a trend strip.
- Press to cycle through every value and list item in the widget; hold to open JellyGlance.
- Per-key warn and alert thresholds, flash on alert, custom label and unit, pin any field.
- **Stop Stream**: press to choose a stream, hold for 1.2 s to stop it (needs a widgets-write or full key).

## Install

1. Download `dev.nerdytech.jellyglance.sdPlugin.zip` from Releases and unzip it into your OpenDeck plugins folder (Linux: `~/.config/opendeck/plugins/`).
2. Restart OpenDeck and drag a **JellyGlance** key onto the deck.
3. In the key settings, enter your JellyGlance URL and API key (Settings > API keys in JellyGlance).

## Options

| Option | What it does |
| --- | --- |
| Field | Pin which value shows first (the settings panel lists the live fields; click one to use it) |
| Label / Unit | Override the title or add a unit suffix |
| Compare, Warn at, Alert at | Amber / red colouring, e.g. alert when `>= 10` or `<= 1` |
| Item title | Pick the field used as the title when stepping through list items |
| Trend | Show the recent-history strip |
| Flash | Flash the key when it turns red |
| On press | Cycle, refresh, or open JellyGlance |
| Draw text on keys | Off lets OpenDeck render text instead |
| Custom route | The **Custom** key can read any `/api/widgets/*` route |

## Keys

<!-- ACTIONS -->
| Key | Route | What it shows |
| --- | --- | --- |
| Now Playing | `/api/widgets/nowplaying` | Live Jellyfin sessions playing right now. Press to step through each stream. |
| Playback | `/api/widgets/sessions` | Recent, today and 24 hour playback counts. |
| Viewers | `/api/widgets/viewers` | Distinct viewers today and synced user count. |
| Watch Time | `/api/widgets/watch` | Watch-time totals for today, this week and all time. |
| Activity | `/api/widgets/activity` | Latest playback rows. |
| Top Stats | `/api/widgets/statistics` | Top titles and users this week. |
| Users | `/api/widgets/users` | User roster with last activity. |
| Devices | `/api/widgets/devices` | Known Jellyfin client devices. |
| Catalog | `/api/widgets/catalog` | Movies, shows, episodes and items added this week. |
| Recently Added | `/api/widgets/recent` | Recently added library titles. |
| Libraries | `/api/widgets/libraries` | Per-library sizes and catalog totals. |
| Storage | `/api/widgets/storage` | Library storage total and upcoming Arr estimate. |
| Downloads | `/api/widgets/downloads` | Download queue counts and the items in it. |
| Stalled | `/api/widgets/stalled` | Stalled or failed download items. Turns amber when there are any. |
| Queue | `/api/widgets/stitched` | Cached download queue matched to requests. |
| Requests | `/api/widgets/requests` | Seerr request counts by status. |
| Issues | `/api/widgets/issues` | Seerr issue counts by status. Turns amber when there are any. |
| Calendar | `/api/widgets/calendar` | Arr releases today and upcoming. |
| Releases Today | `/api/widgets/today` | Arr releases due today. |
| Tdarr | `/api/widgets/transcodes` | Tdarr active, queued and error counts. |
| Maintainerr | `/api/widgets/maintainerr` | Maintainerr cleanup counts and reclaimable size. |
| Health | `/api/widgets/health` | Digest, live Jellyfin ping and backup hint. Goes red when a health flag is false. |
| Jellyfin | `/api/jellyfin/status` | Live Jellyfin reachability and version. |
| Ops Digest | `/api/widgets/digest` | Ops digest items that need attention. |
| Repair | `/api/widgets/repair` | Missing posters, runtime and unmatched imports. |
| Invites | `/api/widgets/invites` | Cached Wizarr invite links. |
| autobrr | `/api/widgets/autobrr` | Cached autobrr release hits. |
| Integrations | `/api/widgets/automation` | Latest integration health results. |
| Webhooks | `/api/widgets/webhooks` | Recent webhook deliveries. |
| Glance Jobs | `/api/widgets/jobs` | Latest JellyGlance task runs. |
| Jellyfin Tasks | `/api/widgets/jellyfin-jobs` | Live Jellyfin scheduled tasks. |
| Newsletter | `/api/widgets/newsletter` | Last newsletter send and next digest. |
| Backup | `/api/widgets/backup` | Last backup hint and destination kind. |
| Snapshot | `/api/widgets/homepage` | The all-in-one dashboard snapshot. Press to step through every value. |
| Custom | `you choose` | Any JellyGlance widget route and any field in it. Set the route in the key settings. |
| Stop Stream | `/api/widgets/nowplaying` | Press to pick a stream, hold to stop it. Needs a widgets-write or full API key. |
<!-- /ACTIONS -->

## A note on response shapes

JellyGlance's API documents routes but not response bodies, so the plugin does not assume exact field names. It flattens whatever JSON it gets into numbers, flags, text and lists, shows the best match first, and lets you cycle or pin the rest. If a preset shows the wrong value first, pin the field you want.

## Development

```
npm test           # mock JellyGlance + mock Stream Deck host
npm run manifest   # regenerate manifest.json and the table above from catalogue.js
npm run icons      # regenerate icons from assets/jellyglance-icon.svg (needs rsvg-convert + Pillow)
npm run build      # zip into dist/
```

Pushing a `v*` tag builds and attaches the zip to a GitHub release.

JellyGlance is a separate project; this plugin is unofficial. MIT licensed.
