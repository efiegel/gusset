// Right front corner of an off-road small car. Out is +X, front is -Y, up is +Z. The origin is the lower arm's pivot line.
assembly "small car front corner"
units mm show in
size upper_long = 246 within 235..260 "Upper arm, pivot to ball"
size lower_od = 25.4 within 22.225..28.575 "Lower arm tubes, outside"
size tube_wall = 2.1082 within 0.9..3.05 "Arm tubes, wall"

use chassis
use lower = lower_arm(d: lower_od, wall: tube_wall)
use upper = upper_arm(long: upper_long, wall: tube_wall)
use upright
use spindle
use steering_arm
use wheel
use tire
use shock = shock_body
use coil
use rod = shock_rod

// One loop for the two arms, and one for the shock
joint travel = revolute(chassis.low, lower.sleeves[0].line, -12..12 deg, at: 0 deg)
joint ball_low = revolute(lower.boss.ball, upright.low, at: 0 deg, free: true)
joint ball_high = revolute(upright.high, upper.boss.ball, at: 0 deg, free: true)
close upper_pivot = revolute(upper.sleeves[0].line, chassis.high)
joint shock_top = revolute(chassis.shock, shock.eye, at: -21 deg, free: true)
joint stroke = prismatic(shock.slide, rod.slide, at: 0, free: true)
close shock_low = revolute(rod.eye, lower.cross.pin)

put coil.eye on shock.eye
put spindle.face on upright.face
put steering_arm.seat on upright.arm_seat
put wheel.middle on spindle.wheel
put tire.middle on spindle.wheel

spring damper = spring(chassis.shock, lower.cross.pin, rate: 230 lb/in, free: 13.9 in, shortest: 10.2 in, damper: 10 lb s/in)
