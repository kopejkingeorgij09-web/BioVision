(function(){
const {courses,webinars}=B.shadCatalog;
const byId=new Map(webinars.map(webinar=>[webinar.n,webinar]));
const fields=Object.freeze({watched:'Посмотрено',homework:'ДЗ сделано'});
const progressKey=(n,field)=>'shadProgress_'+n+'_'+field;

function checked(n,field){
  return B.get(progressKey(n,field))?.done ?? !!B.legacyShadProgress(n)?.[field];
}
B.inputs.shadProgress=(el,event)=>{
  const n=Number(el.dataset.n), field=el.dataset.field;
  if(event.type!=='change' || !byId.has(n) || !Object.hasOwn(fields,field))return;
  // Keep an explicit unchecked state so later legacy recovery cannot replace it.
  B.put(progressKey(n,field),{done:el.checked},true);
};

function row(webinar){
  const {n,code,title,lessonId}=webinar, label=B.esc(title);
  return `<li class="shad-lesson">
    <div><small>${B.esc(code)}</small><a class="shad-lesson-link" href="https://lms.profimatika.ru/school/lesson/${lessonId}" target="_blank" rel="noopener">${label}</a></div>
    <div class="shad-marks">${Object.entries(fields).map(([field,text])=>`
      <label><input type="checkbox" data-in="shadProgress" data-n="${n}" data-field="${field}" aria-label="${text} · ${label}" ${checked(n,field)?'checked':''}>${text}</label>`).join('')}</div>
  </li>`;
}

B.views.shad={
  title:'ШАД',
  render(course){
    if(!Object.hasOwn(courses,course)){
      return `<div class="page shad-tracker"><header class="page-h"><h1>ШАД</h1></header>
        <nav class="shad-folders" aria-label="Предметы">${Object.entries(courses).map(([key,title])=>
          `<a class="card shad-folder" href="#/shad/${key}">${B.icon('book')}<span>${B.esc(title)}</span>${B.icon('right')}</a>`).join('')}</nav>
      </div>`;
    }
    return `<div class="page shad-tracker"><header class="page-h">
      <div><a class="shad-back" href="#/shad">${B.icon('left')} Все предметы</a><h1>${B.esc(courses[course])}</h1></div>
    </header><ul class="shad-lessons">${webinars.filter(item=>item.course===course).map(row).join('')}</ul></div>`;
  }
};
})();
