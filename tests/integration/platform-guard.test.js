import test from 'node:test';
import assert from 'node:assert/strict';
import { assertAutomationTarget } from '../../server/lib/security.js';
import { validateRunConfig } from '../../server/testing/validator.js';

test('automation targets on third-party platforms are refused', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.tiktok.com/@someone/video/1',
    'https://www.instagram.com/reel/abc/',
    'https://www.twitch.tv/someone',
    'https://vimeo.com/12345',
  ]) {
    const result = assertAutomationTarget(url);
    assert.equal(result.ok, false, `${url} should be refused`);
    assert.match(result.reason, /third-party platform|Multi View/i);
  }
});

test('your own site and lookalike domains are still allowed', () => {
  for (const url of [
    'https://example.com/',
    'https://notyoutube.com/',
    'https://youtube.com.example.org/',
    'https://my-youtube-clone.test/',
  ]) {
    assert.equal(assertAutomationTarget(url).ok, true, `${url} should be allowed`);
  }
});

test('run validation surfaces the platform refusal on the startUrls field', async () => {
  const result = await validateRunConfig({
    mode: 'pageview',
    startUrls: ['https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    authorised: true,
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.startUrls, /third-party platform/i);
});

test('a mixed list is refused when any entry is a blocked platform', async () => {
  const result = await validateRunConfig({
    mode: 'stress',
    startUrls: ['https://example.com/', 'https://youtu.be/dQw4w9WgXcQ'],
    authorised: true,
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.startUrls, /youtu\.be|third-party/i);
});
