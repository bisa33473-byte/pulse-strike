// Stamp only an unstamped AI draft. Re-running tests/builds must not change its date.
const fs=require('node:fs');
const path=require('node:path');
const {version}=require('../version.json');
const file=path.resolve(__dirname,'../script.js');
const source=fs.readFileSync(file,'utf8');
const start=source.indexOf('const DEVLOG_SEED=[');
const end=source.indexOf('\n   },',start);
const draft=source.slice(start,end);
if(start<0||end<0||!draft.includes(`version:'${version}'`)||!draft.includes("authorType:'ai'"))throw Error('请先在 DEVLOG_SEED 开头新增当前版本的 AI 初稿');
const placeholder='createdAt:null,updatedAt:null';
if(draft.includes(placeholder)){
 const time=Date.now();
 fs.writeFileSync(file,source.slice(0,start)+draft.replace(placeholder,`createdAt:${time},updatedAt:${time}`)+source.slice(end));
 console.log(version,new Date(time).toISOString());
}else console.log(version,'已记录时间，保留原值');
