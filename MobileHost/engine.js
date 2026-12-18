const sessions=new Map();
function localCommand(data){
 try{
  const {id,token,c}=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data),ch=>ch.charCodeAt(0))));
  if(typeof id!=='string'||typeof token!=='string'||!/^[A-Z0-9]{6}$/.test(id)||!/^[a-f0-9]{32}$/.test(token))throw Error('房号无效');
  for(const [key,room] of sessions)if(Date.now()-room.active>14400000)sessions.delete(key);
  let g=sessions.get(id);
  if(c.type==='spectate')return Frontier.watch(g);
  if(c.type==='create'){
   if(g||sessions.size>=12||!['free','team','coop'].includes(c.mode))throw Error('请重新建房');
   g=Frontier.create(c.mode,c.name,token,'');g.bless=true
  }else{
   if(!g)throw Error('房间不存在或已解散');
   if(c.type!=='poll'){
    g=Frontier.apply(JSON.parse(JSON.stringify(g)),token,c);
   }
  }
  if(!g){sessions.delete(id);return null}
  const view=c.type==='leave'?null:Frontier.view(g,token);
  g.active=Date.now();sessions.set(id,g);return view
 }catch(e){return {error:e.message||'请求无效'}}
}
