'use strict';
/*
 * One entry per key type. Every entry maps to a JellyGlance widget route (GET, x-api-token).
 *   main         regexes (case-insensitive, tried in order) naming the field to show first
 *   noun         label used when the value is the length of a list
 *   warnPositive colour the key amber when the main value is above zero (stalled, issues, ...)
 *   hold         the key needs a long press to act (control keys)
 * The response shapes are not documented, so the plugin discovers fields from the live data:
 * `main` only decides which one is shown first; a press cycles through the rest.
 */

const PLAYBACK = '#6a4bd6';
const LIBRARY = '#0e86b4';
const DOWNLOADS = '#2d6fd1';
const REQUESTS = '#b8479a';
const CALENDAR = '#c9732a';
const OPS = '#4a6a8a';
const HEALTH = '#1f9d55';
const DANGER = '#9b2c2c';

module.exports = [
  // ---- playback
  { id: 'nowplaying', name: 'Now Playing', route: '/api/widgets/nowplaying', icon: 'play', color: PLAYBACK, noun: 'streams', main: ['^(count|total|playing|active|streams|sessions)$'], tip: 'Live Jellyfin sessions playing right now. Press to step through each stream.' },
  { id: 'sessions', name: 'Playback', route: '/api/widgets/sessions', icon: 'chart', color: PLAYBACK, main: ['today', 'recent', '24'], tip: 'Recent, today and 24 hour playback counts.' },
  { id: 'viewers', name: 'Viewers', route: '/api/widgets/viewers', icon: 'users', color: PLAYBACK, main: ['viewers', 'distinct', 'today', '^(count|total)$'], tip: 'Distinct viewers today and synced user count.' },
  { id: 'watch', name: 'Watch Time', route: '/api/widgets/watch', icon: 'clock', color: PLAYBACK, main: ['today', 'week', 'total'], tip: 'Watch-time totals for today, this week and all time.' },
  { id: 'activity', name: 'Activity', route: '/api/widgets/activity', icon: 'list', color: PLAYBACK, noun: 'plays', main: ['^(count|total)$'], tip: 'Latest playback rows.' },
  { id: 'statistics', name: 'Top Stats', route: '/api/widgets/statistics', icon: 'chart', color: PLAYBACK, main: ['^(count|total)$'], tip: 'Top titles and users this week.' },
  { id: 'users', name: 'Users', route: '/api/widgets/users', icon: 'users', color: PLAYBACK, noun: 'users', main: ['^(count|total|users)$'], tip: 'User roster with last activity.' },
  { id: 'devices', name: 'Devices', route: '/api/widgets/devices', icon: 'monitor', color: PLAYBACK, noun: 'devices', main: ['^(count|total|devices)$'], tip: 'Known Jellyfin client devices.' },

  // ---- library
  { id: 'catalog', name: 'Catalog', route: '/api/widgets/catalog', icon: 'film', color: LIBRARY, main: ['movies', '^(total|items|count)$'], tip: 'Movies, shows, episodes and items added this week.' },
  { id: 'recent', name: 'Recently Added', route: '/api/widgets/recent', icon: 'film', color: LIBRARY, noun: 'titles', main: ['^(count|total|added)$'], tip: 'Recently added library titles.' },
  { id: 'libraries', name: 'Libraries', route: '/api/widgets/libraries', icon: 'storage', color: LIBRARY, noun: 'libraries', main: ['^(libraries|count|total)$'], tip: 'Per-library sizes and catalog totals.' },
  { id: 'storage', name: 'Storage', route: '/api/widgets/storage', icon: 'storage', color: LIBRARY, main: ['^(total|used|size|storage)$', 'storage|total'], tip: 'Library storage total and upcoming Arr estimate.' },

  // ---- downloads
  { id: 'downloads', name: 'Downloads', route: '/api/widgets/downloads', icon: 'download', color: DOWNLOADS, noun: 'items', main: ['^(count|total|queue|active|downloads|items)$'], tip: 'Download queue counts and the items in it.' },
  { id: 'stalled', name: 'Stalled', route: '/api/widgets/stalled', icon: 'download', color: DOWNLOADS, noun: 'stalled', warnPositive: true, main: ['^(count|total|stalled|failed)$'], tip: 'Stalled or failed download items. Turns amber when there are any.' },
  { id: 'stitched', name: 'Queue', route: '/api/widgets/stitched', icon: 'download', color: DOWNLOADS, noun: 'items', main: ['^(count|total|queue|items)$'], tip: 'Cached download queue matched to requests.' },

  // ---- requests
  { id: 'requests', name: 'Requests', route: '/api/widgets/requests', icon: 'plus', color: REQUESTS, main: ['pending', '^(total|count)$'], tip: 'Seerr request counts by status.' },
  { id: 'issues', name: 'Issues', route: '/api/widgets/issues', icon: 'err', color: REQUESTS, warnPositive: true, main: ['open', '^(total|count)$'], tip: 'Seerr issue counts by status. Turns amber when there are any.' },

  // ---- calendar
  { id: 'calendar', name: 'Calendar', route: '/api/widgets/calendar', icon: 'calendar', color: CALENDAR, noun: 'releases', main: ['today', 'upcoming', '^(count|total)$'], tip: 'Arr releases today and upcoming.' },
  { id: 'today', name: 'Releases Today', route: '/api/widgets/today', icon: 'calendar', color: CALENDAR, noun: 'releases', main: ['^(count|total|today)$'], tip: 'Arr releases due today.' },

  // ---- automation and ops
  { id: 'transcodes', name: 'Tdarr', route: '/api/widgets/transcodes', icon: 'gear', color: OPS, main: ['active', 'queue', 'error'], tip: 'Tdarr active, queued and error counts.' },
  { id: 'maintainerr', name: 'Maintainerr', route: '/api/widgets/maintainerr', icon: 'trash', color: OPS, main: ['reclaim', 'collection', '^(count|total)$'], tip: 'Maintainerr cleanup counts and reclaimable size.' },
  { id: 'health', name: 'Health', route: '/api/widgets/health', icon: 'health', color: HEALTH, main: ['^(ok|healthy)$', 'jellyfin', 'status'], tip: 'Digest, live Jellyfin ping and backup hint. Goes red when a health flag is false.' },
  { id: 'jellyfinstatus', name: 'Jellyfin', route: '/api/jellyfin/status', icon: 'health', color: HEALTH, main: ['^(ok|reachable|online)$', 'version', 'status'], tip: 'Live Jellyfin reachability and version.' },
  { id: 'digest', name: 'Ops Digest', route: '/api/widgets/digest', icon: 'list', color: OPS, noun: 'items', warnPositive: true, main: ['^(count|total|items|attention)$'], tip: 'Ops digest items that need attention.' },
  { id: 'repair', name: 'Repair', route: '/api/widgets/repair', icon: 'gear', color: OPS, warnPositive: true, main: ['missing', 'unmatched', '^(count|total)$'], tip: 'Missing posters, runtime and unmatched imports.' },
  { id: 'invites', name: 'Invites', route: '/api/widgets/invites', icon: 'plus', color: OPS, noun: 'invites', main: ['^(count|total|invites)$'], tip: 'Cached Wizarr invite links.' },
  { id: 'autobrr', name: 'autobrr', route: '/api/widgets/autobrr', icon: 'list', color: OPS, noun: 'hits', main: ['^(count|total|hits)$'], tip: 'Cached autobrr release hits.' },
  { id: 'automation', name: 'Integrations', route: '/api/widgets/automation', icon: 'gear', color: OPS, main: ['^(ok|failed|failing|count|total)$'], tip: 'Latest integration health results.' },
  { id: 'webhooks', name: 'Webhooks', route: '/api/widgets/webhooks', icon: 'list', color: OPS, noun: 'deliveries', main: ['^(count|total)$'], tip: 'Recent webhook deliveries.' },
  { id: 'jobs', name: 'Glance Jobs', route: '/api/widgets/jobs', icon: 'clock', color: OPS, noun: 'jobs', main: ['running', '^(count|total)$'], tip: 'Latest JellyGlance task runs.' },
  { id: 'jellyfinjobs', name: 'Jellyfin Tasks', route: '/api/widgets/jellyfin-jobs', icon: 'clock', color: OPS, noun: 'tasks', main: ['running', '^(count|total)$'], tip: 'Live Jellyfin scheduled tasks.' },
  { id: 'newsletter', name: 'Newsletter', route: '/api/widgets/newsletter', icon: 'list', color: OPS, main: ['next', 'last', 'sent'], tip: 'Last newsletter send and next digest.' },
  { id: 'backup', name: 'Backup', route: '/api/widgets/backup', icon: 'storage', color: OPS, main: ['last', 'status', 'destination'], tip: 'Last backup hint and destination kind.' },

  // ---- overview, custom and control
  { id: 'homepage', name: 'Snapshot', route: '/api/widgets/homepage', icon: 'eye', color: PLAYBACK, main: ['sessionsToday', 'sessions', 'downloads'], tip: 'The all-in-one dashboard snapshot. Press to step through every value.' },
  { id: 'custom', name: 'Custom', route: '', icon: 'eye', color: OPS, main: [], tip: 'Any JellyGlance widget route and any field in it. Set the route in the key settings.' },
  { id: 'stop', name: 'Stop Stream', route: '/api/widgets/nowplaying', icon: 'stop', color: DANGER, noun: 'streams', hold: true, itemsOnly: true, main: [], tip: 'Press to pick a stream, hold to stop it. Needs a widgets-write or full API key.' },
];
