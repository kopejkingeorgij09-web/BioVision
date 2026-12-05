import { button, element } from './text.js';

const page = new URL('../python/turtle/frame.html',import.meta.url);
const mouseExample = 'da1d5d3ebc70b52204cb35854bc2552488f104991618b3db37688b910d7d8f55';

export function courseTurtle(cell) {
  const marker=cell?.metadata.polyaPlayground;
  return cell?.cell_type === 'code' && marker?.stepId === 1983115 && [1,2,3].includes(marker.index) ? marker : null;
}

// The original mouse example requests RGB components in the range 0–255.
async function usesByteColor(marker, source) {
  if (marker.index !== 3 || marker.sha256 !== mouseExample) return false;
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('') === mouseExample;
}

export function turtlePanel(getCell) {
  const root=element('div',undefined,'py-turtle');
  const stopButton=button('Остановить черепашку', stop);
  const notice=element('p',undefined,'muted');
  notice.setAttribute('role','status');
  let session;
  function stop() {
    session?.abort.abort();
    session?.frame.remove();
    session=null;
    stopButton.hidden=true;
    notice.hidden=true;
  }
  async function run() {
    stop();
    const cell=getCell(), marker=courseTurtle(cell);
    if (!marker || window.NotesAndroid) return;
    const source=cell.source, abort=new AbortController(), frame=element('iframe');
    session={abort,frame};
    frame.title='Черепашья графика Python';
    frame.setAttribute('sandbox','allow-scripts');
    frame.setAttribute('allow',"camera 'none'; microphone 'none'; geolocation 'none'; fullscreen 'none'; clipboard-read 'none'; clipboard-write 'none'; autoplay 'none'");
    frame.referrerPolicy='no-referrer';
    stopButton.hidden=false;
    try {
      const rgb255=await usesByteColor(marker,source);
      if (abort.signal.aborted) return;
      frame.addEventListener('load',()=>{
        if (abort.signal.aborted || !frame.isConnected) return;
        frame.focus({preventScroll:true});
        // Only this sandbox receives its cell text. There is no message handler or port from the guest.
        frame.contentWindow.postMessage({type:'polya-turtle-run',source,rgb255},'*');
      },{once:true,signal:abort.signal});
      if (window.NotesMac) frame.src=page.href;
      else {
        // Fetch the fixed, self-contained document through the app's offline cache.
        const response=await fetch(page,{signal:abort.signal,credentials:'omit'});
        if (!response.ok) throw new Error('HTTP '+response.status);
        frame.srcdoc=await response.text();
      }
      if (!abort.signal.aborted) root.append(frame);
    } catch (error) {
      if (abort.signal.aborted) return;
      stop();
      notice.textContent='Не удалось открыть черепашью графику: '+error.message;
      notice.hidden=false;
    }
  }
  root.append(button('Запустить черепашку',run),stopButton,notice);
  stop();
  return {root,stop};
}
