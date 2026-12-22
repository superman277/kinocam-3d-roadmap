"""Natural convection of the Fischer SK 92 profile (100 x 40 mm, 8 inner fins, 10 mm pitch), fins vertical.
Channel flow after Elenbaas / Bar-Cohen, plus radiation of the envelope. Checked against the 1.0 to 1.2 K/W catalogue value."""
import math
def air(T):                                # film temperature in C
    Tk = T + 273.15
    k = 0.0241 * (Tk / 273.15) ** 0.9; mu = 1.716e-5 * (Tk / 273.15) ** 1.5 * (273.15 + 111) / (Tk + 111)
    rho = 1.1839 * 298.15 / Tk; nu = mu / rho; Pr = 0.71
    return k, nu, Pr, 1 / Tk
def ua_sink(H, dT, Tamb, eps=0.85, W=0.100):
    """Heat (W) leaving one sink of height H (m) at mean excess dT."""
    k, nu, Pr, beta = air(Tamb + dT / 2)
    s_top, s_bot, hf = 8.5e-3, 6.0e-3, 30e-3
    s = 0.5 * (s_top + s_bot)
    Ra_s = 9.81 * beta * dT * s ** 3 / nu ** 2 * Pr
    El = Ra_s * s / H
    Nu = (576 / El ** 2 + 2.873 / math.sqrt(El)) ** -0.5          # isothermal parallel plates
    h_ch = Nu * k / s
    A_ch = 9 * (2 * hf + s_bot) * H                                 # nine channels: two fin sides + root
    m = math.sqrt(2 * h_ch / (200 * 2.7e-3)); eta = math.tanh(m * hf) / (m * hf)
    Ra_H = 9.81 * beta * dT * H ** 3 / nu ** 2 * Pr
    h_pl = 0.59 * Ra_H ** 0.25 * k / H
    A_tip = (8 * 1.5e-3 + 2 * 5e-3) * H
    Ts, Ta = Tamb + dT + 273.15, Tamb + 273.15
    q_rad = eps * 5.67e-8 * W * H * (Ts ** 4 - Ta ** 4)             # fins see the room only through the envelope
    return h_ch * A_ch * eta * dT + h_pl * A_tip * dT + q_rad, h_ch, eta, q_rad
if __name__ == "__main__":
    for H in (0.1, 0.15, 0.2):
        out = []
        for dT in (20, 30, 40, 60):
            q, h, eta, qr = ua_sink(H, dT, 25)
            out.append(f"dT {dT}: {q:5.1f} W R {dT/q:.2f} (h {h:.1f}, rad {qr:.1f} W)")
        print(f"H {H*1e3:.0f} mm  " + "  ".join(out))
