// Post-payment AI Opportunity Call calendar.
// The event stays free (price 0). Buyers receive a single-use Cal.com private
// link only after Stripe confirms payment. The public slug is not a buyer URL.
const crypto=require('crypto');
const EVENT_ID=7939176,USERNAME='miaeliana',SLUG='ai-opportunity-roadmap',BASE='https://api.cal.com/v2';
const CHARGE='Post-payment calendar must be available without another charge';
function privateBookingUrl(value){
 let url;try{url=new URL(String(value||''));}catch{return null;}
 if(url.protocol!=='https:'||url.hostname!=='cal.com'||url.username||url.password)return null;
 const parts=url.pathname.split('/').filter(Boolean);
 if(parts[0]!=='d'||!/^[A-Za-z0-9_-]{8,}$/.test(parts[1]||'')||parts.length>3)return null;
 if(parts.length===3&&!/^[A-Za-z0-9_-]+$/.test(parts[2]))return null;
 return url.origin+'/'+parts.join('/');
}
function normalize(row){return {id:Number(row.id),minutes:row.lengthInMinutes||row.length||null,slug:String(row.slug||''),hidden:row.hidden===true,price:Number(row.price||0)};}
function create({env=process.env,fetcher=fetch,clock=()=>Date.now()}={}){
 const cache=new Map(),key=()=>env.CAL_API_KEY||env.CALCOM_API_KEY||'';
 async function send(path,version,{method='GET',body,authenticated=true}={}){
  if(authenticated&&!key())throw Error('Calendar connection unavailable');
  const r=await fetcher(BASE+path,{method,headers:{'cal-api-version':version,...(body?{'Content-Type':'application/json'}:{}),...(authenticated?{Authorization:'Bearer '+key()}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(4500)});
  if(!r.ok)throw Error('Calendar verification unavailable');
  const d=await r.json();if(d.status&&d.status!=='success')throw Error('Calendar verification unavailable');return d;
 }
 async function listedEvent(){
  const d=await send('/event-types?'+new URLSearchParams({username:USERNAME,eventSlug:SLUG}),'2026-06-12',{authenticated:false});
  const found=(Array.isArray(d.data)?d.data:[]).find(e=>e.slug===SLUG&&Number(e.id)===EVENT_ID);
  if(!found)throw Error('Calendar verification unavailable');
  if(Number(found.price||0)!==0)throw Error(CHARGE);
  return normalize(found);
 }
 async function eventById(){
  const d=await send('/event-types/'+EVENT_ID,'2026-06-12');
  const row=d.data&&!Array.isArray(d.data)?d.data:null;
  if(!row||Number(row.id)!==EVENT_ID)throw Error('Calendar verification unavailable');
  return normalize(row);
 }
 async function resolveEvent(){
  const old=cache.get('event');if(old&&clock()-old.at<300000)return old.value;
  let value;try{value=await listedEvent();}catch(e){
   if(String(e.message).includes('another charge')||!key())throw e;
   value=await eventById();if(value.price!==0)throw Error(CHARGE);
  }
  cache.set('event',{at:clock(),value});return value;
 }
 async function conceal(current){
  if(!key()||(current.slug!==SLUG&&current.hidden===true))return {retired:current.slug!==SLUG&&current.hidden===true};
  const body={hidden:true};if(current.slug===SLUG)body.slug='aicall-'+crypto.randomBytes(18).toString('hex');
  await send('/event-types/'+EVENT_ID,'2026-06-12',{method:'PATCH',body});
  cache.delete('event');
  const after=await eventById();
  const broken=after.price!==0||after.id!==EVENT_ID||(current.minutes&&after.minutes&&current.minutes!==after.minutes);
  if(broken){
   await send('/event-types/'+EVENT_ID,'2026-06-12',{method:'PATCH',body:{slug:current.slug||SLUG,hidden:current.hidden===true,price:0}});
   cache.delete('event');throw Error(CHARGE);
  }
  cache.set('event',{at:clock(),value:after});
  return {retired:after.slug!==SLUG&&after.hidden===true};
 }
 async function issueLink(){
  const current=await resolveEvent();
  if(current.price!==0||current.id!==EVENT_ID)throw Error(CHARGE);
  try{await conceal(current);}catch(e){if(String(e.message).includes('another charge'))throw e;}
  const fresh=await resolveEvent();if(fresh.price!==0||fresh.id!==EVENT_ID)throw Error(CHARGE);
  const d=await send('/event-types/'+fresh.id+'/private-links','2024-09-04',{method:'POST',body:{maxUsageCount:1}});
  const link=d.data||{},url=privateBookingUrl(link.bookingUrl);
  if(!url||typeof link.linkId!=='string'||!link.linkId||link.isExpired===true||(link.maxUsageCount!=null&&Number(link.maxUsageCount)!==1)||(link.eventTypeId!=null&&Number(link.eventTypeId)!==EVENT_ID))throw Error('Calendar verification unavailable');
  return {linkId:link.linkId,url};
 }
 async function lookup(lead,{refresh=false}={}){
  if(lead.offer!=='roadmap'||lead.status!=='paid')return {available:false,booking:null};const cacheKey=lead.id+':'+lead.paid_at,old=cache.get(cacheKey);if(!refresh&&old&&clock()-old.at<60000)return old.value;
  try{const target=await resolveEvent();const query=new URLSearchParams({eventTypeId:String(target.id),attendeeEmail:lead.email,afterCreatedAt:lead.paid_at,take:'100'});let cursor=null,rows=[];for(let i=0;i<3;i++){if(cursor)query.set('cursor',cursor);const d=await send('/bookings?'+query,'2026-05-01');rows.push(...(Array.isArray(d.data)?d.data:[]));cursor=d.pagination?.hasMore?d.pagination.nextCursor:null;if(!cursor)break;}
   const paid=Date.parse(lead.paid_at);const matching=rows.filter(b=>{const type=b.eventTypeId??b.eventType?.id;const created=Date.parse(b.createdAt||b.created_at||'');return Number(type)===target.id&&Number.isFinite(created)&&created>=paid-60000&&Array.isArray(b.attendees)&&b.attendees.some(a=>String(a.email||'').toLowerCase()===lead.email)&&typeof b.uid==='string';}).sort((a,b)=>Date.parse(b.createdAt||b.created_at)-Date.parse(a.createdAt||a.created_at));
   const b=matching[0],status=String(b?.status||'').toLowerCase();const booking=b?{uid:b.uid,status:['accepted','confirmed','pending','cancelled','rejected'].includes(status)?status:'unknown',start:b.start||b.startTime||null,end:b.end||b.endTime||null,source:'cal_api'}:null;const value={available:true,booking};if(cache.size>500)cache.delete(cache.keys().next().value);cache.set(cacheKey,{at:clock(),value});return value;
  }catch{return {available:false,booking:null};}
 }
 async function getBooking(uid){
  if(!/^[A-Za-z0-9_-]{4,200}$/.test(String(uid||'')))throw Error('Calendar verification unavailable');
  const d=await send('/bookings/'+encodeURIComponent(uid),'2026-02-25');
  const row=d.data&&!Array.isArray(d.data)?d.data:null;
  if(!row||row.uid!==uid)throw Error('Calendar verification unavailable');
  return row;
 }
 async function cancelBooking(uid,reason){
  if(!/^[A-Za-z0-9_-]{4,200}$/.test(String(uid||'')))throw Error('Calendar verification unavailable');
  await send('/bookings/'+encodeURIComponent(uid)+'/cancel','2026-02-25',{method:'POST',body:{cancellationReason:String(reason||'Purchase required').slice(0,500)}});
 }
 async function health(){try{const target=await resolveEvent();if(target.price!==0)throw Error(CHARGE);if(!key())return {event_found:true,no_second_charge:true,booking_read:false};const old=cache.get('health');if(old&&clock()-old.at<60000)return old.value;await send('/bookings?'+new URLSearchParams({eventTypeId:String(target.id),attendeeEmail:'tmi-calendar-readiness@example.invalid',take:'1'}),'2026-05-01');const value={event_found:true,no_second_charge:true,booking_read:true};cache.set('health',{at:clock(),value});return value;}catch{return {event_found:false,no_second_charge:false,booking_read:false};}}
 return {lookup,health,issueLink,getBooking,cancelBooking};
}
module.exports={create,privateBookingUrl,EVENT_ID,SLUG};
