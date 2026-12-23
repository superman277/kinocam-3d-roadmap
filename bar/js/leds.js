/**
 * The LEDs of both stations as formulas: electrical power, light and limits. No DOM, no imports, so light, heat and drawings can share them.
 */
export const LEDS = Object.freeze({
  // Nichia NVSU233B, 365 nm: 1450 mW and 3.85 V at 1 A (datasheet typ.), IF max 1.4 A, Tj max 130 °C, Rth j-s 3.9 K/W. These curves belong to the B01 bar, ledAt() below to the line heads
  nichia: {label: 'Nichia NVSU233B · Flat', pkgH: 1.23, emit: 1.0, m: 1.0, iMax: 1.4, tjMax: 130, rthJs: 3.9, rthBasis: 'electrical',
    vf: (I, Tj) => 3.35 + 0.5 * I - 0.002 * (Tj - 25),
    pOpt: (I, Tj) => 1.45 * Math.pow(Math.max(I, 0), 0.93) * Math.max(0.2, 1 - 0.0025 * (Tj - 25))},
  // 980 nm: a placeholder until the LED is chosen and measured (voltage, efficiency, heat resistance)
  nir: {label: 'NIR 980 · estimate', pkgH: 1.23, emit: 1, m: 1, iMax: .70, tjMax: 100, rthJs: 6, rthBasis: 'heat',
    vf: (I, Tj) => 1.55 - .0015 * (Tj - 25),
    pOpt: (I, Tj) => 1.55 * I * .42 * Math.max(.2, 1 - .003 * (Tj - 25))}
});

/** LED at current a (A) with the chip at Tj (°C). Nichia NVSU233B U365, fitted to its data sheet: 3.85 V and 1.45 W at 1 A, 25 °C. */
export const ledAt = (a, Tj) => ({pEl: a * (3.85 + .33 * (a - 1)), pOpt: 1.45 * a * Math.max(.2, 1 - .00282 * (Tj - 25))});
/** The LED of a line head, by station. */
export const headLed = (led, a, Tj) => led === 'nir' ? {pEl: a * LEDS.nir.vf(a, Tj), pOpt: LEDS.nir.pOpt(a, Tj)} : ledAt(a, Tj);
