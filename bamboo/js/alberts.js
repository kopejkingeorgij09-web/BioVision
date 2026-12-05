/* Historical reading records used by experience, reports and older backups. */
(function(){
// The historical merge uses the first and last pages of this PDF. Its table of contents is display data.
const A=B.alberts={book:Object.freeze({firstPage:18,pages:796})}, KEY='study_alberts';
const manual=()=>Object.assign({start:'2026-11-16',deadline:'2026-12-31',current:17,records:[]},B.get(KEY)||{});
let cachedManual,cachedReader,cached;
A.state=()=>{
 const source=B.get(KEY),reader=B.get('study_alberts_reader');
 if(!cached||cachedManual!==source||cachedReader!==reader){
  cached=AlbertsPlan.withReader(A.book,manual(),reader);
  cachedManual=source;cachedReader=reader;
 }
 return cached;
};
A.pagesOn=date=>AlbertsPlan.pagesOn(A.state(),date);
function migrate(){
 const h=B.get('h_read');
 if(h?.auto==='read'&&['Чтение','Молбио'].includes(h.name))B.put('h_read',Object.assign({},h,{name:'Молбио',auto:'molbio',molbioSince:'2026-11-16'}));
}
B.on('change',migrate);migrate();
})();
