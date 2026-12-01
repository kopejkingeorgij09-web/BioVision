/* The grove uses a location on this device to calculate its solar position. */
(() => {
  'use strict';
  const key = 'zov.grove.coordinates';
  const moscow = {latitude:55.7558, longitude:37.6173};
  function valid(point) {
    return Number.isFinite(point?.latitude) && Math.abs(point.latitude) <= 90 &&
      Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
  }
  function current() {
    try {
      const point = JSON.parse(localStorage.getItem(key));
      if (valid(point)) return point;
    } catch {}
    return moscow;
  }
  function label(point) {
    return point.latitude === moscow.latitude && point.longitude === moscow.longitude
      ? 'Москва' : point.latitude.toFixed(2) + '°, ' + point.longitude.toFixed(2) + '°';
  }
  function setting() {
    const point = current();
    return `<details class="gr-location"><summary>Солнце на поляне · <span data-place-name>${label(point)}</span></summary>
      <p class="hint">Время восхода, заката и направление теней зависят от координат. Место хранится на этом устройстве.</p>
      <div class="fr-sheet-fields">
      <label class="field">Широта<input data-lat inputmode="decimal" value="${point.latitude}"></label>
      <label class="field">Долгота<input data-lon inputmode="decimal" value="${point.longitude}"></label></div>
      <div class="row wrap"><button type="button" class="btn" data-act="groveSetLocation">Применить координаты</button>
      ${navigator.geolocation && !(window.webkit?.messageHandlers?.ZovApp || window.ZovAndroid || window.ZovFocus) ? '<button type="button" class="btn ghost" data-act="groveDetectLocation">Моё местоположение</button>' : ''}</div>
      <small class="hint" role="status" data-place-status></small></details>`;
  }
  function save(box, point) {
    const status = box.querySelector('[data-place-status]');
    if (!valid(point)) {
      status.textContent = 'Широта должна быть от −90 до 90°, долгота от −180 до 180°.';
      return;
    }
    try { localStorage.setItem(key, JSON.stringify(point)); }
    catch { status.textContent = 'Не удалось сохранить координаты на устройстве.'; return; }
    box.querySelector('[data-lat]').value = point.latitude;
    box.querySelector('[data-lon]').value = point.longitude;
    box.querySelector('[data-place-name]').textContent = label(point);
    status.textContent = 'Освещение обновлено.';
    B.focus?.mountGrove();
    if(window.ZovReminder)window.dispatchEvent(new Event('zov-grove-location'));
  }
  B.acts.groveSetLocation = el => {
    const box = el.closest('details');
    const read = selector => {
      const value = box.querySelector(selector).value.trim().replace(',', '.');
      return value ? Number(value) : NaN;
    };
    save(box, {latitude:read('[data-lat]'), longitude:read('[data-lon]')});
  };
  B.acts.groveDetectLocation = el => {
    const box = el.closest('details');
    const status = box.querySelector('[data-place-status]');
    el.disabled = true;
    status.textContent = 'Определяем координаты…';
    navigator.geolocation.getCurrentPosition(({coords}) => {
      if (!el.isConnected) return;
      el.disabled = false;
      save(box, {latitude:Number(coords.latitude.toFixed(3)), longitude:Number(coords.longitude.toFixed(3))});
    }, () => {
      el.disabled = false;
      status.textContent = 'Определить место не удалось. Введите координаты вручную.';
    }, {timeout:10000, maximumAge:600000});
  };
  B.groveLocation = {current, setting};
})();
