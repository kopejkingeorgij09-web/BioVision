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

test('low sun keeps its astronomical direction and the night has only ambient light', () => {
  const winterDay = Date.parse('2026-12-01T04:00:00Z');
  const morning = Array.from({length: 240}, (_, minute) =>
    sunlight(new Date(winterDay + minute * 60000), moscow));
  const horizon = morning.find(light => light.sun[1] > .007 && light.sun[1] < .035);
  assert.ok(horizon, 'the sample includes sunrise');
  assert.ok(horizon.direct > 0 && horizon.direct < 1);
  assert.deepEqual(horizon.light, horizon.sun, 'no minimum altitude that shortens shadows at sunrise');
  assert.ok(morning.some(light => light.sun[1] < 0 && light.daylit > 0), 'includes civil twilight');
  for (const light of morning.filter(light => light.sun[1] <= 0)) {
    assert.equal(light.direct, 0);
    assert.ok(light.beam.every(value => value === 0));
    assert.ok(light.ambient.every(value => value > 0));
  }
});

test('Moscow sunrise and sunset agree with the December ephemeris, including near local midnight', () => {
  // https://www.timeanddate.com/sun/russia/moscow?month=12&year=2026
  const {solarDay, sunlight} = page.window.FocusGrove;
  const expectedRise = Date.parse('2026-12-06T08:42:00+03:00');
  const expectedSet = Date.parse('2026-12-06T15:58:00+03:00');
  for (const instant of ['2026-12-05T21:01Z', '2026-12-06T20:59Z']) {
    const {sunrise,sunset} = solarDay(new Date(instant));
    assert.ok(Math.abs(sunrise - expectedRise) < 60000);
    assert.ok(Math.abs(sunset - expectedSet) < 60000);
    assert.ok(Math.abs(Math.asin(sunlight(sunrise).sun[1])*180/Math.PI + .833) < .01);
  }
  const noon = sunlight(new Date('2026-12-06T12:20:00+03:00'));
  assert.ok(Math.abs(Math.asin(noon.sun[1])*180/Math.PI - 11.8) < .15);
  const horizon = sunlight(new Date(expectedRise));
  assert.ok(horizon.disk[1] > horizon.sun[1], 'atmospheric refraction lifts the apparent solar disc');
});

test('forest settings and widget snapshot use Moscow with old coordinates present', () => {
  const context = {window:page.window, B:{}, Intl, localStorage:{getItem:()=>JSON.stringify({latitude:0,longitude:-100})}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/grove-location.js'), 'utf8'), context);
  assert.deepEqual({...context.B.groveLocation.current()},moscow);
  assert.match(context.B.groveLocation.setting(),/восход в \d\d:\d\d, закат в \d\d:\d\d по московскому времени/);
});
