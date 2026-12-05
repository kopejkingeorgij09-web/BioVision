(() => {
  const report = async (stage, detail) => {
    const result = await fetch('http://127.0.0.1:49192/progress', {
      method:'POST', headers:{'Content-Type':'text/plain'}, body:JSON.stringify({stage,detail})
    });
    if (!result.ok) throw Error(`QA observer status ${result.status}`);
  };
  async function waitFor(get, step) {
    for (let i=0; i<250; i++) {
      const value = get();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve,200));
    }
    throw Error(`Timed out while waiting for ${step}`);
  }
  const nativeStatus = window.zovUpdateStatus;
  let state;
  window.zovUpdateStatus = next => {
    state = next;
    nativeStatus(next);
    void report('native-status', next);
  };
  void (async () => {
    await waitFor(() => B.dailyNote && document.querySelector('#main .page'), 'old app boot');
    const date = '2021-02-13';
    const entry = 'QA private daily text 1132';
    const testing = 'QA separate testing text 1132';
    const legacy = 'QA legacy notebook text 1132';
    const saved = B.writeDailyNote(date, {base:B.dailyNote(date)}, {text:entry, html:`<h3>${entry}</h3>`});
    const checked = B.writeTestNote(date, {base:B.testNote(date)}, testing);
    B.saveDay('2021-02-12', {notebook:legacy});
    if (!saved || !checked || !B.persistLocal() || B.dailyNote(date).html !== `<h3>${entry}</h3>` ||
        B.testNote(date).text !== testing) throw Error('Could not write old profile records');
    await report('old-profile-saved', {date,entry,testing,legacy});
    location.hash = '#/settings';
    const button = await waitFor(() => state?.current === '1.1.32' &&
      document.querySelector('#main [data-act=updateCheck]'), 'native 1.1.32 settings');
    button.click();
    const installButton = () => document.querySelector('#main [data-act=updateInstall]');
    await waitFor(() => {
      if (state?.status === 'error' || state?.status === 'current') throw Error(state.message);
      return state?.status === 'available' && state.message.includes('1.1.33') && installButton();
    }, 'available public build 1.1.33');
    await report('install-click', state);
    const install = installButton();
    if (!install) throw Error('Install button disappeared');
    install.click();
  })().catch(error => report('fail', error.message));
})();
