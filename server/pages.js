/**
 * Page registry: single source of truth for routing, navigation, SEO metadata
 * and the sitemap. Every entry maps to views/pages/<template>.ejs.
 */

export const PAGES = [
  {
    path: '/',
    template: 'home',
    nav: 'Home',
    title: 'SyncLoom — Synchronised YouTube Multi View & Browser Testing Lab',
    description:
      'Watch up to 16 YouTube videos side by side with millisecond audio-cue sync, loops and timed sessions. Plus an authorised browser-testing lab with honest, verifiable reports.',
    priority: 1.0,
    changefreq: 'weekly',
    breadcrumb: [],
  },
  {
    path: '/multi-view',
    template: 'multi-view',
    nav: 'YouTube Multi View',
    navKey: 'multi-view',
    title: 'YouTube Multi View — Sync Up to 16 Videos Free | SyncLoom',
    description:
      'Add YouTube links, Shorts or channel uploads, set audio cues, and play every video in perfect sync. Free, no login, with loops, custom session length, share links and nine grid layouts.',
    priority: 0.95,
    changefreq: 'weekly',
    breadcrumb: [{ name: 'YouTube Multi View', path: '/multi-view' }],
  },
  {
    path: '/browser-testing',
    template: 'browser-testing',
    nav: 'Browser Testing',
    navKey: 'browser-testing',
    title: 'Browser Testing Lab — Pageview, Player & Load Tests | SyncLoom',
    description:
      'Run authorised pageview checks, verify that video players actually play, and measure latency under load. Isolated browser contexts, strict validation and structured reports you can download.',
    priority: 0.95,
    changefreq: 'weekly',
    breadcrumb: [{ name: 'Browser Testing', path: '/browser-testing' }],
  },
  {
    path: '/view-tracker',
    template: 'view-tracker',
    nav: 'View Tracker',
    navKey: 'view-tracker',
    title: 'YouTube View Tracker — Read the Public Counter Honestly | SyncLoom',
    description:
      'Track the public view count of your own YouTube videos over time. Snapshots are read from YouTube, stored on your server, and shown as verifiable deltas. Read-only by design.',
    priority: 0.7,
    changefreq: 'weekly',
    breadcrumb: [{ name: 'View Tracker', path: '/view-tracker' }],
  },
  {
    path: '/how-it-works',
    template: 'how-it-works',
    nav: 'How It Works',
    title: 'How SyncLoom Works — Synchronisation and Test Execution Explained',
    description:
      'A technical walkthrough of audio-cue synchronisation, drift correction, loop and session timers, isolated browser contexts, verification thresholds and report generation.',
    priority: 0.8,
    changefreq: 'monthly',
    breadcrumb: [{ name: 'How It Works', path: '/how-it-works' }],
  },
  {
    path: '/features',
    template: 'features',
    nav: 'Features',
    title: 'Features — Multi View, Sync Engine, Loops and Testing Modes',
    description:
      'Every capability in SyncLoom, what it does, and the limits it respects: nine layouts, per-player controls, cue-based sync, session timers, crawl limits, stress metrics and more.',
    priority: 0.8,
    changefreq: 'monthly',
    breadcrumb: [{ name: 'Features', path: '/features' }],
  },
  {
    path: '/guides',
    template: 'guides',
    nav: 'Guides',
    title: 'Guides — Multi View, Sync and Honest Testing Practice | SyncLoom',
    description:
      'Practical guides: synchronising reaction videos, comparing performances, why automated YouTube views are not counted, and how to test your own site without breaking it.',
    priority: 0.75,
    changefreq: 'monthly',
    breadcrumb: [{ name: 'Guides', path: '/guides' }],
  },
  {
    path: '/guides/sync-audio-cues',
    template: 'guide-sync-audio-cues',
    title: 'How to Sync Multiple YouTube Videos With Audio Cues | SyncLoom',
    description:
      'A step-by-step method for lining up reaction videos, covers and dance footage using audio cues, plus how to verify sync and keep it stable during playback.',
    priority: 0.7,
    changefreq: 'monthly',
    breadcrumb: [
      { name: 'Guides', path: '/guides' },
      { name: 'Sync with audio cues', path: '/guides/sync-audio-cues' },
    ],
  },
  {
    path: '/guides/youtube-view-counting',
    template: 'guide-view-counting',
    title: 'Why Automated YouTube Views Are Not Counted (Technical Explanation) | SyncLoom',
    description:
      'What YouTube actually counts, how its view validation works, why headless browsers and datacenter IPs fail, and how to report playback verification honestly instead of faking views.',
    priority: 0.7,
    changefreq: 'monthly',
    breadcrumb: [
      { name: 'Guides', path: '/guides' },
      { name: 'YouTube view counting', path: '/guides/youtube-view-counting' },
    ],
  },
  {
    path: '/guides/safe-load-testing',
    template: 'guide-load-testing',
    title: 'How to Load-Test Your Own Website Safely | SyncLoom',
    description:
      'Choose request volumes, concurrency and stop conditions that produce useful numbers without taking your site down. Includes a checklist and how to read the latency report.',
    priority: 0.7,
    changefreq: 'monthly',
    breadcrumb: [
      { name: 'Guides', path: '/guides' },
      { name: 'Safe load testing', path: '/guides/safe-load-testing' },
    ],
  },
  {
    path: '/faq',
    template: 'faq',
    nav: 'FAQ',
    title: 'Frequently Asked Questions | SyncLoom',
    description:
      'Answers about accounts, limits, synchronisation accuracy, Shorts support, sharing sessions, browser-testing safety, data retention and advertising.',
    priority: 0.75,
    changefreq: 'monthly',
    breadcrumb: [{ name: 'FAQ', path: '/faq' }],
  },
  {
    path: '/about',
    template: 'about',
    nav: 'About',
    title: 'About SyncLoom — Who Builds It and Why',
    description:
      'SyncLoom is an independent, free tool project. Learn what it does, the principles behind it, how it is funded and what it deliberately refuses to do.',
    priority: 0.6,
    changefreq: 'yearly',
    breadcrumb: [{ name: 'About', path: '/about' }],
  },
  {
    path: '/contact',
    template: 'contact',
    nav: 'Contact',
    title: 'Contact SyncLoom — Support, Bug Reports and Feedback',
    description:
      'Report a bug, ask about a feature or raise a legal or privacy question. The contact form stores your message locally and forwards it when a webhook is configured.',
    priority: 0.6,
    changefreq: 'yearly',
    breadcrumb: [{ name: 'Contact', path: '/contact' }],
  },
  {
    path: '/privacy-policy',
    template: 'privacy',
    nav: 'Privacy Policy',
    footer: true,
    title: 'Privacy Policy | SyncLoom',
    description:
      'What SyncLoom stores, where it is stored, how long it is kept, which third parties are involved and how to exercise your data rights.',
    priority: 0.4,
    changefreq: 'yearly',
    breadcrumb: [{ name: 'Privacy Policy', path: '/privacy-policy' }],
  },
  {
    path: '/terms-of-service',
    template: 'terms',
    nav: 'Terms of Service',
    footer: true,
    title: 'Terms of Service | SyncLoom',
    description:
      'The rules for using SyncLoom, including authorised-use requirements for the browser testing lab, acceptable use, intellectual property and liability.',
    priority: 0.4,
    changefreq: 'yearly',
    breadcrumb: [{ name: 'Terms of Service', path: '/terms-of-service' }],
  },
  {
    path: '/disclaimer',
    template: 'disclaimer',
    nav: 'Disclaimer',
    footer: true,
    title: 'Disclaimer | SyncLoom',
    description:
      'SyncLoom is not affiliated with YouTube or Google, does not generate views or engagement, and provides testing results on an as-is basis.',
    priority: 0.4,
    changefreq: 'yearly',
    breadcrumb: [{ name: 'Disclaimer', path: '/disclaimer' }],
  },
  {
    path: '/cookie-policy',
    template: 'cookies',
    nav: 'Cookie Policy',
    footer: true,
    title: 'Cookie Policy | SyncLoom',
    description:
      'How SyncLoom uses local storage and cookies, what the YouTube embed sets, and how advertising cookies behave once AdSense is enabled.',
    priority: 0.4,
    changefreq: 'yearly',
    breadcrumb: [{ name: 'Cookie Policy', path: '/cookie-policy' }],
  },
];

