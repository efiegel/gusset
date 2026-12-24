// span +X, front -Y, floor z=0
assembly "Knockdown shop gantry"
units mm show in
size clear_span = 3048 within 3048..3200.4 "Clear between beam connection plates"
size under_beam = 2438.4 within 2387.6..2489.2 "Height below the rail"
size tread = 1524 within 1524..1625.6 "Transverse caster swivel centers"
let joint_width = 254
let joint_thick = 28.575
let support = (clear_span + joint_width) / 2
let rail_length = 2 * support + 254
let mount_height = 260.35
let pad_thick = 15.875
let roll_gap = 6.35
let base_bottom = mount_height + pad_thick + roll_gap
let foot_offset = tread / 2 - 254
let foot_bottom = 88.9
let base_top = base_bottom + 152.4
let spreader_thick = 9.525
let post_bottom = base_top + spreader_thick
let head = under_beam - 2 * joint_thick
let brace_reach = tread / 2 - 101.6
let brace_rise = (head - post_bottom) * 0.64
let stop_offset = support - 203.2
let travel = stop_offset - 39.7

use rail = beam(length: rail_length)
use stiffeners = stiffener(copies: 8)
use shoes = joint_plate(width: joint_width, thick: joint_thick, copies: 2)
use caps = joint_plate(width: joint_width, thick: joint_thick, copies: 2)
use posts = post(length: head - post_bottom, copies: 2)
use spreaders = spreader(thick: spreader_thick, copies: 2)
use bases = base(length: tread + 177.8, copies: 2)
use braces = brace(reach: brace_reach, rise: brace_rise, copies: 4)
use pads = caster_pad(thick: pad_thick, copies: 4)
use sockets = leveler_mount(height: base_bottom - foot_bottom, copies: 4)
use feet = leveler(copies: 4)
use wheels = caster(height: mount_height, copies: 4)
use stops = stop(copies: 2)
use hoist

// The two welded rail shoes bolt to the post caps.
frame rail_at = [0, 0, under_beam]
put rail.bottom on rail_at
frame left_shoe_at = [-support, 0, under_beam - joint_thick]
frame right_shoe_at = [support, 0, under_beam - joint_thick]
put shoes[0].bottom on left_shoe_at
put shoes[1].bottom on right_shoe_at
put caps[0].upper on shoes[0].bottom
put caps[1].upper on shoes[1].bottom
put posts[0].upper on caps[0].bottom
put posts[1].upper on caps[1].bottom
put spreaders[0].upper on posts[0].bottom
put spreaders[1].upper on posts[1].bottom
put bases[0].upper on spreaders[0].bottom
put bases[1].upper on spreaders[1].bottom

// Paired stiffeners near both bolt rows transfer flange forces through the web.
let rib_offset = 88.9
frame rib_left_in_back = [-support + rib_offset, 0, under_beam]
frame rib_left_in_front = [-support + rib_offset, 0, under_beam] turned 180 deg
frame rib_left_out_back = [-support - rib_offset, 0, under_beam]
frame rib_left_out_front = [-support - rib_offset, 0, under_beam] turned 180 deg
frame rib_right_in_back = [support - rib_offset, 0, under_beam]
frame rib_right_in_front = [support - rib_offset, 0, under_beam] turned 180 deg
frame rib_right_out_back = [support + rib_offset, 0, under_beam]
frame rib_right_out_front = [support + rib_offset, 0, under_beam] turned 180 deg
put stiffeners[0].seat on rib_left_in_back
put stiffeners[1].seat on rib_left_in_front
put stiffeners[2].seat on rib_left_out_back
put stiffeners[3].seat on rib_left_out_front
put stiffeners[4].seat on rib_right_in_back
put stiffeners[5].seat on rib_right_in_front
put stiffeners[6].seat on rib_right_out_back
put stiffeners[7].seat on rib_right_out_front

// Welded diagonals hold the columns across the caster tread.
let foot = brace_reach + 50.8
frame left_back_brace = [-support, foot, base_top]
frame left_front_brace = [-support, -foot, base_top] turned 180 deg
frame right_back_brace = [support, foot, base_top]
frame right_front_brace = [support, -foot, base_top] turned 180 deg
put braces[0].foot on left_back_brace
put braces[1].foot on left_front_brace
put braces[2].foot on right_back_brace
put braces[3].foot on right_front_brace

// Caster plates project past the tube for nut and washer access.
frame fl_pad = [-support, -tread / 2, mount_height + roll_gap]
frame bl_pad = [-support, tread / 2, mount_height + roll_gap]
frame fr_pad = [support, -tread / 2, mount_height + roll_gap]
frame br_pad = [support, tread / 2, mount_height + roll_gap]
put pads[0].bottom on fl_pad
put pads[1].bottom on bl_pad
put pads[2].bottom on fr_pad
put pads[3].bottom on br_pad
put wheels[0].upper on pads[0].bottom
put wheels[1].upper on pads[1].bottom
frame fr_wheel_at = [support, -tread / 2, mount_height + roll_gap] turned 180 deg
frame br_wheel_at = [support, tread / 2, mount_height + roll_gap] turned 180 deg
put wheels[2].upper on fr_wheel_at
put wheels[3].upper on br_wheel_at

// Adjustable feet contact the floor for lifting and raise the caster treads a quarter inch.
frame left_front_socket = [-support, -foot_offset, base_bottom]
frame left_back_socket = [-support, foot_offset, base_bottom]
frame right_front_socket = [support, -foot_offset, base_bottom]
frame right_back_socket = [support, foot_offset, base_bottom]
put sockets[0].base on left_front_socket
put sockets[1].base on left_back_socket
put sockets[2].base on right_front_socket
put sockets[3].base on right_back_socket
frame left_front_floor = [-support, -foot_offset, 0]
frame left_back_floor = [-support, foot_offset, 0]
frame right_front_floor = [support, -foot_offset, 0]
frame right_back_floor = [support, foot_offset, 0]
joint lf_foot = prismatic(left_front_floor, feet[0].floor, 0..19.05)
joint lb_foot = prismatic(left_back_floor, feet[1].floor, 0..19.05)
joint rf_foot = prismatic(right_front_floor, feet[2].floor, 0..19.05)
joint rb_foot = prismatic(right_back_floor, feet[3].floor, 0..19.05)
pose roll(lf_foot: 19.05, lb_foot: 19.05, rf_foot: 19.05, rb_foot: 19.05)

// Purchased clamp stops keep the trolley inside the columns.
frame left_stop = [-stop_offset, 0, under_beam]
frame right_stop = [stop_offset, 0, under_beam] turned 180 deg
put stops[0].flange on left_stop
put stops[1].flange on right_stop

// The slider checks the catalog-sized trolley envelope with clearance short of stop contact.
frame track = [0, 0, under_beam] along x
joint trolley = prismatic(track, hoist.track, -travel..travel)
