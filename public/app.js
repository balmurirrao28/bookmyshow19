const $=s=>document.querySelector(s),toast=$("#toast");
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
 const matches=latest.matches||[];
 $("#results").innerHTML=matches.length?matches.map(show=>'<div class="result"><div><b>'+esc(show.theatre)+'</b><p>'+esc(show.times.join(" • "))+(show.format?" · "+esc(show.format):"")+' · '+esc(show.status)+'</p></div><a href="'+esc(show.url||config.bookingUrl||"#")+'" target="_blank" rel="noopener">BOOKMYSHOW ↗</a></div>').join(""):"<p>"+esc(latest.status||"No scan yet")+". "+esc(latest.note||"")+"</p>"+(latest.errors||[]).map(error=>"<p>"+esc(error)+"</p>").join("");
}
async function load(){try{render(await(await fetch("/api/status")).json())}catch{$("#results").textContent="Unable to reach server."}}
$("#check").onclick=async()=>{const button=$("#check");button.disabled=true;button.textContent="Checking…";try{render({latest:await(await fetch("/api/check-now",{method:"POST"})).json(),config:{}});note("Check completed")}catch{note("Check failed")}finally{button.disabled=false;button.textContent="Check now ↗"}};
$("#test").onclick=async()=>{try{const result=await(await fetch("/api/test-email",{method:"POST"})).json();note(result.message||result.error)}catch{note("Server unavailable")}};
load();setInterval(load,30000);