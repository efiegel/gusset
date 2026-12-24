// The wall is the plane y = 0, the floor is z = 0, and the bench stands out toward -Y.
assembly "Fold-down wall bench"
units in
size high = 36 within 32..40 "Height of the work surface"
size thick = 1.5 within 0.75..2 "Thickness of the top"
// why: 21 keeps the folded gates, which swing toward each other, from meeting in the middle
size gate_x = 21 within 19..21.5 "Gates, from the middle"
size reach = 17.375 within 14..19 "Gate arm, pivot to front end"
size seat_y = 15.875 "Gate pivot to the saddle"
let pivot_y = 1.125
let hinge_y = 2.3125
let rise = 0.3125
let under = high - thick
// why: the arms pass 1/8 inch under the hinge knuckles, which reach 5/16 below the hinge line
let arm_top = under - rise - 0.4375
let shelf = 16.25 + high - 36
let post_tall = under - rise - 0.3125 - shelf - 0.0625
let arm_tall = arm_top - shelf - 0.0625

use skeleton(high: high, thick: thick, gate_x: gate_x)
use angle_top(gate_x: gate_x)
use angle_low(gate_x: gate_x)
use uprights = upright(long: under - rise - 5.75 - shelf, copies: 2)
use top(thick: thick)
use posts = post(tall: post_tall, copies: 2)
use arms = arm(tall: arm_tall, reach: reach, seat_y: seat_y, copies: 2)
use struts = strut(under: arm_tall - 1.25, copies: 2)
use straps = strap(copies: 3)
use knuckles = knuckle(copies: 6)
use rods = hinge_rod(copies: 3)
use saddles = saddle(copies: 2)
use shims = shim(copies: 2)
use lock_pins = lock_pin(copies: 2)
use pivots_top = pivot_top(copies: 2)
use pivots_low = pivot_low(copies: 2)
use washers = washer(copies: 2)
use bumpers = bumper(copies: 2)

// ---- The welded wall frame
put angle_top.wall on skeleton.wall_high
put angle_low.wall on skeleton.wall_low
put uprights[0].foot on skeleton.up_r
put uprights[1].foot on skeleton.up_l

// ---- The two gates. 0 is open, square to the wall. 90 is folded flat, toward the middle.
joint swing_r = revolute(skeleton.gate_r, posts[0].foot, 0..90 deg, at: 0 deg, facing: true)
joint swing_l = revolute(skeleton.gate_l, posts[1].foot, 0..90 deg, at: 0 deg)
put arms[0].foot on posts[0].foot
put arms[1].foot on posts[1].foot
put struts[0].foot on posts[0].foot
put struts[1].foot on posts[1].foot
put washers[0].foot on skeleton.gate_r_up + [0, 0, -0.0625]
put washers[1].foot on skeleton.gate_l + [0, 0, -0.0625]
put pivots_top[0].top on angle_top.pivot_r + [0, 0, 0.25]
put pivots_top[1].top on angle_top.pivot_l + [0, 0, 0.25]
put pivots_low[0].top on angle_low.pivot_r
put pivots_low[1].top on angle_low.pivot_l turned 180 deg

// ---- The top. 0 is up, 90 is hanging down, and -9 is lifted until its back edge meets the wall angle.
// To fold it: pull the pins, lift the front about 2 1/2 inches, swing both gates in, and let the top down.
joint fold = revolute(skeleton.hinge, top.hinge, -9..90 deg, at: 0 deg)
put straps[0].line on top.hinge + [0, 0, -16]
put straps[1].line on top.hinge
put straps[2].line on top.hinge + [0, 0, 16]
put rods[0].line on skeleton.hinge + [0, 0, -16]
put rods[1].line on skeleton.hinge
put rods[2].line on skeleton.hinge + [0, 0, 16]
put knuckles[0].line on skeleton.hinge + [0, 0, -17.5]
put knuckles[1].line on skeleton.hinge + [0, 0, -14.5]
put knuckles[2].line on skeleton.hinge + [0, 0, -1.5]
put knuckles[3].line on skeleton.hinge + [0, 0, 1.5]
put knuckles[4].line on skeleton.hinge + [0, 0, 14.5]
put knuckles[5].line on skeleton.hinge + [0, 0, 17.5]

// Under the top. In the hinge's own axes x is toward the wall, y is up and z is along the bench.
let seat = seat_y + pivot_y - hinge_y
put shims[0].top on top.hinge + [-seat, rise, gate_x] along y turned -90 deg
put shims[1].top on top.hinge + [-seat, rise, -gate_x] along y turned -90 deg
put saddles[0].top on top.hinge + [-seat, rise - 0.125, gate_x] along y turned -90 deg
put saddles[1].top on top.hinge + [-seat, rise - 0.125, -gate_x] along y turned -90 deg
// The lock pins, drawn in use. Pull them before folding, and drop them in the two spare holes in the lower shelf: left in, they would hit the posts.
put lock_pins[0].line on saddles[0].pin
put lock_pins[1].line on saddles[1].pin along -z
put bumpers[0].top on top.hinge + [-18.1, rise, 10] along y turned -90 deg
put bumpers[1].top on top.hinge + [-18.1, rise, -10] along y turned -90 deg

pose folded(fold: 90 deg, swing_r: 90 deg, swing_l: 90 deg)
