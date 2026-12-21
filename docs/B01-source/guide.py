"""B01 prototype guide. Run after generating the three studio renders."""
from pathlib import Path
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4,landscape
from reportlab.pdfbase import pdfmetrics as pm
from reportlab.pdfbase.ttfonts import TTFont
import json,math
for k,f in [('s','segoeui'),('b','segoeuib'),('m','consola')]:pm.registerFont(TTFont(k,'C:/Windows/Fonts/'+f+'.ttf'))
O=Path(__file__).resolve().parents[1]
W,H=landscape(A4)
c=Canvas(str(O/'B01.pdf'),pagesize=(W,H))
c.setTitle('KinoCam   /   B01   •   Modular light bar design review')
c.setAuthor('KinoCam engineering review')
ink='#152335';mute='#4C6074';teal='#006E71';aqua='#DFF4F3';grey='#EBEFF3';blue='#D4EFFD';hot='#A83B16';violet='#784CB8';white='#FFFFFF'
def rect(x,y,w,h,fill,r=0):
 c.setFillColor(HexColor(fill));c.roundRect(x,H-y-h,w,h,r,fill=1,stroke=0)
def line(x,y,x1,y1,color=grey,t=.7):
 c.setStrokeColor(HexColor(color));c.setLineWidth(t);c.line(x,H-y,x1,H-y1)
def txt(x,y,t,z=11,k='s',cl=ink,align='left'):
 c.setFillColor(HexColor(cl));c.setFont(k,z)
 getattr(c,{'left':'drawString','right':'drawRightString','center':'drawCentredString'}[align])(x,H-y,str(t))
def para(x,y,t,w,z=11,dy=15,cl=mute,k='s'):
 words=t.split();s=''
 for v in words:
  if pm.stringWidth((s+' '+v).strip(),k,z)>w and s:
   txt(x,y,s,z,k,cl);s=v;y+=dy
  else:s=(s+' '+v).strip()
 if s:txt(x,y,s,z,k,cl)
 return y+dy
def start(n,tag,title):
 txt(34,31,'KinoCam',15,'b');rect(112,22,6,6,'#EB5A32',3)
 txt(137,30,'B01    /    UV + NIR',10,'m',mute)
 txt(807,30,tag.upper(),10,'b',teal,'right')
 line(34,44,807,44,'#CBD6DE')
 txt(34,84,title,25,'b')
 line(34,554,807,554,'#CBD6DE')
 txt(34,573,'DESIGN REVIEW     /     PROTOTYPE ONLY     /     DIMENSIONS IN mm',9,'m',mute)
 txt(806,573,'%02d   /   09'%n,10,'m',teal,'right')
def photo(name,x,y,w):
 h=w*920/1440;c.drawImage(str(O/(name+'.png')),x,H-y-h,w,h)
def note(y,ttl,s):
 rect(34,y,773,60,'#FFF1E9',4);txt(46,y+22,ttl,11,'b',hot);para(46,y+39,s,744,10.3,13,ink)
def block(x,y,ttl,s,w=244):
 txt(x,y,ttl,13,'b',teal);return para(x,y+20,s,w,10.8,14.4)
def end():c.showPage()
def table(x,y,widths,labels,rows,step=29,size=10.4):
 for j,row in enumerate([labels]+rows):
  rect(x,y,sum(widths),step,ink if not j else (grey if j%2 else '#F8FAFC'));q=x
  for i,t in enumerate(row):
   assert pm.stringWidth(t,('b' if not j or not i else 's'),size)<=widths[i]-10,(t,widths[i])
   txt(q+8,y+step/2+3.4,t,size,'b' if not j or not i else 's',white if not j else ink);q+=widths[i]
  y+=step
 return y
start(1,'01   /   Architecture','One enclosure, three independent service points')
photo('Assembled',34,107,511)
block(564,128,'01   /   Front optic','Lift off two end shoes with their optic. Fit the machined reflector, quartz rod or cylindrical lens. Remove the shoes for a bare beam. The UV filter stays in place.',239)
block(564,245,'02   /   Light engine','Two small keeper screws keep the existing glass in its housing when the front is lifted to exchange the prewired board. No optical adhesive.',239)
block(564,362,'03   /   Rear cooler','Four M3 screws retain the heatsink. A separate yoke supports the spreaders from the fixed rail. See page 8 before assembly.',239)
for x,v,t in [(34,'4–8','LEDs per bar'),(174,'50 × 12 × 2','UV filter only'),(347,'±35°','paired bars')]:
 txt(x,477,v,19,'b');txt(x,498,t,11,'s',mute)
