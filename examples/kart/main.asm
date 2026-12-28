// A sprint-style kart for an adult: no suspension, a solid live rear axle, and a small industrial engine.
// The floor is z = 0. The rear axle is over y = 0, the front is toward -Y, and the driver's left is +X.
assembly "Sprint kart"
size wheelbase = 1050 within 1010..1070 "Rule books for sprint karts give this range"
size rear_track = 1184 within 1100..1190 "Tire to tire at the back, middles. 1.4 m over the tires is the usual limit"
size king_x = 410 within 380..430 "Kingpins, from the middle"
size kpi = 10 deg within 5..13 deg "Kingpins lean in, so that each wheel pivots nearer its own middle"
size caster = 14 deg within 8..20 deg "Kingpins lean back. It lifts the inside rear wheel in a turn, which a solid axle needs"
size front_tire = 264 "10 x 4.50-5"
size rear_tire = 276 "11 x 7.10-5"
size seat_y = -355 within -360..-240 "Hips, ahead of the axle. Farther forward puts more weight on the front wheels"
size od = 32 within 28..34 "Main tubes. 30 wasn't enough for a 4 g landing"
size arm = 105 within 85..130 "Steering arm: longer is lighter to steer, and slower"
size engine_y = -340.5 within -400..-310 "Crankshaft to axle. 110 links of chain fit at this distance"

use skeleton(wheelbase: wheelbase, rear_track: rear_track, king_x: king_x, kpi: kpi, caster: caster, front_tire: front_tire, rear_tire: rear_tire, engine_y: engine_y, seat_y: seat_y)
use frame(wheelbase: wheelbase, king_x: king_x, king_z: front_tire / 2, kpi: kpi, caster: caster, axle_z: rear_tire / 2, seat_y: seat_y, engine_y: engine_y, od: od)
use driver
use seat
put frame.king_l on skeleton.king_l
put driver.hip_point on skeleton.seat
put seat.hip on skeleton.seat

// ---- The rear axle
use axle(long: rear_track + 24)
use bearings = bearing(copies: 2)
use sprocket
use disc
use caliper
use hubs = rear_hub(copies: 2)
use rear_wheels = rear_wheel(copies: 2)
put axle.middle on skeleton.rear_axle
put bearings[0].seat facing frame.hanger_l + [0, 0, -4]
put bearings[1].seat facing frame.hanger_rr + [0, 0, -4]
put sprocket.middle on skeleton.sprocket
put disc.middle on skeleton.disc
put caliper.lugs on [252, 107, 172] along x
put rear_wheels[0].middle on skeleton.rear_l
put rear_wheels[1].middle on skeleton.rear_r
put hubs[0].face on rear_wheels[0].web_face
put hubs[1].face on rear_wheels[1].web_face

// ---- The engine
use engine_plate
use clamps = clamp(copies: 2)
use engine
use clutch
// why: tube, plate, and the engine's own 106 from base to crankshaft
let crank = 62 + od / 2 + 8 + 106
use chain(back: -engine_y, down: crank - rear_tire / 2)
use guard(back: -engine_y, down: crank - rear_tire / 2)
put engine_plate.under on frame.engine_seat
put clamps[0].top on engine_plate.clamp_a
put clamps[1].top on engine_plate.clamp_b
put engine.foot on engine_plate.seat
put clutch.middle on engine.pto
put chain.small on engine.pto
put guard.small on engine.pto

// ---- Steering. The column turns, and the tie rods and spindles follow
let toward = atan2(king_x, wheelbase)
let from = [28, 60 - wheelbase + 0.7766 * 55 + 0.63 * 14, 112 - 0.63 * 55 + 0.7766 * 14]
let to = [king_x - arm * sin(toward), arm * cos(toward) - wheelbase, front_tire / 2 + 2.4]
let across = to - from
let rod = sqrt(across[0] * across[0] + across[1] * across[1] + across[2] * across[2])
use column
use steering_wheel
use spindle(kpi: kpi, caster: caster, arm: arm, toward: toward)
use spindle_r = spindle(kpi: kpi, caster: caster, arm: arm, toward: toward, mirror: x)
use tie_l = tie_rod(long: rod)
use tie_r = tie_rod(long: rod)
use ends = rod_end(copies: 4)
use front_wheels = front_wheel(copies: 2)
joint steer = revolute(skeleton.column, column.foot, -35..35 deg, at: 0 deg)
put steering_wheel.back on column.hub
joint king_l = revolute(skeleton.king_l, spindle.king, at: 0 deg, free: true)
joint king_r = revolute(skeleton.king_r, spindle_r.king, at: 0 deg, free: true)
use bushes = bush(copies: 4)
put bushes[0].middle on spindle.king + [0, 0, 16.5]
put bushes[1].middle on spindle.king + [0, 0, -16.5]
put bushes[2].middle on spindle_r.king + [0, 0, 16.5]
put bushes[3].middle on spindle_r.king + [0, 0, -16.5]
joint inner_l = ball(column.eye_l along [0, -0.63, 0.7766], tie_l.a)
joint inner_r = ball(column.eye_r along [0, -0.63, 0.7766] turned 180 deg, tie_r.a)
close outer_l = ball(tie_l.b, spindle.eye)
close outer_r = ball(tie_r.b, spindle_r.eye)
// Each rod end lies flat on the plate that its bolt goes through
put ends[0].ball_middle on tie_l.a along [0, 0.63, 0.7766]
put ends[1].ball_middle on tie_l.b turned 180 deg
put ends[2].ball_middle on tie_r.a along [0, -0.63, 0.7766]
put ends[3].ball_middle on tie_r.b turned 180 deg
put front_wheels[0].middle on spindle.wheel
put front_wheels[1].middle on spindle_r.wheel

// ---- Pedals and floor
use brake = pedal
use gas = pedal
use floor_pan
joint brake_travel = revolute(frame.pedal_l, brake.pivot, 0..25 deg, at: 0 deg)
joint gas_travel = revolute(frame.pedal_r, gas.pivot, 0..25 deg, at: 0 deg)
put floor_pan.top on frame.floor

// ---- Bolts, each at its own holes. What they go through, their lengths and torques all follow
bolt bearing_bolts = "M10 10.9" at bearings.holes "Carry each rear wheel"
bolt kingpin_l = "M10 10.9" at frame.king_l "The front wheel turns on it"
bolt kingpin_r = "M10 10.9" at frame.king_r
bolt rods_inner = "M8 10.9" at column.eye_bolts "Steering: never a lower grade"
bolt rod_outer_l = "M8 10.9" at spindle.eye_bolt
bolt rod_outer_r = "M8 10.9" at spindle_r.eye_bolt
bolt engine_bolts = "M8 8.8" at engine.holes
bolt clamp_bolts = "M8 8.8" at clamps.holes "Flat heads, under the engine"
bolt caliper_bolts = "M8 10.9" at caliper.holes
bolt wheel_bolts = "M6 8.8" at steering_wheel.holes

// ---- Hardware with no shape here
buy 4 "M8 x 30 bolt, 8.8, wide washers, and nut" "Seat to its struts and tabs"
buy 2 "M16 x 1.5 locknut" "Front wheels"
buy 3 "Key, 1/4 in square, 50 mm long" "Hubs, sprocket and disc"
buy 1 "Master cylinder, hose and fittings" "Not drawn yet"
buy 1 "Throttle cable and return spring" "Not drawn yet"
