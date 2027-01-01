assembly "Woodworking bench"
units in
size long = 72 within 60..96 "A door lies on it"
size deep = 24 within 20..30 "An arm's reach across"
size high = 34 within 32..38 "The heel of the hand, standing: low enough to lean on a plane"
size span = 48 within 40..72 "Between the legs' middles. Work clamped at the ends still has a leg near it"
size thick = 3.5 within 2.5..4.5 "Holdfasts need 2 1/2, and the weight is what keeps the bench still"
size rail = 7 within 5..8 "How deep the long rails are. Their joints are most of what stops it racking: under 5 3/4 it leans too far"

let leg_wide = 5
let leg_deep = 3.5
let tall = high - thick
let left = -span / 2
let front = leg_deep / 2
let back = deep - leg_deep / 2

use vise_leg = vise_leg(tall: tall, wide: leg_wide, deep: leg_deep, rail: rail)
use leg_fr = leg(tall: tall, wide: leg_wide, deep: leg_deep, rail: rail, mirror: x)
use leg_bl = leg(tall: tall, wide: leg_wide, deep: leg_deep, rail: rail, mirror: x)
use leg_br = leg(tall: tall, wide: leg_wide, deep: leg_deep, rail: rail)
use top(long: long, deep: deep, thick: thick, span: span, leg_deep: leg_deep)
use long_rails = rail(long: span - leg_wide, tall: rail, copies: 2)
use low_rails = rail(long: deep - 2 * leg_deep, tall: 5, copies: 2)
use high_rails = rail(long: deep - 2 * leg_deep, tall: 5, copies: 2)
use chop(tall: high - 4, screw_up: tall - 6.5 - 4)
use guide
use screw

put vise_leg.foot on [left, front, 0]
put leg_fr.foot on [-left, front, 0]
put leg_bl.foot on [left, back, 0] turned 180 deg
put leg_br.foot on [-left, back, 0] turned 180 deg
put top.under on [0, 0, tall]
put long_rails.middle on [0, front, 3.5 + rail / 2], [0, back, 3.5 + rail / 2]
put low_rails.middle on [left, deep / 2, rail + 7] turned 90 deg, [-left, deep / 2, rail + 7] turned 90 deg
put high_rails.middle on [left, deep / 2, tall - 2.5] turned 90 deg, [-left, deep / 2, tall - 2.5] turned 90 deg

// 0 is shut. The guide's pin takes the same gap at the bottom as the work does at the top, so the jaw stays square
joint jaw = prismatic(vise_leg.face, chop.back, 0..8 in, at: 0.75 in)
put guide.end on chop.guide
put screw.collar on chop.screw
pose shut(jaw: 0 in)
pose wide_open(jaw: 8 in)

buy 1 "Nut for the vise screw, with a flange, and four 1/4 x 2 in lag screws"
buy 1 "Steel pin, 3/8 x 5 in"
