/* The clearing and the Android widget both observe the sky over Moscow. */
(() => {
  'use strict';
  const clock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'});
  function setting(){
    const {sunrise,sunset}=window.FocusGrove.solarDay();
    const minutes=value=>clock.format(Math.round(value.getTime()/60000)*60000);
    return `<details class="gr-location"><summary>Солнце на поляне · Москва</summary>
      <p class="hint">Сегодня восход в ${minutes(sunrise)}, закат в ${minutes(sunset)} по московскому времени.</p></details>`;
  }
  B.groveLocation={current:()=>window.FocusGrove.moscow,setting};
})();