txt(34,532,'Review build    /    two heads, four six-LED boards, standard passive sinks',10,'m',teal)
end()
start(2,'02   /   Hand assembly','Keep the glass captive during a board change')
photo('Service',34,112,444)
block(34,424,'Service the filter separately','Place the UV enclosure on the bench, window up. Loosen the two centre screws only when changing the glass. Retain the perimeter pads, check the edge clearance and inspect the seat for debris.',438)
for j,(ttl,s) in enumerate([
('Fix the rear cooler','Seat the 0.10 interface on the rear of the spreader. Install four M3 screws from the front flanges. Keep the centre lands flat and clean.'),
('Mount a populated board','Fit the second 0.10 interface and the pigtail at the left. Cross-tighten four flush M2 screws. Confirm polarity and isolation from the body.'),
('Load the enclosure','UV uses the 0.20 seat, ZWB2, 0.60 rim and keeper. For NIR omit the glass and both pads. Secure the keeper with two M1.6 screws.'),
('Join the modules','Seat the moulded cable insert and continuous rear gasket. Join the shell to the spreader with four M2 screws. Fit strain relief.'),
('Fit the front optic','Support both ends with compliant liners. Fit the shoes together and install four M2 screws. Test end float, retention and alignment before power-up.')]):
 block(498,122+j*82,str(j+1).zfill(2)+'    '+ttl,s,309)
txt(34,535,'Service only with power isolated and all surfaces cool. Use a guarded UV bench for powered checks.',10.6,'b',hot)
end()
start(3,'03   /   Interface drawing','Index every insert from the same LED plane')
txt(34,116,'TRANSVERSE SECTION   /   VIEW ALONG THE ROW',10,'m',teal)
cx=197;cy=277;sc=12.4
def part(u,z,w,h,color):
 rect(cx+u*sc,cy-(z+h)*sc,w*sc,h*sc,color)
part(-13,7.03,26,3.8,'#697F95')
part(-12,2.93,24,4,'#314760')
part(-7,1.23,14,1.6,'#2E907C')
part(-1.75,0,3.5,1.23,'#ECB651')
for s in [-1,1]:
 def side(a,b,z,h,col):
  part(a if s==1 else -b,z,b-a,h,col)
 side(7.15,10.5,.93,2,ink);side(3.5,10.5,-.4,1.33,ink);side(6.25,10.5,-3.2,2.8,ink)
 side(3.5,6,-.6,.2,'#8596AF');side(4.85,6,-3.2,.6,'#8596AF');side(4.85,10.38,-3.8,.6,ink)
part(-6,-2.6,12,2,violet)
c.setFillColor(HexColor(blue));c.setStrokeColor(HexColor(teal));c.setLineWidth(1)
c.circle(cx,H-(cy+8.2*sc),4*sc,fill=1)
txt(cx,cy-106,'HEATSINK BASE   /   CROPPED',9,'m',white,'center')
txt(cx,cy-57,'SPREADER    24 × 4',10,'m',white,'center')
txt(cx,cy-22,'MCPCB   14 × 1.6',9,'m',white,'center')
txt(cx,cy+23,'ZWB2    12 × 2',10,'m',white,'center')
txt(cx,cy+105,'Ø8 × 61',12,'b',teal,'center')
line(34,cy,177,cy,hot,1);txt(34,cy-5,'Z = 0',9,'b',hot)
for x,y,t in [(343,cy+8.2*sc,'8.20'),(388,cy+4.2*sc,'4.20')]:
 line(x,cy,x,y,mute);line(x-4,cy,x+4,cy,mute);line(x-4,y,x+4,y,mute)
 txt(x+5,(cy+y)*.5+14,t,9,'m');line(cx+50,y,x,y,mute,.4)
