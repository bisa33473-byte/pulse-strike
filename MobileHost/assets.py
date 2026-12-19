from pathlib import Path as P
import shutil,re,sys
src=P(sys.argv[1]);dest=P(sys.argv[2])
dest.mkdir(parents=True,exist_ok=True)
for fn in ['style.css','boundary-ui.css','vendor/lan-qr.js','manifest.webmanifest','version.json','script.js','geology.js','content-v82.js','boundary-ui.js','pwa.js','network.js','network-diagnostics.js','updater.js','repair.html']:
 (dest/fn).parent.mkdir(exist_ok=True);shutil.copy(src/fn,dest/fn)
shutil.copytree(src/'assets',dest/'assets',dirs_exist_ok=True)
html=(src/'index.html').read_text().replace('<html ','<html data-front-lan="1" ').replace('</head>','<script src="./vendor/lan-qr.js"></script></head>')
html=re.sub('<script src="./(account|social).js.*?</script>','',html)
html=html.replace('<head>',"""<head><meta http-equiv="Content-Security-Policy" content="connect-src 'self'; img-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; object-src 'none'">""")
(dest/'index.html').write_text(html)
(dest/'pwa.js').write_text((src/'pwa.js').read_text().replace('  initServiceWorker();',''))
js=(src/'script.js').read_text()
(dest/'engine.js').write_text(js[js.index('const Frontier='):js.index('// Optional local network host')]+P('engine.js').read_text())
(dest/'engine.html').write_text('<!doctype html><meta charset="utf-8"><script src="geology.js"></script><script src="engine.js"></script>')
