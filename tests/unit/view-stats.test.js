import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePublicViewCount } from '../../server/lib/view-stats.js';

test('reads the exact count from ytInitialPlayerResponse', () => {
  const html = '<script>var ytInitialPlayerResponse = {"videoDetails":{"viewCount":"1848322978"}};</script>';
  assert.equal(parsePublicViewCount(html), 1848322978);
});

test('reads the itemprop interactionCount meta tag', () => {
  const html = '<meta itemprop="interactionCount" content="4211">';
  assert.equal(parsePublicViewCount(html), 4211);
});

test('reads a formatted simpleText counter', () => {
  const html = '{"viewCount":{"simpleText":"1,234 views"}}';
  assert.equal(parsePublicViewCount(html), 1234);
});

test('scales a compact counter', () => {
  assert.equal(parsePublicViewCount('"shortViewCount":{"simpleText":"1.2M views"}'), 1200000);
  assert.equal(parsePublicViewCount('"shortViewCount":{"simpleText":"15K views"}'), 15000);
  assert.equal(parsePublicViewCount('"shortViewCount":{"simpleText":"2.5B views"}'), 2500000000);
});

test('prefers the exact count when both shapes are present', () => {
  const html = '"shortViewCount":{"simpleText":"1.2M views"},"viewCount":"1234567"';
  assert.equal(parsePublicViewCount(html), 1234567);
});

test('returns null when no counter is present', () => {
  assert.equal(parsePublicViewCount('<html><body>consent required</body></html>'), null);
  assert.equal(parsePublicViewCount(''), null);
  assert.equal(parsePublicViewCount(null), null);
  assert.equal(parsePublicViewCount(undefined), null);
});

test('ignores a non-numeric count', () => {
  assert.equal(parsePublicViewCount('"viewCount":"abc"'), null);
});