line(328,cy,393,cy,mute,.4)
txt(34,459,'X along the row   /   U across it   /   +Z toward the sink',10.3,'b',teal)
para(34,481,'Origin at the centre of the emitting plane. Glass spans Z = −0.60 to −2.60. The rod sits 1.60 clear of the glass. The two removable end shoes hold it in Ø8.35 blind seats, 61.50 between stops. Fit and test liners before release.',355,10.5,14)
txt(425,116,'CENTRED HOLES    /    X AND U IN ± PAIRS',10,'m',teal)
table(425,130,[108,65,58,151],['Joint','X','U','Fasteners'],[
['MCPCB','25.50','4.35','4 × M2 × 4 flush'],
['Shell','18.50','8.35','4 × M2 × 10'],
['Keeper','0','8.35','2 × M1.6 × 4'],
['Shoes','30.00','7.50','4 × M2 × 12'],
['Sink','37.00','6.00','4 × M3 × 8']],26)
block(425,312,'Enclosure   /   68 × 21 × 6.13','Mill the board recess to 56.4 × 14.3. The light opening is 48.2 × 7. The 50.5 × 12.5 glass pocket gives 0.25 nominal clearance per side. The keeper is 51.9 × 21 × 0.6 with a 48.2 × 9.7 window.',378)
block(425,402,'Board   /   56 × 14 × 1.6','Centre N packages at pitch 50/N, symmetric about X = 0. Use the DXF for centres only. Check copper keep-outs, package pads, countersinks, corner radii and the cable exit with the board house.',377)
para(425,489,'Nominal envelopes only. STEP holes show nominal thread envelopes. Define tap drills, thread engagement, tool clearances, torque, edge compression and manufacturing tolerances on the first article.',378,10.5,14,hot)
end()
start(4,'04   /   Purchasing','Parts to quote for a two-head prototype')
txt(34,110,'Quantities cover the UV and NIR heads together. Select a matched pair of front inserts for each head. Supplier names are links.',10.7,'s',mute)
links=[
('4','MCPCB, aluminium core','56 × 14 × 1.6. Order populated boards with prewired tails.','JLCPCB','https://jlcpcb.com/help/article/jlcpcb-base-material'),
('12','UV packages','NVSU233B, 365 nm. Confirm bin, pad and reflow process.','Nichia','https://led-ld.nichia.co.jp/en/product/led_product_data.html?kbn=1&type=NVSU233B+%28365nm%29'),
('12','NIR packages','980 nm, 3535 candidate. Verify lens height and absolute flux.','Supplier lead','https://www.queendomlamp.com/product/3535-nir-leds/'),
('2','ZWB2 glass','Existing 50 × 12 × 2. UV only. Measure before cutting the pocket.','On hand',None),
('4','Ø8 × 61 rods','Custom UV fused silica. Polished barrel. Quote to page 9.','Knight Optical','https://www.knightoptical.com/custom/custom-lenses/rod-and-cone-lenses/'),
('4 sets','Body, spreader, shoes','CNC 6061, satin black anodise outside. Mask contact lands.','Protolabs','https://www.protolabs.com/services/cnc-machining/post-processing/coating/'),
('4 sets','Keeper, seals, interfaces','Rear gasket, cable gland, TIM and liners. Two UV pad sets.','Local supplier',None),
('2 sets','Rail yoke and jaw','Per head, 4 × M2 × 10 and 2 × M4 × 30. See page 8.','Custom RFQ',None),
('4','Rear heatsinks','Cut or mill 6063 profile. Match flat base and threaded pattern.','Custom RFQ',None),
('4 pairs','Keyed disconnects','Two poles per bar. Confirm wire size and current at temperature.','JST JWPF','https://www.jst-mfg.com/product/pdf/eng/eJWPF.pdf'),
('2','Constant-current drivers','One per head. Specify two regulated strings or a series harness.','In house',None),
('0–4','Remote blower option','BFB0512H, one per cooled bar. Allow two 18 ID hoses per bar.','Delta','https://www.delta-fan.com/Download/Spec/BFB0512H.pdf')]
table(34,130,[54,156,432,131],['Qty','Item','Procurement check','Source'],[r[:4] for r in links],24,10.05)
for i,r in enumerate(links):
 if r[4]:
  y=130+24*(i+1)
  c.linkURL(r[4],(676,H-y-24,806,H-y),relative=0,thickness=0)
  line(684,y+18,684+pm.stringWidth(r[3],'s',10.05),y+18,teal,.5)
