'use strict';
// Render the two instruments with the same sweep and tick spacing.
function weatherGauge(label, number, unit, low, high, feels) {
  const tempDial = label === 'TEMP';
  const feelText = Number.isFinite(feels) ? feels+'°F' : '—';
  const percent = Math.min(1, Math.max(0, (number-low)/(high-low)));
  const value = number==null ? '—' : number.toLocaleString('en-US');
  const polar=(deg,r)=>[90+r*Math.sin(deg*Math.PI/180),90-r*Math.cos(deg*Math.PI/180)];
  const path=(r,a,b)=>'M'+polar(a,r).join(' ')+' A'+r+' '+r+' 0 '+(b-a>180?1:0)+' 1 '+polar(b,r).join(' ');
  const end=-132+264*percent;
  const ticks=Array.from({length:45},(_,i)=>{
    const a=-132+6*i;
    return `<path d="M${polar(a,72).join(' ')} L${polar(a,i%4===0?62:67).join(' ')}" stroke="${i%4===0?'#e4e9ef':'#727b87'}" stroke-width="${i%4===0?1.65:.9}"/>`;
  }).join('');
  return `<div class="wx-gauge" role="img" aria-label="${label} ${value} ${unit}${tempDial ? `, feels like ${feelText}` : ''}">
    <svg class="wx-dial" viewBox="0 0 180 174" aria-hidden="true">
      <path d="${path(79,-132,132)}" stroke="#343942" stroke-width="5"/>
      <path d="${path(84,-132,132)}" stroke="#525760" stroke-width=".65"/>
      ${ticks}
      ${number==null?'':`<path class="wx-sweep" d="${path(79,-132,end)}" stroke-width="5" />
      <g transform="rotate(${end} 90 90)"><path d="M86 6H94L90 32Z" fill="#fff" stroke="none"/></g>`}
      ${tempDial ? `<text x="90" y="84" class="wx-number" style="font-size:${value.length>=3?34:42}px">${value}<tspan dx="3" dy="-14" class="wx-unit">°F</tspan></text>
      <text x="90" y="104" class="wx-feels-label">FEELS LIKE</text>
      <text x="90" y="127" class="wx-feels-number">${feelText}</text>` : `<text x="90" y="99" class="wx-number" style="font-size:${value.length>=6?28:value.length>=5?34:43}px">${value}</text>
      <text x="90" y="120" class="wx-unit">${unit}</text>`}
      <text x="90" y="154" class="wx-name">${label}</text>
    </svg>
  </div>`;
}
const weatherSymbols = {
  humidity:'M12 2C9 7 5 10 5 15a7 7 0 0 0 14 0c0-5-4-8-7-13ZM8.5 15a3.5 3.5 0 0 0 3.5 3.5',
  pressure:'M4 19a10 10 0 1 1 16 0H4ZM12 15l5-7M5 12h1M12 5v1M18 12h1M13 15a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
  dew:'M9 14V5a3 3 0 0 0-6 0v9a4.5 4.5 0 1 0 6 0ZM6 9v8M18 5c-1 2-4 5-4 8a4 4 0 1 0 8 0c0-3-3-6-4-8Z',
  altitude:'M1 19 9 5l5 8 3-5 6 11H1ZM6 11l3 1 2-2M14 13l2 3',
  pin:'M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13ZM15 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  refresh:'M20 5v6h-6M4 19v-6h6M20 11a8 8 0 0 0-14-4M4 13a8 8 0 0 0 14 4',
  close:'M5 5l14 14M5 19 19 5'
};
function weatherIcon(id) {
  return `<svg class="wx-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${weatherSymbols[id]}"/></svg>`;
}
function weatherPanel(reading) {
  if (!reading) return '';
  const f=n=>n.toLocaleString('en-US');
  const items=[
    ['humidity','Humidity',reading.humidity,'%'],['dew','Dew point',reading.dew,'°F'],
    ['pressure','Station pressure',reading.pressure,'inHg'],['altitude','Station elevation',f(reading.elevation),'ft']
  ];
  const time=new Date(reading.time).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
  return `<div class="wx-source">${weatherIcon('pin')}<strong>${esc(reading.station)}</strong><span>${reading.miles.toFixed(1)} mi away</span>
    <time>${esc(time)}</time></div>
    <div class="wx-gauges">
    ${weatherGauge('TEMP',reading.temp,'°F',-20,120,reading.feels)}
    ${weatherGauge('DENSITY ALT',reading.da,'FT',-2000,10000)}
    </div>
    <div class="wx-stats">${items.map(([icon,label,value,unit])=>`<div class="wx-stat">${weatherIcon(icon)}<div><span>${label}</span><b>${value} <small>${unit}</small></b></div></div>`).join('')}</div>`;
}

