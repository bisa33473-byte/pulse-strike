import base64,re,mimetypes,sys
from pathlib import Path as P
def data(s):
 return 'data:'+(mimetypes.guess_type(s)[0] or 'application/octet-stream')+';base64,'+base64.b64encode(P(s).read_bytes()).decode()
ht=P('index.html').read_text(encoding='utf-8')
ht=re.sub(r'<link rel="manifest".*?>','',ht)
ht=re.sub(r'<link href="./style.css.*?>',lambda m:'<style>'+P('style.css').read_text(encoding='utf-8')+'</style>',ht)
def script(m):
 s=P(m[1]).read_text(encoding='utf-8').replace('  initServiceWorker();','').replace('</script','<\\/script').replace('href="./Pulse-Strike-LAN.apk" download','href="'+data('Pulse-Strike-LAN.apk')+'" download="Pulse-Strike-LAN.apk"')
 return '<script>'+s+'</script>'
ht=re.sub(r'<script src="./([\w-]+\.js)\?[^"]+" defer></script>',script,ht)
for p in P('assets').rglob('*'):
 if p.is_file():ht=ht.replace('./'+str(p),data(str(p)))
out=P(sys.argv[1]) if len(sys.argv)>1 else P('../Pulse-Strike-V8-Preview.html')
out.write_text(ht,encoding='utf-8')
print('wrote',out.resolve(),len(ht),'chars')
