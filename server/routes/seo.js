import express from 'express';
import { config } from '../config.js';
import { PAGES } from '../pages.js';

export function seoRoutes() {
  const router = express.Router();

  router.get('/robots.txt', (req, res) => {
    res.type('text/plain').send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        '',
        `Sitemap: ${config.publicBaseUrl}/sitemap.xml`,
        '',
      ].join('\n'),
    );
  });

  router.get('/sitemap.xml', (req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const urls = PAGES.filter((page) => !page.noindex)
      .map((page) => {
        const loc = `${config.publicBaseUrl}${page.path === '/' ? '' : page.path}`;
        return [
          '  <url>',
          `    <loc>${loc}</loc>`,
          `    <lastmod>${today}</lastmod>`,
          `    <changefreq>${page.changefreq || 'monthly'}</changefreq>`,
          `    <priority>${(page.priority ?? 0.5).toFixed(2)}</priority>`,
          '  </url>',
        ].join('\n');
      })
      .join('\n');
    res
      .type('application/xml')
      .send(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
      );
  });

  router.get('/ads.txt', (req, res) => {
    if (!config.adsense.enabled || !config.adsense.client) {
      res.type('text/plain').status(404).send('# AdSense is not enabled for this deployment.\n');
      return;
    }
    const publisher = config.adsense.client.replace(/^ca-/, '');
    res.type('text/plain').send(`google.com, ${publisher}, DIRECT, f08c47fec0942fa0\n`);
  });

  return router;
}