export const PAGE_BY_PATH = new Map(PAGES.map((page) => [page.path, page]));

export const NAV_LINKS = [
  { label: 'Multi View', path: '/multi-view', key: 'multi-view' },
  { label: 'Browser Testing', path: '/browser-testing', key: 'browser-testing' },
  { label: 'How It Works', path: '/how-it-works' },
  { label: 'Features', path: '/features' },
  { label: 'Guides', path: '/guides' },
  { label: 'FAQ', path: '/faq' },
];

export const FOOTER_COLUMNS = [
  {
    title: 'Tools',
    links: [
      { label: 'YouTube Multi View', path: '/multi-view' },
      { label: 'Browser Testing Lab', path: '/browser-testing' },
      { label: 'View Tracker', path: '/view-tracker' },
      { label: 'Features', path: '/features' },
      { label: 'How It Works', path: '/how-it-works' },
    ],
  },
  {
    title: 'Learn',
    links: [
      { label: 'All guides', path: '/guides' },
      { label: 'Sync with audio cues', path: '/guides/sync-audio-cues' },
      { label: 'YouTube view counting', path: '/guides/youtube-view-counting' },
      { label: 'Safe load testing', path: '/guides/safe-load-testing' },
      { label: 'FAQ', path: '/faq' },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'About', path: '/about' },
      { label: 'Contact', path: '/contact' },
      { label: 'Privacy Policy', path: '/privacy-policy' },
      { label: 'Terms of Service', path: '/terms-of-service' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { label: 'Disclaimer', path: '/disclaimer' },
      { label: 'Cookie Policy', path: '/cookie-policy' },
      { label: 'Sitemap', path: '/sitemap.xml' },
    ],
  },
];

export function getPage(pathname) {
  return PAGE_BY_PATH.get(pathname) || null;
}
