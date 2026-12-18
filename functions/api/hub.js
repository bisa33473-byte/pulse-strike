// Cloudflare Pages Functions. Bind a private R2 bucket as HUB and two distinct secrets.
const result=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}})
const string=(v,n=12000)=>typeof v==='string'&&v.length<=n
export async function onRequest({env,request}){
 const url=new URL(request.url)
 // Recovery entry that older service workers already bypass (/api/hub is excluded from their fetch handler).
 // It must return the HTML itself (not a redirect), because an old SW would intercept a navigation to /repair.html.
 if(request.method==='GET'&&url.searchParams.get('repair')==='1'){
  if(env.ASSETS){
   try{
    const root=url.pathname.replace(/\/api\/hub\/?$/,'/')
    const target=new URL(root+'repair.html',url.origin)
    const asset=await env.ASSETS.fetch(new Request(target.toString(),{method:'GET',headers:{'Accept':'text/html'}}))
    if(asset.ok)return new Response(asset.body,{status:200,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-PS-Repair':'1'}})
   }catch{}
  }
  return new Response('<!doctype html><meta charset="utf-8"><title>更新救援不可用</title><body style="background:#061321;color:#eaf4fa;font:16px system-ui;padding:28px"><h1>更新救援暂不可用</h1><p>当前部署没有提供静态资源绑定（ASSETS）。请直接打开 <a style="color:#ffe4ac" href="./repair.html">repair.html</a>，或确认 Cloudflare Pages 已包含本仓库根目录的 repair.html。GitHub Pages 旧版缓存的限制见 REPAIR_GUIDE.md。</p></body>',{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})
 }
 const bucket=env.HUB,file=url.searchParams.get('file')
 if(!bucket||!env.HUB_DEV||!env.HUB_TEST||env.HUB_DEV===env.HUB_TEST)return result({},503)
 const token=request.headers.get('authorization')
 const role=token==='Bearer '+env.HUB_DEV?'dev':token==='Bearer '+env.HUB_TEST?'tester':''
 if(!role)return result({},401)
 const post=request.method==='POST'
 if(!post&&request.method!=='GET')return result({},405)
 if(file){
  if(!/^[a-f0-9]{24}$/.test(file))return result({},400)
  const name='media/'+file
  if(!post){
   const data=await bucket.get(name)
   return data?new Response(data.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment','X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'}}):result({},404)
  }
  const length=Number(request.headers.get('content-length'))
  if(!(length>0&&length<=25*1024*1024))return result({},413)
  const sent=await bucket.put(name,request.body,{onlyIf:{etagDoesNotMatch:'*'}})
  return result({},sent?200:409)
 }
 const prior=await bucket.get('projects.json'),rev=prior?.etag||''
 let all=prior?await prior.json():[]
 if(!post)return result({all,role,rev})
 if(+request.headers.get('content-length')>5000000)return result({},413)
 const v=await request.json()
 if(v.rev!==rev)return result({},409)
 if(role==='dev'){
  if(!Array.isArray(v.all)||!v.all.length)return result({},400)
  all=v.all
 }else{
  const p=all.find(x=>x.id===v.project)
  if(!p)return result({},404)
  const t=new Date().toISOString(),x=p.issues.find(i=>i.id===v.id)
  if(v.op==='new'){
   const a=v.item
   if(!a||!string(a.id,40)||!a.id.startsWith(p.id+'-')||!/^\w+-\w+$/.test(a.id)||p.issues.some(y=>y.id===a.id)||!['title','body','steps','version','kind','priority','who'].every(k=>string(a[k]))||!Array.isArray(a.files)||!a.files.every(f=>/^[a-f0-9]{24}$/.test(f.id)&&string(f.name,255)&&string(f.type,100)))return result({},400)
   const {id,title,body,steps,version,kind,priority,who,files}=a
   p.issues.unshift({id,title,body,steps,version,kind,priority,who,files,context:string(a.context)?a.context:'',stage:'待整理',updated:t,votes:[],comments:[],history:[{time:t,text:who+' · 提交'}]})
  }else if(x&&v.op==='comment'&&string(v.comment?.body)&&string(v.comment?.who)){
   x.comments.push({time:t,who:v.comment.who,body:v.comment.body});x.updated=t
  }else if(x&&v.op==='vote'&&/^[a-f0-9]{24}$/.test(v.voter)){
   x.votes=x.votes.includes(v.voter)?x.votes.filter(n=>n!==v.voter):[...x.votes,v.voter];x.updated=t
  }else return result({},403)
 }
 const saved=await bucket.put('projects.json',JSON.stringify(all),{onlyIf:rev?{etagMatches:rev}:{etagDoesNotMatch:'*'}})
 return saved?result({all,role,rev:saved.etag}):result({},409)
}