para(34,461,'Four rod bars plus both mounts need 16 × M2 × 4, 24 × M2 × 10, 16 × M2 × 12, 8 × M1.6 × 4, 16 × M3 × 8 and 4 × M4 × 30.',770,10.5,14)
note(481,'Driver class is a power budget','Six emitters per bar draw an estimated 36 W per UV head and 13 W per NIR head at 25 °C. Above 50 W, the viewer flags an 80 W class. Confirm string voltage, current regulation, derating and thermal shutdown with the chosen driver.')
end()
start(5,'05   /   Optical comparison','The rod delivers the most UV power in this comparison')
txt(34,112,'Two bars per head, 6 emitters each. 34 mm along the axis, 27.85 mm vertical. Results at 25 °C for a 50 × 4 mm target.',11,'s',mute)
table(34,133,[157,95,96,98,105,129,93],['Insert','UV share','UV watts','UV width','UV min/max','NIR share','NIR watts'],[
['Machined ellipse','10.47%','1.48 W','3.0 mm','66.5%','11.70%','0.64 W'],
['Ø8 rod','10.86%','1.54 W','4.5 mm','59.5%','14.99%','0.82 W'],
['PCX cylinder','10.60%','1.50 W','4.5 mm','61.0%','16.19%','0.89 W'],
['No insert','1.92%','0.27 W','≥24 mm','59.6%','3.00%','0.16 W']],29)
para(34,296,'Share is the fraction of total emitted power reaching the target. Width spans bins above half peak. Uniformity compares the dimmest and brightest 1 mm bins over the central 46 mm. The unshaped beam reaches the limits of the map.',769,10.5,14)
block(34,349,'01    Start with the rod','Two blind seats locate the rod. UV tests swept the front surface from 4.2 to 6.2 from the LED. The chosen 4.2 was the best mean over sampled heights and counts. PCX uses 5.8, R3.65, 7 clear and 3.4 centre thickness.',241)
block(296,349,'02    Compare the ellipse','The ellipse has a narrower, more even UV line. The semi-minor axis is 6.6 and the foci are 0.7 and 34 from the LED along the beam. Assumed reflectance is 86%. Quote the optical polish separately.',237)
block(557,349,'03    Check the open NIR seat','The same inserts run with no glass or pads. The assumed 980 nm package uses 0.70 A, 1.55 V, 42% efficiency and 6 K/W. Verify this emitter before assigning a performance specification. The PCX leads this power comparison.',246)
note(481,'What the optical model includes','One million rays per nominal case, finite stops, Lambertian emission and no end mirrors. UV uses 0.80 A and an assumed ZWB2 internal transmission of 83% per mm. Measure actual transmission, beam shape and line power over a range of flour heights.')
end()
start(6,'06   /   Thermal and flow review','Cooling the board leaves a hot UV filter')
txt(34,111,'Steady estimates at 25 °C ambient, Ø8 rods, six LEDs per bar. The UV glass is the first component to instrument.',11,'s',mute)
table(34,128,[171,90,90,95,93,109,125],['Head and cooler','Mesh','Cells¹','Junction','Board max','Sink mean','Filter max'],[
['UV   /   standard','0.5 mm','232,704','80.5 °C','66.7 °C','63.0 °C','116.3 °C'],
['UV   /   ducted','0.5 mm','203,464','64.0 °C','50.2 °C','46.8 °C','102.9 °C'],
['NIR   /   standard','0.5 mm','227,164','47.5 °C','42.9 °C','41.7 °C','—'],
['NIR   /   ducted','0.5 mm','197,924','38.3 °C','33.7 °C','32.5 °C','—']],24)
para(34,266,'¹ Half-bar finite-volume model. Repeating at 1 mm moved the UV filter peak by 3.6–4.2 °C. The model omits the mount and seal details. Measure contact resistance and absorption. The tall passive and photo-derived Effilux options give about 115 and 114 °C at the filter on the 1 mm mesh.',773,10,13)
for i,(w,t) in enumerate([(138,'Clean air inlet'),(205,'Enclosed rear channels'),(168,'Remote blower'),(165,'Remote exhaust')]):
 x=[34,202,437,635][i];rect(x,301,w,31,aqua if i in (0,3) else ink,3);txt(x+w/2,321,t,11,'b',teal if i in (0,3) else white,'center')
 if i!=3:txt(x+w+14,322,'→',16,'b',teal,'center')
