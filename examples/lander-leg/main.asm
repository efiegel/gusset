// One of four legs, after those of Apollo's lunar module: see README.md. Out is +X, up is +Z. The origin is on the craft's centerline, at the ground, before anything crushes.
assembly "Lander main leg"
units mm show in
size main_d = 180 within 150..220 "Main strut, outside: bending at the knee sets it, 19 kN m in the worst landing"
size main_wall = 3.5 within 2..8 "Main strut, wall: squeezed and bent at once at first touch. 3 stood 1.27 times that"
size side_d = 60 within 40..80 "Side strut, outside: 14 kN, set by its crush cartridge"
size frame_d = 60 within 40..80 "Folding frame tubes, outside"
size pad_d = 900 within 700..1000 "Foot: 1.5 times an even share of the weight, on soil that bears 1 psi"

use body
use cross
use cylinder(d: main_d, wall: main_wall)
use piston(d: main_d - 2 * main_wall - 6, wall: main_wall)
use cartridge(d: main_d - 2 * main_wall - 8)
use pad(d: pad_d)
use truss(d: frame_d)
use left = side_strut(d: side_d)
use right = side_strut(d: side_d, drift: -640)
use upper = brace(copies: 2)
use lower = brace(copies: 2)

// 0 is down and locked, 80 is stowed. Past about 85 the side struts would run into the frame's arms, and there's little to gain there
joint swing = revolute(body.hinge, truss.hinge, 0..80 deg, at: 0 deg)
joint hang = revolute(body.top, cross.body, at: 34.35 deg, free: true)
joint sway = revolute(cross.strut, cylinder.top, at: 0 deg)
joint l1 = revolute(truss.eye_left, left.low, at: 32 deg, free: true)
close l2 = revolute(left.high, cylinder.knee_left)
joint r1 = revolute(truss.eye_right, right.low, at: 32 deg, free: true)
close r2 = revolute(right.high, cylinder.knee_right)
joint u0 = revolute(body.brace_left, upper[0].end, at: -57 deg, free: true)
joint k0 = revolute(upper[0].far, lower[0].end, at: -6 deg, free: true)
close b0 = revolute(lower[0].near, truss.mate_left)
joint u1 = revolute(body.brace_right, upper[1].end, at: -57 deg, free: true)
joint k1 = revolute(upper[1].far, lower[1].end, at: -6 deg, free: true)
close b1 = revolute(lower[1].near, truss.mate_right)

joint crush = prismatic(cylinder.slide, piston.slide, 0..735 mm, at: 0 mm)
put cartridge.slide on cylinder.slide
overlap piston, cartridge "The honeycomb crushes as the piston comes up"
pose stowed(swing: 80 deg)
joint ball = revolute(piston.ball, pad.ball, -60..60 deg, at: -34.35 deg)
