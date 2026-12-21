import express from 'express';
import { config } from '../config.js';
import { FOOTER_COLUMNS, NAV_LINKS, PAGES, getPage } from '../pages.js';

function breadcrumbLd(page) {
  if (!page.breadcrumb?.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [{ name: 'Home', path: '/' }, ...page.breadcrumb].map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: `${config.publicBaseUrl}${item.path === '/' ? '' : item.path}`,
    })),
  };
}

function jsonLdFor(page) {
  const base = config.publicBaseUrl;
  const url = `${base}${page.path === '/' ? '' : page.path}`;
  const blocks = [];
  if (page.path === '/') {
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: config.siteName,
      url: base,
      description: page.description,
      inLanguage: 'en',
    });
  }
  if (page.path === '/multi-view' || page.path === '/browser-testing') {
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: page.path === '/multi-view' ? `${config.siteName} YouTube Multi View` : `${config.siteName} Browser Testing Lab`,
      applicationCategory: 'MultimediaApplication',
      operatingSystem: 'Any modern browser',
      url,
      description: page.description,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      isAccessibleForFree: true,
    });
  }
  if (page.path.startsWith('/guides/')) {
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: page.title,
      description: page.description,
      url,
      author: { '@type': 'Organization', name: config.siteName, url: base },
      publisher: { '@type': 'Organization', name: config.siteName, url: base },
      inLanguage: 'en',
    });
  }
  const breadcrumb = breadcrumbLd(page);
  if (breadcrumb) blocks.push(breadcrumb);
  return blocks;
}

const NOT_FOUND = {
  path: '/404',
  template: '404',
  title: 'Page not found | SyncLoom',
  description: 'The page you requested does not exist. Use the navigation to find the multi-view studio or the browser testing lab.',
  breadcrumb: [],
  noindex: true,
};

const TOOL_SCRIPTS = {
  '/multi-view': [
    { src: '/js/lib/yt.js' },
    { src: '/js/multi-view.js', module: true },
  ],
  '/browser-testing': [{ src: '/js/testing.js', module: true }],
  '/contact': [{ src: '/js/contact.js', module: true }],
  '/view-tracker': [{ src: '/js/view-tracker.js', module: true }],
};

function baseLocals(page) {
  const canonical = `${config.publicBaseUrl}${page.path === '/' ? '' : page.path}`;
  return {
    page: { ...page, scripts: TOOL_SCRIPTS[page.path] || [] },
    canonical,
    navLinks: NAV_LINKS,
    footerColumns: FOOTER_COLUMNS,
    site: {
      name: config.siteName,
      baseUrl: config.publicBaseUrl,
      description: PAGES[0].description,
      adsense: config.adsense,
      contactEmail: config.contactToEmail,
    },
    year: new Date().getFullYear(),
    jsonLd: jsonLdFor(page),
    allowAds: config.adsense.enabled,
  };
}

export function pageRoutes() {
  const router = express.Router();

  router.get('/s/:id', (req, res) => {
    res.redirect(302, `/multi-view?s=${encodeURIComponent(req.params.id)}`);
  });

  for (const page of PAGES) {
    router.get(page.path, (req, res) => {
      res.render(`pages/${page.template}`, baseLocals(page));
    });
  }

  router.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ ok: false, error: 'not_found', message: 'Unknown API endpoint.' });
      return;
    }
    res.status(404).render('pages/404', baseLocals(NOT_FOUND));
  });

  return router;
}

export { getPage, jsonLdFor, baseLocals };