block(34,359,'Keep both hose ends off the conveyor','Each bar gets seven 2.5 × 20 × 80 channels and two 18 ID hoses, 1 m total. Put the blower downstream, outside the powder area. Seal the cap and plenums. A leak can draw in dust. Check pressure loss and stop the LEDs on low flow or high temperature.',365)
block(433,359,'Estimated flow per bar','64.2 L/min at 73.4 Pa, channel mean 3.06 m/s, Re 870. The 2D no-slip velocity solve at 10, 20 and 40 intervals across a gap changes flow by under 0.1%. The fan curve assumes a straight line between published endpoints. This model excludes external air, dust entrainment, leaks and detailed plenum flow.',370)
note(481,'Before any flour trial','Verify retention, UV shielding, glass temperature and duct leak rate. Compare air velocity above a clean belt with fans off and on. Review combustible-dust hazards with a qualified specialist. The prototype has no dust or ingress certification.')
c.linkURL('https://www.osha.gov/combustible-dust',(44,H-542,788,H-511),relative=0,thickness=0)
end()
start(7,'07   /   Prototype test','What would a cooler UV filter cost in line power?')
txt(34,112,'UV head with six LEDs per bar, Ø8 rods and the remote blower. All five points use the same 1 mm mesh and 25 °C inlet.',11,'s',mute)
vals=json.loads((O/'Simulation/results.json').read_text())['driveSweep']
for x,w,name,units,key,lo,hi,col in [(34,371,'Peak filter temperature','°C','filter',60,120,hot),(430,377,'Warm power on the line','W','hotLine',.6,1.5,teal)]:
 rect(x,133,w,185,'#F3F6F9',4)
 txt(x+13,156,name+'   /   '+units,11.5,'b')
 for j in range(4):
  y=277-32*j
  txt(x+36,y+3,'%g'%(lo+j*(hi-lo)/3),9,'m',mute,'right')
  line(x+44,y,x+w-25,y,'#CED7DF')
 pts=[]
 for i,v in enumerate(vals):
  xx=x+57+(w-98)*i/4
  yy=277-96*(v[key]-lo)/(hi-lo)
  if pts:line(*pts[-1],xx,yy,col,2)
  pts.append((xx,yy))
  c.setFillColor(HexColor(col));c.circle(xx,H-yy,3.2,stroke=0,fill=1)
  txt(xx,yy-9,('%.1f' if key=='filter' else '%.2f')%v[key],9,'b',col,'center')
  txt(xx,300,'%.1f A'%v['current'],9,'m',mute,'center')
