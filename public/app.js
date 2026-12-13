const $=s=>document.querySelector(s),toast=$("#toast");
let notifiedShows=new Set();
if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js").catch(()=>{}));
function updateNotificationNote(){const n=$("#notificationNote");if(!n)return;n.textContent=("Notification" in window)?(Notification.permission==="granted"?"Phone notifications are enabled on this device.":Notification.permission==="denied"?"Notifications are blocked. Allow them in your browser settings.":"Tap the button and choose Allow."):"This browser does not support notifications."}
$("#enableNotifications")?.addEventListener("click",async()=>{if(!("Notification" in window)){note("This browser does not support notifications.");return}try{const permission=await Notification.requestPermission();updateNotificationNote();if(permission==="granted"){note("Phone notifications enabled.");if(navigator.serviceWorker?.controller)navigator.serviceWorker.ready.then(reg=>reg.showNotification("HYD Movie Alert",{body:"Notifications are enabled for Avengers: Doomsday.",icon:"/icon.svg"}));else new Notification("HYD Movie Alert",{body:"Notifications are enabled for Avengers: Doomsday."})}else note("Please allow notifications in browser settings.")}catch{note("Could not enable notifications.")}});
function notifyNewShows(matches){if(!("Notification" in window)||Notification.permission!=="granted")return;for(const show of matches||[]){const key=[show.theatre,(show.times||[]).join(","),show.format||""].join("|");if(notifiedShows.has(key))continue;notifiedShows.add(key);const title="Avengers: Doomsday — "+show.theatre;const body="Showtimes: "+(show.times||[]).join(", ")+" · 19 Dec 2026";if(navigator.serviceWorker?.controller)navigator.serviceWorker.ready.then(reg=>reg.showNotification(title,{body,icon:"/icon.svg",tag:key,data:{url:show.url||"/"}}));else new Notification(title,{body})}}
function note(t){toast.textContent=t;toast.classList.add("show");setTimeout(()=>toast.classList.remove("show"),3000)}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function fmt(value){return value?new Date(value).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):"Not available"}
function render(data){
 const latest=data.latest||{},config=data.config||{};
 $("#status").textContent=latest.status||"Status unavailable";
 $("#source").textContent="Source: "+(latest.source||config.sourceName||"Not configured");
 $("#sourceUpdated").textContent="Provider data updated: "+fmt(latest.sourceUpdatedAt);
 $("#checked").textContent="Last check: "+fmt(latest.checkedAt);
 $("#emailnote").textContent=config.smtpConfigured?"SMTP configured. New listings from fresh provider data can trigger email alerts.":"Configure SMTP on Render to activate email delivery.";
 const matches=latest.matches||[];notifyNewShows(matches);
 $("#results").innerHTML=matches.length?matches.map(show=>'<div class="result"><div><b>'+esc(show.theatre)+'</b><p>'+esc(show.times.join(" • "))+(show.format?" · "+esc(show.format):"")+' · '+esc(show.status)+'</p></div><a href="'+esc(show.url||config.bookingUrl||"#")+'" target="_blank" rel="noopener">BOOKMYSHOW ↗</a></div>').join(""):"<p>"+esc(latest.status||"No scan yet")+". "+esc(latest.note||"")+"</p>"+(latest.errors||[]).map(error=>"<p>"+esc(error)+"</p>").join("");
}
async function load(){try{render(await(await fetch("/api/status")).json())}catch{$("#results").textContent="Unable to reach server."}}
$("#check").onclick=async()=>{const button=$("#check");button.disabled=true;button.textContent="Checking…";try{render({latest:await(await fetch("/api/check-now",{method:"POST"})).json(),config:{}});note("Check completed")}catch{note("Check failed")}finally{button.disabled=false;button.textContent="Check now ↗"}};
$("#test").onclick=async()=>{try{const result=await(await fetch("/api/test-email",{method:"POST"})).json();note(result.message||result.error)}catch{note("Server unavailable")}};
updateNotificationNote();load();setInterval(load,30000);