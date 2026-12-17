/** UV head operating points. Temperature is at the solder joint, in °C.
 * Seoul Viosys CUN66A1G rev 5.4 and CUN6GF1A rev 7.4, Tables 1–2 and
 * Figures 2, 3, 5 and 7. Piecewise approximations to typical plots, two equal bars per head.
 * https://www.seoulviosys.com/files/part/98135d2e-5bd4-40a3-b02d-33cb8a57f323.pdf
 * https://www.seoulviosys.com/files/part/182b1a8e-5d69-4219-a224-04a28f3485fa.pdf
 */
export const LEDS_PER_BAR = 12;
export const LEDS_PER_HEAD = LEDS_PER_BAR * 2;
// One GoyaLab T-Light per 12-LED bar. A T-Light has 2 output channels of
// 18 W nominal (20 W maximum each), so one bar takes 2 x 18 = 36 W.
export const T_LIGHT_CHANNELS = 2;
export const CHANNEL_W = 18;
export const CHANNEL_MAX_W = 20;
export const DRIVE_W = T_LIGHT_CHANNELS * CHANNEL_W;            // W per T-Light = per bar
export const HEAD_W = DRIVE_W * 2;                              // 2 bars per head
export const MAX_HEAD_W = 2 * T_LIGHT_CHANNELS * CHANNEL_MAX_W;
// The Nichia efficiency fit covers up to 40 W on a 26-emitter head (1.54 W per package).
const NICHIA_FIT_W_PER_LED = 40 / 26;

export const UV_SOURCES = Object.freeze({
  nichia_20w: {model:'NVSU233B', vendor:'Nichia', shape:'Flat', height:1.23, peak:365, fwhm:9,
    beam:120, rated:1.45, tj_max:130, rth_js:3.9, tj_rated:85},
  CUN66A1G: {model:'CUN66A1G', vendor:'Seoul Viosys', shape:'Dome', height:2, peak:367, fwhm:10,
    beam:125, rated:2, tj_max:90, rth_js:4.6, tj_rated:85, pad:1.30*3.30, padDims:[1.30,3.30],
    vf:[3.37,3.47,3.54,3.63,3.70], rel:[.20,.40,.60,.81,1], temp:[1,.94,.87,.80,.74], dv:-.0019},
  CUN6GF1A: {model:'CUN6GF1A', vendor:'Seoul Viosys', shape:'Flat', height:1.10, peak:367, fwhm:11,
    beam:115, rated:1.4, tj_max:125, rth_js:5.0, tj_rated:85, pad:1.30*3.20, padDims:[1.30,3.20],
    vf:[3.40,3.49,3.56,3.63,3.70], rel:[.20,.41,.61,.81,1], temp:[1,.95,.89,.82,.74], dv:-.0017},
});
export const sourceFor = id => UV_SOURCES[id] || UV_SOURCES.nichia_20w;

export function wallPlugEfficiency(powerW) {
  // The original Nichia WPE fit used a 26-emitter test head. Evaluate
  // that curve at equal electrical watts per package for the new board.
  const p = Math.max(0, powerW) * 26 / LEDS_PER_HEAD;
  return Math.max(.3, Math.min(.415, .398 + (.381 - .398) * (p - 20) / 20));
}

function interpolate(a,x) {
  const i = Math.max(0, Math.min(a.length-2, Math.floor(x)));
  return a[i] + (a[i+1]-a[i]) * Math.max(0,Math.min(1,x-i));
}

export function uvPoint(id, powerW, solderC = 25) {
  const led = sourceFor(id);
  const W = Math.max(0, Number(powerW) || 0);
  if (!led.vf) {
    const opticalW = W * wallPlugEfficiency(W);
    // Beyond the fitted range the efficiency is a linear extrapolation: flag it.
    return {opticalW, heatW:W-opticalW, extrapolated: W / LEDS_PER_HEAD > NICHIA_FIT_W_PER_LED * 1.02};
  }
  // Constant electrical input. Below the plotted 200 mA point, use linear
  // flux and the first Vf, and flag the extrapolation in the viewer.
  const dt = Math.min(led.tj_max, Math.max(25, solderC)) - 25;
  let current = W / (LEDS_PER_HEAD * led.vf[0]), voltage;
  for (let k=0; k<6; k++) {
    voltage = interpolate(led.vf, current*5-1) + dt*led.dv;
    current = W/(LEDS_PER_HEAD*voltage);
  }
  const flux = current < .2 ? current : interpolate(led.rel, current*5-1);
  const opticalW = LEDS_PER_HEAD * led.rated * flux * interpolate(led.temp, 4*dt/(led.tj_max-25));
  return {current, voltage, opticalW, heatW:W-opticalW, extrapolated: W>0 && (current<.2 || solderC<25 || solderC>led.tj_max)};
}