block(34,349,'Compare two operating points','Dropping from 0.80 A to 0.50 A lowers the modeled glass peak by 28 °C. It also reduces warm line power from 1.39 to 0.93 W. Check whether the lower light level gives sufficient signal at the required belt speed.',364)
block(430,349,'Measure before raising current','Instrument the glass centre and edge, the board and the sink. Start below the intended operating point on a guarded bench. Record steady temperatures and irradiance. Stop at the component limits and check the response to a blocked duct.',368)
note(481,'Keep the mesh consistent','The 0.80 A comparison here gives 107.1 °C on the 1 mm mesh. Page 6 gives 102.9 °C at 0.5 mm. The difference is numerical sensitivity. Neither value establishes a safe temperature limit for the supplied glass or its seals.')
end()
start(8,'08   /   Installation','The spreaders carry both bars from the fixed rail')
photo('Mount',34,104,436)
txt(34,401,'FIXED RAIL    /    18 × 16                         NOMINAL AIM    /    34',10,'m',teal)
para(34,425,'At ±35°, the emitters sit 27.85 above the nominal surface. The end shoes leave about 11.1 mm of clearance. Measure the highest flour ridge and belt runout. A different aim requires a re-indexed yoke.',430,10.6,14)
block(488,119,'01    Clamp the fixed rail','Centre the jaws on the scan lines, 160 mm apart. Fit two M4 × 30 screws from the back, above and below the rail. The arm stays on the fixed gantry when the camera moves. Check the real rail section and fit.',312)
block(488,223,'02    Fasten each spreader','The fork touches the cable end at X = −40. Two M2 × 10 screws per bar pass through 6 mm of metal into blind threads at U = ±9.50, Z = 4.93. Check the 4 mm nominal thread engagement. Keep the centre eye free for a secondary tether.',312)
block(488,340,'03    Close the UV cavity','The captive ZWB2 sits between 0.20 and 0.60 mm perimeter pads. A 0.30 mm rear seal crosses the flat of the moulded wire insert. Seal fastener paths and bond the wire entry. NIR keeps the open seat and needs separate protection around flour.',312)
note(481,'Before use over product','Verify thread depth, preload, anti-loosening, deflection, vibration, tether strength and glass containment. Test gasket compression, cable pull, ingress and hot cycling off the line. The yoke, dust barrier and exposed optics have no production or food-use approval.')
end()
start(9,'09   /   Optical request for quotation','Plain cylindrical rod lens    /    Ø8 × 61 mm')
txt(34,114,'Side illumination at 365 nm and 980 nm. Quote four matching rods for two paired heads. All tolerances below are requests.',11,'s',mute)
rect(34,135,773,161,'#F1F6FA',4)
x0=81;x1=x0+61*8
rect(x0,185,x1-x0,64,blue)
for y in [185,249]:line(x0,y,x1,y,teal,1.3)
for x in [x0,x1]:
 line(x,185,x,249,teal,1.3);line(x,155,x,181,mute)
 line(x,161,x+(6 if x==x0 else -6),157,mute,1)
 line(x,161,x+(6 if x==x0 else -6),165,mute,1)
line(x0,161,x1,161,mute)
rect(280,147,90,23,'#F1F6FA')
txt(325,165,'61.00 ±0.10',11,'m',ink,'center')
txt(325,221,'POLISHED CYLINDRICAL SURFACE',11,'b',teal,'center')
txt(325,275,'Ground ends     /     keep the central 52 mm clear',10.5,'s',mute,'center')
c.setFillColor(HexColor(blue));c.setStrokeColor(HexColor(teal));c.setLineWidth(1.3)
c.circle(670,H-217,32,fill=1)
line(638,217,702,217,mute);line(670,185,670,249,mute)
txt(670,165,'Ø8.00 ±0.05',11,'m',ink,'center')
txt(670,275,'END VIEW',10,'m',teal,'center')
block(34,328,'01    Material and finish','Quote UV-grade fused silica with a polished circumference, uncoated, 40–20 scratch–dig target. Specify the grade, roundness, edge break and transmission at both wavelengths.',240)
block(298,328,'02    Retention','Two Ø8.35 blind seats, 61.50 between stops. Nominal radial clearance is 0.175 and total end float is 0.50 before liners. Qualify the compliant supports and thermal expansion on samples.',235)
block(557,328,'03    Custom suppliers','Knight Optical offers custom UV fused silica. Optitechno lists Ø2–100 and lengths 3–500. Ask each for a drawing and tolerance confirmation. No stock part is assumed.',246)
for x,label,url in [(34,'Knight Optical    /    Custom rod lenses','https://www.knightoptical.com/custom/custom-lenses/rod-and-cone-lenses/'),(430,'Optitechno    /    Diameter and length ranges','https://optitechno.com/products/rod-lenses/')]:
 txt(x,456,label,11,'b',teal)
 w=pm.stringWidth(label,'b',11);line(x,459,x+w,459,teal)
 c.linkURL(url,(x,H-463,x+w,H-440),relative=0,thickness=0)
note(481,'Check the drawing before ordering','Light crosses the diameter. Confirm the polished working length and inspect the supplied diameter against the lined seats. Changing diameter, material or profile requires a new optical check and may require different shoes.')
end()
c.save()