// The station request has no location argument. Both native clients retrieve the
// same NOAA Aviation Weather Center snapshot, regardless of where the phone is.
async function downloadWeatherStations(signal) {
  let bytes;
  if (window.TecIOS) {
    const {snapshot} = await window.TecIOS.weatherStations();
    bytes = Uint8Array.from(atob(snapshot), c=>c.charCodeAt(0));
  } else {
    const response = await fetch('./stations.gz',{signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
    if (!response.ok) throw new Error('weather');
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if(signal.aborted || bytes.length>16000000) throw new Error('weather');
  // Some system transports transparently inflate gzip responses.
  const xml = bytes[0]===31 && bytes[1]===139 ?
    await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text() :
    new TextDecoder().decode(bytes);
  if (signal.aborted || xml.length>24000000) throw new Error('weather');
  return parseWeatherStations(xml);
}

function parseWeatherStations(xml) {
  const reports=[];
  // Only read flat numeric METAR fields. Do not render or interpret feed markup.
  const tags = /<(station_id|observation_time|temp_c|dewpoint_c|altim_in_hg|latitude|longitude|elevation_m|wind_speed_kt)>([^<]*)<\/\1>/gi;
  for(const match of xml.matchAll(/<METAR\b[^>]*>([\s\S]*?)<\/METAR>/gi)){
    const fields={};
    for(const [,k,value] of match[1].matchAll(tags)) if(value.trim()) fields[k.toLowerCase()]=value.trim();
    const {station_id:station,observation_time:date}=fields;
    const time=Date.parse(date),lat=+fields.latitude,lon=+fields.longitude,t=+fields.temp_c,d=+fields.dewpoint_c;
    const altimeter=+fields.altim_in_hg,elevation=+fields.elevation_m,wind=+fields.wind_speed_kt;
    if (!/^[A-Z0-9]{3,6}$/.test(station||'') ||
        ![time,lat,lon,t,d,altimeter,elevation].every(Number.isFinite) ||
        Math.abs(lat)>90 || Math.abs(lon)>180 || t< -95 || t>65 || d< -110 || d>t+1 ||
        altimeter<24 || altimeter>33 || elevation< -500 || elevation>6500) continue;
    reports.push({station,time,lat,lon,t,d,altimeter,elevation,wind});
  }
  if(!reports.length) throw new Error('weather');
  return reports;
}

// NWS heat index and wind chill. For mild conditions use the air temperature.
function tecFeelsLike(t,h,windMph){
  if(t<=50) {
    if(!Number.isFinite(windMph) || windMph<0 || windMph>300) return null;
    if(windMph>3) return Math.round(35.74+0.6215*t+(-35.75+0.4275*t)*windMph**0.16);
  }
  const simple=(t+61+1.2*(t-68)+0.094*h)/2;
  if ((simple+t)/2<80) return Math.round(t);
  let heat=-42.379+2.04901523*t+10.14333127*h-0.22475541*t*h-0.00683783*t*t
    -0.05481717*h*h+0.00122874*t*t*h+0.00085282*t*h*h-0.00000199*t*t*h*h;
  if(h<13 && t>=80 && t<=112) heat-=(13-h)/4*Math.sqrt((17-Math.abs(t-95))/17);
  if(h>85 && t>=80 && t<=87) heat+=(h-85)*(87-t)/50;
  return Math.round(heat);
}

function tecDistance(a,b) {
  const rad=Math.PI/180;
  const v=Math.sin((b.lat-a.lat)*rad/2)**2+
    Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lon-a.lon)*rad/2)**2;
  return 7917.6*Math.asin(Math.sqrt(Math.min(1,v)));
}

function tecStationReading(reports,point,now=Date.now()){
  let closest, miles=50;
  for(const r of reports) {
    if(now-r.time>90*60000 || r.time>now+120000) continue;
    const dist=tecDistance(point,r);
    if(dist<miles || (dist===miles && r.time>(closest?.time||0))) { closest=r; miles=dist; }
  }
  if(!closest) throw new Error('no-station');
  const {station,time,altimeter,elevation,t,d,wind}=closest;
  // NWS station pressure (inHg), then density altitude using virtual temperature.
  // Actual temperature, never heat index, is used for air density.
  const inHg=altimeter*(1-0.0065*elevation/288.15)**5.2561;
  const vapor=c=>6.11*10**(7.5*c/(237.3+c));
  const humidity=Math.min(100,100*vapor(d)/vapor(t));
  const virtualR=(t+273.15)*1.8/(1-0.378*vapor(d)/(inHg/0.029529983071445));
  const da=Math.round(145366*(1-(17.326*inHg/virtualR)**0.235));
  const temp=t*1.8+32;
  return {station,time,miles,da,temp:Math.round(temp),feels:tecFeelsLike(temp,humidity,wind*1.15077945),
    humidity:Math.round(humidity),dew:Math.round(d*1.8+32),pressure:inHg.toFixed(2),elevation:Math.round(elevation/0.3048)};
}

function installTecConditions(garage) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tec-conditions';
  button.setAttribute('aria-haspopup','dialog');
  garage.after(button);
  const format = n => n.toLocaleString('en-US');
  const minute = 60000;
  let key, enabled = false, sample, reports, fetched = 0, checked = 0;
  let job, error = '', timer;
  let locationIssue = false, awaitingSettings = false;
  const settingsHelp = window.TecIOS
    ? 'Choose Location → While Using the App in TEC settings.'
    : 'Choose Permissions → Location → Allow only while using the app.';
  const panel = () => dialog.querySelector('.tec-weather');
  const active = () => key && enabled && !document.hidden && !shell.hidden;
  const isFresh = () => sample && Date.now()-sample.time < 90*minute;
  const label = () => isFresh() ? `${sample.temp}°F | ${format(sample.da)}' DA` :
    (job ? 'Updating…' : 'Temp | DA');
  function render() {
    const title = label();
    button.textContent = title;
    button.setAttribute('aria-label', 'Local temperature and density altitude. '+title);
    button.classList.toggle('needs-refresh', !!error);
    // Fit the complete value even on small phones with all four actions visible.
    fit();
    const box = panel();
    if (!box) return;
    const reading = isFresh() ? sample : null;
    box.querySelector('.weather-report').innerHTML = weatherPanel(reading);
    box.querySelector('.weather-explain').hidden = !!reading || locationIssue;
    box.querySelector('[role=status]').textContent = job ? 'Checking local conditions…' : error;
    box.querySelector('.weather-settings').hidden = !locationIssue || !!job;
    const action = box.querySelector('.weather-update');
    action.innerHTML = !enabled ? weatherIcon('pin')+' Use my location' : weatherIcon('refresh')+(error ? ' Try again' : ' Refresh conditions');
    action.disabled = !!job;
    box.querySelector('.weather-off').hidden = !enabled;
  }
  function fit() {
    button.style.fontSize = '';
    if (button.clientWidth && button.scrollWidth > button.clientWidth) {
      const size = parseFloat(getComputedStyle(button).fontSize);
      button.style.fontSize = Math.max(10, Math.floor(size*button.clientWidth/button.scrollWidth*10)/10-0.2)+'px';
    }
  }
  new ResizeObserver(fit).observe(button);
  function stop() {
    clearTimeout(timer);
    window.tecWeatherUserRequest=false;
    job?.abort();
    job = sample = reports = null;
    locationIssue = awaitingSettings = false;
    checked = fetched = 0;
    error = '';
  }
  async function openSettings() {
    if (!locationIssue || job || !active()) return;
    const owner = key;
    awaitingSettings = true;
    try {
      if (window.TecIOS) {
        const result = await window.TecIOS.openWeatherSettings();
        if (!result.opened) throw new Error('settings');
      } else {
        window.TecAndroidWeather.postMessage('openSettings');
      }
    } catch {
      if (!awaitingSettings || owner !== key || !enabled) return;
      awaitingSettings = false;
      error = 'Open The Enthusiast Collective in your phone’s settings. '+settingsHelp;
      render();
    }
  }
  function locate(ask) {
    if (window.TecIOS) return window.TecIOS.weatherLocation(ask);
    return new Promise((resolve, reject)=>{
      if (!navigator.geolocation) return reject(new Error('location'));
      window.tecWeatherUserRequest = ask;
      navigator.geolocation.getCurrentPosition(
        pos=>resolve({lat:pos.coords.latitude,lon:pos.coords.longitude}),
        e=>reject(new Error(e.code===1?'denied':'location')),
        {enableHighAccuracy:false, maximumAge:60000, timeout:20000});
    });
  }
  async function update(force=false, ask=false) {
    if (!active() || job) return;
    awaitingSettings = false;
    clearTimeout(timer);
    const request = job = new AbortController();
    checked = Date.now();
    render();
    let timeout, point, stage='location';
    try {
      point = await locate(ask);
      if (job!==request || !active()) return;
      if (point.error || !Number.isFinite(point.lat) || !Number.isFinite(point.lon))
        throw new Error(point.error || 'location');
      stage='weather';
      const read = () => tecStationReading(reports,point);
      // Re-select on movement from the cached feed; no location is stored.
      if (!reports || Date.now()-fetched >= (force ? 1 : 15)*minute) {
        timeout = setTimeout(()=>request.abort(),25000);
        const fresh = await downloadWeatherStations(request.signal);
        if(job!==request || !active()) return;
        reports=fresh;
        fetched=Date.now();
      }
      sample=read();
      locationIssue = false;
      error = '';
    } catch (e) {
      if (job!==request) return;
      sample=null;
      if (stage==='weather' && reports) {
        try { sample=tecStationReading(reports,point); } catch {}
      }
      locationIssue = stage==='location';
      error = e.message==='denied' ? 'Allow location for local weather. '+settingsHelp :
        locationIssue ? 'Location unavailable. Check that Location Services are on and TEC has location access.' :
        e.message==='no-station' ? 'No complete report within 50 miles in the last 90 minutes.' :
        (isFresh() ? 'Refresh failed. Showing the last report.' : 'Weather unavailable. Please try again.');
    } finally {
      clearTimeout(timeout);
      if (job===request) {
        job=null;
        window.tecWeatherUserRequest=false;
        render();
        if (active() && !(error && stage==='location')) timer=setTimeout(()=>update(),5*minute);
      }
    }
  }
  function setEnabled(value) {
    enabled=value;
    try {
      if(value) memberStorage.setItem(key,'1');
      else memberStorage.removeItem(key);
    } catch {}
    if(!value) stop();
    render();
  }
  button.addEventListener('click',()=>{
    if (!key || dialog.open) return;
    sheet(`<section class="tec-weather">
      <button type="button" class="close" aria-label="Close" data-action="close-sheet">${weatherIcon('close')}</button>
      <h2 id="sheet-title">Local conditions</h2>
      <div class="weather-report"></div><p role="status"></p>
      <p class="weather-explain">See temperature and density altitude from the nearest reporting station. TEC picks the station on your phone. Your weather lookup sends no coordinates and does not start Go Live.</p>
      <button type="button" class="weather-settings" hidden>${weatherIcon('pin')} Open Settings</button>
      <button type="button" class="weather-update"></button>
      <div class="wx-bottom"><span>NOAA · METAR</span><button type="button" class="weather-off">Turn off local weather</button></div>
    </section>`,true);
    panel().querySelector('.weather-settings').onclick=openSettings;
    panel().querySelector('.weather-update').onclick=()=>{
      if(!enabled) setEnabled(true);
      void update(true,true);
    };
    panel().querySelector('.weather-off').onclick=()=>setEnabled(false);
    render();
    if (enabled && !error && (!isFresh() || Date.now()-checked>=minute)) void update();
  });
  function resume() {
    if(!active()) return;
    render();
    if(!job && (Date.now()-checked>=minute || !isFresh())) void update();
    else if(!job) timer=setTimeout(()=>update(), Math.max(1000,5*minute-(Date.now()-checked)));
  }
  // Wait until iOS is active before requesting a fix after visiting Settings.
  window.addEventListener('tec-weather-resume',()=>{
    if (!awaitingSettings) return;
    awaitingSettings = false;
    resume();
  });
  document.addEventListener('visibilitychange',()=>{
    clearTimeout(timer);
    if (!document.hidden && !(window.TecIOS && awaitingSettings)) resume();
  });
  render();
  return id=>{
    const next = id ? 'tec-weather:'+id : null;
    if (next===key) return;
    stop();
    key=next;
    enabled=false;
    try { enabled=!!key && memberStorage.getItem(key)==='1'; } catch {}
    render();
    if (enabled) void update();
  };
}
