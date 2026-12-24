// Front is -Y, up is +Z, and the firewall is the plane y = 0. The ground is z = 0 at normal ride height.
assembly "Nose landing gear"
units mm show in
size rake = 10 deg within 5..15 deg "Strut's lean, foot forward"
size piston_od = 57.15 within 44.45..57.15 "Sliding tube, outside"
size piston_wall = 3.9624 within 2..9 "Sliding tube, wall"
size barrel_od = 76.2 within 63.5..82.55 "Fixed tube, outside"
size barrel_wall = 4 within 2..7 "Fixed tube, wall"
size leg_thick = 15.875 within 6..20 "Fork legs, thickness"
size axle_od = 31.75 within 25.4..38.1 "Axle, outside"
size axle_wall = 5.2 within 1.5..8 "Axle, wall"

// why: the axle sits 145 up, the rolling radius of a loaded 5.00-5 tire
frame strut = [0, -184, 145] along [0, sin(rake), cos(rake)]
// Where the strut meets the firewall's two fittings, measured up it from the axle
let low = 545
let high = 778

use axle(od: axle_od, wall: axle_wall, long: 145 + 2 * leg_thick)
use legs = leg(thick: leg_thick, axle_d: axle_od, copies: 2)
use crown(bore: piston_od)
use piston(od: piston_od, wall: piston_wall)
use barrel(od: barrel_od, wall: barrel_wall)
use lower_link = link
use upper_link = link
use gland
use head
use collar
use lower_fitting(rake: rake, barrel_d: barrel_od, reach: 184 - low * sin(rake))
use lower_cap(bore: barrel_od)
use upper_fitting(reach: 184 - high * sin(rake))
use wheel
use tire
use spacers = spacer(copies: 2)
use end_caps = washer(copies: 2)

put axle.middle on strut
put legs[0].axle_line on strut + [73 + leg_thick / 2, 0, 0]
put legs[1].axle_line on strut + [-73 - leg_thick / 2, 0, 0] turned 180 deg
put crown.under on strut + [0, 0, 205]
put piston.foot on strut + [0, 0, 211]
put barrel.foot on strut + [0, 0, 305]
put gland.foot on strut + [0, 0, 305]
put head.foot on strut + [0, 0, 485]
put collar.foot on strut + [0, 0, 323]
// The links are 105 long with their feet 94 apart, so the knee stands 93.9 behind them.
put lower_link.foot on strut + [0, 61, 246] along [0, 93.9, 47]
put upper_link.foot on strut + [0, 61, 340] along [0, 93.9, -47] turned -180 deg
put lower_cap.middle on strut + [0, 0, low]
frame low_wall = [0, 0, 145 + low * cos(rake)]
frame high_wall = [0, 0, 145 + high * cos(rake)]
put lower_fitting.wall on low_wall
put upper_fitting.wall on high_wall

put wheel.middle on strut
put tire.middle on strut
put spacers[0].inner on strut + [46.9, 0, 0]
put spacers[1].inner on strut + [-46.9, 0, 0] turned 180 deg
put end_caps[0].inner on strut + [73 + leg_thick, 0, 0]
put end_caps[1].inner on strut + [-73 - leg_thick, 0, 0] turned 180 deg
