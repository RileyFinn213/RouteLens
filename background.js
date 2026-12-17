function regionCode(value){
const name=String(value||'').normalize('NFKC');
const token=name.match(/(?:^|[^A-Za-z])(TW|HK|MO|SG|JP|US|GB|UK|KR|AU|DE|NL|CN|CA|FR|RU|IN|TH|MY|PH|ID|VN|TR|BR|ZA|AE)(?=$|[^A-Za-z])/i);
if(token)return token[1].toUpperCase()==='UK'?'GB':token[1].toUpperCase();
const rules=[['HK',/香港|Hong\s*Kong/i],['TW',/台湾|台灣|Taiwan/i],['MO',/澳门|澳門|Maca[ou]/i],['SG',/新加坡|狮城|Singapore/i],['JP',/日本|东京|東京|大阪|Japan|Tokyo|Osaka/i],['US',/美国|美國|United\s*States|America/i],['GB',/英国|英國|United\s*Kingdom|Britain|London/i],['KR',/韩国|韓國|South\s*Korea|Seoul/i],['AU',/澳大利亚|澳大利亞|澳洲|Australia/i],['DE',/德国|德國|Germany|Frankfurt/i],['NL',/荷兰|荷蘭|Netherlands|Holland/i],['CA',/加拿大|Canada/i],['FR',/法国|法國|France|Paris/i],['RU',/俄罗斯|俄羅斯|Russia/i],['ID',/印度尼西亚|印度尼西亞|印尼|Indonesia/i],['IN',/印度|India/i],['TH',/泰国|泰國|Thailand/i],['MY',/马来西亚|馬來西亞|Malaysia/i],['PH',/菲律宾|菲律賓|Philippines/i],['VN',/越南|Vietnam/i],['TR',/土耳其|Turkey|Türkiye/i],['BR',/巴西|Brazil/i],['ZA',/南非|South\s*Africa/i],['AE',/阿联酋|阿聯酋|迪拜|Dubai|Emirates/i],['CN',/中国|中國|大陆|大陸|China|Mainland/i]];
for(const [code,re] of rules)if(re.test(name))return code;
const flag=name.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u);return flag?[...flag[0]].map(c=>String.fromCharCode(c.codePointAt(0)-127397)).join(''):'?';
}
async function settings(){const stored=(await chrome.storage.local.get('settings')).settings||{};return {endpoint:stored.endpoint||'http://127.0.0.1:6171',key:stored.key||''};}
function host(v){try{return new URL(/^https?:\/\//.test(v)?v:'https://'+v).hostname.toLowerCase();}catch{return '';}}
function match(rows,domain){const list=rows.filter(r=>host(r.URL||r.remoteHost||'')===domain).sort((a,b)=>(b.startDate||0)-(a.startDate||0));return list.find(r=>!/QUIC[-_ ]?BLOCK|REJECT|BLOCK/i.test(r.policyName||''))||list[0];}
async function json(url,headers={}){const r=await fetch(url,{headers,signal:AbortSignal.timeout(4500)});if(!r.ok)throw Error(r.status===401?'认证失败，请在设置填写正确 API 密钥':`HTTP ${r.status}`);return r.json();}
function apiURL(endpoint){const u=new URL(endpoint);if(!['http:','https:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname))throw Error('API 地址必须是本机 localhost');return u;}
async function pipeRequests(s){
const u=apiURL(s.endpoint);if(u.pathname==='/'||u.pathname==='')u.pathname='/v1/mcp';
const headers={'Content-Type':'application/json','Accept':'application/json, text/event-stream','X-Key':s.key};let id=0;
async function rpc(method,params,notify=false){
const payload={jsonrpc:'2.0',method,...(notify?{}:{id:++id}),...(params?{params}:{})};
const res=await fetch(u.href,{method:'POST',headers,body:JSON.stringify(payload),signal:AbortSignal.timeout(4500)});
if(!res.ok)throw Error(res.status===401||res.status===403?'认证失败，请在设置填写正确 API 密钥':`Pipe MCP HTTP ${res.status}`);
const session=res.headers.get('Mcp-Session-Id');if(session)headers['Mcp-Session-Id']=session;
if(notify||res.status===204||res.status===202)return;
let data;if((res.headers.get('content-type')||'').includes('text/event-stream')){
const reader=res.body.getReader();const decoder=new TextDecoder();let buffer='';
try{while(true){const chunk=await reader.read();buffer+=decoder.decode(chunk.value||new Uint8Array(),{stream:!chunk.done});buffer=buffer.replace(/\r\n/g,'\n');let end;while((end=buffer.indexOf('\n\n'))!==-1){const event=buffer.slice(0,end);buffer=buffer.slice(end+2);const text=event.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(text){const message=JSON.parse(text);if(message.id===payload.id){data=message;break;}}}if(data||chunk.done)break;}}finally{await reader.cancel();}
}else data=await res.json();
if(!data)throw Error('Pipe MCP 未返回响应');if(data.error)throw Error(data.error.message||'Pipe MCP 请求失败');return data.result;
}
const init=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'RouteLens',version:'2.4.0'}});
if(init.protocolVersion)headers['MCP-Protocol-Version']=init.protocolVersion;
await rpc('notifications/initialized',null,true);
const rows=[];
for(const [name,active] of [['list_active_requests',true],['list_recent_requests',false]]){
for(let offset=0;offset<5000;offset+=1000){
const result=await rpc('tools/call',{name,arguments:{limit:1000,offset}});
if(result.isError)throw Error('Pipe 连接查询失败：'+(result.content||[]).filter(c=>c.type==='text').map(c=>c.text).join(' '));
let data=result.structuredContent;if(!data?.requests){const text=(result.content||[]).find(c=>c.type==='text');if(text)data=JSON.parse(text.text);}
if(!Array.isArray(data?.requests))throw Error('Pipe 接口格式不符：缺少 requests');
rows.push(...data.requests.map(r=>({...r,_active:active})));if(data.requests.length<1000)break;
}}
return rows;
}
async function readRequests(s){
const u=apiURL(s.endpoint);
if(/\/v1\/mcp\/?$/.test(u.pathname))return pipeRequests(s);
const rows=[];const base=u.href.replace(/\/$/,'');
try{
for(const path of ['/v1/requests/active','/v1/requests/recent']){
const d=await json(base+path,{'X-Key':s.key});
if(!Array.isArray(d.requests))throw Error('接口格式不符：缺少 requests');
rows.push(...d.requests.map(r=>({...r,_active:path.endsWith('/active')})));
}
return rows;
}catch(error){
if(/认证失败/.test(error.message))throw error;
try{return await pipeRequests(s);}catch(mcpError){if(/认证失败/.test(mcpError.message))throw mcpError;throw Error('无法读取连接记录，请检查 API 地址、密钥和服务状态。HTTP API：'+error.message+'；MCP：'+mcpError.message);}
}
}
async function probe(domain){const rows=await readRequests(await settings());
const r=match(rows,domain);if(!r)throw Error('API 已连接，但未找到当前域名记录。请刷新网站后重试（不代表 API 不可用）。');
const note=(r.notes||[]).find(n=>n.includes('Policy decision path:'));const path=Array.isArray(r.policyChain)&&r.policyChain.length?r.policyChain.join(' → '):note?note.split('Policy decision path:')[1].trim():r.policyName;const leaf=String(path||'').split(/\s*(?:->|→)\s*/).pop().trim();const direct=/^(DIRECT|直连)$/i.test(leaf)||/^(DIRECT|直连)$/i.test(String(r.policyName||'').trim());const node=direct?'DIRECT':r.policyName||leaf||'未知';const flag=node.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u);const code=direct?'DIR':/QUIC[-_ ]?BLOCK|REJECT|BLOCK/i.test(node)?'REJ':regionCode(node);
const timings=(r.timingRecords||[]).map(t=>({name:t.name,ms:t.durationInMillisecond??(Number.isFinite(t.duration)?Math.round(t.duration*1000):null)})).filter(t=>Number.isFinite(t.ms));const epoch=Number(r.startDate||0);const ts=epoch>1e12?epoch:epoch*1000;const seconds=ts?Math.max(0,Math.floor((Date.now()-ts)/1000)):null;const age=seconds===null?'未提供':seconds<60?seconds+' 秒前':Math.floor(seconds/60)+' 分钟前';const fmt=v=>Number.isFinite(v)?v<1024?v+' B':v<1048576?(v/1024).toFixed(1)+' KB':(v/1048576).toFixed(2)+' MB':'未提供';const up=r.outBytes??r.uploadedBytes;const down=r.inBytes??r.downloadedBytes;return {domain,node,path,code,timings,state:r._active?'活跃记录（API active）':'历史记录（API recent）',age,traffic:fmt(up)+' / '+fmt(down),remote:r.remoteAddress||'未提供',rule:r.rule||'未提供',time:r.startDate?new Date(ts).toLocaleString():'未知',source:'本机 API 连接记录；国旗按节点名称推断，非出口 IP 实测'};}
// Read callback lastError immediately so closed tabs never produce unchecked errors.
function tabCall(api,method,details){return new Promise((resolve,reject)=>{api[method](details,value=>{const error=chrome.runtime.lastError;if(error)reject(Error(error.message));else resolve(value);});});}
function missingTab(error){return /No tab with id:|Invalid tab ID|tab was closed/i.test(error?.message||'');}
async function icon(tabId,result){
if(!Number.isInteger(tabId)||tabId<0)return false;
try{
await tabCall(chrome.tabs,'get',tabId);
const code=result?.code||'!';let path='icon128.png';
if(code==='DIR')path='flags/cn.png';else if(['au','cn','de','gb','hk','jp','kr','nl','sg','tw','us'].includes(code.toLowerCase()))path=`flags/${code.toLowerCase()}.png`;
try{await tabCall(chrome.action,'setIcon',{tabId,path});}catch(error){if(missingTab(error))return false;await tabCall(chrome.action,'setIcon',{tabId,path:'icon128.png'});}
await tabCall(chrome.action,'setBadgeText',{tabId,text:code});
await tabCall(chrome.action,'setTitle',{tabId,title:result?`${result.domain}\n${result.path}\n${code==='REJ'?'此记录被拦截，不能据此判断代理国家':code==='DIR'?'中国国旗为直连显示约定':result.source}`:'未取得当前网站分流信息'});
return true;
}catch(error){if(missingTab(error))return false;throw error;}
}
async function current(){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});const domain=host(tab?.url||'');if(!tab||!/^https?:/.test(tab.url||''))throw Error('请先打开普通 HTTP/HTTPS 网站');return {tab,domain};}
chrome.runtime.onMessage.addListener((m,s,reply)=>{(async()=>{if(m.type==='settings')return settings();if(m.type==='save'){await chrome.storage.local.set({settings:{endpoint:apiURL(m.settings.endpoint).href,key:m.settings.key}});return {saved:true};}if(m.type==='probe'){const {tab,domain}=await current();try{const result=await probe(domain);await icon(tab.id,result);return result;}catch(e){await icon(tab.id,null);throw e;}}throw Error('未知操作');})().then(data=>reply({ok:true,data})).catch(e=>reply({ok:false,error:e.name==='TimeoutError'?'请求超时，请检查 API 地址和代理是否开启':e.message}));return true;});
async function update(id){try{const tab=await tabCall(chrome.tabs,'get',id);if(!/^https?:/.test(tab.url||''))return;const domain=host(tab.url);const r=await probe(domain);if(host((await tabCall(chrome.tabs,'get',id)).url)===domain)await icon(id,r);}catch(error){if(missingTab(error))return;try{await icon(id,null);}catch{}}}
chrome.tabs.onUpdated.addListener((id,c)=>{if(c.status==='complete')update(id);});chrome.tabs.onActivated.addListener(a=>update(a.tabId));
if(typeof module!=='undefined')module.exports={host,match,regionCode,probe,pipeRequests,apiURL,icon,update,readRequests,settings};

tabCall(chrome.action,'setIcon',{path:'icon128.png'}).catch(()=>{});
