import fs from 'node:fs';
import * as pe from 'pe-library';
import * as resedit from 'resedit';
const [input, output, iconPath] = process.argv.slice(2);
const exe = pe.NtExecutable.from(fs.readFileSync(input), {ignoreCert:true});
const res = pe.NtExecutableResource.from(exe);
const icon = resedit.Data.IconFile.from(fs.readFileSync(iconPath));
const groups = resedit.Resource.IconGroupEntry.fromEntries(res.entries);
if (!groups.length) throw Error('Electron application icon missing');
for (const group of groups) {
  resedit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icon.icons.map(item => item.data));
}
const versions = resedit.Resource.VersionInfo.fromEntries(res.entries);
if (!versions.length) throw Error('Electron version info missing');
for (const version of versions) {
  for (const language of version.getAvailableLanguages()) {
    version.setFileVersion(1,1,1,18,language.lang);
    version.setProductVersion(1,1,1,18,language.lang);
    version.setStringValues(language,{
      FileDescription:'Поля · Ученик', ProductName:'Поля · Ученик', InternalName:'PolyaStudent',
      OriginalFilename:'PolyaStudent.exe', CompanyName:'Поля', ProductVersion:'1.1.2', FileVersion:'1.1.2.19'
    });
  }
  version.outputToResourceEntries(res.entries);
}
res.outputResource(exe);
fs.writeFileSync(output, Buffer.from(exe.generate()));
