// Front is -Y, up is +Z, and the firewall is the plane y = 0. The ground is z = 0 at normal ride height.
assembly "Nose landing gear"
units mm show in
size rake = 10 deg within 5..15 deg "Strut's lean, foot forward"
size piston_od = 57.15 within 44.45..57.15 "Sliding tube, outside"
size piston_wall = 3.9624 within 2..9 "Sliding tube, wall"
size barrel_od = 76.2 within 63.5..82.55 "Fixed tube, outside"
size barrel_wall = 3.9624 within 2..7 "Fixed tube, wall"
size leg_thick = 12.7 within 6..20 "Fork legs, thickness"
size axle_od = 31.75 within 25.4..38.1 "Axle, outside"
size axle_wall = 4.7752 within 1.5..8 "Axle, wall"

// why: the axle sits 145 up, the rolling radius of a loaded 5.00-5 tire
frame strut = [0, -184, 145] along [0, sin(rake), cos(rake)]
use axle(od: axle_od, wall: axle_wall)
use legs = leg(thick: leg_thick, axle_d: axle_od, copies: 2)
use crown(bore: piston_od)
use piston(od: piston_od, wall: piston_wall)
use barrel(od: barrel_od, wall: barrel_wall)
use lower_link = link
use upper_link = link

put axle.middle on strut
put legs[0].axle_line on strut + [73 + leg_thick / 2, 0, 0]
put legs[1].axle_line on strut + [-73 - leg_thick / 2, 0, 0] turned 180 deg
put crown.under on strut + [0, 0, 205]
put piston.foot on strut + [0, 0, 211]
put barrel.foot on strut + [0, 0, 305]
// The links are 105 long with their feet 94 apart, so the knee stands 93.9 behind them.
put lower_link.foot on strut + [0, 56, 246] along [0, 93.9, 47]
put upper_link.foot on strut + [0, 56, 340] along [0, 93.9, -47] turned -180 deg
