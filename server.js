require("dotenv").config();
const express=require("express"),cron=require("node-cron"),nodemailer=require("nodemailer"),cheerio=require("cheerio"),fs=require("fs"),path=require("path");
const app=express(),PORT=process.env.PORT||10000,stateFile=path.join(__dirname,"alert-state.json");
app.use(express.json());app.use(express.static(path.join(__dirname,"public")));
const cfg={movie:process.env.MOVIE_NAME||"Avengers: Doomsday",date:process.env.SHOW_DATE||"2026-12-19",email:process.env.ALERT_EMAIL||"balmurirrao28@gmail.com",interval:Math.max(2,Number(process.env.CHECK_INTERVAL_MINUTES||5)),urls:(process.env.BMS_URLS||"https://in.bookmyshow.com/movies/hyderabad/avengers-doomsday/buytickets/ET00526323/20261219").split(",").map(x=>x.trim()).filter(Boolean)};
let sent={};try{sent=JSON.parse(fs.readFileSync(stateFile,"utf8"))}catch{}
let latest={status:"Waiting for initial scan",checkedAt:null,matches:[],errors:[]};
const norm=s=>String(s||"").toLowerCase().replace(/\s+/g," ").trim();
const smtpReady=()=>Boolean(process.env.SMTP_HOST&&process.env.SMTP_USER&&process.env.SMTP_PASS&&process.env.SMTP_FROM);
const mailer=()=>nodemailer.createTransport({host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT||587),secure:String(process.env.SMTP_SECURE||"false")==="true",auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASS}});
async function scan(){
 const matches=[],errors=[];let blocked=false;
 for(const url of cfg.urls){try{
  const r=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0 HYDMovieAlert/1.0","Accept":"text/html"},signal:AbortSignal.timeout(20000)});
  if(r.status===403){blocked=true;errors.push(url+": BookMyShow returned HTTP 403 (automated access denied).");continue;}if(!r.ok)throw new Error("HTTP "+r.status);
  const $=cheerio.load(await r.text()),body=$("body").text().replace(/\s+/g," ");
  if(!norm(body).includes("avengers: doomsday")&&!norm(body).includes("avengers doomsday"))continue;
  for(const name of ["AMB Cinemas","Prasads Multiplex","ALLU Cinemas","AAA Cinemas","Asian Cinemas","PVR","INOX","Cinepolis","Miraj Cinemas","Aparna Cinemas","Sree Ramulu","Sai Ranga","Movie Max"]){
   const i=norm(body).indexOf(norm(name));if(i<0)continue;const snippet=body.slice(i,i+1400);
   const times=[...new Set((snippet.match(/\b(?:0?[1-9]|1[0-2]):[0-5]\d\s*(?:AM|PM)\b/gi)||[]).map(x=>x.toUpperCase().replace(/\s+/g," ")))];
   if(times.length)matches.push({theater:name,times,status:/fast filling/i.test(snippet)?"FAST FILLING":"SHOWTIME LISTED",url});
  }
 }catch(e){errors.push(url+": "+e.message)}}
 const unique=[...new Map(matches.map(m=>[m.theater+"|"+m.times.join(",")+"|"+m.url,m])).values()];let emailsSent=0;
 for(const m of unique){const key=cfg.date+"|"+m.theater+"|"+m.times.join(",")+"|"+m.url;if(!sent[key]&&smtpReady())try{
  await mailer().sendMail({from:process.env.SMTP_FROM,to:cfg.email,subject:"HYD Movie Alert: "+cfg.movie+" at "+m.theater,text:"Matching show listing detected.\nMovie: "+cfg.movie+"\nDate: "+cfg.date+"\nTheatre: "+m.theater+"\nShowtimes: "+m.times.join(", ")+"\nVerify live seats and book: "+m.url+"\nA listing does not guarantee seat availability."});
  sent[key]=new Date().toISOString();fs.writeFileSync(stateFile,JSON.stringify(sent,null,2));emailsSent++;
 }catch(e){errors.push("Email: "+e.message)}}
 latest={status:unique.length?"Show listings detected":blocked?"BookMyShow access blocked (HTTP 403)":errors.length?"Check incomplete":"No matching show listings detected",checkedAt:new Date().toISOString(),matches:unique,errors,emailsSent,note:blocked?"The direct movie/date page is configured, but BookMyShow denied the server request. No showtimes are being displayed as verified.":"A listing is not proof seats are bookable. Verify the live seat map on BookMyShow."};console.log(latest.status,unique.length,errors.length);return latest;
}
app.get("/api/status",(q,s)=>s.json({config:{...cfg,smtpConfigured:smtpReady()},latest}));
app.post("/api/check-now",async(q,s)=>{try{s.json(await scan())}catch(e){s.status(500).json({error:e.message})}});
app.post("/api/test-email",async(q,s)=>{if(!smtpReady())return s.status(400).json({error:"SMTP is not configured in Render."});try{await mailer().sendMail({from:process.env.SMTP_FROM,to:cfg.email,subject:"HYD Movie Alert test",text:"Email alerts configured for "+cfg.movie+" on "+cfg.date});s.json({message:"Test email sent to "+cfg.email})}catch(e){s.status(500).json({error:e.message})}});
app.get("/health",(q,s)=>s.json({ok:true}));
app.listen(PORT,()=>{console.log("HYD Movie Alert on "+PORT);scan().catch(console.error);cron.schedule("*/"+cfg.interval+" * * * *",()=>scan().catch(console.error),{timezone:"Asia/Kolkata"})});
