const data=[
 ['Source','M2 4h16v12H2z M5 8v4m5-4v4m5-4v4'],
 ['Cooling','M2 15h16v2H2z M3 15V3m3 12V3m4 12V3m4 12V3m3 12V3'],
 ['Optics','M1 5l18 5-18 5M1 10h18 M8 2q7 8 0 16Q1 10 8 2'],
 ['Build','M1 5l9-4 9 4-9 4z M1 10l9 4 9-4M1 15l9 4 9-4']
];
function range(k,label,min,max,step,unit=''){
 return `<label class="rod-field"><span>${label}</span><output id="rod-out-${k}" data-unit="${unit}"></output>
 <input type="range" class="slider" min="${min}" max="${max}" step="${step}" name="${k}"></label>`;
}
function select(k,label,items){
 return `<label class="rod-field"><span>${label}</span><select class="sel sel--sm" name="${k}">${Object.entries(items).map(([v,t])=>`<option value="${v}">${t}</option>`).join('')}</select></label>`;
}
const fold=(title,fields,opened=true)=>`<details class="fold" ${opened?'open':''}><summary class="fold__head"><span>${title}</span></summary><div class="fold__body">${fields}</div></details>`;
export function layout(){
 const button=(id,label)=>`<button type="button" class="btn-outline" id="rod-${id}">${label}</button>`;
 return `
 <aside class="leica-rail"><div class="leica-rail__top">
 ${data.map(([name,icon])=>`<button class="rail-btn" data-rod-pane="${name}" type="button"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><path d="${icon}"/></svg><span>${name}</span></button>`).join('')}
 </div><div class="leica-rail__bottom"><button id="rod-exit" class="rail-btn" title="Return to the reference study">↩<span>Return</span></button></div></aside>
 <aside class="leica-drawer">
 <div class="drawer-head"><h2 id="rod-title">Source</h2><button class="icon-btn" id="rod-collapse" aria-label="Collapse controls">×</button></div>
 <div class="drawer-scroll">
 <form id="rod-params">
 <div data-rod-page="Source">
 ${fold('Nichia NVSU233B · 365 nm',`
 <p>Two opposing bars · continuous current · passive cooling</p>
 ${range('n','LEDs per bar',4,8,1)}
 ${range('I','Drive per string',.1,1,.025,' A')}
 ${select('layout','LED placement',{uniform:'Uniform · 44 mm span',edge:'Grouped toward ends'})}
 ${select('t','ZWB2 · 50 × 12 mm',{1:'1 mm glass',2:'2 mm glass'})}
 ${range('Ta','Ambient air',10,50,1,' °C')}
 <div class="rod-row">${button('25','25 °C')}${button('35','35 °C')}${button('reset','Reset')}</div>
 <div id="rod-powers"></div>`)}
 ${fold('Calculation',`
 ${select('rays','Monte Carlo rays',{17:'131,072',18:'262,144',19:'524,288',20:'1,048,576',21:'2,097,152'})}
 ${range('rjs','Junction to solder',3.9,5.7,.1,' K/W')}
 ${range('rb','Local solder to board',.5,10,.25,' K/W')}
 <p>Browser calculations run on a CPU worker. To use CUDA, run Start-Offline.cmd locally, then select its GPU-link folder. Keep the solver running.</p>
 ${button('connect','Connect local RTX')}
 ${button('export','Export this run · JSON')}
 <p>Temperatures and irradiance are design estimates. Test the installed assembly before increasing current.</p>`)}
 </div>
 <div data-rod-page="Cooling" hidden>
 ${fold('Passive cooling',`
 ${select('sink','Rear profile',{cut:'SK 47 · 200 × 50 cut',compact:'SK 92 · 100 × 50',wide:'SK 47 · 200 × 75',eff:'Effilux · photo estimate'})}
 <div id="rod-rear" class="rod-stack">
 ${range('span','Along LED row',72,300,1,' mm')}
 ${range('depth','Across bar',32,105,1,' mm')}
 ${range('inset','Inward offset',12,50,1,' mm')}
 ${range('base','Solid base',4,18,.5,' mm')}
 ${range('fins','Number of fins',4,32,1)}
 ${range('thick','Fin thickness',.8,4,.1,' mm')}
 ${range('height','Fin height',8,70,1,' mm')}
 ${range('R','Installed sink to air',.25,8,.01,' K/W')}
 <p>R is an input. Fin edits change spreading and thermal mass. Measure installed resistance in the final orientation.</p>
 </div>
 <div id="rod-eff" class="rod-stack" hidden>
 ${range('length','Extrusion length',72,2000,1,' mm')}
 ${select('mount','Pasted contact',{center:'Centre rib only',lands:'Rib + two lands',full:'Full back · ideal',gap:'Air + screws only'})}
 ${range('land','Centre strip width',.5,7,.5,' mm')}
 ${range('gap','Paste thickness',.02,.8,.01,' mm')}
 ${range('gp','Air loss per metre',1,9,.1,' W/(m K)')}
 <p>Approximate 51 × 49 mm section. Slot screws and contact are hypotheses. Unpasted board spans air. The separate carrier and slot screws require a clearance redesign.</p>
 </div>
 <div id="rod-contact"></div>`)}
 </div>
 <div data-rod-page="Optics" hidden>
 ${fold('Ø8 fused silica · ZWB2 first',`
 ${range('L','LED face to aim',20,120,.5,' mm')}
 ${range('deg','Bar angle from vertical',15,65,.5,'°')}
 ${range('h','Flour height',-5,5,.25,' mm')}
 ${range('g','Face to rod surface',2.8,6,.05,' mm')}
 ${range('tau','Internal transmission / mm',.5,.98,.01)}
 <p>Filter exit is fixed at 2.65 mm. Moving the rod changes the bore location. The commercial glass transmission is unverified.</p>
 <div id="rod-budget"></div>`)}
 ${fold('Why the older rods rank lower',`<div id="rod-compare"></div>
 <p>In the reference studies the Ø4 rod was raised 4.87 mm and mirrors were trimmed. The 50 × 4 mm fraction fell from 45.88% to 13.47%. Emitter count also changed. These studies do not isolate one cause.</p>
 <p>Reference designs use 12 LEDs per bar and their original optical stack. Compare the fraction of emitted UV, not drive watts. The Ø8 result includes ZWB2 and the finite carrier aperture.</p>`)}
 </div>
 <div data-rod-page="Build" hidden>
 ${fold('Service the source',`
 <p>Work powered off and cold. Use a padded nest to retain the glass. The six fasteners clamp the carrier and board into the heatsink. Keep load off the optics.</p>
 ${button('show-build','Explode assembly')}
 <svg class="rod-drill" viewBox="0 0 244 110" aria-label="Rear sink contact face, 38 by 18 millimetre screw pattern">
 <rect x="14" y="19" width="216" height="72" fill="#202227" stroke="#90929c"/>
 <rect x="32" y="19" width="180" height="72" fill="none" stroke="#69707b" stroke-dasharray="4 3"/>
 <path d="M14 55h216M122 16v78" stroke="#828591" stroke-dasharray="2 4"/>
 ${[65,122,179].map((x,i)=>`<text x="${x}" y="13">${[-19,0,19][i]}</text>${[28,82].map(y=>`<circle cx="${x}" cy="${y}" r="4" fill="#e04622"/>`).join('')}`).join('')}
 <text x="30" y="32">+9</text><text x="30" y="86">−9</text><text x="122" y="106">PCB centre datum · mm</text></svg>
 <p>Flat rear sink only. Six M2.5 × 0.45 tapped holes at x = −19, 0, +19 and u = ±9 mm. Board and carrier clearance Ø2.9. Example cut profile holes 81, 100, 119 mm from the left and 8, 26 mm from the inward edge.</p>
 <p>Request supplier machining. Confirm solid thickness, flatness, thread depth, tool tip and tolerances before drilling. The M2.5 × 14 screw projects about 5.82 mm into the sink. Keep a chip-free flat mating surface. Do not drill an Effilux profile from this pattern.</p>
 <a href="https://github.com/superman277/kinocam-3d-roadmap/blob/main/docs/rod-build.md" target="_blank" rel="noopener">Machining and validation notes ↗</a>`)}
 </div>
 </form></div></aside>
 <section id="rod-stage" class="lab-stage-col" aria-label="Nichia passive source">
 <div class="rod-head"><strong id="rod-mode"></strong>
 <div class="rod-row">
 ${['Iso','End','Face','Detail'].map(a=>`<button type="button" class="tb-btn" data-rod-camera="${a}">${a}</button>`).join('')}
 <label><input type="checkbox" id="rod-one"> Single bar</label>
 <label id="rod-lines-wrap"><input type="checkbox" id="rod-lines" checked> Paths</label>
 <select id="rod-only" aria-label="Thermal material" class="sel sel--sm" hidden>
 <option value="0">All materials</option><option value="1">Heatsink</option><option value="2">PCB + LEDs</option><option value="3">Carrier</option><option value="4">ZWB2</option><option value="5">Rod nodes</option></select>
 </div></div>
 <div id="rod-tools" hidden>
 <div class="rod-row" id="rod-slicer" hidden>
 <select class="sel sel--sm" id="rod-axis" aria-label="Plane normal"><option value="x">X · along row</option><option value="y">Y · height</option><option value="z">Z · across</option></select>
 <input class="slider" type="range" id="rod-depth" step=".1" min="-102" max="102" value="0" aria-label="Section depth">
 <output id="rod-mm"></output><label><input type="checkbox" id="rod-flip"> Flip</label><label><input type="checkbox" id="rod-guide" checked> Plane</label>${button('stop-cut','Close')}
 </div>
 <div id="rod-motion" hidden>
 <div class="rod-row">${button('back','− Step')}${button('run-build','Pause')}${button('next','+ Step')}
 <input class="slider" type="range" id="rod-progress" aria-label="Disassembly step" min="0" max="8" step=".01" value="0">
 ${button('assemble','Assemble')}${button('stop-build','Close')}</div><div id="rod-step"></div></div>
 </div>
 <div id="rod-viewer"><div id="rod-overlay"><span id="rod-status" role="status"></span><span id="rod-warning" role="alert"></span></div>
 <div class="rod-key"><span id="rod-low"></span><span id="rod-scale"></span><span id="rod-high"></span></div></div>
 <div id="rod-bottom">
 <div class="rod-data"><div id="rod-kpi"></div>
 <div id="rod-time" class="rod-row" hidden>${button('play','Play heat')}<input type="range" class="slider" id="rod-frame" aria-label="Warm-up time" min="0" max="1"><output id="rod-clock">Steady</output>${button('steady','Steady')}</div></div>
 <div class="rod-plot"><div id="rod-plot-label"></div><canvas id="rod-chart" width="640" height="152"></canvas></div>
 </div></section>
 <!-- The retired overlay owns its original controls. The modular viewer never mounts this layout. -->
 <button type="button" id="rod-section" class="tb-btn adv-only" aria-pressed="false" title="Move a section plane through the LED assembly" aria-label="Section plane">
          <svg class="tb-icon" viewBox="0 0 18 18"><path d="M3 3h12v12H3zM1 12l13-6 3 1-13 6z"/></svg><span>Section</span>
        </button>
<button type="button" id="rod-assembly" class="tb-btn adv-only" aria-pressed="false" title="Explode the source and assemble it step by step" aria-label="Exploded assembly">
          <svg class="tb-icon" viewBox="0 0 18 18"><path d="M1 5l8-4 8 4-8 4zM1 9l8 4 8-4M1 13l8 4 8-4"/></svg><span>Explode</span>
        </button>
<button type="button" id="rod-rays" class="tb-btn rod-trigger" aria-pressed="false" title="Live ray tracing · Nichia Ø8 mm · Advanced">
          <svg class="tb-icon" viewBox="0 0 18 18"><path d="M1 3l15 6-15 6M1 9h15M7 2v14"/></svg>
          <span>Live rays</span>
        </button>
<button type="button" id="rod-heat" class="tb-btn rod-trigger" aria-pressed="false" title="Live thermal propagation · Advanced">
          <svg class="tb-icon" viewBox="0 0 18 18"><path d="M3 16c5-6-4-7 1-14m5 14c5-6-4-7 1-14m4 14c5-6-4-7 1-14"/></svg>
          <span>Heat flow</span>
        </button>
<dialog id="rod-pin" aria-labelledby="rod-pin-heading">
    <form id="rod-pin-form">
      <div class="drawer-head"><h2 id="rod-pin-heading">Advanced mode</h2><button type="button" id="rod-close-pin" class="icon-btn" aria-label="Cancel">×</button></div>
      <div class="fold__body">
        <label for="rod-code">Enter the six-digit PIN to unlock engineering controls.</label>
        <input id="rod-code" class="txt-input" type="password" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required autocomplete="off" autofocus>
        <span id="rod-pin-error" role="alert"></span>
        <button class="btn-primary">Unlock</button>
        <small>Presentation lock only. Switch Advanced off to lock again.</small>
      </div>
    </form>
  </dialog>`;
}
