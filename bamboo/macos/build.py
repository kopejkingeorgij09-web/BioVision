from pathlib import Path
import os, subprocess, shutil, plistlib
repo=Path(__file__).resolve().parents[2]
from tempfile import TemporaryDirectory
import argparse
parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,default=Path.home()/'Downloads');args=parser.parse_args()
app_name='не хуйня'
out=args.output/(app_name+'.app')
exe=out/'Contents/MacOS';resources=out/'Contents/Resources/Web'
exe.mkdir(parents=True,exist_ok=True);resources.mkdir(parents=True,exist_ok=True)
for old in [out/'Contents/PlugIns/Focus.appex', resources/'bamboo'/'focus', resources/'bamboo'/'js', resources/'shad']:
 if old.is_dir():shutil.rmtree(old)
for old in [resources/'bamboo'/'focus.css', resources/'bamboo'/'grove.css']:
 old.unlink(missing_ok=True)
for name in ['bamboo','bioviz/x']:
 dst=resources/name;dst.mkdir(parents=True,exist_ok=True)
 if name=='bamboo':
  for entry in ['style.css','calendar.css','board.css','notes-library.css','notes-map.css','js','icons','manifest.webmanifest']:
   src=repo/name/entry
   if src.is_dir():shutil.copytree(src,dst/entry,dirs_exist_ok=True,ignore=shutil.ignore_patterns('sport.js','shad-stage.js'))
   else:shutil.copy2(src,dst/entry)
  html=(repo/name/'index.html').read_text();html='\n'.join(x for x in html.splitlines() if 'fonts.googleapis.com' not in x and 'fonts.gstatic.com' not in x)
  html=html.replace('</body>','<script src="app-updates.js"></script></body>');(dst/'index.html').write_text(html)
  shutil.copy2(repo/'bamboo/android/web/app-updates.js',dst/'app-updates.js')
 else:shutil.copy2(repo/name/'cloud.js',dst/'cloud.js')
info={'CFBundleIdentifier':'org.biovision.zovlesa.mac','CFBundleName':app_name,'CFBundleDisplayName':app_name,'CFBundleExecutable':'ZovLesa','CFBundlePackageType':'APPL','CFBundleShortVersionString':'1.1.41','CFBundleVersion':'47','CFBundleIconFile':'AppIcon.icns','LSMinimumSystemVersion':'12.0','NSHighResolutionCapable':True,'NSAppTransportSecurity':{'NSAllowsLocalNetworking':True}}
shutil.copy2(repo/'bamboo/macos/AppIcon.icns',resources.parent/'AppIcon.icns')
(out/'Contents/Info.plist').write_bytes(plistlib.dumps(info))
scratch_dir=TemporaryDirectory()
scratch=Path(scratch_dir.name)
for arch in ['arm64','x86_64']:
 subprocess.run(['xcrun','swiftc',str(repo/'bamboo/macos/main.swift'),'-O','-target',arch+'-apple-macosx12.0','-framework','AppKit','-framework','WebKit','-framework','Network','-framework','CryptoKit','-o',scratch/('ZovLesa-'+arch)],check=True)
subprocess.run(['lipo','-create',scratch/'ZovLesa-arm64',scratch/'ZovLesa-x86_64','-output',str(exe/'ZovLesa')],check=True)
subprocess.run(['codesign','--force','--sign','-',str(out)],check=True)
subprocess.run(['codesign','--verify','--deep','--strict',str(out)],check=True)
# Updaters through 1.1.37 look for this exact path in the archive.
update_bundle=scratch/'Зов леса.app'
subprocess.run(['ditto',str(out),str(update_bundle)],check=True)
subprocess.run(['ditto','-c','-k','--sequesterRsrc','--keepParent',str(update_bundle),str(args.output/f"Zov-Lesa-macOS-{info['CFBundleShortVersionString']}.zip")],check=True)
# The existing CI job launches the app through the legacy output path.
if os.environ.get('GITHUB_ACTIONS') == 'true':
 legacy_path=args.output/update_bundle.name
 subprocess.run(['ditto',str(update_bundle),str(legacy_path)],check=True)
print(out)
