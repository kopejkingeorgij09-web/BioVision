const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const page = {window:{}, document:{baseURI:'https://example.test/bamboo/'}, URL, atob};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/focus-grove.js'), 'utf8'), page);
const {sunlight} = page.window.FocusGrove;
const moscow = {latitude:55.7558, longitude:37.6173};

test('solar lighting follows place, date and time across noon, night and the polar circle', () => {
  const sunAt = (instant, place = moscow) => sunlight(new Date(instant), place);
  const summer = sunAt('2026-06-21T09:32:00Z');
  const winter = sunAt('2026-12-21T09:28:00Z');
  const elevation = light => Math.asin(light.sun[1]) * 180 / Math.PI;
  assert.ok(Math.abs(elevation(summer) - 57.7) < 1);
  assert.ok(Math.abs(elevation(winter) - 10.8) < 1);
  assert.ok(sunAt('2026-03-20T05:30:00Z').sun[0] > 0, 'sun rises in the east');
  assert.ok(sunAt('2026-03-20T13:30:00Z').sun[0] < 0, 'sun sets in the west');
  const midnight = sunAt('2026-12-21T21:28:00Z');
  assert.ok(midnight.daylit < winter.daylit);
  assert.ok(sunAt('2026-06-21T00:00:00Z',{latitude:80, longitude:0}).sun[1] > 0);
  assert.ok(sunAt('2026-12-21T12:00:00Z',{latitude:80, longitude:0}).sun[1] < 0);
  const east = sunAt('2026-03-20T00:00:00Z',{latitude:0,longitude:180});
  const west = sunAt('2026-03-20T00:00:00Z',{latitude:0,longitude:0});
  assert.ok(east.sun[1] > .99 && west.sun[1] < -.99);
});
