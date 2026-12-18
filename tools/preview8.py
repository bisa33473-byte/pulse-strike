import base64,re,mimetypes
from pathlib import Path as P
def data(s):
 return 'data:'+(mimetypes.guess_type(s)[0] or 'application/octet-stream')+';base64,'+base64.b64encode(P(s).read_bytes()).decode()
ht=P('index.html').read_text()
ht=re.sub(r'<link rel="manifest".*?>','',ht)
ht=re.sub(r'<link href="./style.css.*?>',lambda m:'<style>'+P('style.css').read_text()+'</style>',ht)
def script(m):
 s=P(m[1]).read_text().replace('  initServiceWorker();','').replace('</script','<\\/script').replace('href="./Pulse-Strike-LAN.apk" download','href="'+data('Pulse-Strike-LAN.apk')+'" download="Pulse-Strike-LAN.apk"')
 return '<script>'+s+'</script>'
ht=re.sub(r'<script src="./(\w+\.js)\?[^"]+" defer></script>',script,ht)
for p in P('assets').rglob('*'):
 if p.is_file():ht=ht.replace('./'+str(p),data(str(p)))
P('../Pulse-Strike-V8-Preview.html').write_text(ht)
